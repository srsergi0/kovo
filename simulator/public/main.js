import { startApp } from './runtime.js';
import { PROFILES, getProfile } from './devices.js';

const logEl = document.getElementById('log');
window.simLog = (level, ...args) => {
  const line = document.createElement('div');
  line.className = level;
  line.textContent = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  logEl.append(line);
  logEl.scrollTop = logEl.scrollHeight;
  (console[level] || console.log)('[sim]', ...args);
};
// App console.log goes to the panel too.
for (const level of ['log', 'info', 'warn', 'error']) {
  const orig = console[level].bind(console);
  console[level] = (...a) => {
    orig(...a);
    if (a[0] === '[sim]') return;
    const line = document.createElement('div');
    line.className = level === 'error' ? 'error' : level === 'warn' ? 'warn' : '';
    line.textContent = a.map((x) => (typeof x === 'string' ? x : safeJson(x))).join(' ');
    logEl.append(line);
    logEl.scrollTop = logEl.scrollHeight;
  };
}
function safeJson(x) {
  try {
    return JSON.stringify(x);
  } catch (e) {
    return String(x);
  }
}

const select = document.getElementById('profile');
PROFILES.forEach((p) => select.append(new Option(p.name, p.id)));
const params = new URLSearchParams(location.search);
let saved = null;
try {
  saved = localStorage.getItem('kovo-sim:profile');
} catch (e) { /* storage blocked */ }
select.value = getProfile(params.get('device') || saved).id;

const device = document.getElementById('device');
const viewport = document.getElementById('viewport');
const screen = document.getElementById('vela-screen');
const errorEl = document.getElementById('error');
const statusEl = document.getElementById('build-status');
const crownControls = document.getElementById('crown-controls');
let current = null;
let bootQueue = Promise.resolve();
let statusRevision = 0;

function setStatus(state, label) {
  statusEl.dataset.state = state;
  statusEl.textContent = label;
}

function showError(message) {
  errorEl.textContent = message;
  errorEl.style.display = 'block';
  setStatus('error', 'Error');
}

function layout(profile, design) {
  const h = Math.round((design * profile.height) / profile.width);
  screen.style.width = `${design}px`;
  screen.style.height = `${h}px`;
  const stage = document.getElementById('stage').getBoundingClientRect();
  const fit = Math.min(1, (stage.width - 80) / profile.width, (stage.height - 80) / profile.height);
  const px = profile.width * fit;
  viewport.style.width = `${px}px`;
  viewport.style.height = `${profile.height * fit}px`;
  window.simScale = px / design;
  screen.style.transform = `scale(${window.simScale})`;
  screen.dataset.shape = profile.shape;
  device.className = profile.shape;
}

function boot() {
  const profile = getProfile(select.value);
  crownControls.hidden = !profile.crown;
  const revision = ++statusRevision;
  setStatus('loading', 'Loading…');
  bootQueue = bootQueue.then(async () => {
    try {
      const previous = current;
      current = null;
      previous?.sim.destroyAll();
      screen.replaceChildren();
      layout(profile, profile.width);
      current = await startApp({ screen, styleEl: document.getElementById('page-style'), device: profile });
      layout(profile, current.design);
      const display = current.sim.manifest.display || {};
      viewport.style.background = display.backgroundColor || '#000';
      screen.style.color = display.textColor || '';
      if (revision === statusRevision) {
        errorEl.style.display = 'none';
        setStatus('ready', 'Ready');
      }
    } catch (e) {
      if (revision === statusRevision) showError(`${e.message}\n\n${e.stack || ''}`);
      window.simLog('error', e.message);
    }
  });
  return bootQueue;
}

function activePage() {
  return [...screen.querySelectorAll('.vela-page')].filter((page) => page.style.display !== 'none').at(-1);
}

function rotateCrown(delta, target) {
  if (!delta || !getProfile(select.value).crown) return;
  if (current?.sim?.dispatchCrown?.(delta)) return;
  const page = activePage();
  const scrollables = page ? [...page.querySelectorAll('.vela-scroll, .vela-list')] : [];
  const canScroll = (el) => el.clientHeight > 0 && el.scrollHeight > el.clientHeight;
  const nearest = target?.closest?.('.vela-scroll, .vela-list');
  const scrollable = nearest && page?.contains(nearest) && canScroll(nearest) ? nearest : scrollables.find(canScroll);
  scrollable?.scrollBy({ top: delta * 48 });
  (page || screen).dispatchEvent(new CustomEvent('sim:crown', { bubbles: true, detail: { delta } }));
}

function triggerBack() {
  const sim = current?.sim;
  return sim?.triggerBack ? sim.triggerBack() : sim?.router?.back();
}

function edgeStart(point) {
  const offset = point.clientX - viewport.getBoundingClientRect().left;
  return offset >= 0 && offset <= 24 ? point : null;
}

