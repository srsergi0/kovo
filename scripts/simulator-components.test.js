const { before, test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');

const run = promisify(execFile);
const tick = () => new Promise((resolve) => setImmediate(resolve));
let components;
let R;
before(async () => {
  components = await import('../simulator/public/components.js');
  R = await import('../simulator/public/reactivity.js');
});

class Element {
  constructor(tag) {
    this.tag = tag;
    this.style = {};
    this.attributes = {};
    this.children = [];
    this.textContent = '';
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  matches(selector) {
    const [, name, value] = /^\[([^=\]]+)(?:="([^"]+)")?\]$/.exec(selector);
    return value === undefined ? Object.hasOwn(this.attributes, name) : this.attributes[name] === value;
  }

  closest(selector) {
    return this.matches(selector) ? this : this.parent?.closest(selector);
  }

  querySelectorAll(selector) {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
    ]);
  }

  append(child) {
    child.remove();
    child.parent = this;
    this.children.push(child);
  }

  replaceWith(...children) {
    const parent = this.parent;
    const index = parent.children.indexOf(this);
    this.remove();
    for (const child of children) {
      child.remove();
      child.parent = parent;
    }
    parent.children.splice(index, 0, ...children);
  }

  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }
}

function setup() {
  const doc = { createElement: (tag) => new Element(tag) };
  const styleContainer = doc.createElement('head');
  const warnings = [];
  const stopped = [];
  const styleCalls = [];
  // Mirror runtime.js: VM data keys must exist after JSON cloning to be reactive.
  function createVM(def, { emitTo, app, page } = {}) {
    const initial = JSON.parse(JSON.stringify(def.data || {}));
    const vm = R.reactive(initial);
    const members = {
      $emit: emitTo,
      $app: app,
      $page: page,
      __stop: () => stopped.push(vm),
    };
    for (const [name, fn] of Object.entries(def)) {
      if (typeof fn === 'function' && name !== 'template') members[name] = fn.bind(vm);
    }
    for (const [name, getter] of Object.entries(def.computed || {})) {
      const computed = R.computed(() => getter.call(vm));
      Object.defineProperty(members, name, { get: () => computed.value });
    }
    Object.defineProperties(initial, Object.getOwnPropertyDescriptors(members));
    return vm;
  }
  const registry = components.createComponentRegistry({
    createVM, doc, ...R, warn: (message) => warnings.push(message),
    styleToCss(rules, selector) {
      styleCalls.push([rules, selector]);
      return rules?.map(([[[, name]], values]) => `${selector} .${name} { color: ${values.color} }`).join('\n');
    },
  });
  const aiot = {
    __cc__(tag, opts, children) {
      return registry.mount(tag, opts, children, { aiot, styleContainer });
    },
    __ce__(tag, opts, children) {
      const el = doc.createElement(tag);
      el.setAttribute('data-tag', tag);
      const { value, events } = opts.__opts__;
      el.events = events;
      if (typeof value === 'function') R.effect(() => { el.textContent = String(value()); });
      else if (value !== undefined) el.textContent = String(value);
      children.forEach((child) => el.append(child));
      return el;
    },
  };
  return { registry, aiot, createVM, doc, styleContainer, styleCalls, warnings, stopped };
}

test('normalizes names and provides a warning placeholder for unknown tags', () => {
  const { aiot, warnings, registry } = setup();
  assert.equal(components.normalizeCompName('CounterBox'), 'counter-box');
  assert.equal(components.normalizeCompName('COUNTER-BOX'), 'counter-box');
  assert.equal(components.normalizePropName('initial-count'), 'initialCount');
  assert.equal(registry.has('missing-box'), false);
  const el = aiot.__cc__('missing-box');
  assert.equal(el.textContent, '<missing-box>');
  assert.equal(el.className, 'vela-unsupported');
  assert.match(warnings[0], /missing-box/);
});

