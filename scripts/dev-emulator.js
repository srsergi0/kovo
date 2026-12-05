const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseArgs } = require('node:util');

const FALLBACK_PROFILES = [
  { id: 'round-466', name: 'Round 466×466 (Watch S3 / S4)', width: 466, height: 466, shape: 'circle', type: 'watch', crown: true },
  { id: 'round-480', name: 'Round 480×480 (Watch 2 / S4 Sport)', width: 480, height: 480, shape: 'circle', type: 'watch', crown: true },
  { id: 'rect-432x514', name: 'Rect 432×514 (Vela Emulator)', width: 432, height: 514, shape: 'rect', type: 'watch', crown: true },
  { id: 'rect-390x450', name: 'Rect 390×450 (Redmi Watch 4 / 5)', width: 390, height: 450, shape: 'rect', type: 'watch', crown: true },
  { id: 'rect-336x480', name: 'Rect 336×480 (Smart Band 8 / 9 Pro)', width: 336, height: 480, shape: 'rect', type: 'band', crown: false },
  { id: 'band-212x520', name: 'Band 212×520 (Smart Band 9)', width: 212, height: 520, shape: 'pill', type: 'band', crown: false },
  { id: 'band-192x490', name: 'Band 192×490 (Smart Band 8)', width: 192, height: 490, shape: 'pill', type: 'band', crown: false },
];

// The build scripts read the project root when loaded. Keep each dev session's
// instances private so embedded callers can use multiple project directories.
function loadBuildScript(script, root) {
  const id = require.resolve(script);
  const cached = require.cache[id];
  const previousRoot = process.env.KOVO_PROJECT_ROOT;
  delete require.cache[id];
  process.env.KOVO_PROJECT_ROOT = root;
  try {
    return require(id);
  } finally {
    if (cached) require.cache[id] = cached;
    else delete require.cache[id];
    if (previousRoot === undefined) delete process.env.KOVO_PROJECT_ROOT;
    else process.env.KOVO_PROJECT_ROOT = previousRoot;
  }
}

function buildWithAiot(root) {
  const aiot = require.resolve('aiot-toolkit/lib/bin.js', { paths: [root, __dirname] });
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [aiot, 'build', '--complete-feature'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const output = [];
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => output.push(chunk));
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(['AIoT build failed (' + (signal || 'exit ' + code) + ')',
        Buffer.concat(output).toString().trim()].filter(Boolean).join('\n')));
    });
  });
}


let DEVICE_PROFILES = FALLBACK_PROFILES;
try {
  const catalog = require('./devices.js');
  DEVICE_PROFILES = catalog.DEVICE_PROFILES || catalog.PROFILES || catalog;
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND' || !error.message.startsWith("Cannot find module './devices.js'")) throw error;
}

function getDeviceProfile(id) {
  const profile = DEVICE_PROFILES.find((entry) => entry.id === id);
  if (!profile) {
    throw new Error('Unknown device profile "' + id + '". Available profiles: ' +
      DEVICE_PROFILES.map((entry) => entry.id).join(', '));
  }
  return profile;
}

function listDeviceProfiles(VelaAvdUtils, logger = console) {
  logger.log('Device profiles:');
  for (const { id, name } of DEVICE_PROFILES) logger.log('  ' + id + '  ' + name);
  if (VelaAvdUtils) {
    const devices = VelaAvdUtils.vvdManager.getVvdList() || [];
    logger.log('Installed VVDs: ' + (devices.map(({ name }) => name).join(', ') || '(none)'));
  }
}

function profileVvdName(profile) {
  return 'Vela_' + profile.id.replace(/[^a-zA-Z0-9]+/g, '_');
}

function findProfileVvd(list, profile) {
  const shape = profile.shape === 'circle' ? 'circle' : 'rect';
  return list.find(({ name }) => name === profileVvdName(profile)) ||
    list.find(({ width, height, shape: vvdShape, flavor, skin }) =>
      vvdShape === shape && (!flavor || flavor === profile.type) &&
      ((Number(width) === profile.width && Number(height) === profile.height) ||
        (profile.id === 'rect-432x514' && skin === 'redmi_watch')));
}

