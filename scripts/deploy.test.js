const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DEVICE_PROFILES, getDeviceProfile, listDeviceProfiles, formatDeviceTable, checkDeviceCompatibility } = require('./devices.js');
const {
  resolveRpkArtifact, encodeQrMatrix, renderQrTerminal, renderQrSvg, detectLanIp,
  startQrDeployServer, parseAdbDevices, deployViaAdb, loadAstroboxWatchConfig,
  deployViaAstrobox, runDeployCli,
} = require('./deploy.js');

const logger = { log() {}, warn() {} };
const packageName = 'com.example.demo';
const manifest = {
  package: packageName, name: 'Demo & Watch', versionName: '1.0.0', versionCode: 1,
  features: [{ name: 'system.fetch' }], config: { designWidth: 466 }, deviceTypeList: ['watch'],
};
const debugName = `${packageName}.debug.1.0.0.rpk`;
const releaseName = `${packageName}.release.1.0.0.rpk`;
const bytes = Buffer.from([0, 1, 2, 3, 255]);

function project(t, withDebug = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kovo-deploy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'src-tsx'));
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'src-tsx', 'manifest.json'), JSON.stringify(manifest));
  if (withDebug) fs.writeFileSync(path.join(root, 'dist', debugName), bytes);
  return root;
}

test('lists seven simulator profiles with deployment capabilities and budgets', () => {
  const profiles = listDeviceProfiles();
  assert.notStrictEqual(profiles, DEVICE_PROFILES);
  assert.deepEqual(profiles.map((p) => [
    p.id, p.width, p.height, p.shape, p.type, p.crown, p.fetchSupported, p.rpkBudgetKB, p.memoryBudgetMB, p.skin,
  ]), [
    ['round-466', 466, 466, 'circle', 'watch', true, true, 1024, 8, null],
    ['round-480', 480, 480, 'circle', 'watch', true, true, 1024, 8, null],
    ['rect-432x514', 432, 514, 'rect', 'watch', true, true, 1024, 8, 'redmi_watch'],
    ['rect-390x450', 390, 450, 'rect', 'watch', true, false, 1024, 8, 'redmi_watch'],
    ['rect-336x480', 336, 480, 'rect', 'band', false, false, 512, 6, null],
    ['band-212x520', 212, 520, 'pill', 'band', false, false, 512, 6, null],
    ['band-192x490', 192, 490, 'pill', 'band', false, false, 512, 6, null],
  ]);
  assert.equal(getDeviceProfile('ROUND-466'), profiles[0]);
  assert.equal(getDeviceProfile('bogus'), null);
  const [heading, ...rows] = formatDeviceTable(profiles).split('\n');
  assert.match(heading, /ID +Name +Size +Shape +Crown +Fetch +Budget/);
  assert.equal(rows.length, profiles.length);
  rows.forEach((row, index) => assert.ok(row.includes(profiles[index].name)));
});

test('checks fetch, device type and design width compatibility', () => {
  assert.deepEqual(checkDeviceCompatibility(manifest, getDeviceProfile('round-466')), { compatible: true, warnings: [] });
  const redmi = checkDeviceCompatibility(manifest, getDeviceProfile('rect-390x450'));
  assert.equal(redmi.compatible, false);
  assert.match(redmi.warnings.join(' '), /Redmi Watch 4 does not support @system.fetch/);
  const band = checkDeviceCompatibility(manifest, getDeviceProfile('band-212x520'));
  assert.equal(band.warnings.length, 3);
  for (const term of ['@system.fetch', 'deviceTypeList', 'designWidth']) {
    assert.ok(band.warnings.some((warning) => warning.includes(term)));
  }
  assert.deepEqual(checkDeviceCompatibility({ deviceTypeList: [] }, getDeviceProfile('band-212x520')), { compatible: true, warnings: [] });
});