test('isolates sibling state and updates reactive props with a default per instance', async () => {
  const { registry, aiot } = setup();
  const vms = [];
  const parent = R.reactive({ count: 4 });
  const def = {
    props: { initialCount: { default: 2 } },
    data: { local: { count: 0 } },
    computed: { total() { return this.initialCount + this.local.count; } },
    template(vm) {
      assert.equal(this, vm);
      vms.push(vm);
      return aiot.__ce__('text', { __opts__: { value: () => vm.total } }, []);
    },
  };
  registry.register('CounterBox', def);
  assert.equal(registry.resolve('counter-box'), def);
  const first = aiot.__cc__('counter-box', { __opts__: { 'initial-count': () => parent.count } });
  const second = aiot.__cc__('counter-box');
  assert.equal(first.children[0].textContent, '4');
  assert.equal(second.children[0].textContent, '2');
  parent.count = 7;
  vms[0].local.count++;
  await tick();
  assert.equal(first.children[0].textContent, '8');
  assert.equal(second.children[0].textContent, '2');
  registry.destroyAll();
});

test('projects slot content, deduplicates CSS and stops bindings on destroy', async () => {
  const { registry, aiot, doc, styleContainer, styleCalls, stopped } = setup();
  const log = [];
  const parent = R.reactive({ title: 'First' });
  const rules = [[[[0, 'box']], { color: 'white' }]];
  let propReads = 0;
  registry.register('slot-box', {
    props: ['title'],
    style: rules,
    onInit() { log.push(['init', this.title]); },
    onReady() { log.push(['ready', this.title]); },
    onDestroy() { log.push(['destroy', this.title]); },
    template(vm) {
      const text = aiot.__ce__('text', { __opts__: { value: () => vm.title } }, []);
      const slot = aiot.__ce__('slot', { __opts__: {} }, []);
      return aiot.__ce__('div', { __opts__: {} }, [text, slot]);
    },
  });
  const projected = doc.createElement('text');
  const first = aiot.__cc__('slot-box', { __opts__: { title: () => {
    propReads++;
    return parent.title;
  } } }, [projected]);
  const second = aiot.__cc__('slot-box');
  assert.equal(first.children[0].children[1], projected);
  assert.equal(first.querySelectorAll('[data-tag="slot"]').length, 0);
  assert.equal(styleContainer.children.length, 1);
  const id = first.attributes['data-kovo-comp'];
  assert.equal(second.attributes['data-kovo-comp'], id);
  assert.deepEqual(styleCalls, [[rules, `[data-kovo-comp="${id}"]`]]);
  assert.match(styleContainer.children[0].textContent, /\.box \{ color: white \}/);

  registry.destroyInstance(second);
  await tick();
  assert.deepEqual(log, [['init', 'First'], ['init', undefined], ['destroy', undefined], ['ready', 'First']]);
  const host = doc.createElement('main');
  host.append(first);
  parent.title = 'Queued';
  first.__kovoDestroy();
  first.__kovoDestroy();
  stopped.at(-1).title = 'Detached';
  await tick();
  assert.deepEqual(log.at(-1), ['destroy', 'First']);
  assert.equal(propReads, 1);
  assert.equal(stopped.length, 2);
  assert.equal(first.children[0].children[0].textContent, 'First');
  assert.equal(host.children.length, 0);
  registry.destroyAll();
  assert.equal(styleContainer.children.length, 0);
});

test('delivers exact and normalized custom events with the Kovo argument payload', () => {
  const { registry, aiot } = setup();
  const seen = [];
  registry.register('emit-box', {
    onInit() {
      this.$emit('valueChange', { kovoArgs: [3, 'four'] });
      this.$emit('secondEvent', { kovoArgs: [5] });
    },
  });
  aiot.__cc__('emit-box', { __opts__: { events: {
    valueChange(event) {
      event.stopPropagation();
      seen.push([event.type, ...event.detail.kovoArgs]);
    },
    'value-change': () => assert.fail('exact listener should win'),
    'second-event': (event) => seen.push([event.type, ...event.detail.kovoArgs]),
  } } });
  assert.deepEqual(seen, [['valueChange', 3, 'four'], ['secondEvent', 5]]);
  registry.destroyAll();
});