function fixImageDirectories(iniPath) {
  if (!fs.existsSync(iniPath)) return;
  const content = fs.readFileSync(iniPath, 'utf8');
  const entries = [/^image\.sysdir\.1=([^\r\n]*)/m, /^image\.sysdir\.2=([^\r\n]*)/m];
  const values = entries.map((entry) => content.match(entry)?.[1].trim());
  const empty = values.findIndex((value) => !value);
  if (empty === -1 || !values[1 - empty]) return;
  const line = 'image.sysdir.' + (empty + 1) + '=' + values[1 - empty];
  const updated = entries[empty].test(content)
    ? content.replace(entries[empty], () => line)
    : content + (content.endsWith('\n') ? '' : '\n') + line + '\n';
  fs.writeFileSync(iniPath, updated, 'utf8');
}

function ensureVelaEmulatorReady(VelaAvdUtils, { device, vvd, logger = console } = {}) {
  const manager = VelaAvdUtils.vvdManager;
  const profile = device === undefined ? undefined : getDeviceProfile(device);
  let list = manager.getVvdList() || [];
  if (vvd === undefined && (profile ? !findProfileVvd(list, profile) : !list.length)) {
    const name = profile ? profileVvdName(profile) : 'Vela_Virtual_Device';
    manager.createVvd({
      name,
      arch: 'arm',
      shape: profile?.shape === 'circle' ? 'circle' : 'rect',
      flavor: profile?.type || 'watch',
      density: 320,
      imageDir: path.join(manager.sdkHome, 'system-images', 'vela-watch-5.0'),
      imageType: 'vela-watch-5.0',
      ...(profile && { width: String(profile.width), height: String(profile.height) }),
      ...((!profile || profile.id === 'rect-432x514') && {
        skin: 'redmi_watch',
        'skin.path': path.join(manager.sdkHome, 'skins', 'builtin', 'redmi_watch'),
      }),
    });
    list = manager.getVvdList() || [];
  }
  for (const { name } of list) {
    try {
      fixImageDirectories(path.join(manager.getVvdDir(name), 'config.ini'));
    } catch (error) {
      logger.warn?.('Could not update emulator paths for ' + name + ': ' + error.message);
    }
  }
  return list;
}

function selectVvd(list, { vvd, device } = {}) {
  if (vvd !== undefined) {
    const selected = list.find(({ name }) => name === vvd);
    if (selected) return selected;
    throw new Error('Unknown VVD "' + vvd + '". Available VVDs: ' +
      (list.map(({ name }) => name).join(', ') || '(none)'));
  }
  if (device !== undefined) {
    const selected = findProfileVvd(list, getDeviceProfile(device));
    if (selected) return selected;
    throw new Error('No VVD available for profile "' + device + '".');
  }
  if (list.length) return list[0];
  throw new Error('No Vela Virtual Device available. Run aiot createVVD to initialize.');
}

function findDebugRpk(root, { package: packageName, versionName }) {
  const dist = path.join(root, 'dist');
  if (!fs.existsSync(dist)) return null;
  const prefix = packageName + '.debug.';
  const exact = prefix + versionName + '.rpk';
  const files = fs.readdirSync(dist, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.startsWith(prefix) && entry.name.endsWith('.rpk'));
  if (files.some(({ name }) => name === exact)) return path.join(dist, exact);
  let newest = null;
  let newestTime = -Infinity;
  for (const { name } of files) {
    const candidate = path.join(dist, name);
    const time = fs.statSync(candidate).mtimeMs;
    if (time > newestTime) {
      newest = candidate;
      newestTime = time;
    }
  }
  return newest;
}

async function redeployRpk(emulatorInstance, { rpkPath, packageName, isInitial }) {
  const start = performance.now();
  const targetPath = await emulatorInstance.pushRpk(rpkPath, packageName);
  await emulatorInstance.install(targetPath, { packageName });
  if (!isInitial && typeof emulatorInstance.closeApp === 'function') {
    try {
      await emulatorInstance.closeApp(packageName);
    } catch {
      // The app may already be closed.
    }
  } else if (!isInitial && typeof emulatorInstance.reloadApp === 'function') {
    await emulatorInstance.reloadApp(packageName);
    return { targetPath, durationMs: Math.round(performance.now() - start) };
  }
  await emulatorInstance.startApp(packageName);
  return { targetPath, durationMs: Math.round(performance.now() - start) };
}

