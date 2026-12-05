const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createHash } = require('node:crypto');

function loadModule(filename) {
  const source = readFileSync(resolve(__dirname, '../simulator/public', filename), 'utf8');
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

const widgets = loadModule('widgets.js');
const reactivity = loadModule('reactivity.js');

class MockElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.listeners = new Map();
    this.style = this.createStyle();
    this.id = '';
    this.text = '';
  }

  createStyle() {
    return { setProperty(name, value) { this[name] = value; } };
  }

  set textContent(value) {
    this.text = String(value);
    this.children.forEach((child) => child.parentNode = null);
    this.children = [];
  }

  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  get lastElementChild() {
    return this.children.at(-1);
  }

  append(...nodes) {
    for (let node of nodes) {
      if (typeof node === 'string') node = Object.assign(new MockElement('#text'), { textContent: node });
      node.remove();
      node.parentNode = this;
      this.children.push(node);
    }
  }

  remove() {
    if (!this.parentNode) return;
    const { children } = this.parentNode;
    children.splice(children.indexOf(this), 1);
    this.parentNode = null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  removeAttribute(name) {
    delete this.attributes[name];
    if (name === 'style') this.style = this.createStyle();
  }

  addEventListener(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(callback);
  }

  removeEventListener(name, callback) {
    this.listeners.get(name)?.delete(callback);
  }

  fire(type, detail = {}) {
    let bubble = true;
    const event = { type, target: this, stopPropagation() { bubble = false; }, ...detail };
    for (let node = this; node && bubble; node = node.parentNode) {
      for (const callback of node.listeners.get(type) || []) callback(event);
    }
  }
}

const doc = {
  createElement: (tag) => new MockElement(tag),
  createElementNS: (namespaceURI, tag) => Object.assign(new MockElement(tag), { namespaceURI }),
};

async function fixture(tag, attrs = {}, children = [], helpers = {}) {
  const { createWidget } = await widgets;
  const events = [];
  const elements = new Map();
  const el = createWidget(tag, {
    __vm__: { __elements: elements },
    __opts__: { events: { change: (event) => events.push(event) }, ...attrs },
  }, children, { doc, ...helpers });
  return { el, events, elements };
}

async function stateBindings(initial) {
  const { reactive, effect } = await reactivity;
  const state = reactive(initial);
  const bind = (value, apply) => typeof value === 'function'
    ? effect(() => apply(value()))
    : apply(value);
  return { state, bind };
}

test('exports all seven native widgets and applies common reactive attributes', async () => {
  const { WIDGET_TAGS } = await widgets;
  assert.deepEqual([...WIDGET_TAGS], ['swiper', 'picker', 'slider', 'progress', 'marquee', 'qrcode', 'chart']);
  const { state, bind } = await stateBindings({ id: 'first', show: false, color: 'red' });
  let clicked = false;
  const { el, elements } = await fixture('slider', {
    id: () => state.id,
    show: () => state.show,
    classList: ['custom', 'large'],
    style: () => ({ color: state.color, display: 'flex' }),
    disabled: 'true',
    events: { click: () => { clicked = true; } },
  }, [], { bind });
  assert.equal(el.className, 'vela-slider custom large');
  assert.equal(el.dataset.tag, 'slider');
  assert.equal(el.style.display, 'none');
  assert.equal(el.style.color, 'red');
  assert.equal(elements.get('first'), el);
  assert.equal(el.children[0].disabled, true);
  el.fire('click');
  assert.equal(clicked, true);
  Object.assign(state, { id: 'second', show: true, color: 'blue' });
  await Promise.resolve();
  assert.equal(el.style.display, 'flex');
  assert.equal(el.style.color, 'blue');
  assert.equal(elements.has('first'), false);
  assert.equal(elements.get('second'), el);
  el.__widgetCleanup();
  assert.equal(elements.size, 0);
});

test('swiper navigates by API and pointer, wraps and marks the active indicator', async () => {
  const slides = ['one', 'two', 'three'].map(() => doc.createElement('div'));
  const { el, events } = await fixture('swiper', { index: 1, id: 'slides' }, slides);
  const [track, dots] = el.children;
  assert.equal(track.style.transform, 'translateX(-100%)');
  assert.deepEqual(track.children, slides);
  assert.equal(dots.children.length, 3);
  assert.equal(dots.children[1].dataset.active, 'true');
  assert.deepEqual(events, []);
  el.__widgetApi.swipeTo({ index: 2 });
  el.fire('pointerdown', { pointerId: 1, clientX: 80, clientY: 10 });
  el.fire('pointerup', { pointerId: 1, clientX: 10, clientY: 11 });
  assert.deepEqual(events.map((event) => event.index), [2, 0]);
  assert.equal(events[1].target.id, 'slides');
  assert.equal(dots.children[0].dataset.active, 'true');
  el.__widgetCleanup();
  el.fire('pointerdown', { pointerId: 1, clientX: 80, clientY: 10 });
  el.fire('pointerup', { pointerId: 1, clientX: 10, clientY: 11 });
  assert.equal(events.length, 2);
});

