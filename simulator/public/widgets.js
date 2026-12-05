export const WIDGET_TAGS = new Set(['swiper', 'picker', 'slider', 'progress', 'marquee', 'qrcode', 'chart']);

const SVG_NS = 'http://www.w3.org/2000/svg';
const read = (value) => typeof value === 'function' ? value() : value;
const bindValue = (value, apply) => apply(read(value));
const bool = (value) => value === true || value === 'true' || value === 1 || value === '1';
const number = (value, fallback) => value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const array = (value) => Array.isArray(value) ? value : [];

function svgElement(doc, tag, attrs = {}) {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

export function createWidget(tag, opts, children, helpers = {}) {
  const { doc = globalThis.document, bind = bindValue, warn = () => {}, resolveSrc = (src) => src } = helpers;
  const applyStyle = helpers.applyStyle || ((el, value) => {
    if (typeof value === 'string') el.style.cssText = value;
    else Object.assign(el.style, value);
  });
  const bindEvent = helpers.bindEvent || on;
  const attrs = opts?.__opts__ || {};
  const events = attrs.events || {};
  const el = doc.createElement('div');
  const cleanups = [];
  el.className = 'vela-' + tag;
  el.dataset.tag = tag;

  const attr = (...names) => names.map((name) => attrs[name]).find((value) => value != null);
  function on(node, name, listener) {
    node.addEventListener(name, listener);
    cleanups.push(() => node.removeEventListener(name, listener));
  }
  const emit = (name, detail) => events[name]?.({
    type: name,
    target: { id: el.id, attr: el.dataset },
    timestamp: Date.now(),
    ...detail,
  });
  const part = (name, htmlTag = 'div', parent = el) => {
    const node = doc.createElement(htmlTag);
    node.className = 'vela-' + tag + '-' + name;
    parent.append(node);
    return node;
  };

  bind(attrs.classList, (value) => {
    const classes = Array.isArray(value) ? value : String(value || '').split(/\s+/);
    el.className = ['vela-' + tag, ...classes.filter(Boolean)].join(' ');
  });
  bind(() => [read(attrs.style), read(attrs.show)], ([style, show]) => {
    el.removeAttribute('style');
    applyStyle(el, style);
    if (show === false || show === 'false') el.style.display = 'none';
  });
  const elements = opts?.__vm__?.__elements;
  function unregister() {
    if (elements?.get(el.id) === el) elements.delete(el.id);
  }
  if ('id' in attrs) {
    bind(attrs.id, (id) => {
      unregister();
      el.id = id == null ? '' : String(id);
      if (el.id) elements?.set(el.id, el);
    });
    cleanups.push(unregister);
  }
  bind(attrs.disabled, (disabled) => {
    el.disabled = bool(disabled);
    el.setAttribute('aria-disabled', String(el.disabled));
  });
  if ('src' in attrs) bind(attrs.src, (src) => {
    if (src == null) el.removeAttribute('src');
    else el.setAttribute('src', resolveSrc(src));
  });

  const widget = { el, doc, children: children || [], attr, bind, on, emit, part, cleanups, warn };
  setup[tag](widget);
  for (const [name, fn] of Object.entries(events)) {
    if (name === 'change' && ['swiper', 'picker', 'slider'].includes(tag)) continue;
    if (tag === 'swiper' && ['swipestart', 'swipeend'].includes(name)) continue;
    const dispose = bindEvent(el, name, fn, tag);
    if (typeof dispose === 'function') cleanups.push(dispose);
  }
  if (cleanups.length) el.__widgetCleanup = () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
  return el;
}

function swiper({ el, doc, children, attr, bind, on, emit, part, cleanups }) {
  const track = part('track');
  const indicators = part('indicators');
  track.append(...children.filter(Boolean));
  let index = 0;
  let timer;
  let pointer;
  let requestedIndex = 0;
  let disposed = false;

  function renderDots() {
    while (indicators.children.length > track.children.length) indicators.lastElementChild.remove();
    while (indicators.children.length < track.children.length) {
      const dot = doc.createElement('i');
      dot.className = 'vela-swiper-dot';
      indicators.append(dot);
    }
    Array.from(indicators.children).forEach((dot, i) => dot.dataset.active = String(i === index));
  }

  let loop = true;
  let vertical = false;
  let showIndicators = true;
  function navigate(value, wrap = false, notify = true) {
    const count = track.children.length;
    const target = Math.trunc(number(value, index));
    const next = wrap && loop && count ? ((target % count) + count) % count : clamp(target, 0, Math.max(0, count - 1));
    const changed = next !== index;
    index = next;
    track.style.transform = (vertical ? 'translateY(' : 'translateX(') + (-100 * index) + '%)';
    indicators.hidden = !showIndicators || !count;
    renderDots();
    if (changed && notify) emit('change', { index });
  }

  bind(() => [read(attr('autoplay')), read(attr('interval')), read(attr('loop')), read(attr('vertical')),
    read(attr('indicator')), read(attr('disabled')), read(attr('duration'))],
  ([autoplay, interval, shouldLoop, isVertical, indicator, disabled, duration]) => {
    loop = shouldLoop == null || bool(shouldLoop);
    vertical = bool(isVertical);
    showIndicators = indicator == null || bool(indicator);
    el.dataset.vertical = String(vertical);
    track.style.transitionDuration = Math.max(0, number(duration, 250)) + 'ms';
    navigate(index, false, false);
    clearInterval(timer);
    if (!disposed && bool(autoplay) && !bool(disabled)) {
      timer = setInterval(() => go(index + 1, true), Math.max(1, number(interval, 3000)));
    }
  });
  let initialized = false;
  bind(attr('index'), (value) => {
    requestedIndex = number(value, 0);
    navigate(requestedIndex, false, initialized);
    initialized = true;
  });

  const Observer = doc.defaultView?.MutationObserver;
  if (Observer) {
    const observer = new Observer(() => navigate(requestedIndex, false, false));
    observer.observe(track, { childList: true });
    cleanups.push(() => observer.disconnect());
  }
  function go(value, wrap) {
    requestedIndex = value;
    navigate(value, wrap);
    requestedIndex = index;
  }
  on(el, 'pointerdown', (event) => {
    if (el.disabled || pointer || (event.button != null && event.button !== 0)) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    // Capturing on the original target preserves click delivery to slide content.
    event.target?.setPointerCapture?.(event.pointerId);
    emit('swipestart', { index });
  });
  on(el, 'pointerup', (event) => {
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer = null;
    const along = vertical ? dy : dx;
    const across = vertical ? dx : dy;
    if (!el.disabled && Math.abs(along) >= 25 && Math.abs(along) >= Math.abs(across)) go(index - Math.sign(along), true);
    emit('swipeend', { index });
  });
  on(el, 'pointercancel', (event) => {
    if (event.pointerId === pointer?.id) pointer = null;
  });
  el.__widgetApi = { swipeTo: (target) => go(target?.index ?? target, true) };
  cleanups.push(() => {
    disposed = true;
    clearInterval(timer);
  });
}

function picker({ doc, el, attr, bind, on, emit, part }) {
  const container = part('controls');
  let controls = [];
  let type;
  let ranges;
  function changed(event) {
    event.stopPropagation?.();
    if (el.disabled) return;
    if (type === 'time' || type === 'date') {
      const values = event.target.value.split(type === 'time' ? ':' : '-').map(Number);
      if (values.length < (type === 'time' ? 2 : 3)) return;
      const [first, second, third] = values;
      emit('change', type === 'time' ? { hour: first, minute: second } : { year: first, month: second, day: third });
      return;
    }
    const indices = controls.map((control) => control.selectedIndex);
    const values = indices.map((index, i) => ranges[i][index]);
    emit('change', type === 'multi-text'
      ? { newValue: values, newSelected: indices }
      : { newValue: values[0], newSelected: indices[0] });
  }
  on(container, 'change', changed);
  let disabled = false;
  bind(attr('disabled'), (value) => {
    disabled = bool(value);
    for (const control of controls) control.disabled = disabled;
  });
  bind(() => ['type', 'range', 'selected', 'value', 'start', 'end'].map((name) => read(attr(name))),
    ([mode, range, selected, value, start, end]) => {
      const nextType = ['multi-text', 'time', 'date'].includes(mode) ? mode : 'text';
      const nextRanges = nextType === 'multi-text' ? array(range).map(array) : [array(range)];
      const nativeInput = nextType === 'time' || nextType === 'date';
      const count = nativeInput ? 1 : nextRanges.length;
      if (type !== nextType || controls.length !== count) {
        type = nextType;
        el.dataset.type = type;
        container.textContent = '';
        controls = Array.from({ length: count }, (_, i) => {
          const control = part('control', nativeInput ? 'input' : 'select', container);
          if (nativeInput) control.type = type;
          control.setAttribute('aria-label', type === 'multi-text' ? 'Picker column ' + (i + 1) : type + ' picker');
          return control;
        });
      }
      ranges = nextRanges;
      controls.forEach((control, i) => {
        control.disabled = disabled;
        if (nativeInput) {
          control.min = start ?? '';
          control.max = end ?? '';
          control.value = value ?? '';
          return;
        }
        const choices = ranges[i];
        control.textContent = '';
        choices.forEach((choice, index) => {
          const option = doc.createElement('option');
          option.value = String(index);
          option.textContent = String(choice);
          control.append(option);
        });
        const preferred = type === 'multi-text' ? selected?.[i] : selected;
        const named = type === 'multi-text' ? value?.[i] : value;
        const lookup = choices.findIndex((choice) => String(choice) === String(named));
        control.selectedIndex = choices.length ? clamp(Math.trunc(number(preferred, lookup)), 0, choices.length - 1) : -1;
      });
    });
}

function slider({ attr, bind, on, emit, part }) {
  const input = part('control', 'input');
  input.type = 'range';
  input.setAttribute('aria-label', 'Slider');
  function fill() {
    const min = Number(input.min);
    const max = Number(input.max);
    input.style.setProperty('--slider-fill', (max > min ? clamp((Number(input.value) - min) / (max - min) * 100, 0, 100) : 0) + '%');
  }
  on(input, 'input', fill);
  on(input, 'change', (event) => {
    event.stopPropagation?.();
    fill();
    if (!input.disabled) emit('change', { progress: Number(input.value), isFromUser: true });
  });
  bind(attr('disabled'), (disabled) => input.disabled = bool(disabled));
  for (const [property, ...names] of [
    ['--slider-track-color', 'color'], ['--slider-fill-color', 'selectedColor', 'selected-color'],
    ['--slider-thumb-color', 'blockColor', 'block-color'],
  ]) bind(attr(...names), (color) => input.style.setProperty(property, color ?? ''));
  bind(() => ['min', 'max', 'step', 'value'].map((name) => read(attr(name))), ([min, max, step, value]) => {
    input.min = String(number(min, 0));
    input.max = String(Math.max(Number(input.min), number(max, 100)));
    input.step = String(number(step, 1) > 0 ? number(step, 1) : 1);
    input.value = String(clamp(number(value, Number(input.min)), Number(input.min), Number(input.max)));
    fill();
  });
}

export function describeArcPath(cx, cy, r, startDeg, sweepDeg) {
  const point = (degrees) => {
    const radians = degrees * Math.PI / 180;
    return [cx + r * Math.cos(radians), cy + r * Math.sin(radians)]
      .map((coordinate) => String(Number(coordinate.toFixed(8)))).join(' ');
  };
  const sweep = clamp(sweepDeg, -360, 360);
  const start = 'M ' + point(startDeg);
  if (!sweep || r <= 0) return start;
  const direction = sweep > 0 ? 1 : 0;
  const arc = (angle, length) => ' A ' + [r, r, 0, Math.abs(length) > 180 ? 1 : 0, direction, point(angle)].join(' ');
  if (Math.abs(sweep) === 360) return start + arc(startDeg + sweep / 2, sweep / 2) + arc(startDeg, sweep / 2);
  return start + arc(startDeg + sweep, sweep);
}

function progress({ el, doc, attr, bind, part }) {
  const track = part('track');
  const fill = part('fill', 'div', track);
  const svg = svgElement(doc, 'svg', { viewBox: '0 0 100 100', class: 'vela-progress-arc' });
  const layer = svgElement(doc, 'path', { fill: 'none' });
  const stroke = svgElement(doc, 'path', { fill: 'none' });
  svg.append(layer, stroke);
  el.append(svg);
  el.setAttribute('role', 'progressbar');
  const names = [['type'], ['percent', 'value'], ['startAngle', 'start-angle'], ['totalAngle', 'total-angle'],
    ['strokeWidth', 'stroke-width'], ['color'], ['layerColor', 'layer-color']];
  bind(() => names.map((aliases) => read(attr(...aliases))), ([type, percent, start, total, width, color, background]) => {
    const isArc = type === 'arc' || type === 'circular';
    el.dataset.type = isArc ? 'arc' : 'horizontal';
    const completion = clamp(number(percent, 0), 0, 100);
    el.setAttribute('aria-valuenow', completion);
    const thickness = clamp(number(width, 12), 0, 100);
    track.style.setProperty('--progress-track-color', background ?? '');
    fill.style.setProperty('--progress-fill-color', color ?? '');
    fill.style.width = completion + '%';
    svg.setAttribute('display', isArc ? 'inline' : 'none');
    if (!isArc) return;
    const angle = number(start, 240) - 90;
    const sweep = clamp(number(total, 240), -360, 360);
    const radius = 50 - thickness / 2;
    layer.setAttribute('d', describeArcPath(50, 50, radius, angle, sweep));
    stroke.setAttribute('d', describeArcPath(50, 50, radius, angle, sweep * completion / 100));
    layer.setAttribute('stroke', background ?? '#333');
    stroke.setAttribute('stroke', color ?? '#0d84ff');
    for (const path of [layer, stroke]) path.setAttribute('stroke-width', thickness);
  });
}

function marquee({ el, attr, bind, children, part }) {
  const content = part('content');
  const value = attr('value', 'text');
  if (value === undefined) content.append(...children.filter(Boolean));
  else bind(value, (text) => content.textContent = text ?? '');
  bind(() => ['scrollamount', 'loop', 'delay'].map((name) => read(attr(name))).concat(read(attr('textOffset', 'text-offset'))),
    ([amount, loop, delay, offset]) => {
      content.style.setProperty('--marquee-duration', 60 / Math.max(1, number(amount, 6)) + 's');
      const repeats = loop === false || loop === 'false' ? 1 : loop === true || loop === 'true' ? -1 : number(loop, -1);
      content.style.setProperty('--marquee-iterations', repeats < 0 ? 'infinite' : String(repeats));
      content.style.setProperty('--marquee-delay', Math.max(0, number(delay, 0)) + 'ms');
      content.style.setProperty('--marquee-offset', number(offset, 0) + 'px');
    });
  el.__widgetApi = {
    start() {
      if (content.style.animationPlayState === 'paused') content.style.animationPlayState = 'running';
      else {
        content.style.animationName = 'none';
        void content.offsetWidth;
        content.style.animationName = '';
      }
    },
    stop() {
      content.style.animationPlayState = 'paused';
    },
  };
}

// ISO/IEC 18004 block counts, parity length per block and alignment centers (level L).
const QR_VERSIONS = [
  [19, 1, 7, []], [34, 1, 10, [6, 18]], [55, 1, 15, [6, 22]],
  [80, 1, 20, [6, 26]], [108, 1, 26, [6, 30]], [136, 2, 18, [6, 34]],
  [156, 2, 20, [6, 22, 38]], [194, 2, 24, [6, 24, 42]],
  [232, 2, 30, [6, 26, 46]], [274, 4, 18, [6, 28, 50]],
];

function qrMultiply(a, b) {
  let product = 0;
  while (b) {
    if (b & 1) product ^= a;
    a = (a << 1) ^ (a & 0x80 ? 0x11d : 0);
    b >>>= 1;
  }
  return product;
}

function qrParity(data, length) {
  // Build the generator polynomial with roots alpha^0 through alpha^(length-1).
  let generator = [1];
  let root = 1;
  for (let i = 0; i < length; i++) {
    const next = [...generator, 0];
    generator.forEach((coefficient, j) => next[j + 1] ^= qrMultiply(coefficient, root));
    generator = next;
    root = qrMultiply(root, 2);
  }
  const dividend = data.concat(Array(length).fill(0));
  for (let i = 0; i < data.length; i++) {
    const coefficient = dividend[i];
    generator.forEach((value, j) => dividend[i + j] ^= qrMultiply(value, coefficient));
  }
  return dividend.slice(data.length);
}

function qrCodewords(bytes, version, capacity, blockCount, parityLength) {
  const bits = [];
  const append = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  if (bytes.some((byte) => byte >= 128)) {
    append(7, 4); // Extended Channel Interpretation
    append(26, 8); // UTF-8
  }
  append(4, 4);
  append(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((byte) => append(byte, 8));
  append(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    data.push(value);
  }
  for (let i = 0; data.length < capacity; i++) data.push(i % 2 ? 0x11 : 0xec);
  const blocks = [];
  const parity = [];
  let offset = 0;
  for (let i = 0; i < blockCount; i++) {
    const length = Math.floor(capacity / blockCount) + Number(i >= blockCount - capacity % blockCount);
    const block = data.slice(offset, offset + length);
    blocks.push(block);
    parity.push(qrParity(block, parityLength));
    offset += length;
  }
  const interleave = (rows) => {
    const result = [];
    for (let i = 0; i < rows.at(-1).length; i++) {
      for (const row of rows) if (i < row.length) result.push(row[i]);
    }
    return result;
  };
  return interleave(blocks).concat(interleave(parity));
}

function qrBch(value, polynomial, shift) {
  const highBit = 1 << shift;
  let remainder = value;
  for (let i = 0; i < shift; i++) remainder = (remainder << 1) ^ ((remainder << 1) & highBit ? polynomial : 0);
  return (value << shift) | remainder;
}

function qrFormat(matrix, mask) {
  const size = matrix.length;
  const format = qrBch(8 | mask, 0x537, 10) ^ 0x5412;
  const bit = (i) => Boolean((format >>> i) & 1);
  for (let i = 0; i < 6; i++) matrix[i][8] = bit(i);
  matrix[7][8] = bit(6);
  matrix[8][8] = bit(7);
  matrix[8][7] = bit(8);
  for (let i = 9; i < 15; i++) matrix[8][14 - i] = bit(i);
  for (let i = 0; i < 8; i++) matrix[8][size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) matrix[size - 15 + i][8] = bit(i);
  matrix[size - 8][8] = true;
}

function qrPatterns(size, version, alignments) {
  const matrix = Array.from({ length: size }, () => Array(size).fill(null));
  for (let i = 0; i < size; i++) matrix[6][i] = matrix[i][6] = i % 2 === 0;
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        if (cy + dy >= 0 && cy + dy < size && cx + dx >= 0 && cx + dx < size) {
          matrix[cy + dy][cx + dx] = distance !== 2 && distance !== 4;
        }
      }
    }
  }
  const last = alignments.at(-1);
  for (const y of alignments) {
    for (const x of alignments) {
      if ((x === 6 && (y === 6 || y === last)) || (x === last && y === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) matrix[y + dy][x + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
      }
    }
  }
  if (version >= 7) {
    const bits = qrBch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const x = size - 11 + i % 3;
      const y = Math.floor(i / 3);
      matrix[y][x] = matrix[x][y] = Boolean((bits >>> i) & 1);
    }
  }
  qrFormat(matrix, 0);
  return matrix;
}

