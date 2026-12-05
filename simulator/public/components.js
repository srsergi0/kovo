export function normalizeCompName(name) {
  return String(name).trim()
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

export function normalizePropName(name) {
  return String(name).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

// The firmware folds prop declarations and access sections into component state.
// The page bundle loader does this for pages only.
function componentData(def, inputs) {
  const data = {
    ...def.public,
    ...def.protected,
    ...def.private,
    ...(typeof def.data === 'function' ? def.data() : def.data),
  };
  const props = Array.isArray(def.props)
    ? def.props.map((name) => [name, {}])
    : Object.entries(def.props || {});
  for (const [name, declaration] of props) {
    const key = normalizePropName(name);
    if (inputs.has(key)) continue;
    const value = declaration?.default;
    // Defined defaults are cloned with the rest of the instance state.
    if (value !== undefined) data[key] = value;
    else inputs.set(key, undefined);
  }
  // Reserve each reactive state key through createVM's JSON serialization.
  for (const key of inputs.keys()) data[key] = null;
  return data;
}

let nextScopeId = 0;

export function createComponentRegistry({
  createVM, styleToCss, scope, effect, queueJob, warn, doc = globalThis.document,
}) {
  const definitions = new Map();
  const ids = new Map();
  const styles = new Map();
  const instances = new Map();

  function register(name, def) {
    definitions.set(normalizeCompName(name), def);
  }

  /**
   * aiot-toolkit 2.0.5 writes one factory per imported tag to the page
   * bundle's exports, including transitive imports. Call this after loading
   * the bundle and before rendering the page. Each factory takes an exports
   * object and adds the template/style to its default. A scriptless factory
   * needs a default object supplied by the caller.
   * There is no registration hook to install on the bundle global. Set the
   * free global aiot.__cc__ to delegate to this page's registry.mount().
   */
  function registerFromBundle(exportsObj) {
    const loaded = new Map();
    for (const [name, factory] of Object.entries(exportsObj)) {
      if (name === 'entry' || name === 'default' || typeof factory !== 'function') continue;
      if (!loaded.has(factory)) {
        const componentExports = { default: {} };
        factory(componentExports);
        loaded.set(factory, componentExports.default);
      }
      const def = loaded.get(factory);
      if (def) register(name, def);
    }
  }

  function resolve(tag) {
    return definitions.get(normalizeCompName(tag));
  }

  function mount(tag, opts, children, { app, page, styleContainer } = {}) {
    const el = doc.createElement('div');
    const def = resolve(tag);
    if (!def) {
      el.className = 'vela-unsupported';
      el.textContent = `<${tag}>`;
      warn(`component <${tag}> is not simulated yet`);
      return el;
    }

    if (!ids.has(def)) ids.set(def, `kovoComp${++nextScopeId}`);
    const scopeId = ids.get(def);
    // styleToCss prefixes descendant selectors. A display:contents wrapper
    // lets those selectors match the template root without adding a layout box.
    el.setAttribute('data-kovo-comp', scopeId);
    el.style.display = 'contents';

    const inputs = new Map();
    const options = opts?.__opts__ || {};
    const events = options.events || {};
    const listeners = new Map(Object.entries(events).flatMap(([name, fn]) => [
      [normalizeCompName(name), fn],
      [normalizeCompName(name).replace(/-/g, ''), fn],
    ]));
    for (const [name, value] of Object.entries(options)) {
      if (name !== 'events') inputs.set(normalizePropName(name), value);
    }

    let vm;
    let stop;
    function destroy() {
      if (!instances.delete(el)) return;
      try {
        vm?.onDestroy?.();
      } finally {
        stop?.();
        vm?.__stop();
        try {
          for (const descendant of el.querySelectorAll('[data-kovo-comp]')) {
            destroyInstance(descendant);
          }
        } finally {
          el.remove();
        }
      }
    }

    el.__kovoDestroy = destroy;
    instances.set(el, destroy);
    let failed = false;
    let failure;
    stop = scope(() => {
      try {
        vm = createVM({ ...def, data: componentData(def, inputs) }, {
          app, page,
          emitTo(name, detail) {
            const normalized = normalizeCompName(name);
            const handler = Object.hasOwn(events, name)
              ? events[name]
              : listeners.get(normalized) ?? listeners.get(normalized.replace(/-/g, ''));
            handler?.({ type: name, detail, stopPropagation() {} });
          },
        });
        for (const [key, value] of inputs) {
          if (typeof value === 'function') effect(() => { vm[key] = value(); });
          else vm[key] = value;
        }
        vm.onInit?.();
        const root = def.template?.call(vm, vm);
        for (const node of [].concat(root || [])) if (node) el.append(node);
        const slot = [...el.querySelectorAll('[data-tag="slot"]')]
          .find((node) => node.closest('[data-kovo-comp]') === el);
        if (slot && children?.length) slot.replaceWith(...children.filter(Boolean));

        if (styleContainer && !styles.get(def)?.has(styleContainer)) {
          const css = styleToCss(def.style, `[data-kovo-comp="${scopeId}"]`);
          if (css) {
            const style = doc.createElement('style');
            style.textContent = css;
            styleContainer.append(style);
            if (!styles.has(def)) styles.set(def, new Map());
            styles.get(def).set(styleContainer, style);
          }
        }
      } catch (error) {
        failed = true;
        failure = error;
      }
    });
    if (failed) {
      destroy();
      throw failure;
    }
    queueJob(() => {
      if (instances.has(el)) vm.onReady?.();
    });
    return el;
  }

  function destroyInstance(el) {
    instances.get(el)?.();
  }

  function destroyAll() {
    let failed = false;
    let failure;
    for (const destroy of instances.values()) {
      try {
        destroy();
      } catch (error) {
        if (!failed) failure = error;
        failed = true;
      }
    }
    for (const containers of styles.values()) {
      for (const style of containers.values()) style.remove();
    }
    styles.clear();
    if (failed) throw failure;
  }

  return { register, registerFromBundle, has: (tag) => definitions.has(normalizeCompName(tag)),
    resolve, mount, destroyInstance, destroyAll };
}
