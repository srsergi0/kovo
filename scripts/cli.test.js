const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cli = path.resolve(__dirname, '../bin/kovo.js');
const scaffolder = path.resolve(__dirname, '../create-kovo-ux');

function run(script, args, cwd) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

test('kovo prints the installed version and command help', () => {
  for (const flag of ['--version', '-v']) {
    assert.equal(run(cli, [flag]).stdout.trim(), require('../package.json').version);
  }
  for (const flag of ['--help', '-h']) {
    const { stdout } = run(cli, [flag]);
    assert.match(stdout, /Usage: kovo/);
    assert.match(stdout, /build \[--clean\]/);
    assert.match(stdout, /dev \[--sim\]/);
    assert.match(stdout, /dev:emulator/);
    assert.match(stdout, /deploy \[--qr\|--adb\|--astrobox\]/);
    assert.match(stdout, /profile, analyze/);
    assert.match(stdout, /sim \[--dir/);
  }
});

test('dev --sim serializes rebuilds and recovers from compiler and toolkit errors', { timeout: 10000 }, async (t) => {
  const { startDev } = require('./dev.js');
  const { once } = require('node:events');
  const { Readable } = require('node:stream');
  const { createInterface } = require('node:readline');
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'kovo-dev-sim-'));
  for (const template of ['_shared', 'basic']) {
    fs.cpSync(path.join(scaffolder, 'templates', template), project, { recursive: true });
  }
  const source = path.join(project, 'src-tsx/pages/index/index.tsx');
  const output = path.join(project, 'src/pages/index/index.ux');
  const original = fs.readFileSync(source, 'utf8');
  let calls = 0;
  let active = 0;
  let maxActive = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const dev = await startDev({
    root: project, sim: true, port: 0,
    async runAiotBuild(root) {
      assert.equal(root, project);
      maxActive = Math.max(maxActive, ++active);
      const call = ++calls;
      try {
        assert.ok(fs.existsSync(output));
        if (call === 1 || call === 3) throw new Error('toolkit failure ' + call);
        if (call === 2) await gate;
      } finally {
        active--;
      }
    },
  });
  t.after(async () => {
    release();
    await dev.close();
    fs.rmSync(project, { recursive: true, force: true });
  });

  const response = await fetch('http://127.0.0.1:' + dev.simServer.port + '/__events', { signal: AbortSignal.timeout(8000) });
  const input = Readable.fromWeb(response.body);
  const lines = createInterface({ input });
  const events = lines[Symbol.asyncIterator]();
  async function nextEvent() {
    for (let next = await events.next(); !next.done; next = await events.next()) {
      if (next.value.startsWith('data: ')) return next.value.slice(6);
    }
    assert.fail('Simulator closed before the expected event');
  }

  assert.deepEqual(JSON.parse(await nextEvent()), { type: 'error', message: 'toolkit failure 1' });
  assert.equal(calls, 1);
  fs.writeFileSync(source, original + '\n// edit triggers a rebuild\n');
  assert.deepEqual(JSON.parse(await nextEvent()), { type: 'building' });
  dev.triggerRebuild();
  dev.triggerRebuild();
  release();
  assert.equal(await nextEvent(), 'reload');
  assert.deepEqual(JSON.parse(await nextEvent()), { type: 'building' });
  assert.deepEqual(JSON.parse(await nextEvent()), { type: 'error', message: 'toolkit failure 3' });
  assert.equal(calls, 3);
  assert.equal(maxActive, 1);

  fs.writeFileSync(source, 'export default function Broken( {');
  assert.equal(JSON.parse(await nextEvent()).type, 'error');
  assert.equal(calls, 3);

  fs.writeFileSync(source, original);
  assert.deepEqual(JSON.parse(await nextEvent()), { type: 'building' });
  assert.equal(await nextEvent(), 'reload');
  assert.equal(calls, 4);

  const ended = once(input, 'end');
  await dev.close();
  await ended;
  assert.equal(dev.simServer.server.listening, false);
});

test('kovo build --clean compiles a standalone scaffold', (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'kovo-cli-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  for (const template of ['_shared', 'basic']) {
    fs.cpSync(path.join(scaffolder, 'templates', template), project, { recursive: true });
  }

  const output = path.join(project, 'src');
  fs.mkdirSync(output);
  fs.writeFileSync(path.join(output, 'stale.ux'), 'stale');
  const { stdout, stderr } = run(cli, ['build', '--clean'], project);

  assert.doesNotMatch(stdout + stderr, /\[kovo\]/);
  assert.ok(!fs.existsSync(path.join(project, 'scripts')));
  assert.ok(!fs.existsSync(path.join(output, 'stale.ux')));
  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
  assert.ok(manifest.router.pages['pages/index']);
  assert.ok(fs.existsSync(path.join(output, 'pages/index/index.ux')));
});

test('create-kovo-ux reads its version from package metadata', (t) => {
  const pkg = require('../create-kovo-ux/package.json');
  assert.equal(run(path.join(scaffolder, 'index.js'), ['--version']).stdout.trim(), pkg.version);

  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'kovo-scaffolder-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const script = path.join(project, 'index.js');
  fs.copyFileSync(path.join(scaffolder, 'index.js'), script);
  const version = '9.8.7';
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ ...pkg, version }));
  assert.equal(run(script, ['--version']).stdout.trim(), version);
});

test('kovo deploy --list-devices and dev:emulator --list-devices list watch profiles', () => {
  const deployOut = run(cli, ['deploy', '--list-devices']).stdout;
  assert.match(deployOut, /round-466/);
  assert.match(deployOut, /band-212x520/);

  const emuOut = run(cli, ['dev:emulator', '--list-devices']).stdout;
  assert.match(emuOut, /round-466/);
  assert.match(emuOut, /rect-432x514/);
});

test('kovo profile --json analyzes a project build and supports analyze alias', (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'kovo-profile-cli-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });
  fs.mkdirSync(path.join(project, 'build', 'pages', 'index'), { recursive: true });
  fs.mkdirSync(path.join(project, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(project, 'src', 'manifest.json'), JSON.stringify({
    package: 'com.example.cli',
    name: 'CLI Profile Test',
    versionName: '1.0.0',
  }));
  fs.writeFileSync(path.join(project, 'build', 'app.js'), 'module.exports = {};');
  fs.writeFileSync(path.join(project, 'build', 'pages', 'index', 'index.js'), 'module.exports = { data: {} };');
  fs.writeFileSync(path.join(project, 'dist', 'com.example.cli.debug.1.0.0.rpk'), Buffer.alloc(1024));

  for (const subcommand of ['profile', 'analyze']) {
    const { stdout } = run(cli, [subcommand, '--json', '--device', 'round-466'], project);
    const report = JSON.parse(stdout);
    assert.equal(report.status, 'ok');
    assert.equal(report.package, 'com.example.cli');
    assert.equal(report.rpk.filename, 'com.example.cli.debug.1.0.0.rpk');
    assert.equal(report.memory.budgetBytes, 8 * 1024 * 1024);
  }
});
