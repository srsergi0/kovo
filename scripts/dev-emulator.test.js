const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEVICE_PROFILES, ensureVelaEmulatorReady, selectVvd, getDeviceProfile,
  findDebugRpk, redeployRpk, startEmulatorDev,
} = require('./dev-emulator.js');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kovo-emulator-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function mockToolkit(root, devices = []) {
  return {
    vvdManager: {
      sdkHome: root,
      getVvdList: () => [...devices],
      getVvdDir: (name) => path.join(root, name),
      createVvd: (params) => devices.push(params),
    },
  };
}

test('fills either missing emulator image directory from the other one', (t) => {
  const root = tempDir(t);
  const names = ['Vela_First', 'Vela_Second'];
  const toolkit = mockToolkit(root, names.map((name) => ({ name })));
  const files = names.map((name) => {
    fs.mkdirSync(path.join(root, name));
    return path.join(root, name, 'config.ini');
  });
  fs.writeFileSync(files[0], 'image.sysdir.1=/sdk/image\nimage.sysdir.2= \nother=1\n');
  fs.writeFileSync(files[1], 'image.sysdir.1=\r\nimage.sysdir.2=/sdk/image\r\nother=1\r\n');
  ensureVelaEmulatorReady(toolkit);
  assert.equal(fs.readFileSync(files[0], 'utf8'), 'image.sysdir.1=/sdk/image\nimage.sysdir.2=/sdk/image\nother=1\n');
  assert.equal(fs.readFileSync(files[1], 'utf8'), 'image.sysdir.1=/sdk/image\r\nimage.sysdir.2=/sdk/image\r\nother=1\r\n');
});

test('creates the default Redmi Watch VVD on a fresh SDK', (t) => {
  const root = tempDir(t);
  const toolkit = mockToolkit(root);
  assert.deepEqual(selectVvd(ensureVelaEmulatorReady(toolkit)), {
    name: 'Vela_Virtual_Device', arch: 'arm', shape: 'rect', flavor: 'watch', density: 320,
    imageDir: path.join(root, 'system-images', 'vela-watch-5.0'), imageType: 'vela-watch-5.0',
    skin: 'redmi_watch', 'skin.path': path.join(root, 'skins', 'builtin', 'redmi_watch'),
  });
});

test('creates and then reuses the requested round VVD', (t) => {
  const root = tempDir(t);
  const toolkit = mockToolkit(root, [{ name: 'Vela_Other' }]);
  const options = { device: 'round-466' };
  const selected = selectVvd(ensureVelaEmulatorReady(toolkit, options), options);
  assert.deepEqual(selected, {
    name: 'Vela_round_466', arch: 'arm', shape: 'circle', flavor: 'watch', density: 320,
    width: '466', height: '466', imageDir: path.join(root, 'system-images', 'vela-watch-5.0'),
    imageType: 'vela-watch-5.0',
  });
  assert.equal(ensureVelaEmulatorReady(toolkit, options).length, 2);
  const existing = { ...selected, name: 'Custom', flavor: undefined };
  assert.equal(selectVvd(ensureVelaEmulatorReady(mockToolkit(root, [existing]), options), options), existing);
});

test('selects an exact VVD name and reports available options on errors', (t) => {
  const devices = [{ name: 'Vela_One' }, { name: 'Vela_Two' }];
  assert.equal(selectVvd(devices, { vvd: 'Vela_Two' }), devices[1]);
  assert.throws(() => selectVvd(devices, { vvd: 'vela_two' }), /Unknown VVD.*Vela_One, Vela_Two/);
  assert.throws(() => getDeviceProfile('unknown'), /Unknown device profile.*round-466.*band-192x490/);
  const toolkit = mockToolkit(tempDir(t));
  assert.deepEqual(ensureVelaEmulatorReady(toolkit, { vvd: 'Unknown' }), []);
});

