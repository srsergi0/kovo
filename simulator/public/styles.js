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
  const entries = Array.isArray(rules) && !isKeyframes(rules[0]) ? rules : [rules];
  for (const rule of entries) {
    if (Array.isArray(rule)) {
      const [raw, properties] = rule;
      if (isKeyframes(raw)) collectKeyframes(properties, definitions);
      else if (Array.isArray(raw) && properties && typeof properties === 'object') {
        const parts = isPart(raw) ? [[raw]] : isPart(raw[0]) ? [raw] : raw;
        for (const selector of parts) {
          const keyframes = selector?.find?.((part) => isPart(part) && part[0] === 3);
          if (keyframes) definitions.set(keyframes[1], properties.keyframes);
        }
        selectors.push([parts, properties]);
      }
    } else if (rule && typeof rule === 'object') {
      for (const [name, data] of Object.entries(rule)) {
        if (isKeyframes(name)) collectKeyframes(data, definitions);
      }
    }
  }
  const names = new Map();
  if (options.keyframesPrefix) {
    for (const name of definitions.keys()) names.set(name, cssEscape(options.keyframesPrefix + name));
  }
  const css = [];
  for (const [parts, properties] of selectors) {
    const selector = parts.map(renderSelector).filter(Boolean).map((part) => scopeSel ? scopeSel + ' ' + part : part).join(', ');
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