function isBackSwipe(start, end) {
  if (!start || !end) return false;
  const dx = end.clientX - start.clientX;
  return dx > 40 && dx > Math.abs(end.clientY - start.clientY);
}

window.addEventListener('sim:page', (e) => {
  document.getElementById('route').textContent = `${e.detail.route}  (stack ${e.detail.depth})`;
});
window.addEventListener('error', (e) => window.simLog('error', e.message));
window.addEventListener('unhandledrejection', (e) => window.simLog('error', String(e.reason && e.reason.message || e.reason)));
select.addEventListener('change', () => {
  try {
    localStorage.setItem('kovo-sim:profile', select.value);
  } catch (e) { /* storage blocked */ }
  boot();
});
document.getElementById('reload').addEventListener('click', boot);
document.getElementById('back').addEventListener('click', triggerBack);
document.getElementById('crown-up').addEventListener('click', () => rotateCrown(-1));
document.getElementById('crown-down').addEventListener('click', () => rotateCrown(1));
device.addEventListener('wheel', (e) => {
  if (!e.deltaY || !getProfile(select.value).crown || errorEl.style.display === 'block') return;
  e.preventDefault();
  rotateCrown(Math.sign(e.deltaY), e.target);
}, { passive: false });
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
  if (e.target.closest?.('input, textarea, select') || e.target.isContentEditable) return;
  triggerBack();
});
let pointerStart;
viewport.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' && e.button === 0) pointerStart = edgeStart(e);
});
window.addEventListener('pointerup', (e) => {
  if (pointerStart?.pointerId !== e.pointerId) return;
  if (isBackSwipe(pointerStart, e)) triggerBack();
  pointerStart = null;
});
window.addEventListener('pointercancel', (e) => {
  if (pointerStart?.pointerId === e.pointerId) pointerStart = null;
});
let touchStart;
viewport.addEventListener('touchstart', (e) => {
  touchStart = e.touches.length === 1 ? edgeStart(e.touches[0]) : null;
}, { passive: true });
viewport.addEventListener('touchmove', (e) => {
  if (isBackSwipe(touchStart, e.touches[0]) && e.cancelable) e.preventDefault();
}, { passive: false });
viewport.addEventListener('touchend', (e) => {
  if (isBackSwipe(touchStart, e.changedTouches[0])) {
    if (e.cancelable) e.preventDefault();
    triggerBack();
  }
  touchStart = null;
});
viewport.addEventListener('touchcancel', () => { touchStart = null; });
window.addEventListener('resize', () => {
  if (current) layout(current.sim.device, current.design);
});
document.getElementById('phone').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('phone-msg');
  if (window.simPhoneSend) window.simPhoneSend(input.value);
  else window.simLog('warn', 'the app has not called interconnect.instance()');
  input.value = '';
});

// Live reload when the toolkit rewrites build/ (off with ?static=1, e.g. headless screenshots).
if (!params.has('static')) try {
  const es = new EventSource('/__events');
  es.onmessage = (e) => {
    let event;
    try {
      event = e.data === 'reload' ? { type: 'reload' } : JSON.parse(e.data);
    } catch { return; }
    if (event?.type === 'reload') {
      window.simLog('log', '↻ build changed, reloading');
      boot();
    } else if (event?.type === 'building') {
      statusRevision++;
      setStatus('building', 'Building…');
    } else if (event?.type === 'error') {
      statusRevision++;
      showError(event.message ?? 'Build failed');
    }
  };
} catch (e) { /* no SSE */ }

// Scripted interactions for automated checks: ?run=click:.btn-step;wait:300;back
async function runScript(script) {
  for (const step of script.split(';').filter(Boolean)) {
    const [cmd, ...rest] = step.split(':');
    const arg = rest.join(':');
    if (cmd === 'wait') await new Promise((r) => setTimeout(r, Number(arg) || 100));
    else if (cmd === 'back') await triggerBack();
    else if (cmd === 'crown') rotateCrown(Math.sign(Number(arg)));
    else if (cmd === 'key') {
      const target = document.activeElement || window;
      for (const type of ['keydown', 'keyup']) {
        target.dispatchEvent(new KeyboardEvent(type, { key: arg, bubbles: true, cancelable: true }));
      }
    } else if (cmd === 'click' || cmd === 'input') {
      // Only split on an equals sign outside an attribute selector.
      const input = cmd === 'input' && arg.match(/^((?:\[[^\]]*\]|[^=\[])+)=(.*)$/s);
      const selector = input ? input[1] : arg;
      const el = activePage()?.querySelector(selector);
      if (!el) window.simLog('warn', `run: no element ${selector}`);
      else if (cmd === 'click') el.click();
      else if (input && 'value' in el) {
        el.value = input[2];
        for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
      }
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  window.simLog('log', 'run: done');
}

boot().then(() => params.get('run') && runScript(params.get('run')));
