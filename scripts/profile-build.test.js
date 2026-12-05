const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { readImageMetadata, inspectRpkArchive, analyzeProject, formatReport, formatCompactSummary } = require('./profile-build');

const KB = 1024;
const MB = KB * KB;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kovo-profile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    write(name, contents) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, contents);
      return file;
    },
  };
}

function png(width, height, colorType = 6, size = 33) {
  const buffer = Buffer.alloc(size);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(buffer);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  buffer[24] = 8;
  buffer[25] = colorType;
  return buffer;
}

function webp(type, chunk) {
  const buffer = Buffer.alloc(20 + chunk.length + chunk.length % 2);
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WEBP' + type, 8);
  buffer.writeUInt32LE(chunk.length, 16);
  chunk.copy(buffer, 20);
  return buffer;
}

function zip() {
  // One stored entry named a.txt containing the byte "a" (CRC32 0xe8b7be43).
  const name = Buffer.from('a.txt');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(0xe8b7be43, 14);
  local.writeUInt32LE(1, 18);
  local.writeUInt32LE(1, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(20, 4);
  local.copy(central, 6, 4, 30);
  const comment = Buffer.from('kovo');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + 1, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([local, name, Buffer.from('a'), central, name, end, comment]);
}

function cli(root, ...args) {
  const result = spawnSync(process.execPath, [require.resolve('./profile-build'), ...args], { cwd: root, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  return result;
}

test('reads PNG IHDR dimensions, color type, bit depth and decoded size', t => {
  const { write } = fixture(t);
  const rgba = readImageMetadata(write('rgba.png', png(512, 512)));
  assert.deepEqual(rgba, {
    width: 512, height: 512, bitDepth: 8, colorType: 6, isIndexedPng8: false,
    decodedRgbaBytes: 512 * 512 * 4, format: 'png', fileBytes: 33,
  });
  const indexed = readImageMetadata(write('indexed.png', png(120, 120, 3)));
  assert.equal(indexed.isIndexedPng8, true);
  assert.equal(indexed.width, 120);
  assert.equal(indexed.height, 120);
});

test('reads JPEG SOF0, SOF1 and SOF2 after a metadata segment', t => {
  const { write } = fixture(t);
  for (const marker of [0xc0, 0xc1, 0xc2]) {
    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0, 4, 0xff, 0xc0,
      0xff, marker, 0, 11, 8, 0, 240, 1, 64, 1, 1, 0x11, 0, 0xff, 0xd9,
    ]);
    const { width, height, format } = readImageMetadata(write('sample.jpeg', jpeg));
    assert.deepEqual({ width, height, format }, { width: 320, height: 240, format: 'jpeg' });
  }
});

test('reads extended, lossy and lossless WebP dimensions', t => {
  const { write } = fixture(t);
  const extended = Buffer.alloc(10);
  extended.writeUIntLE(465, 4, 3);
  extended.writeUIntLE(465, 7, 3);
  const lossy = Buffer.from([0, 0, 0, 0x9d, 1, 0x2a, 0xd2, 1, 0xd2, 1]);
  const lossless = Buffer.alloc(5);
  lossless[0] = 0x2f;
  lossless.writeUInt32LE(465 | (465 << 14), 1);
  for (const [type, chunk] of [['VP8X', extended], ['VP8 ', lossy], ['VP8L', lossless]]) {
    const { width, height, format } = readImageMetadata(write('sample.webp', webp(type, chunk)));
    assert.deepEqual({ width, height, format }, { width: 466, height: 466, format: 'webp' });
  }
});

test('handles empty, truncated, corrupt and missing image data', t => {
  const { write, root } = fixture(t);
  const badPng = png(512, 512);
  badPng[0] = 0;
  const samples = [
    write('empty.png', Buffer.alloc(0)),
    write('invalid.png', badPng),
    write('truncated.jpg', Buffer.from('ffd8ffc00012', 'hex')),
    write('truncated.webp', webp('VP8X', Buffer.alloc(10)).subarray(0, 25)),
    path.join(root, 'missing.bin'),
  ];
  for (const file of samples) {
    const metadata = readImageMetadata(file);
    assert.equal(metadata.width, null);
    assert.equal(metadata.height, null);
    assert.equal(metadata.decodedRgbaBytes, 0);
  }
});

test('reads ZIP central directory including an EOCD comment and handles invalid archives', t => {
  const { write, root } = fixture(t);
  const buffer = zip();
  assert.deepEqual(inspectRpkArchive(write('app.rpk', buffer)), {
    fileBytes: buffer.length, entryCount: 1, totalUncompressedBytes: 1,
    entries: [{ name: 'a.txt', compressedBytes: 1, uncompressedBytes: 1 }],
  });
  const invalid = inspectRpkArchive(write('invalid.rpk', buffer.subarray(0, -1)));
  assert.equal(invalid.fileBytes, buffer.length - 1);
  assert.deepEqual(invalid.entries, []);
  assert.equal(inspectRpkArchive(path.join(root, 'missing.rpk')).fileBytes, 0);
});

test('profiles manifest, matching RPK, assets, JS and precise memory estimates', t => {
  const { write, root } = fixture(t);
  write('src-tsx/manifest.json', JSON.stringify({ package: 'test.kovo', name: 'Test Kovo', versionName: '1.0.0' }));
  write('dist/other.release.2.rpk', zip());
  write('dist/test.kovo.release.1.0.0.rpk', zip());
  write('dist/test.kovo.debug.1.0.0.rpk', zip());
  write('build/app.js', Buffer.alloc(100));
  const page = 'aiot.__cc__(); aiot.__cc__();';
  write('build/pages/example/example.js', page);
  write('build/utils.js', Buffer.alloc(200));
  write('build/assets/image.png', png(120, 120, 3));
  const report = analyzeProject(root, { release: true });
  assert.equal(report.status, 'ok');
  assert.equal(report.appName, 'Test Kovo');
  assert.equal(report.rpk.filename, 'test.kovo.release.1.0.0.rpk');
  assert.equal(analyzeProject(root, { release: false }).rpk.filename, 'test.kovo.debug.1.0.0.rpk');
  assert.equal(analyzeProject(root, { rpk: 'dist/other.release.2.rpk' }).rpk.filename, 'other.release.2.rpk');
  assert.equal(report.rpk.entryCount, 1);
  assert.equal(report.jsBundles.length, 3);
  assert.equal(report.pages.length, 1);
  assert.equal(report.memory.runtimeBaseBytes, 1.5 * MB);
  assert.equal(report.memory.jsHeapBytes, (100 + page.length) * 4);
  assert.equal(report.memory.viewModelBytes, 3 * 64 * KB);
  assert.equal(report.memory.imageTextureBytes, 120 * 120 * 4);
  assert.equal(report.memory.largestImageRgbaBytes, 120 * 120 * 4);
  assert.equal(report.memory.estimatedBytes, 1.5 * MB + (100 + page.length) * 4 + 3 * 64 * KB + 120 * 120 * 4);
  const formatted = formatReport(report, { color: false });
  for (const label of ['Test Kovo', 'QuickJS', 'ViewModels', 'PNG-8', '120×120', 'RGBA RAM', 'example.js', '8.0 MB']) {
    assert.ok(formatted.includes(label), label);
  }
  assert.doesNotMatch(formatted, /\x1b/);
  assert.match(formatCompactSummary(report), /RPK.*\nQuickJS.*8\.0 MB.*\nProfile OK/);
});

test('diagnoses asset size, dimensions, PNG indexing and large JS', t => {
  const { write, root } = fixture(t);
  write('build/large.png', png(500, 500, 6, 201 * KB));
  write('build/huge.png', png(100, 100, 3, 401 * KB));
  write('build/pages/large.js', Buffer.alloc(128 * KB + 1));
  const report = analyzeProject(root);
  assert.equal(report.status, 'fail');
  assert.deepEqual(report.images.map(image => image.path), ['large.png', 'huge.png']);
  assert.deepEqual(report.warnings.map(warning => warning.code).sort(), [
    'IMAGE_NON_PNG8', 'IMAGE_OVERSIZED_DIMENSIONS', 'IMAGE_SIZE_LIMIT', 'PAGE_JS_LARGE',
  ]);
  assert.equal(report.errors[0].code, 'IMAGE_SIZE_LIMIT');
  assert.match(report.warnings.find(warning => warning.code === 'IMAGE_NON_PNG8').suggestion, /--enable-image-png8/);
});

test('warns and fails on high QuickJS texture estimates', t => {
  const { write, root } = fixture(t);
  write('build/texture.png', png(1050, 1050));
  let report = analyzeProject(root);
  assert.equal(report.memory.status, 'warn');
  assert.equal(report.status, 'warn');
  assert.ok(report.warnings.some(item => item.code === 'MEMORY_BUDGET_WARN'));
  write('build/texture.png', png(1250, 1250));
  report = analyzeProject(root);
  assert.equal(report.memory.status, 'fail');
  assert.equal(report.status, 'fail');
  assert.ok(report.errors.some(item => item.code === 'MEMORY_BUDGET_FAIL'));
});

test('applies device bounds, default budgets and overrides', t => {
  const { write, root } = fixture(t);
  write('build/too-wide.png', png(213, 520));
  write('build/fits.png', png(212, 520));
  const report = analyzeProject(root, { device: 'band-212x520' });
  assert.equal(report.screenWidth, 212);
  assert.equal(report.screenHeight, 520);
  assert.equal(report.memory.budgetBytes, 6 * MB);
  assert.equal(report.maxRpkKB, 512);
  assert.deepEqual(report.warnings.map(item => item.file), ['too-wide.png']);
  assert.equal(analyzeProject(root, { device: 'band-212x520', maxMemoryMB: 10 }).memory.budgetBytes, 10 * MB);
});

test('finds the newest package and diagnoses RPK budget overruns', t => {
  const { write, root } = fixture(t);
  const old = write('dist/old.rpk', zip());
  const latest = write('dist/latest.rpk', zip());
  fs.utimesSync(old, 1, 1);
  fs.utimesSync(latest, 2, 2);
  const fileKB = zip().length / KB;
  const warn = analyzeProject(root, { maxRpkKB: fileKB / 0.8 });
  assert.equal(warn.rpk.path, latest);
  assert.equal(warn.rpk.status, 'warn');
  assert.equal(warn.warnings[0].code, 'RPK_SIZE_WARN');
  const fail = analyzeProject(root, { maxRpkKB: fileKB / 1.1 });
  assert.equal(fail.rpk.status, 'fail');
  assert.equal(fail.errors[0].code, 'RPK_SIZE_FAIL');
});

test('uses src images and warns when build artifacts are missing', t => {
  const { root, write } = fixture(t);
  write('src/assets/icon.png', png(20, 20));
  const report = analyzeProject(root);
  assert.equal(report.buildMissing, true);
  assert.equal(report.rpk, null);
  assert.equal(report.images[0].path, 'assets/icon.png');
  assert.equal(report.warnings[0].code, 'MISSING_BUILD_ARTIFACTS');
  assert.match(formatReport(report), /src\/ fallback/);
});

test('CLI prints JSON and reserves strict failures for failing reports', t => {
  const { write, root } = fixture(t);
  write('build/app.js', '');
  const healthy = cli(root, '--strict', '--json', '--device', 'band-212x520');
  assert.equal(healthy.status, 0);
  assert.deepEqual(JSON.parse(healthy.stdout), analyzeProject(root, { device: 'band-212x520' }));
  const warning = cli(root, '--strict', '--json', '--max-memory-mb', '2');
  assert.equal(warning.status, 0);
  assert.equal(JSON.parse(warning.stdout).status, 'warn');
  const failure = cli(root, '--strict', '--json', '--max-memory-mb', '1.5');
  assert.equal(failure.status, 1);
  assert.equal(JSON.parse(failure.stdout).status, 'fail');
  assert.equal(cli(root, '--max-memory-mb', '1.5', '--no-color').status, 0);
});