const QR_MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => x * y % 2 + x * y % 3 === 0,
  (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
];

function qrPenalty(matrix) {
  const size = matrix.length;
  let penalty = 0;
  let dark = 0;
  function linePenalty(line) {
    let run = 1;
    for (let i = 1; i < line.length; i++) {
      run = line[i] === line[i - 1] ? run + 1 : 1;
      if (run >= 5) penalty += run === 5 ? 3 : 1;
    }
    const bits = '0000' + line.map(Number).join('') + '0000';
    for (let i = 0; i <= bits.length - 11; i++) {
      const pattern = bits.slice(i, i + 11);
      if (pattern === '00001011101' || pattern === '10111010000') penalty += 40;
    }
  }
  for (let y = 0; y < size; y++) {
    linePenalty(matrix[y]);
    linePenalty(matrix.map((row) => row[y]));
    for (let x = 0; x < size; x++) {
      const value = matrix[y][x];
      dark += Number(value);
      if (x && y && matrix[y - 1][x] === value && matrix[y][x - 1] === value && matrix[y - 1][x - 1] === value) penalty += 3;
    }
  }
  return penalty + 10 * Math.floor(Math.abs(dark * 20 / (size * size) - 10));
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  const eciBits = bytes.some((byte) => byte >= 128) ? 12 : 0;
  const version = QR_VERSIONS.findIndex(([capacity], i) => bytes.length * 8 + eciBits + (i < 9 ? 12 : 20) <= capacity * 8) + 1;
  if (!version) throw new RangeError('QR value exceeds version 10-L byte capacity');
  const [capacity, blockCount, parityLength, alignments] = QR_VERSIONS[version - 1];
  const size = 17 + version * 4;
  const base = qrPatterns(size, version, alignments);
  const words = qrCodewords(bytes, version, capacity, blockCount, parityLength);
  const dataModules = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const y = upward ? size - 1 - i : i;
      for (const x of [right, right - 1]) if (base[y][x] === null) dataModules.push([x, y]);
    }
    upward = !upward;
  }
  let best;
  let bestPenalty = Infinity;
  QR_MASKS.forEach((mask, i) => {
    const matrix = base.map((row) => row.slice());
    qrFormat(matrix, i);
    dataModules.forEach(([x, y], index) => {
      const bit = (words[index >>> 3] >>> (7 - index % 8)) & 1;
      matrix[y][x] = Boolean(bit ^ Number(mask(x, y)));
    });
    const penalty = qrPenalty(matrix);
    if (penalty < bestPenalty) {
      best = matrix;
      bestPenalty = penalty;
    }
  });
  return { size, modules: best };
}

