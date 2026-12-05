const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  DEFAULT_MAX_ASSET_BYTES,
  extractSystemImports,
  validateApiLevels,
  checkAssetSizes,
  formatCodeFrame,
} = require('./diagnostics.js');

test('system imports come from AST declarations with one-based locations', () => {
  const source = [
    "import a from '@system.app';",
    "// import b from '@system.battery';",
    'const fake = "import h from \'@system.health\'";',
    "  import '@system.router';",
    "import './helpers';",
  ].join('\n');
  assert.deepEqual(extractSystemImports(source), [
    { module: '@system.app', line: 1, column: 15 },
    { module: '@system.router', line: 4, column: 10 },
  ]);
});

test('level-one imports work with the demo manifest defaults', () => {
  assert.deepEqual(validateApiLevels({
    imports: ['@system.app', '@system.router', '@system.vibrator', '@system.fetch', '@system.unknown'],
    manifest: { minPlatformVersion: 1000 },
  }), []);
});

test('API validation reports a low platform version with the import location', () => {
  const [warning, ...rest] = validateApiLevels({
    source: "import a from '@system.app';",
    manifest: { minPlatformVersion: 999 },
  });
  assert.deepEqual(rest, []);
  assert.deepEqual(warning, {
    code: 'MIN_PLATFORM_VERSION',
    severity: 'warning',
    module: '@system.app',
    requiredPlatformVersion: 1000,
    requiredApiLevel: 1,
    line: 1,
    column: 15,
    message: '@system.app requires minPlatformVersion 1000 (manifest sets 999).',
  });
});

test('API validation reports a low explicit API level', () => {
  const [warning, ...rest] = validateApiLevels({
    imports: ['@system.health'],
    manifest: { minAPILevel: 1 },
  });
  assert.deepEqual(rest, []);
  assert.equal(warning.requiredApiLevel, 3);
  assert.match(warning.message, /requires minAPILevel 3 \(manifest sets 1\)/);
});

test('API validation suggests the manifest setting for missing higher API levels', () => {
  const imports = ['@system.interconnect'];
  const [warning, ...rest] = validateApiLevels({ imports, manifest: {} });
  assert.deepEqual(rest, []);
  assert.equal(warning.requiredApiLevel, 2);
  assert.match(warning.message, /"minAPILevel": 2 in src-tsx\/manifest.json/);
  assert.deepEqual(validateApiLevels({ imports, manifest: { minAPILevel: 2 } }), []);
});

test('asset size check uses a strict threshold and reports nested paths and sizes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kovo-resources-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const media = path.join(dir, 'media');
  fs.mkdirSync(media);
  assert.deepEqual(checkAssetSizes(path.join(dir, 'missing')), []);
  fs.writeFileSync(path.join(dir, 'exact.bin'), Buffer.alloc(DEFAULT_MAX_ASSET_BYTES));
  assert.deepEqual(checkAssetSizes(dir), []);
  const sizeBytes = 201.5 * 1024;
  fs.writeFileSync(path.join(media, 'large.png'), Buffer.alloc(sizeBytes));
  const [warning, ...rest] = checkAssetSizes(dir);
  assert.deepEqual(rest, []);
  assert.equal(warning.code, 'ASSET_SIZE_LIMIT');
  assert.equal(warning.severity, 'warning');
  assert.equal(warning.file, path.join('media', 'large.png'));
  assert.equal(warning.sizeBytes, sizeBytes);
  assert.equal(warning.maxBytes, DEFAULT_MAX_ASSET_BYTES);
  assert.ok(warning.message.includes(warning.file));
  assert.match(warning.message, /201\.50 KB/);
  assert.match(warning.message, /kovo profile/);
  assert.deepEqual(checkAssetSizes(dir, { maxBytes: sizeBytes }), []);
  assert.equal(checkAssetSizes(dir, { maxBytes: sizeBytes - 1 })[0].maxBytes, sizeBytes - 1);
});

test('code frames point to the column and handle unavailable source locations', () => {
  const source = 'first\n  second\nthird';
  assert.equal(formatCodeFrame(source, { line: 2, column: 3 }, 'page.tsx', 'warning'),
    'page.tsx:2:3: warning\n  second\n  ^');
  assert.equal(formatCodeFrame(source, null, 'page.tsx', 'warning'), 'page.tsx: warning');
  assert.equal(formatCodeFrame(source, { line: 8, column: 3 }, 'page.tsx', 'warning'),
    'page.tsx:8:3: warning');
});
