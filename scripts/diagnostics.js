const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');

const MIN_API_LEVELS = {
  '@system.app': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.router': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.device': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.storage': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.prompt': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.vibrator': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.brightness': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.battery': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.file': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.fetch': { minPlatformVersion: 1000, minAPILevel: 1, note: 'Not supported on Redmi Watch 4 or Xiaomi Smart Band models' },
  '@system.request': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.sensor': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.network': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.configuration': { minPlatformVersion: 1000, minAPILevel: 1 },
  '@system.interconnect': { minPlatformVersion: 1000, minAPILevel: 2, note: 'Phone companion Bluetooth bridge (requires API level 2+)' },
  '@system.audio': { minPlatformVersion: 1000, minAPILevel: 2 },
  '@system.record': { minPlatformVersion: 1000, minAPILevel: 2 },
  '@system.geolocation': { minPlatformVersion: 1000, minAPILevel: 2 },
  '@system.zip': { minPlatformVersion: 1000, minAPILevel: 2 },
  '@system.crypto': { minPlatformVersion: 1000, minAPILevel: 2 },
  '@system.websocketfactory': { minPlatformVersion: 1000, minAPILevel: 2 },
  '@system.uploadtask': { minPlatformVersion: 1000, minAPILevel: 2 },
  '@system.downloadtask': { minPlatformVersion: 1000, minAPILevel: 2 },
  '@system.health': { minPlatformVersion: 1000, minAPILevel: 3 },
  '@system.fitness': { minPlatformVersion: 1000, minAPILevel: 3 },
  '@system.nfc': { minPlatformVersion: 1000, minAPILevel: 3 },
  '@system.bluetooth': { minPlatformVersion: 1000, minAPILevel: 3 },
  '@system.folme': { minPlatformVersion: 1000, minAPILevel: 3 },
};

const DEFAULT_MAX_ASSET_BYTES = 200 * 1024;

function extractSystemImports(source) {
  let ast;
  try {
    ast = parser.parse(source, {
      sourceType: 'module',
      plugins: ['jsx', 'typescript'],
      errorRecovery: true,
    });
  } catch (_) {
    // The compiler reports syntax errors separately.
    return [];
  }

  return ast.program.body
    .filter((node) => node.type === 'ImportDeclaration' && node.source.value.startsWith('@system.'))
    .map(({ source: specifier }) => ({
      module: specifier.value,
      line: specifier.loc.start.line,
      column: specifier.loc.start.column + 1,
    }));
}

function validateApiLevels({ source, imports = extractSystemImports(source), manifest = {} }) {
  const warnings = [];
  const { minPlatformVersion, minAPILevel } = manifest;
  for (const entry of imports) {
    const { module, line, column } = typeof entry === 'string' ? { module: entry } : entry;
    const requirement = MIN_API_LEVELS[module];
    if (!requirement) continue;
    const { minPlatformVersion: requiredPlatformVersion, minAPILevel: requiredApiLevel } = requirement;
    const warn = (code, message) => warnings.push({
      code, severity: 'warning', module, requiredPlatformVersion, requiredApiLevel, line, column, message,
    });

    if (typeof minPlatformVersion === 'number' && minPlatformVersion < requiredPlatformVersion) {
      warn('MIN_PLATFORM_VERSION', `${module} requires minPlatformVersion ${requiredPlatformVersion} (manifest sets ${minPlatformVersion}).`);
    }
    if (typeof minAPILevel === 'number' && minAPILevel < requiredApiLevel) {
      warn('MIN_API_LEVEL', `${module} requires minAPILevel ${requiredApiLevel} (manifest sets ${minAPILevel}).`);
    } else if (minAPILevel === undefined && requiredApiLevel >= 2) {
      warn('MIN_API_LEVEL', `${module} requires minAPILevel ${requiredApiLevel}. Set "minAPILevel": ${requiredApiLevel} in src-tsx/manifest.json.`);
    }
  }
  return warnings;
}

function checkAssetSizes(resourcesDir, { maxBytes = DEFAULT_MAX_ASSET_BYTES } = {}) {
  const warnings = [];
  if (!fs.existsSync(resourcesDir)) return warnings;

  function scan(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scan(fullPath);
      } else if (entry.isFile()) {
        const { size: sizeBytes } = fs.statSync(fullPath);
        if (sizeBytes <= maxBytes) continue;
        const file = path.relative(resourcesDir, fullPath);
        const sizeKB = (sizeBytes / 1024).toFixed(2);
        const maxKB = (maxBytes / 1024).toFixed(2);
        warnings.push({
          code: 'ASSET_SIZE_LIMIT',
          severity: 'warning',
          file,
          sizeBytes,
          maxBytes,
          message: `Asset ${file} is ${sizeKB} KB, above the ${maxKB} KB limit. Run kovo profile, try --enable-image-png8 for PNGs, or resize to the watch resolution.`,
        });
      }
    }
  }

  scan(resourcesDir);
  return warnings;
}

/** Format a source location with one-based line and column numbers. */
function formatCodeFrame(source, loc, filename, message) {
  if (!loc) return `${filename}: ${message}`;
  const { line, column } = loc;
  const header = `${filename}:${line}:${column}: ${message}`;
  const sourceLine = source.split(/\r?\n/)[line - 1];
  if (sourceLine === undefined) return header;
  const indent = sourceLine.slice(0, column - 1).replace(/[^\t]/g, ' ');
  return `${header}\n${sourceLine}\n${indent}^`;
}

module.exports = {
  MIN_API_LEVELS,
  DEFAULT_MAX_ASSET_BYTES,
  extractSystemImports,
  validateApiLevels,
  checkAssetSizes,
  formatCodeFrame,
};
