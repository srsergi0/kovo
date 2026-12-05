/**
 * Compile source changes and optionally rebuild the browser preview.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { parseArgs } = require('util');
const { startSimulatorServer } = require('../simulator/server.js');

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

async function startDev({
  sim = false, port, open = false,
  root = process.env.KOVO_PROJECT_ROOT || path.join(__dirname, '..'),
  runAiotBuild = buildWithAiot,
} = {}) {
  root = path.resolve(root);
  const { transformFile, findAffectedFiles, walk, main: fullBuild, SRC_TSX, SRC_OUT, STYLE_RE } =
    loadBuildScript('./build-jsx.js', root);
  const { main: copyStatic } = loadBuildScript('./copy-static.js', root);
  const watchers = [];
  const debounce = new Map();
  const changes = new Set();
  let simServer;
  let pending = false;
  let rebuilding;
  let closing;
  let closed = false;
  let needsFullBuild = true;

  function compileAll() {
    copyStatic();
    // build-jsx exits the process when no TSX exists. Keep dev running so
    // adding the first page can recover the preview.
    if (!fs.existsSync(SRC_TSX) || !walk(SRC_TSX).length) {
      throw new Error('No .tsx files found in ' + SRC_TSX);
    }
    fullBuild();
    needsFullBuild = false;
  }

  function reportError(error) {
    console.error(error.message);
    simServer?.notify({ type: 'error', message: error.message });
  }

  function compileChange(filename) {
    const fullPath = path.join(SRC_TSX, filename);
    const isSource = /\.(tsx|jsx|ts|js)$/i.test(filename);
    if (isSource || STYLE_RE.test(filename)) {
      if (isSource && !fs.existsSync(fullPath)) {
        const out = path.join(SRC_OUT, filename.replace(/\.[jt]sx$/i, '.ux').replace(/\.ts$/i, '.js'));
        fs.rmSync(out, { force: true });
      }
      for (const file of findAffectedFiles(fullPath)) {
        try {
          if (transformFile(file)) {
            const rel = path.relative(SRC_TSX, file);
            console.log('⚡ Recompiled ' + rel + (file === fullPath ? '' : ' (uses ' + filename + ')'));
          }
        } catch (error) {
          if (sim) throw error;
          console.error('Failed to recompile ' + path.relative(SRC_TSX, file) + ': ' + error.message);
        }
      }
    } else if (fs.existsSync(fullPath) && /(?:manifest\.json|\.png|\.jpg)$/.test(filename)) {
      const target = path.join(SRC_OUT, filename);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(fullPath, target);
    }
  }

  async function rebuild() {
    while (pending && !closed) {
      pending = false;
      const files = [...changes];
      changes.clear();
      try {
        for (const filename of files) compileChange(filename);
        if (needsFullBuild) compileAll();
      } catch (error) {
        needsFullBuild = true;
        reportError(error);
        continue;
      }
      try {
        simServer.notify({ type: 'building' });
        await runAiotBuild(root);
        if (!closed) simServer.notify('reload');
      } catch (error) {
        if (!closed) reportError(error);
      }
    }
  }

  function triggerRebuild() {
    if (closed || !sim) return Promise.resolve();
    pending = true;
    if (simServer && !rebuilding) {
      rebuilding = Promise.resolve().then(rebuild).finally(() => {
        rebuilding = undefined;
        if (pending && !closed) return triggerRebuild();
      });
    }
    return rebuilding;
  }

  function handleFileChange(_eventType, filename) {
    if (!filename || closed || !/\.(tsx|jsx|ts|js|css|less|scss|png|jpg)$|manifest\.json$/i.test(filename)) return;
    clearTimeout(debounce.get(filename));
    debounce.set(filename, setTimeout(() => {
      debounce.delete(filename);
      if (sim) {
        changes.add(filename);
        triggerRebuild();
      } else {
        try {
          compileChange(filename);
        } catch (error) {
          reportError(error);
        }
      }
    }, 100));
  }

  function watchTree(dir) {
    watchers.push(fs.watch(dir, (event, file) => {
      if (file) handleFileChange(event, path.relative(SRC_TSX, path.join(dir, file)));
    }));
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) watchTree(path.join(dir, entry.name));
    }
  }

  function close() {
    if (!closing) {
      closed = true;
      for (const watcher of watchers) watcher.close();
      for (const timer of debounce.values()) clearTimeout(timer);
      debounce.clear();
      closing = Promise.all([simServer?.close(), rebuilding]).then(() => undefined);
    }
    return closing;
  }

  console.log('⚡ Kovo Dev Server starting...');
  let initialError;
  try {
    compileAll();
  } catch (error) {
    initialError = error;
  }
  try {
    try {
      watchers.push(fs.watch(SRC_TSX, { recursive: true }, handleFileChange));
    } catch (_) {
      watchTree(SRC_TSX);
    }
    console.log('👀 Watching for file changes in ' + SRC_TSX + '... (Press Ctrl+C to stop)');

    if (sim) {
      if (!initialError) {
        try {
          await runAiotBuild(root);
        } catch (error) {
          initialError = error;
        }
      }
      simServer = await startSimulatorServer({ root, port, open, watch: false });
      if (initialError) reportError(initialError);
      if (pending) triggerRebuild();
    } else if (initialError) {
      reportError(initialError);
    }
    return { close, simServer, triggerRebuild };
  } catch (error) {
    await close();
    throw error;
  }
}

function runDevCli(options) {
  const starting = startDev(options);
  function shutdown() {
    starting.then(({ close }) => close()).catch(() => {});
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return starting.catch((error) => {
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
    throw error;
  });
}

module.exports = { startDev, runDevCli };

if (require.main === module) {
  Promise.resolve().then(() => {
    const { values } = parseArgs({ options: {
      sim: { type: 'boolean' }, port: { type: 'string' }, open: { type: 'boolean' },
    } });
    return runDevCli({ sim: values.sim, port: values.port ? Number(values.port) : undefined, open: values.open });
  }).catch((error) => {
    console.error('kovo: ' + error.message);
    process.exitCode = 1;
  });
}