function qrcode({ doc, el, attr, bind, warn }) {
  const svg = svgElement(doc, 'svg', { role: 'img', 'aria-label': 'QR code', 'shape-rendering': 'crispEdges' });
  const background = svgElement(doc, 'rect', { width: '100%', height: '100%' });
  const dark = svgElement(doc, 'path');
  svg.append(background, dark);
  el.append(svg);
  bind(attr('value'), (value) => {
    try {
      const { size, modules } = encodeQrMatrix(value ?? '');
      svg.setAttribute('viewBox', '0 0 ' + (size + 8) + ' ' + (size + 8));
      const runs = [];
      modules.forEach((row, y) => {
        for (let x = 0; x < size; x++) {
          if (!row[x]) continue;
          const start = x;
          while (row[x + 1]) x++;
          const length = x - start + 1;
          runs.push(['M', start + 4, y + 4, 'h', length, 'v1h', -length, 'z'].join(' '));
        }
      });
      dark.setAttribute('d', runs.join(' '));
    } catch (error) {
      dark.removeAttribute('d');
      warn(error.message);
    }
  });
  bind(attr('color', 'fgcolor'), (color) => dark.setAttribute('fill', color ?? '#000000'));
  bind(attr('backgroundColor', 'background-color', 'bgcolor'), (color) => background.setAttribute('fill', color ?? '#ffffff'));
  bind(attr('size'), (size) => {
    svg.style.width = size == null ? '' : number(size, 120) + 'px';
  });
}