test('swiper reacts to index, vertical and indicator changes and clamps with loop disabled', async () => {
  const { state, bind } = await stateBindings({ index: 0, vertical: false, indicator: true });
  const { el, events } = await fixture('swiper', {
    index: () => state.index,
    vertical: () => state.vertical,
    indicator: () => state.indicator,
    loop: 'false',
  }, [doc.createElement('div'), doc.createElement('div')], { bind });
  Object.assign(state, { index: 1, vertical: true, indicator: false });
  await Promise.resolve();
  assert.equal(el.children[0].style.transform, 'translateY(-100%)');
  assert.equal(el.children[1].hidden, true);
  el.__widgetApi.swipeTo(2);
  el.fire('pointerdown', { pointerId: 2, clientX: 50, clientY: 10 });
  el.fire('pointerup', { pointerId: 2, clientX: 50, clientY: 45 });
  assert.deepEqual(events.map((event) => event.index), [1, 0]);
  assert.equal(el.children[0].style.transform, 'translateY(0%)');
  el.__widgetCleanup();
});

test('swiper schedules autoplay at the supplied interval and clears it on teardown', async (t) => {
  const timer = {};
  let tick;
  const set = t.mock.method(globalThis, 'setInterval', (callback, timeout) => {
    tick = callback;
    assert.equal(timeout, 25);
    return timer;
  });
  const clear = t.mock.method(globalThis, 'clearInterval', () => {});
  const { el, events } = await fixture('swiper', { autoplay: true, interval: 25 }, [
    doc.createElement('div'), doc.createElement('div'),
  ]);
  assert.equal(set.mock.callCount(), 1);
  tick();
  tick();
  assert.deepEqual(events.map((event) => event.index), [1, 0]);
  el.__widgetCleanup();
  assert.deepEqual(clear.mock.calls.at(-1).arguments, [timer]);
});

test('text picker reacts to range, selected index and value and emits the selected item', async () => {
  const { state, bind } = await stateBindings({ range: ['a', 'b'], selected: undefined, value: 'b' });
  const { el, events } = await fixture('picker', {
    range: () => state.range,
    selected: () => state.selected,
    value: () => state.value,
  }, [], { bind });
  const select = el.children[0].children[0];
  assert.equal(select.tagName, 'select');
  assert.equal(select.selectedIndex, 1);
  Object.assign(state, { range: ['red', 'green', 'blue'], selected: 2 });
  await Promise.resolve();
  assert.deepEqual(select.children.map((option) => option.textContent), ['red', 'green', 'blue']);
  assert.equal(select.selectedIndex, 2);
  select.selectedIndex = 0;
  select.fire('change');
  assert.equal(events[0].newSelected, 0);
  assert.equal(events[0].newValue, 'red');
  el.__widgetCleanup();
});

test('multi-text picker emits values and indices for every column', async () => {
  const { el, events } = await fixture('picker', {
    type: 'multi-text',
    range: [['small', 'large'], ['black', 'white']],
    selected: [1, 0],
  });
  const controls = el.children[0].children;
  assert.deepEqual(controls.map((control) => control.selectedIndex), [1, 0]);
  controls[1].selectedIndex = 1;
  controls[1].fire('change');
  assert.deepEqual(events[0].newSelected, [1, 1]);
  assert.deepEqual(events[0].newValue, ['large', 'white']);
});

test('time and date pickers apply bounds, react to mode changes and emit Vela numbers', async () => {
  const { state, bind } = await stateBindings({ type: 'time', value: '08:45', start: '06:00', end: '19:00' });
  const { el, events } = await fixture('picker', {
    type: () => state.type,
    value: () => state.value,
    start: () => state.start,
    end: () => state.end,
  }, [], { bind });
  const time = el.children[0].children[0];
  assert.deepEqual([time.type, time.value, time.min, time.max], ['time', '08:45', '06:00', '19:00']);
  time.fire('change');
  assert.deepEqual([events[0].hour, events[0].minute], [8, 45]);
  Object.assign(state, { type: 'date', value: '2026-12-05', start: '2026-01-01', end: '2026-12-31' });
  await Promise.resolve();
  const date = el.children[0].children[0];
  assert.deepEqual([date.type, date.value, date.min, date.max], ['date', '2026-12-05', '2026-01-01', '2026-12-31']);
  date.fire('change');
  assert.deepEqual([events[1].year, events[1].month, events[1].day], [2026, 12, 5]);
});

