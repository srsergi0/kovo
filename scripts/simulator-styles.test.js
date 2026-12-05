const assert = require('node:assert/strict');
const test = require('node:test');
const styles = import('../simulator/public/styles.js');
const devices = import('../simulator/public/devices.js');

test('styles render scoped class, id, tag, compound and comma selectors', async () => {
  const { styleToCss } = await styles;
  const css = styleToCss([
    [[[0, 'panel']], { lines: 2, backgroundImage: "url('/resources/bg.png')" }],
    [[[1, 'main'], [2, 'text'], [0, 'heading']], { fontWeight: 600, lineHeight: 1.5, opacity: 0.6 }],
    [[[[2, 'text']], [[0, 'notice'], [1, 'note']]], { flex: 1, flexGrow: 1, flexShrink: 0, zIndex: 2, marginTop: 6 }],
  ], '#screen');
  assert.equal(css, [
    '#screen .panel { -webkit-line-clamp: 2; display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; background-image: url("/app/resources/bg.png") }',
    '#screen #main[data-tag="text"].heading { font-weight: 600; line-height: 1.5; opacity: 0.6 }',
    '#screen [data-tag="text"], #screen .notice#note { flex: 1; flex-grow: 1; flex-shrink: 0; z-index: 2; margin-top: 6px }',
  ].join('\n'));
});

test('source resolution and CSS identifier helpers work without browser globals', async () => {
  const { resolveSrc, kebab, cssEscape } = await styles;
  for (const url of ['https://example.com/a', 'http://example.com/a', 'data:image/png;base64,a', 'blob:local']) {
    assert.equal(resolveSrc(url), url);
  }
  assert.equal(resolveSrc('/resources/a'), '/app/resources/a');
  assert.equal(resolveSrc(null), null);
  assert.equal(kebab('backgroundImage'), 'background-image');
  assert.equal(kebab('msTransform'), '-ms-transform');
  assert.equal(cssEscape(''), '');
  assert.equal(cssEscape('1.a'), '\\31 \\2e a');
});

test('AIoT Toolkit 2.0.5 keyframes render and scope animation names', async () => {
  const { styleToCss } = await styles;
  const rules = [
    [[[0, 'pulse']], {
      animationName: 'pulse, external', animationDuration: '250ms', animationDelay: '25ms',
      animationIterationCount: 2, animationTimingFunction: 'ease', width: '40px', lineHeight: '20px',
    }],
    [[[3, 'pulse']], {
      keyframes: '[{"time":0,"opacity":0,"transform":{"translateX":"0px"}},{"time":50,"opacity":0.5},{"time":100,"opacity":1,"transform":{"translateX":"10px"}}]',
    }],
  ];
  const body = ' { 0% { opacity: 0; transform: translateX(0px) } 50% { opacity: 0.5 } 100% { opacity: 1; transform: translateX(10px) } }';
  const declarations = '; animation-duration: 250ms; animation-delay: 25ms; animation-iteration-count: 2; animation-timing-function: ease; width: 40px; line-height: 20px }';
  assert.equal(styleToCss(rules, '#screen'), '#screen .pulse { animation-name: pulse, external' + declarations + '\n@keyframes pulse' + body);
  assert.equal(styleToCss(rules, '.component', { keyframesPrefix: 'card-' }), '.component .pulse { animation-name: card-pulse, external' + declarations + '\n@keyframes card-pulse' + body);
});

test('keyframes accept object and array forms', async () => {
  const { styleToCss } = await styles;
  assert.equal(styleToCss([
    ['@KEYFRAMES', { rise: [{ time: 0, top: 10 }, [100, { top: 0 }]] }],
    { '@keyframes': [['fade', { from: { opacity: 0 }, '50%, to': { opacity: 1 } }]] },
  ]), '@keyframes rise { 0% { top: 10px } 100% { top: 0px } }\n@keyframes fade { from { opacity: 0 } 50%, to { opacity: 1 } }');
});

test('element animation converts Vela frames and preserves native controls and callbacks', async () => {
  const { createElementAnimate } = await styles;
  const calls = [];
  const native = { onfinish: null, oncancel: null };
  for (const method of ['play', 'pause', 'finish', 'cancel', 'reverse']) {
    native[method] = () => calls.push(method);
  }
  const el = {
    animate(frames, options) {
      assert.equal(this, el);
      assert.deepEqual(frames, [
        { transform: 'translateX(0px)', opacity: 0, offset: 0 },
        { transform: 'translateX(10px)', opacity: 1, offset: 1 },
      ]);
      assert.deepEqual(options, { duration: 300, iterations: Infinity });
      return native;
    },
  };
  const animation = createElementAnimate(el)([
    { time: 0, transform: { translateX: '0px' }, opacity: 0 },
    { time: 100, transform: { translateX: '10px' }, opacity: 1 },
  ], { duration: 300, iterations: 'infinite' });
  animation.onfinish = () => calls.push('onfinish');
  animation.oncancel = () => calls.push('oncancel');
  for (const method of ['play', 'pause', 'finish', 'cancel', 'reverse', 'onfinish', 'oncancel']) animation[method]();
  assert.deepEqual(calls, ['play', 'pause', 'finish', 'cancel', 'reverse', 'onfinish', 'oncancel']);
});

test('element animation exposes harmless controls without native animation support', async () => {
  const { createElementAnimate } = await styles;
  const animation = createElementAnimate({})([], 200);
  assert.equal(animation.onfinish, null);
  assert.equal(animation.oncancel, null);
  animation.onfinish = () => assert.fail('fallback should not fire an animation event');
  for (const method of ['play', 'pause', 'finish', 'cancel', 'reverse']) assert.doesNotThrow(() => animation[method]());
});

test('device profiles have unique IDs, valid dimensions, shapes and hardware', async () => {
  const { PROFILES, getProfile } = await devices;
  const expected = [
    ['round-466', 466, 466, 'circle', 'watch', true],
    ['round-480', 480, 480, 'circle', 'watch', true],
    ['rect-432x514', 432, 514, 'rect', 'watch', true],
    ['rect-390x450', 390, 450, 'rect', 'watch', true],
    ['rect-336x480', 336, 480, 'rect', 'band', false],
    ['band-212x520', 212, 520, 'pill', 'band', false],
    ['band-192x490', 192, 490, 'pill', 'band', false],
  ];
  assert.equal(new Set(PROFILES.map(({ id }) => id)).size, PROFILES.length);
  assert.deepEqual(PROFILES.map(({ id, width, height, shape, type, crown }) => [id, width, height, shape, type, crown]), expected);
  for (const profile of PROFILES) assert.equal(getProfile(profile.id), profile);
  assert.equal(getProfile('unknown'), PROFILES[0]);
});