export function computeChartGeometry(type, datasets, options, width, height) {
  const series = array(datasets).map((dataset) => ({
    ...dataset,
    data: array(dataset?.data).map((point) => number(point?.value ?? point?.y ?? point, null)),
  }));
  const yAxis = options?.yAxis || {};
  const xAxis = options?.xAxis || {};
  const padding = 8;
  const plot = { left: padding, top: padding, width: Math.max(0, width - 2 * padding), height: Math.max(0, height - 2 * padding) };
  let count = 1;
  let lowest = 0;
  let highest = 0;
  for (const { data } of series) {
    count = Math.max(count, data.length);
    for (const value of data) if (value != null) {
      lowest = Math.min(lowest, value);
      highest = Math.max(highest, value);
    }
  }
  count = Math.max(count, Math.trunc(number(xAxis.tick, count)));
  const min = number(yAxis.min, lowest);
  const upper = number(yAxis.max, highest);
  const max = upper > min ? upper : min + Math.max(1, Math.abs(min) * Number.EPSILON);
  const span = max - min;
  const y = (value) => plot.top + plot.height * (1 - clamp((value - min) / span, 0, 1));
  const baseline = y(0);
  const band = plot.width / count;
  const barWidth = band * 0.8 / Math.max(1, series.length);
  const ticks = clamp(Math.trunc(number(yAxis.tick, 4)), 1, 100);
  return {
    plot, min, max, baseline,
    grid: Array.from({ length: ticks + 1 }, (_, i) => plot.top + i * plot.height / ticks),
    series: series.map(({ data, ...style }, datasetIndex) => ({
      ...style,
      points: data.map((value, i) => {
        if (value == null) return null;
        const position = y(value);
        if (type === 'bar') {
          return { x: plot.left + i * band + band * 0.1 + datasetIndex * barWidth,
            y: Math.min(position, baseline), width: barWidth, height: Math.abs(position - baseline) };
        }
        return { x: plot.left + (count === 1 ? plot.width / 2 : i * plot.width / (count - 1)), y: position };
      }),
    })),
  };
}