test('lists the profiles and installed VVDs without building or booting', async (t) => {
  const log = [];
  const root = tempDir(t);
  const options = {
    root, listDevices: true,
    logger: { log: (message) => log.push(message) },
    runAiotBuild: () => assert.fail('list-devices invoked a build'),
  };
  await startEmulatorDev({ ...options, loadVelaAvdUtils: () => mockToolkit(root, [{ name: 'Vela_Installed' }]) });
  for (const { id } of DEVICE_PROFILES) assert.ok(log.some((line) => line.includes(id)));
  assert.ok(log.some((line) => line.includes('Vela_Installed')));
  log.length = 0;
  await startEmulatorDev({ ...options, loadVelaAvdUtils: () => { throw new Error('Unavailable'); } });
  assert.equal(log.length, DEVICE_PROFILES.length + 1);
});

test('resolves the exact debug RPK before considering newer debug versions', (t) => {
  const root = tempDir(t);
  const manifest = { package: 'com.kovo', versionName: '1.0.0' };
  assert.equal(findDebugRpk(root, manifest), null);
  const dist = path.join(root, 'dist');
  fs.mkdirSync(dist);
  function write(name, seconds) {
    const file = path.join(dist, name);
    fs.writeFileSync(file, '');
    fs.utimesSync(file, seconds, seconds);
    return file;
  }
  write('com.kovo.release.1.0.0.rpk', 400);
  write('com.other.debug.1.0.0.rpk', 500);
  assert.equal(findDebugRpk(root, manifest), null);
  write('com.kovo.debug.3.0.0.rpk', 200);
  const newest = write('com.kovo.debug.2.0.0.rpk', 300);
  const exact = write('com.kovo.debug.1.0.0.rpk', 100);
  assert.equal(findDebugRpk(root, manifest), exact);
  fs.rmSync(exact);
  assert.equal(findDebugRpk(root, manifest), newest);
});

function mockEmulator(calls) {
  return {
    async pushRpk(rpk, pkg) {
      assert.equal(fs.existsSync(rpk), true);
      assert.ok(pkg);
      calls.push('pushRpk');
      return '/data/app/app.rpk';
    },
    async install(target, { packageName }) {
      assert.equal(target, '/data/app/app.rpk');
      assert.ok(packageName);
      calls.push('install');
    },
    async closeApp() { calls.push('closeApp'); },
    async reloadApp() { calls.push('reloadApp'); },
    async startApp() { calls.push('startApp'); },
    async uninstall() { calls.push('uninstall'); },
  };
}

test('deploys safely and uses the available restart methods', async (t) => {
  const calls = [];
  const emulator = mockEmulator(calls);
  const rpkPath = path.join(tempDir(t), 'app.rpk');
  fs.writeFileSync(rpkPath, '');
  const request = { rpkPath, packageName: 'com.kovo' };
  const result = await redeployRpk(emulator, { ...request, isInitial: true });
  assert.equal(result.targetPath, '/data/app/app.rpk');
  assert.ok(result.durationMs >= 0);
  assert.deepEqual(calls.splice(0), ['pushRpk', 'install', 'startApp']);
  emulator.closeApp = async () => {
    calls.push('closeApp');
    throw new Error('App already closed');
  };
  await redeployRpk(emulator, request);
  assert.deepEqual(calls.splice(0), ['pushRpk', 'install', 'closeApp', 'startApp']);
  delete emulator.closeApp;
  await redeployRpk(emulator, request);
  assert.deepEqual(calls.splice(0), ['pushRpk', 'install', 'reloadApp']);
  delete emulator.reloadApp;
  await redeployRpk(emulator, request);
  assert.deepEqual(calls, ['pushRpk', 'install', 'startApp']);
});

async function until(predicate) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail('Timed out waiting for emulator watcher');
    await delay(15);
  }
}

