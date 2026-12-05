#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { version } = require('../package.json');

const projectRoot = process.cwd();
const [command, ...args] = process.argv.slice(2);

const help = `Usage: kovo <command> [options]

Commands:
  build [--clean]                          Compile src-tsx/ into src/
  dev [--sim] [--port <port>] [--open]     Watch src-tsx/ and optionally preview in a browser
  dev:emulator, emulator [options]         Boot the Vela emulator and hot-redeploy on save
    --vvd <name> --device <id> --list-devices --no-watch
  sim [--dir <dir>] [--port <port>] [--open] Serve the browser simulator
  deploy [--qr|--adb|--astrobox] [options] Deploy an .rpk via QR/Wi-Fi, ADB, or AstroBox Bluetooth
    --device <id> --port <n> --host <ip> --serial <sn> --connect <ip:port>
    --astrobox-device <addr> --astrobox-connect --watch-config <file> --no-wait
    --release --rpk <path> --build --dry-run --qr-target <page|rpk> --list-devices
  profile, analyze [options]               Report .rpk weight, image RAM, and 8 MB QuickJS budget
    --json --strict --device <id> --release --rpk <path>
    --max-rpk-kb <n> --max-memory-mb <n> --max-image-kb <n> --no-color
  aiot-build [--profile] [--device <id>]   Build a debug package with AIoT Toolkit
  release                                  Build a signed release package
  --version, -v                            Print the installed Kovo version
  --help, -h                               Show this help`;

function build(clean) {
  const { main, SRC_TSX, SRC_OUT } = require('../scripts/build-jsx.js');
  if (clean && fs.existsSync(SRC_TSX)) {
    fs.rmSync(SRC_OUT, { recursive: true, force: true });
  }
  require('../scripts/copy-static.js').main();
  main();
}

async function main() {
  process.env.KOVO_PROJECT_ROOT = projectRoot;

  switch (command) {
    case undefined:
    case '--help':
    case '-h':
      console.log(help);
      break;
    case '--version':
    case '-v':
      console.log(version);
      break;
    case 'build': {
      const { values } = parseArgs({ args, options: { clean: { type: 'boolean' } } });
      build(values.clean);
      break;
    }
    case 'dev': {
      const { values } = parseArgs({ args, options: {
        sim: { type: 'boolean' },
        port: { type: 'string' },
        open: { type: 'boolean' },
      } });
      const { runDevCli } = require('../scripts/dev.js');
      await runDevCli({
        root: projectRoot,
        sim: values.sim,
        port: values.port ? Number(values.port) : undefined,
        open: Boolean(values.open),
      });
      break;
    }
    case 'dev:emulator':
    case 'emulator': {
      const { values } = parseArgs({ args, options: {
        vvd: { type: 'string' },
        device: { type: 'string' },
        'list-devices': { type: 'boolean' },
        'no-watch': { type: 'boolean' },
      } });
      const { runEmulatorCli } = require('../scripts/dev-emulator.js');
      await runEmulatorCli({
        root: projectRoot,
        vvd: values.vvd,
        device: values.device,
        listDevices: Boolean(values['list-devices']),
        watch: !values['no-watch'],
      });
      break;
    }
    case 'deploy': {
      const { values } = parseArgs({ args, options: {
        qr: { type: 'boolean' },
        adb: { type: 'boolean' },
        astrobox: { type: 'boolean' },
        device: { type: 'string' },
        'astrobox-device': { type: 'string' },
        'astrobox-connect': { type: 'boolean' },
        'watch-config': { type: 'string' },
        'no-wait': { type: 'boolean' },
        'list-devices': { type: 'boolean' },
        port: { type: 'string' },
        host: { type: 'string' },
        serial: { type: 'string' },
        connect: { type: 'string' },
        release: { type: 'boolean' },
        rpk: { type: 'string' },
        build: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        'qr-target': { type: 'string' },
      } });
      const { runDeployCli } = require('../scripts/deploy.js');
      await runDeployCli({
        ...values,
        root: projectRoot,
      });
      break;
    }
    case 'profile':
    case 'analyze': {
      const { values } = parseArgs({ args, options: {
        json: { type: 'boolean' },
        strict: { type: 'boolean' },
        device: { type: 'string' },
        release: { type: 'boolean' },
        rpk: { type: 'string' },
        'max-rpk-kb': { type: 'string' },
        'max-memory-mb': { type: 'string' },
        'max-image-kb': { type: 'string' },
        'no-color': { type: 'boolean' },
      } });
      const { runProfileCli } = require('../scripts/profile-build.js');
      runProfileCli({
        ...values,
        root: projectRoot,
        maxRpkKB: values['max-rpk-kb'] === undefined ? undefined : Number(values['max-rpk-kb']),
        maxMemoryMB: values['max-memory-mb'] === undefined ? undefined : Number(values['max-memory-mb']),
        maxImageKB: values['max-image-kb'] === undefined ? undefined : Number(values['max-image-kb']),
        noColor: Boolean(values['no-color']),
      });
      break;
    }
    case 'sim': {
      const { values } = parseArgs({ args, options: {
        dir: { type: 'string' },
        port: { type: 'string' },
        open: { type: 'boolean' },
      } });
      const { startSimulatorServer } = require('../simulator/server.js');
      const { close } = await startSimulatorServer({
        root: projectRoot,
        buildDir: values.dir,
        port: values.port ? Number(values.port) : undefined,
        open: Boolean(values.open),
      });
      process.once('SIGINT', close);
      process.once('SIGTERM', close);
      break;
    }
    case 'aiot-build': {
      const { values } = parseArgs({ args, options: {
        profile: { type: 'boolean' },
        device: { type: 'string' },
      } });
      build();
      const aiot = require.resolve('aiot-toolkit/lib/bin.js', { paths: [projectRoot, __dirname] });
      const result = spawnSync(process.execPath, [aiot, 'build', '--complete-feature'], { stdio: 'inherit' });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
      if (result.status === 0 && values.profile) {
        const { analyzeProject, formatCompactSummary } = require('../scripts/profile-build.js');
        console.log('\n' + formatCompactSummary(analyzeProject(projectRoot, { device: values.device })));
      }
      break;
    }
    case 'release':
      require('../scripts/release.js');
      break;
    default:
      throw new Error(`Unknown command "${command}". Run kovo --help for usage.`);
  }
}

main().catch((error) => {
  console.error(`kovo: ${error.message}`);
  process.exitCode = 1;
});
