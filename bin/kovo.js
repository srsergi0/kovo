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
  dev                                      Build and watch src-tsx/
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

try {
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
    case 'dev':
      require('../scripts/dev.js');
      break;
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
      process.argv.splice(2);
      if (values.dir !== undefined) process.argv.push('--dir', values.dir);
      if (values.port !== undefined) process.argv.push('--port', values.port);
      if (values.open) process.argv.push('--open');
      require('../simulator/server.js');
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
} catch (error) {
  console.error(`kovo: ${error.message}`);
  process.exitCode = 1;
}