test('builds, watches, serializes redeploys, and recovers from errors', async (t) => {
  const root = tempDir(t);
  const templates = path.join(__dirname, '../create-kovo-ux/templates');
  for (const name of ['_shared', 'basic']) fs.cpSync(path.join(templates, name), root, { recursive: true });
  const calls = [];
  const logs = [];
  const errors = [];
  const emulatorInstance = mockEmulator(calls);
  const toolkit = mockToolkit(root, [{ name: 'Vela_Test' }]);
  toolkit.vvdManager.startVvd = async (options) => {
    assert.deepEqual(options, { vvdName: 'Vela_Test', origin: 'Terminal' });
    calls.push('startVvd');
    return { emulatorInstance };
  };
  const filename = 'pages/index/index';
  const source = path.join(root, 'src-tsx', filename + '.tsx');
  const output = path.join(root, 'src', filename + '.ux');
  const original = fs.readFileSync(source, 'utf8');
  let active = 0;
  let maxActive = 0;
  let failBuild = false;
  const options = {
    root, debounceMs: 20, vvd: 'Vela_Test',
    loadVelaAvdUtils: () => toolkit,
    logger: { log: (message) => logs.push(message), error: (message) => errors.push(message) },
    async runAiotBuild(buildRoot) {
      assert.equal(buildRoot, root);
      assert.ok(fs.existsSync(output));
      calls.push('build');
      active++;
      maxActive = Math.max(maxActive, active);
      try {
        await delay(30);
        if (failBuild) throw new Error('Mock AIoT failure');
        const manifest = JSON.parse(fs.readFileSync(path.join(root, 'src/manifest.json'), 'utf8'));
        fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
        fs.writeFileSync(path.join(root, 'dist', manifest.package + '.debug.' + manifest.versionName + '.rpk'), '');
      } finally {
        active--;
      }
    },
  };
  const session = await startEmulatorDev(options);
  t.after(session.close);
  const hot = ['build', 'pushRpk', 'install', 'closeApp', 'startApp'];
  assert.deepEqual(calls.splice(0), ['build', 'startVvd', 'pushRpk', 'install', 'startApp']);
  fs.writeFileSync(source, original.replace('>Kovo<', '>Hot update<'));
  await until(() => logs.some((line) => line.includes('Hot-redeployed')));
  assert.match(fs.readFileSync(output, 'utf8'), /Hot update/);
  assert.deepEqual(calls.splice(0), hot);

  const first = session.triggerRedeploy();
  await until(() => active === 1);
  await Promise.all([first, session.triggerRedeploy(), session.triggerRedeploy()]);
  assert.equal(maxActive, 1);
  assert.deepEqual(calls.splice(0), [...hot, ...hot]);

  fs.writeFileSync(source, 'export default function Broken() { return <div>; }');
  await until(() => errors.length === 1);
  assert.match(errors[0], /Emulator redeploy failed/);
  assert.deepEqual(calls.splice(0), []);
  fs.writeFileSync(source, original);
  await until(() => calls.includes('startApp'));
  assert.match(fs.readFileSync(output, 'utf8'), />Kovo</);
  assert.deepEqual(calls.splice(0), hot);

  failBuild = true;
  await session.triggerRedeploy();
  assert.match(errors.at(-1), /Mock AIoT failure/);
  assert.deepEqual(calls.splice(0), ['build']);
  failBuild = false;
  await session.triggerRedeploy();
  assert.deepEqual(calls.splice(0), hot);

  const last = session.triggerRedeploy();
  await until(() => active === 1);
  await session.close();
  await last;
  assert.deepEqual(calls.splice(0), hot);
  fs.writeFileSync(source, original + '\n');
  await session.triggerRedeploy();
  await delay(60);
  assert.deepEqual(calls, []);

  const oneShot = await startEmulatorDev({ ...options, watch: false });
  t.after(oneShot.close);
  assert.deepEqual(calls.splice(0), ['build', 'startVvd', 'pushRpk', 'install', 'startApp']);
  fs.writeFileSync(source, original);
  await delay(60);
  assert.deepEqual(calls, []);
});