function chart({ doc, el, attr, bind, part, cleanups, warn }) {
  const canvas = part('canvas', 'canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Chart');
  let ctx;
  try {
    ctx = canvas.getContext?.('2d');
  } catch {
    // A headless DOM may expose getContext without implementing it.
  }
  let redraw;
  bind(() => ['type', 'datasets', 'options'].map((name) => read(attr(name))), ([mode, datasets, options]) => {
    const type = mode === 'bar' ? 'bar' : 'line';
    el.dataset.type = type;
    if (!ctx?.clearRect) return;
    redraw = () => {
      const width = canvas.clientWidth || 240;
      const height = canvas.clientHeight || 120;
      const ratio = doc.defaultView?.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform?.(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const { plot, grid, series, baseline } = computeChartGeometry(type, datasets, options, width, height);
      if (options?.yAxis?.display !== false) {
        ctx.strokeStyle = options?.yAxis?.color || '#39404a';
        ctx.beginPath();
        for (const y of grid) {
          ctx.moveTo(plot.left, y);
          ctx.lineTo(plot.left + plot.width, y);
        }
        ctx.stroke();
      }
      if (options?.xAxis?.display !== false) {
        ctx.strokeStyle = options?.xAxis?.color || '#39404a';
        ctx.beginPath();
        ctx.moveTo(plot.left, baseline);
        ctx.lineTo(plot.left + plot.width, baseline);
        ctx.stroke();
      }
      for (const { points, strokeColor = '#38bdf8', fillColor, gradient } of series) {
        ctx.strokeStyle = strokeColor;
        ctx.fillStyle = fillColor || strokeColor;
        const colors = array(gradient?.colors ?? gradient);
        if (colors.length && ctx.createLinearGradient) {
          try {
            const paint = ctx.createLinearGradient(0, plot.top, 0, plot.top + plot.height);
            colors.forEach((color, i) => paint.addColorStop(i / Math.max(1, colors.length - 1), color));
            ctx.fillStyle = paint;
          } catch (error) {
            warn(error.message);
          }
        }
        if (type === 'bar') {
          for (const point of points) if (point) ctx.fillRect(point.x, point.y, point.width, point.height);
          continue;
        }
        let segment = [];
        function drawSegment() {
          if (!segment.length) return;
          ctx.beginPath();
          ctx.moveTo(segment[0].x, segment[0].y);
          for (const { x, y } of segment.slice(1)) ctx.lineTo(x, y);
          ctx.stroke();
          if (fillColor || colors.length) {
            ctx.lineTo(segment.at(-1).x, baseline);
            ctx.lineTo(segment[0].x, baseline);
            ctx.closePath();
            ctx.fill();
          }
          segment = [];
        }
        for (const point of points) {
          if (point) segment.push(point);
          else drawSegment();
        }
        drawSegment();
      }
    };
    redraw();
  });
  const Observer = doc.defaultView?.ResizeObserver;
  if (Observer && ctx?.clearRect) {
    const observer = new Observer(() => redraw?.());
    observer.observe(canvas);
    cleanups.push(() => observer.disconnect());
  }
}

const setup = { swiper, picker, slider, progress, marquee, qrcode, chart };
