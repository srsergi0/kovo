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
    assert.match(stdout, /dev:emulator/);
    assert.match(stdout, /sim \[--dir/);
  }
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