test('mounts stateful components from a real aiot build', { timeout: 120_000 }, async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'kovo-components-'));
  const project = path.join(tmp, 'fixture');
  t.after(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const fixture = {
    'package.json': JSON.stringify({ name: 'fixture', version: '1.0.0' }),
    'src/manifest.json': JSON.stringify({
      package: 'com.example.counter',
      name: 'Counter',
      versionName: '1.0.0',
      versionCode: 1,
      minPlatformVersion: 1000,
      deviceTypeList: ['watch'],
      router: { entry: 'pages/index', pages: { 'pages/index': { component: 'index' } } },
      icon: '/icon.png',
      config: { designWidth: 466 },
    }),
    'src/app.ux': '<script>export default {}</script>',
    'src/pages/index/index.ux': `
      <import name="counter-box" src="../../components/counter-box.ux"></import>
      <template>
        <div>
          <counter-box initial-count="{{seed}}" oncountchange="receive">
            <text>Projected</text>
          </counter-box>
        </div>
      </template>
      <script>
      export default {
        data: { seed: 4 },
        receive(e) { this.received = e.detail.kovoArgs[0] }
      }
      </script>`,
    'src/components/counter-box.ux': `
      <import name="counter-caption" src="./counter-caption.ux"></import>
      <template>
        <div class="box">
          <text onclick="step">{{initialCount}}:{{count}}</text>
          <counter-caption></counter-caption>
          <slot></slot>
        </div>
      </template>
      <style>.box { color: #ffffff; }</style>
      <script>
      export default {
        props: { initialCount: { default: 1 } },
        protected: { count: 0 },
        step() {
          this.count++
          this.$emit('countChange', { kovoArgs: [this.count] })
        }
      }
      </script>`,
    'src/components/counter-caption.ux': '<template><text>Counter caption</text></template>',
    'src/icon.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=', 'base64'),
  };
  for (const [name, content] of Object.entries(fixture)) {
    const file = path.join(project, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
  }
  await fs.symlink(path.resolve(__dirname, '../node_modules'), path.join(project, 'node_modules'), 'junction');
  const result = await run(process.execPath, [require.resolve('aiot-toolkit/lib/bin.js'), 'build', '--complete-feature'], {
    cwd: project,
    timeout: 110_000,
  });
  assert.match(result.stdout, /build success/);
  const bundle = path.join(tmp, 'page.mjs');
  await fs.copyFile(path.join(project, 'build/pages/index/index.js'), bundle);
  const { default: load } = await import(pathToFileURL(bundle).href);
  const { aiot, registry, createVM, styleContainer } = setup();
  const globals = { setTimeout, setInterval, clearTimeout, clearInterval, $app_require$: () => {} };
  const originalAiot = globalThis.aiot;
  const originalRequire = globalThis.$app_require$;
  globalThis.aiot = aiot;
  globalThis.$app_require$ = globals.$app_require$;
  t.after(() => {
    registry.destroyAll();
    if (originalAiot === undefined) delete globalThis.aiot;
    else globalThis.aiot = originalAiot;
    if (originalRequire === undefined) delete globalThis.$app_require$;
    else globalThis.$app_require$ = originalRequire;
  });
  const exportsObj = {};
  load(globals, globals, globals, exportsObj, () => {});
  assert.equal(typeof exportsObj['counter-box'], 'function');
  assert.equal(typeof exportsObj['counter-caption'], 'function');
  registry.registerFromBundle(exportsObj, globals);
  exportsObj.entry(exportsObj);
  const parent = createVM(exportsObj.default);
  const page = exportsObj.default.template.call(parent, parent);
  const [counter, caption, projected] = page.querySelectorAll('[data-tag="text"]');
  assert.equal(counter.textContent, '4:0');
  assert.equal(caption.textContent, 'Counter caption');
  assert.equal(projected.textContent, 'Projected');
  assert.equal(styleContainer.children.length, 1);
  counter.events.click({ type: 'click' });
  parent.seed = 9;
  await tick();
  assert.equal(counter.textContent, '9:1');
  assert.equal(parent.received, 1);
});