test('encodes QR byte mode across versions 1 through 10 with finder patterns', () => {
  const capacities = [17, 32, 53, 78, 106, 134, 154, 192, 230, 271];
  capacities.forEach((capacity, index) => {
    const { size, modules } = encodeQrMatrix('a'.repeat(capacity));
    assert.equal(size, 21 + 4 * index);
    assert.equal(modules.length, size);
    assert.ok(modules.every((row) => row.length === size && row.every((cell) => typeof cell === 'boolean')));
    assert.deepEqual(modules[0].slice(0, 8), [true, true, true, true, true, true, true, false]);
  });
  assert.throws(() => encodeQrMatrix(''), /non-empty/);
  assert.throws(() => encodeQrMatrix('a'.repeat(272)), /capacity/);
});

test('matches reference byte-mode matrices for single and unequal Reed–Solomon blocks', () => {
  for (const [length, sha256] of [
    [1, '797db9afb1f55e98c6af4c157e38a256d3e463e0c81d856e428392541bdfbf64'],
    [231, 'c6190178a94609910367ee752cf573328e97b741043f9aa9f5112fac8536325d'],
  ]) {
    const { modules } = encodeQrMatrix('k'.repeat(length));
    assert.equal(createHash('sha256').update(modules.flat().map(Number).join('')).digest('hex'), sha256);
  }
});

test('renders compact terminal QR and crisp SVG with quiet zones', () => {
  const text = 'http://192.168.1.2:8090/';
  const { size } = encodeQrMatrix(text);
  const terminal = renderQrTerminal(text);
  const lines = terminal.replace(/\x1b\[[\d;]+m/g, '').split('\n');
  assert.equal(lines.length, Math.ceil((size + 4) / 2));
  assert.equal(lines[0], '█'.repeat(size + 4));
  assert.ok(lines.every((line) => line.length === size + 4));
  assert.match(lines.join(''), /[▀▄]/);
  assert.notEqual(renderQrTerminal(text, { invert: true }), terminal);
  const svg = renderQrSvg(text, { size: 300, margin: 4 });
  assert.match(svg, /^<svg.*width="300".*shape-rendering="crispEdges"/);
  assert.ok(svg.includes(`viewBox="0 0 ${size + 8} ${size + 8}"`));
  assert.ok(svg.includes('M4 4h1v1h-1z'));
});

test('detects private LAN IPv4 and falls back to loopback', () => {
  const loop = { lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] };
  assert.equal(detectLanIp({
    ...loop, utun: [{ address: '2001:db8::1', family: 'IPv6', internal: false }],
    en0: [{ address: '203.0.113.2', family: 4, internal: false }],
    en1: [{ address: '172.31.0.3', family: 'IPv4', internal: false }],
  }), '172.31.0.3');
  assert.equal(detectLanIp(loop), '127.0.0.1');
});

test('prefers exact package/debug and release versions with manifest and digest', (t) => {
  const root = project(t);
  const releasePath = path.join(root, 'dist', releaseName);
  fs.writeFileSync(releasePath, 'signed');
  fs.writeFileSync(path.join(root, 'dist', `${packageName}.debug.2.0.0.rpk`), 'newer');
  const artifact = resolveRpkArtifact({ root });
  assert.deepEqual(artifact.manifest, manifest);
  assert.equal(artifact.fileName, debugName);
  assert.equal(artifact.packageName, packageName);
  assert.equal(artifact.sizeBytes, bytes.length);
  assert.equal(artifact.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(resolveRpkArtifact({ root, release: true }).rpkPath, releasePath);
  assert.equal(resolveRpkArtifact({ root, rpk: `dist/${releaseName}` }).rpkPath, releasePath);
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'manifest.json'), JSON.stringify({ ...manifest, versionName: '2.0.0' }));
  assert.equal(resolveRpkArtifact({ root }).fileName, `${packageName}.debug.2.0.0.rpk`);
});

