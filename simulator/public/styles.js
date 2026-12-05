export function resolveSrc(src) {
  if (typeof src !== 'string' || /^(https?:|data:|blob:)/.test(src)) return src;
  return `/app/${src.replace(/^\/+/, '')}`;
}

export function kebab(name) {
  if (name.startsWith('--')) return name;
  return name.replace(/^ms[A-Z]/, (prefix) => `-${prefix}`).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

export function cssEscape(name) {
  if (globalThis.CSS?.escape) return globalThis.CSS.escape(name);
  if (name === '-') return '\\-';
  return String(name).replace(/\0|^-?\d|[\x01-\x1f\x7f]|[^\w\u0080-\uFFFF-]/g, (part) => {
    if (part === '\0') return '\uFFFD';
    if (part.length === 2 && part[0] === '-') return '-' + cssEscape(part[1]);
    return '\\' + part.charCodeAt(0).toString(16) + ' ';
  });
}

const UNITLESS = new Set([
  'animation-iteration-count', 'aspect-ratio', 'fill-opacity', 'flex', 'flex-grow',
  'flex-shrink', 'font-weight', 'grid-column', 'grid-row', 'line-clamp', 'line-height',
  'opacity', 'order', 'scale', 'stroke-opacity', 'z-index', 'zoom',
]);

function cssValue(property, value, names) {
  if (property === 'background-image' && typeof value === 'string') {
    if (value === 'none') return value;
    const url = value.trim().match(/^url\(\s*(['"]?)(.*?)\1\s*\)$/i)?.[2] ?? value;
    return 'url(' + JSON.stringify(resolveSrc(url)) + ')';
  }
  if (property === 'animation-name' && typeof value === 'string' && names.size) {
    return value.split(',').map((name) => names.get(name.trim()) ?? name.trim()).join(', ');
  }
  if (property === 'transform' && value && typeof value === 'object') {
    return Object.entries(value).map(([fn, args]) => fn + '(' + args + ')').join(' ');
  }
  if (property === 'transform-origin' && typeof value === 'string') return value.replace(/,\s*/g, ' ');
  if (typeof value === 'number' && !UNITLESS.has(property) && !property.startsWith('--')) {
    return value + (/^animation-(delay|duration)$/.test(property) ? 'ms' : 'px');
  }
  return value;
}

function declarations(properties, names) {
  return Object.entries(properties).filter(([, value]) => value != null).map(([name, value]) => {
    if (name === 'lines') return '-webkit-line-clamp: ' + value + '; display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden';
    const property = kebab(name);
    return property + ': ' + cssValue(property, value, names);
  }).join('; ');
}

const isPart = (part) => Array.isArray(part) && typeof part[0] === 'number';
const isKeyframes = (name) => typeof name === 'string' && /^@keyframes$/i.test(name);
const isMedia = (name) => typeof name === 'string' && /^@media$/i.test(name);

function normalizeShape(shape) {
  return shape === 'pill-shaped' ? 'pill' : shape;
}

function parseMediaCondition(condition) {
  if (typeof condition !== 'string' || !condition.trim()) return;
  const features = [];
  for (const part of condition.trim().toLowerCase().split(/\s+and\s+/)) {
    if (part === 'screen' || part === 'all') continue;
    const shape = part.match(/^\(\s*shape\s*:\s*(circle|rect|pill-shaped|pill)\s*\)$/);
    if (shape) {
      features.push({ name: 'shape', value: normalizeShape(shape[1]) });
      continue;
    }
    const size = part.match(/^\(\s*(?:(min|max)-)?(?:device-)?(width|height)\s*:\s*(\d+(?:\.\d+)?)(?:px)?\s*\)$/);
    if (!size) return;
    features.push({ name: size[2], bound: size[1], value: Number(size[3]) });
  }
  return features;
}

function matchesMediaFeatures(features, device) {
  return features.every(({ name, bound, value }) => {
    if (name === 'shape') return normalizeShape(device.shape) === value;
    const size = device[name];
    if (!Number.isFinite(size)) return false;
    if (bound === 'min') return size >= value;
    if (bound === 'max') return size <= value;
    return size === value;
  });
}

export function matchesMediaCondition(condition, device) {
  const features = parseMediaCondition(condition);
  return !!features && !!device && matchesMediaFeatures(features, device);
}

function collectKeyframes(data, definitions) {
  if (!data || typeof data !== 'object') return;
  if (!Array.isArray(data)) {
    for (const [name, frames] of Object.entries(data)) definitions.set(name, frames);
  } else if (typeof data[0] === 'string') {
    definitions.set(data[0], data[1]);
  } else {
    for (const entry of data) collectKeyframes(entry, definitions);
  }
}

function frameEntries(data) {
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return []; }
  }
  if (!data || typeof data !== 'object') return [];
  if (!Array.isArray(data)) return Object.entries(data);
  return data.flatMap((frame) => {
    if (Array.isArray(frame)) return [frame];
    if (!frame || typeof frame !== 'object') return [];
    const { time, offset, ...properties } = frame;
    if (time != null) return [[time, properties]];
    if (offset != null) return [[Number(offset) * 100, properties]];
    return Object.entries(frame);
  });
}

function renderKeyframes(name, frames, names) {
  const steps = frameEntries(frames).flatMap(([time, properties]) => {
    if (!properties || typeof properties !== 'object') return [];
    const offsets = String(time).split(',').map((value) => value.trim());
    if (!offsets.every((value) => /^(from|to|\d+(?:\.\d+)?%?)$/i.test(value))) return [];
    const selector = offsets.map((value) => /^\d/.test(value) && !value.endsWith('%') ? value + '%' : value).join(', ');
    return [selector + ' { ' + declarations(properties, names) + ' }'];
  });
  return steps.length ? '@keyframes ' + (names.get(name) ?? cssEscape(name)) + ' { ' + steps.join(' ') + ' }' : '';
}

function renderSelector(parts) {
  if (!Array.isArray(parts)) return '';
  return parts.filter(isPart).map(([type, name]) => {
    const escaped = cssEscape(name);
    if (type === 0) return '.' + escaped;
    if (type === 1) return '#' + escaped;
    if (type === 2) return '[data-tag="' + escaped + '"]';
    return '';
  }).join('');
}

export function styleToCss(rules, scopeSel, options = {}) {
  const definitions = new Map();
  const selectors = [];

  function addMedia(condition, body, scope) {
    const features = parseMediaCondition(condition);
    if (!features) return;
    if (options.device) {
      if (matchesMediaFeatures(features, options.device)) collectRules(body, scope);
    } else if (features.every(({ name }) => name === 'shape')) {
      // Keep the extra filter out of the cascade's specificity.
      const attributes = features.map(({ value }) => `[data-shape="${value}"]`).join('');
      collectRules(body, attributes ? scope + ':where(' + attributes + ')' : scope);
    }
  }

  function addMediaEntries(data, scope) {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data) && typeof data[0] === 'string') {
      addMedia(data[0], data[1], scope);
    } else if (Array.isArray(data)) {
      for (const entry of data) addMediaEntries(entry, scope);
    } else if (typeof data.condition === 'string') {
      const { condition, rules, ...styles } = data;
      addMedia(condition, rules ?? styles, scope);
    } else {
      for (const [condition, body] of Object.entries(data)) addMedia(condition, body, scope);
    }
  }

  function collectRule(rule, scope) {
    if (Array.isArray(rule)) {
      const [raw, properties] = rule;
      if (isKeyframes(raw)) collectKeyframes(properties, definitions);
      else if (isMedia(raw)) {
        if (typeof properties === 'string') addMedia(properties, rule[2], scope);
        else addMediaEntries(properties, scope);
      } else if (typeof raw?.condition === 'string') {
        // AIoT Toolkit's Vela build prepends media metadata to a style tuple.
        addMedia(raw.condition, [[properties, rule[2]]], scope);
      } else if (Array.isArray(raw) && properties && typeof properties === 'object') {
        const parts = isPart(raw) ? [[raw]] : isPart(raw[0]) ? [raw] : raw;
        for (const selector of parts) {
          const keyframes = selector?.find?.((part) => isPart(part) && part[0] === 3);
          if (keyframes) definitions.set(keyframes[1], properties.keyframes);
        }
        selectors.push([parts.map(renderSelector).filter(Boolean), properties, scope]);
      }
    } else if (rule && typeof rule === 'object') {
      for (const [name, data] of Object.entries(rule)) {
        if (isKeyframes(name)) collectKeyframes(data, definitions);
        else if (isMedia(name)) addMediaEntries(data, scope);
        else if (name === 'list' && Array.isArray(data)) collectRules(data, scope);
        else if (data && typeof data === 'object' && !Array.isArray(data)) {
          const parts = name.split(',').map((part) => part.trim().replace(
            /^[a-z][\w-]*/i, (tag) => '[data-tag="' + cssEscape(tag) + '"]',
          )).filter(Boolean);
          selectors.push([parts, data, scope]);
        }
      }
    }
  }

  function collectRules(data, scope) {
    if (Array.isArray(data) && !isKeyframes(data[0]) && !isMedia(data[0]) && !data[0]?.condition) {
      for (const rule of data) collectRule(rule, scope);
    } else {
      collectRule(data, scope);
    }
  }

  // Dimension queries need the simulated hardware size, which can differ from the design canvas.
  collectRules(rules, scopeSel ?? '');
  const names = new Map();
  if (options.keyframesPrefix) {
    for (const name of definitions.keys()) names.set(name, cssEscape(options.keyframesPrefix + name));
  }
  const css = [];
  for (const [parts, properties, scope] of selectors) {
    const selector = parts.map((part) => scope ? scope + ' ' + part : part).join(', ');
    if (selector) css.push(selector + ' { ' + declarations(properties, names) + ' }');
  }
  for (const [name, frames] of definitions) css.push(renderKeyframes(name, frames, names));
  return css.filter(Boolean).join('\n');
}

export function createElementAnimate(el) {
  return (keyframes, options) => {
    const noop = () => {};
    if (typeof el?.animate !== 'function') {
      return { play: noop, pause: noop, finish: noop, cancel: noop, reverse: noop, onfinish: null, oncancel: null };
    }
    const frames = Array.isArray(keyframes) ? keyframes.map(({ time, ...frame }) => {
      for (const [name, value] of Object.entries(frame)) {
        if (name !== 'offset' && name !== 'easing' && name !== 'composite') {
          frame[name] = cssValue(kebab(name), value, new Map());
        }
      }
      if (time != null && frame.offset == null) frame.offset = Number(time) / 100;
      return frame;
    }) : keyframes;
    const timing = options && typeof options === 'object' ? { ...options } : options;
    if (timing?.iterations === 'infinite') timing.iterations = Infinity;
    return el.animate(frames, timing);
  };
}