test('slider applies range and color aliases, updates its fill and emits user progress', async () => {
  const { state, bind } = await stateBindings({ value: 20 });
  const { el, events } = await fixture('slider', {
    min: 10, max: 30, step: 2, value: () => state.value,
    color: '#aaa', 'selected-color': '#bbb', blockColor: '#ccc',
  }, [], { bind });
  const [input] = el.children;
  assert.deepEqual([input.type, input.min, input.max, input.step, input.value], ['range', '10', '30', '2', '20']);
  assert.equal(input.style['--slider-track-color'], '#aaa');
  assert.equal(input.style['--slider-fill-color'], '#bbb');
  assert.equal(input.style['--slider-thumb-color'], '#ccc');
  assert.equal(input.style['--slider-fill'], '50%');
  state.value = 28;
  await Promise.resolve();
  assert.equal(input.style['--slider-fill'], '90%');
  input.value = '16';
  input.fire('input');
  assert.equal(input.style['--slider-fill'], '30%');
  assert.equal(events.length, 0);
  input.fire('change');
  assert.equal(events[0].progress, 16);
  assert.equal(events[0].isFromUser, true);
  el.__widgetCleanup();
  input.fire('change');
  assert.equal(events.length, 1);
});

test('describeArcPath handles quarter, large, reverse and full arcs and zero sweep', async () => {
  const { describeArcPath } = await widgets;
  assert.equal(describeArcPath(0, 0, 10, 0, 90), 'M 10 0 A 10 10 0 0 1 0 10');
  assert.equal(describeArcPath(5, 5, 10, 0, 270), 'M 15 5 A 10 10 0 1 1 5 -5');
  assert.equal(describeArcPath(0, 0, 10, 0, -90), 'M 10 0 A 10 10 0 0 0 0 -10');
  assert.equal(describeArcPath(0, 0, 10, 0, 360), 'M 10 0 A 10 10 0 0 1 -10 0 A 10 10 0 0 1 10 0');
  assert.equal(describeArcPath(0, 0, 10, 90, 0), 'M 0 10');
});

test('progress clamps horizontal percent and renders reactive arc paths with Vela colors', async () => {
  const { state, bind } = await stateBindings({ mode: 'horizontal', percent: 110 });
  const { el } = await fixture('progress', {
    type: () => state.mode, percent: () => state.percent,
    'start-angle': 90, totalAngle: 360, 'stroke-width': 10, layerColor: '#123', color: '#456',
  }, [], { bind });
  const [track, svg] = el.children;
  assert.equal(track.children[0].style.width, '100%');
  assert.equal(svg.attributes.display, 'none');
  Object.assign(state, { mode: 'arc', percent: 25 });
  await Promise.resolve();
  assert.equal(el.dataset.type, 'arc');
  assert.equal(svg.namespaceURI, 'http://www.w3.org/2000/svg');
  const [background, stroke] = svg.children;
  assert.equal(background.attributes.stroke, '#123');
  assert.equal(stroke.attributes.stroke, '#456');
  assert.equal(stroke.attributes['stroke-width'], '10');
  assert.equal(stroke.attributes.d, 'M 95 50 A 45 45 0 0 1 50 95');
  assert.equal(el.attributes['aria-valuenow'], '25');
});

test('marquee accepts children or reactive text and exposes start and stop', async () => {
  const { el } = await fixture('marquee', { scrollamount: 12, loop: 2, 'text-offset': 8 }, ['Move me']);
  const [content] = el.children;
  assert.equal(content.textContent, 'Move me');
  assert.equal(content.style['--marquee-duration'], '5s');
  assert.equal(content.style['--marquee-iterations'], '2');
  assert.equal(content.style['--marquee-offset'], '8px');
  el.__widgetApi.stop();
  assert.equal(content.style.animationPlayState, 'paused');
  el.__widgetApi.start();
  assert.equal(content.style.animationPlayState, 'running');

  const { state, bind } = await stateBindings({ text: 'First' });
  const reactiveMarquee = await fixture('marquee', { value: () => state.text }, [], { bind });
  state.text = 'Second';
  await Promise.resolve();
  assert.equal(reactiveMarquee.el.textContent, 'Second');
});