test('falls back by modification time and reports missing artifacts', (t) => {
  const root = project(t, false);
  assert.throws(() => resolveRpkArtifact({ root }), /Run "kovo aiot-build" first, or pass --build/);
  assert.throws(() => resolveRpkArtifact({ root, rpk: 'missing.rpk' }), /RPK file not found/);
  function write(file, time) {
    const target = path.join(root, 'dist', file);
    fs.writeFileSync(target, bytes);
    fs.utimesSync(target, time, time);
  }
  write('other.rpk', 30);
  assert.equal(resolveRpkArtifact({ root }).fileName, 'other.rpk');
  assert.throws(() => resolveRpkArtifact({ root, release: true }), /No release/);
  for (const mode of ['debug', 'release']) {
    write(`${packageName}.${mode}.9.rpk`, 10);
    write(`${packageName}.${mode}.2.rpk`, 20);
  }
  assert.equal(resolveRpkArtifact({ root }).fileName, `${packageName}.debug.2.rpk`);
  assert.equal(resolveRpkArtifact({ root, release: true }).fileName, `${packageName}.release.2.rpk`);
});

test('serves phone page, metadata and identical RPK downloads and closes cleanly', async (t) => {
  const root = project(t);
  const logs = [];
  const deploy = await startQrDeployServer({
    root, port: 0, host: '127.0.0.1', device: 'band-212x520', qrTarget: 'rpk',
    logger: { log: (line) => logs.push(line) },
  });
  t.after(deploy.close);
  assert.equal(deploy.server.address().address, '0.0.0.0');
  assert.equal(logs.at(-1), renderQrTerminal(deploy.rpkUrl, { margin: 4 }));
  const page = await fetch(deploy.pageUrl);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  for (const value of ['<svg', 'Demo &amp; Watch', packageName, '1.0.0', 'KB', 'Bluetooth', 'designWidth']) {
    assert.ok(html.includes(value));
  }
  const metadata = await fetch(new URL('manifest.json', deploy.pageUrl));
  assert.equal(metadata.status, 200);
  assert.deepEqual(await metadata.json(), {
    ...Object.fromEntries(['package', 'name', 'versionName', 'versionCode'].map((key) => [key, manifest[key]])),
    fileName: debugName, sizeBytes: bytes.length, sha256: deploy.artifact.sha256,
    pageUrl: deploy.pageUrl, rpkUrl: deploy.rpkUrl, device: 'band-212x520', warnings: deploy.warnings,
  });
  fs.writeFileSync(deploy.artifact.rpkPath, 'rebuilt');
  for (const url of [deploy.rpkUrl, new URL('app.rpk', deploy.pageUrl)]) {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="${debugName}"`);
    assert.equal(Number(response.headers.get('content-length')), bytes.length);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  assert.equal((await fetch(new URL('unknown', deploy.pageUrl))).status, 404);
  assert.equal(logs.filter((line) => line.startsWith('Downloaded')).length, 2);
  await deploy.close();
  assert.equal(deploy.server.listening, false);
});

test('AstroBox deploys directly with --wait, optional device target, dry-run, and clear errors', async (t) => {
  const root = project(t);
  const rpkPath = path.join(root, 'dist', debugName);
  const calls = [];
  const logs = [];
  const result = await deployViaAstrobox({
    root,
    device: 'band-212x520',
    astroboxDevice: '3C:AF:B7:ED:C6:92',
    execAstrobox(args) { calls.push(args); },
    logger: { log: (line) => logs.push(line), warn: (line) => logs.push(line) },
  });
  assert.deepEqual(calls, [['install', rpkPath, '--device', '3C:AF:B7:ED:C6:92', '--wait']]);
  assert.equal(result.dryRun, false);
  assert.equal(result.wait, true);
  assert.equal(result.astroboxDevice, '3C:AF:B7:ED:C6:92');
  assert.ok(result.warnings.some((warning) => warning.includes('@system.fetch')));

  const dry = await deployViaAstrobox({
    root,
    wait: false,
    dryRun: true,
    execAstrobox: () => assert.fail('dry run called astrobox-cli'),
    logger: { log: (line) => logs.push(line) },
  });
  assert.deepEqual(dry.command, ['install', rpkPath]);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wait, false);
  assert.ok(logs.at(-1).includes(`astrobox-cli install`));

  await assert.rejects(() => deployViaAstrobox({
    root, logger,
    execAstrobox() {
      const error = new Error('spawn ENOENT');
      error.code = 'ENOENT';
      throw error;
    },
  }), /npm install -g astrobox-cli/);

  await assert.rejects(() => deployViaAstrobox({
    root, logger,
    execAstrobox() { throw new Error('Could not reach AstroBox'); },
  }), /make sure AstroBox is open.*--no-wait/);
});

test('runDeployCli validates --astrobox mode and flag combinations', async (t) => {
  const root = project(t);
  await assert.rejects(() => runDeployCli({ root, qr: true, astrobox: true, logger }), /Choose one deployment mode/);
  await assert.rejects(() => runDeployCli({ root, adb: true, astrobox: true, logger }), /Choose one deployment mode/);
  await assert.rejects(() => runDeployCli({ root, dryRun: true, logger }), /--dry-run requires --adb or --astrobox/);
  await assert.rejects(() => runDeployCli({ root, noWait: true, logger }), /require --astrobox/);
  await assert.rejects(() => runDeployCli({ root, astroboxDevice: 'AA:BB', logger }), /require --astrobox/);

  const res = await runDeployCli({ root, astrobox: true, dryRun: true, noWait: true, logger });
  assert.equal(res.dryRun, true);
  assert.equal(res.wait, false);
  assert.deepEqual(res.command, ['install', path.join(root, 'dist', debugName)]);
});

test('AstroBox --astrobox-connect loads watch config, redacts AuthKey, skips connected, settles, and retries once on SPP deadline', async (t) => {
  const root = project(t);
  const cfgPath = path.join(root, 'watch.json');
  const secretKey = '0123456789abcdef0123456789abcdef';
  fs.writeFileSync(cfgPath, JSON.stringify({
    name: 'REDMI Watch 5',
    addr: 'aa:bb:cc:dd:ee:ff',
    token: secretKey,
    sarVersion: '2',
  }));

  const loaded = loadAstroboxWatchConfig({ watchConfig: cfgPath, env: {} });
  assert.equal(loaded.addr, 'AA:BB:CC:DD:EE:FF');
  assert.equal(loaded.authkey, secretKey);
  assert.equal(loaded.connectType, 'SPP');

  // Dry-run logs both connect & install commands with AuthKey redacted.
  const dryLogs = [];
  const dry = await deployViaAstrobox({
    root, astroboxConnect: true, watchConfig: cfgPath, dryRun: true, wait: false,
    execAstrobox: () => assert.fail('dry run called astrobox-cli'),
    logger: { log: (line) => dryLogs.push(line) },
  });
  assert.ok(dryLogs[0].includes('--authkey <REDACTED>'));
  assert.ok(!dryLogs.join('\n').includes(secretKey));
  assert.ok(dry.connectCommand.includes('<REDACTED>'));

  // Already connected skips device connect and settle delay.
  const skipCalls = [];
  let sleptMs = 0;
  await deployViaAstrobox({
    root, astroboxConnect: true, watchConfig: cfgPath, wait: false, logger,
    sleep: async (ms) => { sleptMs += ms; },
    execAstroboxCapture: () => 'AstroBox: connected\n- REDMI Watch 5 (AA:BB:CC:DD:EE:FF) [connected]\n',
    execAstrobox: (args) => skipCalls.push(args),
  });
  assert.equal(skipCalls.length, 1);
  assert.equal(skipCalls[0][0], 'install');
  assert.equal(sleptMs, 0);

  // Retries once when first macOS SPP pairing hits deadline timeout, then waits settleMs before install.
  const retryCalls = [];
  let connectAttempts = 0;
  await deployViaAstrobox({
    root, astroboxConnect: true, watchConfig: cfgPath, wait: false, logger,
    settleMs: 2500,
    sleep: async (ms) => { sleptMs += ms; retryCalls.push(`sleep:${ms}`); },
    execAstroboxCapture: () => 'AstroBox: connected\nDevices: 0\n',
    execAstrobox(args) {
      retryCalls.push(args[0]);
      if (args[0] === 'device' && ++connectAttempts === 1) {
        throw new Error('Error: device connect exceeded the deadline');
      }
    },
  });
  assert.deepEqual(retryCalls, ['device', 'device', 'sleep:2500', 'install']);
  assert.equal(sleptMs, 2500);

  // Redacts authkey if device connect throws an error containing the raw CLI command.
  await assert.rejects(() => deployViaAstrobox({
    root, astroboxConnect: true, watchConfig: cfgPath, wait: false, logger,
    execAstroboxCapture: () => 'Devices: 0\n',
    execAstrobox() { throw new Error(`Command failed: astrobox-cli device connect --authkey ${secretKey}`); },
  }), (error) => {
    assert.match(error.message, /--authkey <REDACTED>/);
    assert.ok(!error.message.includes(secretKey));
    return true;
  });
});

const adbDevices = 'List of devices attached\r\noff\toffline\r\nunauth\tunauthorized\r\nwatch\tdevice\r\n';

test('ADB connects, detects ready device, and pushes/installs/restarts in order', (t) => {
  const root = project(t);
  const calls = [];
  const result = deployViaAdb({
    root, connect: '192.168.1.50:5555', logger,
    execAdb(args) {
      calls.push(args);
      if (args[0] === 'devices') return adbDevices;
      if (args.includes('stop')) throw new Error('app not running');
      return '';
    },
  });
  const remote = `/data/app/${packageName}.rpk`;
  assert.equal(result.serial, 'watch');
  assert.deepEqual(calls, [
    ['connect', '192.168.1.50:5555'], ['devices'],
    ['-s', 'watch', 'push', path.join(root, 'dist', debugName), remote],
    ['-s', 'watch', 'shell', 'pm', 'install', remote],
    ['-s', 'watch', 'shell', 'am', 'stop', packageName],
    ['-s', 'watch', 'shell', 'am', 'start', packageName],
  ]);
  assert.deepEqual(parseAdbDevices(adbDevices).map(({ state }) => state), ['offline', 'unauthorized', 'device']);
});

test('ADB dry run plans commands without connecting or deploying', (t) => {
  const root = project(t);
  const result = deployViaAdb({
    root, connect: '192.168.1.50:5555', serial: 'watch', dryRun: true, logger,
    execAdb: () => assert.fail('dry run with explicit serial called adb'),
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.serial, 'watch');
  assert.equal(result.commands.length, 4);
});

test('ADB reports missing, unready, ambiguous, and failed installs', (t) => {
  const root = project(t);
  function deploy(output, options) {
    return deployViaAdb({ root, logger, execAdb: () => output, ...options });
  }
  assert.throws(() => deploy('List of devices attached\n'), /No ready ADB devices.*--qr/);
  assert.throws(() => deploy('off\toffline\n'), /off \(offline\)/);
  assert.throws(() => deploy(adbDevices, { serial: 'unauth' }), /unauthorized/);
  assert.throws(() => deploy(adbDevices + 'watch2\tdevice\n'), /--serial.*watch, watch2/);
  assert.throws(() => deploy(adbDevices, {
    execAdb: (args) => args[0] === 'devices' ? adbDevices : 'Failure [INSTALL_FAILED]',
  }), /installation failed.*INSTALL_FAILED/);
});

test('CLI lists devices without a project and cleans up QR signal handlers', async (t) => {
  const logs = [];
  await runDeployCli({ listDevices: true, root: '/nonexistent', logger: { log: (line) => logs.push(line) } });
  assert.match(logs[0], /round-466/);
  const count = process.listenerCount('SIGINT');
  const deploy = await runDeployCli({ root: project(t), port: '0', host: '127.0.0.1', logger });
  t.after(deploy.close);
  assert.equal(process.listenerCount('SIGINT'), count + 1);
  await deploy.close();
  assert.equal(process.listenerCount('SIGINT'), count);
});