function loadToolkit(root) {
  try {
    return require(require.resolve('aiot-toolkit/lib/utils/VelaAvdUtils', { paths: [root, __dirname] })).default;
  } catch (error) {
    throw new Error('Could not load AIoT Toolkit emulator modules: ' + error.message, { cause: error });
  }
}

async function startEmulatorDev({
  root = process.env.KOVO_PROJECT_ROOT || path.join(__dirname, '..'),
  vvd, device, watch = true, listDevices = false, loadVelaAvdUtils = loadToolkit,
  runAiotBuild = buildWithAiot, debounceMs = 100, logger = console,
} = {}) {
  root = path.resolve(root);
  if (listDevices) {
    let toolkit;
    try {
      toolkit = await loadVelaAvdUtils(root);
    } catch {
      // Profile listing works without the toolkit.
    }
    listDeviceProfiles(toolkit, logger);
    return { close: async () => {} };
  }

  if (device !== undefined) getDeviceProfile(device);
  if (device !== undefined && vvd !== undefined) throw new Error('Choose either --vvd or --device.');
  const { transformFile, findAffectedFiles, walk, main: fullBuild, SRC_TSX, SRC_OUT } =
    loadBuildScript('./build-jsx.js', root);
  const { main: copyStatic, syncManifest } = loadBuildScript('./copy-static.js', root);
  const manifestPath = path.join(SRC_OUT, 'manifest.json');
  const sourceManifest = path.join(SRC_TSX, 'manifest.json');
  const sourcePattern = /\.(tsx|jsx|ts|js)$/i;
  const staticPattern = /\.(png|jpg)$/i;
  const watchers = new Map();
  const changes = new Set();
  let timer;
  let pending = false;
  let redeploying;
  let closed = false;
  let needsFullBuild = false;

  function compileAll() {
    if (!walk(SRC_TSX).length) throw new Error('No .tsx files found in ' + SRC_TSX);
    if (fs.existsSync(sourceManifest)) JSON.parse(fs.readFileSync(sourceManifest, 'utf8'));
    copyStatic();
    fullBuild();
  }

  async function packageBuild() {
    await runAiotBuild(root);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const rpkPath = findDebugRpk(root, manifest);
    if (!rpkPath) throw new Error('No debug RPK for ' + manifest.package + ' found in dist/');
    return { rpkPath, packageName: manifest.package };
  }

  compileAll();
  const initial = await packageBuild();
  const toolkit = await loadVelaAvdUtils(root);
  const selectedVvd = selectVvd(ensureVelaEmulatorReady(toolkit, { device, vvd, logger }), { device, vvd });
  logger.log('Starting Xiaomi Vela emulator ' + selectedVvd.name);
  const { emulatorInstance } = await toolkit.vvdManager.startVvd({
    vvdName: selectedVvd.name,
    origin: 'Terminal',
  });
  await redeployRpk(emulatorInstance, { ...initial, isInitial: true, logger });

  function compileChanges(files) {
    const affected = new Set();
    let updateRoutes = false;
    for (const filename of files) {
      const source = path.join(SRC_TSX, filename);
      const exists = fs.existsSync(source);
      if (sourcePattern.test(filename)) {
        const output = filename.replace(/\.[jt]sx$/i, '.ux').replace(/\.ts$/i, '.js');
        if (!exists) fs.rmSync(path.join(SRC_OUT, output), { force: true });
        if (!needsFullBuild) {
          for (const file of findAffectedFiles(source)) affected.add(file);
        }
        updateRoutes ||= /^[\\/]?pages[\\/].*\.[jt]sx$/i.test(filename);
      } else if (staticPattern.test(filename)) {
        const output = path.join(SRC_OUT, filename);
        if (exists) {
          fs.mkdirSync(path.dirname(output), { recursive: true });
          fs.copyFileSync(source, output);
        } else {
          fs.rmSync(output, { force: true });
        }
      } else if (filename === 'manifest.json') {
        updateRoutes = true;
      }
    }
    if (needsFullBuild || files.length === 0) {
      compileAll();
      return;
    }
    if (updateRoutes) {
      if (fs.existsSync(sourceManifest)) JSON.parse(fs.readFileSync(sourceManifest, 'utf8'));
      syncManifest(sourceManifest, path.join(SRC_TSX, 'pages'), manifestPath);
    }
    for (const file of affected) transformFile(file);
  }

  async function rebuild() {
    while (pending && !closed) {
      pending = false;
      const files = [...changes];
      changes.clear();
      try {
        compileChanges(files);
        const next = await packageBuild();
        const { durationMs } = await redeployRpk(emulatorInstance, { ...next, isInitial: false, logger });
        needsFullBuild = false;
        logger.log('⚡ Hot-redeployed ' + next.packageName + ' in ' + durationMs + 'ms');
      } catch (error) {
        needsFullBuild = true;
        logger.error('Emulator redeploy failed: ' + error.message);
      }
    }
  }

  function triggerRedeploy() {
    if (closed) return Promise.resolve();
    clearTimeout(timer);
    pending = true;
    if (!redeploying) {
      redeploying = Promise.resolve().then(rebuild).finally(() => {
        redeploying = undefined;
        if (pending && !closed) return triggerRedeploy();
      });
    }
    return redeploying;
  }

  function handleFileChange(_event, filename) {
    if (!filename || closed ||
        !(sourcePattern.test(filename) || staticPattern.test(filename) || filename === 'manifest.json')) return;
    changes.add(filename);
    clearTimeout(timer);
    timer = setTimeout(triggerRedeploy, debounceMs);
  }

  function watchTree(dir) {
    if (!watchers.has(dir)) {
      watchers.set(dir, fs.watch(dir, (event, filename) => {
        if (!filename || closed) return;
        const target = path.join(dir, filename);
        if (event === 'rename' && fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
          watchTree(target);
        }
        handleFileChange(event, path.relative(SRC_TSX, target));
      }));
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) watchTree(path.join(dir, entry.name));
    }
  }

  async function close() {
    if (!closed) {
      closed = true;
      clearTimeout(timer);
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
    }
    await redeploying;
  }

  if (watch) {
    try {
      try {
        watchers.set(SRC_TSX, fs.watch(SRC_TSX, { recursive: true }, handleFileChange));
      } catch {
        watchTree(SRC_TSX);
      }
    } catch (error) {
      await close();
      throw error;
    }
    logger.log('Watching for file changes in ' + SRC_TSX);
  }
  return { close, triggerRedeploy, emulatorInstance, vvd: selectedVvd, packageName: initial.packageName };
}

