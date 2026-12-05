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
  dev [--sim] [--port <port>] [--open]      Watch src-tsx/ and optionally preview in a browser
  dev:emulator, emulator                   Build and launch the Vela emulator
  sim [--dir <dir>] [--port <port>] [--open] Serve the browser simulator
  aiot-build                               Build a debug package with AIoT Toolkit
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
    case 'emulator':
      require('../scripts/dev-emulator.js');
      break;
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
      build();
      const aiot = require.resolve('aiot-toolkit/lib/bin.js', { paths: [projectRoot, __dirname] });
      const result = spawnSync(process.execPath, [aiot, 'build', '--complete-feature'], { stdio: 'inherit' });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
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