test('QR byte encoding selects versions 1–10, with three finder patterns and valid matrices', async () => {
  const { encodeQrMatrix } = await widgets;
  const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
  for (const [i, length] of [1, 18, 33, 54, 79, 107, 135, 155, 193, 231].entries()) {
    const { modules, size } = encodeQrMatrix('k'.repeat(length));
    assert.equal(size, 21 + i * 4);
    assert.equal(modules.length, size);
    assert.ok(modules.every((row) => row.length === size && row.every((value) => typeof value === 'boolean')));
    for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      assert.deepEqual(modules.slice(y, y + 7).map((row) => row.slice(x, x + 7).map(Number).join('')), finder);
    }
  }
  assert.equal(encodeQrMatrix('é'.repeat(9)).size, 25);
  assert.notDeepEqual(encodeQrMatrix('hello').modules, encodeQrMatrix('world').modules);
  assert.equal(encodeQrMatrix('a'.repeat(271)).size, 57);
  assert.throws(() => encodeQrMatrix('a'.repeat(272)), RangeError);
});

test('QR reference matrices cover single-block and uneven multi-block parity', async () => {
  const { encodeQrMatrix } = await widgets;
  // SHA-256 of row-major modules from a reference byte-mode, level-L encoder
  // using the corresponding selected mask (7 for version 1, 1 for version 10).
  for (const [length, expected] of [
    [1, '797db9afb1f55e98c6af4c157e38a256d3e463e0c81d856e428392541bdfbf64'],
    [231, 'c6190178a94609910367ee752cf573328e97b741043f9aa9f5112fac8536325d'],
  ]) {
    const { modules } = encodeQrMatrix('k'.repeat(length));
    assert.equal(createHash('sha256').update(modules.flat().map(Number).join('')).digest('hex'), expected);
  }
});

test('qrcode draws a quiet zone and crisp SVG modules, reacts to colors and handles overflow', async () => {
  const { state, bind } = await stateBindings({ value: 'hello', color: '#123456' });
  const warnings = [];
  const { el } = await fixture('qrcode', {
    value: () => state.value, color: () => state.color, 'background-color': '#eeeeee',
  }, [], { bind, warn: (message) => warnings.push(message) });
  const [svg] = el.children;
  assert.equal(svg.attributes.viewBox, '0 0 29 29');
  assert.equal(svg.attributes['shape-rendering'], 'crispEdges');
  assert.equal(svg.children[0].attributes.fill, '#eeeeee');
  assert.equal(svg.children[1].attributes.fill, '#123456');
  assert.match(svg.children[1].attributes.d, /^M 4 4 h 7 /);
  Object.assign(state, { value: 'z'.repeat(300), color: '#000000' });
  await Promise.resolve();
  assert.equal(svg.children[1].attributes.fill, '#000000');
  assert.equal(svg.children[1].attributes.d, undefined);
  assert.match(warnings[0], /capacity/);
});

test('computeChartGeometry scales lines, missing samples and grouped positive and negative bars', async () => {
  const { computeChartGeometry } = await widgets;
  const dataset = { strokeColor: 'blue', data: [-10, null, { value: 10 }] };
  const line = computeChartGeometry('line', [dataset], { yAxis: { min: -10, max: 10, tick: 2 } }, 116, 116);
  assert.deepEqual(line.grid, [8, 58, 108]);
  assert.deepEqual(line.series[0], { strokeColor: 'blue', points: [{ x: 8, y: 108 }, null, { x: 108, y: 8 }] });
  const { baseline, series } = computeChartGeometry('bar', [
    { data: [10] }, { data: [-10] },
  ], {}, 116, 116);
  assert.equal(baseline, 58);
  assert.deepEqual(series[0].points, [{ x: 18, y: 8, width: 40, height: 50 }]);
  assert.deepEqual(series[1].points, [{ x: 58, y: 58, width: 40, height: 50 }]);
});

test('chart renders bar geometry and handles missing canvas contexts', async () => {
  const { el: headless } = await fixture('chart');
  assert.equal(headless.dataset.type, 'line');
  assert.equal(headless.children[0].tagName, 'canvas');
  const bars = [];
  const ctx = { clearRect() {}, fillRect(...args) { bars.push(args); } };
  const canvasDoc = {
    ...doc,
    createElement(tag) {
      const element = doc.createElement(tag);
      if (tag === 'canvas') Object.assign(element, { getContext: () => ctx, clientWidth: 116, clientHeight: 116 });
      return element;
    },
  };
  const { el } = await fixture('chart', {
    type: 'bar',
    datasets: [{ data: [10] }],
    options: { xAxis: { display: false }, yAxis: { display: false } },
  }, [], { doc: canvasDoc });
  assert.equal(el.dataset.type, 'bar');
  assert.equal(el.children[0].width, 116);
  assert.deepEqual(bars, [[18, 8, 80, 100]]);
});