async function runEmulatorCli(options = {}) {
  const starting = startEmulatorDev(options);
  function removeSignalHandlers() {
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
  }
  function shutdown() {
    starting.then(({ close }) => close()).catch(() => {}).finally(removeSignalHandlers);
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    const session = await starting;
    if (options.watch === false || options.listDevices) removeSignalHandlers();
    return {
      ...session,
      async close() {
        removeSignalHandlers();
        await session.close();
      },
    };
  } catch (error) {
    removeSignalHandlers();
    throw error;
  }
}

module.exports = {
  DEVICE_PROFILES, getDeviceProfile, listDeviceProfiles, ensureVelaEmulatorReady,
  selectVvd, findDebugRpk, redeployRpk, buildWithAiot, startEmulatorDev, runEmulatorCli,
};

if (require.main === module) {
  Promise.resolve().then(() => {
    const { values } = parseArgs({ options: {
      vvd: { type: 'string' },
      device: { type: 'string' },
      'list-devices': { type: 'boolean' },
      'no-watch': { type: 'boolean' },
    } });
    return runEmulatorCli({
      vvd: values.vvd,
      device: values.device,
      listDevices: values['list-devices'],
      watch: !values['no-watch'],
    });
  }).catch((error) => {
    console.error('kovo: ' + error.message);
    process.exitCode = 1;
  });
}
