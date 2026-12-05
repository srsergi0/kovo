const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

const KB = 1024;
const MB = KB * KB;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const imageFormats = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' };

function jpegDimensions(buffer) {
  let offset = 2;
  while (offset < buffer.length && buffer[offset++] === 0xff) {
    while (buffer[offset] === 0xff) offset++;
    const marker = buffer[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buffer.length) break;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      return { width: buffer.readUInt16BE(offset + 5), height: buffer.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
  return {};
}

function webpDimensions(buffer) {
  const end = buffer.readUInt32LE(4) + 8;
  if (end > buffer.length) return {};
  for (let offset = 12; offset + 8 <= end;) {
    const type = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > end) break;
    if (type === 'VP8X' && size >= 10) {
      return { width: 1 + buffer.readUIntLE(start + 4, 3), height: 1 + buffer.readUIntLE(start + 7, 3) };
    }
    if (type === 'VP8L' && size >= 5 && buffer[start] === 0x2f) {
      const bits = buffer.readUInt32LE(start + 1);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    if (type === 'VP8 ' && size >= 10 && !(buffer[start] & 1)
      && buffer.subarray(start + 3, start + 6).equals(Buffer.from([0x9d, 1, 0x2a]))) {
      return { width: buffer.readUInt16LE(start + 6) & 0x3fff, height: buffer.readUInt16LE(start + 8) & 0x3fff };
    }
    offset = start + size + (size % 2);
  }
  return {};
}

function readImageMetadata(filePath) {
  let format = imageFormats[path.extname(filePath).toLowerCase()] ?? 'unknown';
  let fileBytes = 0;
  let metadata = {};
  try {
    fileBytes = fs.statSync(filePath).size;
    const buffer = fs.readFileSync(filePath);
    if (buffer.subarray(0, 8).equals(pngSignature)) {
      format = 'png';
      if (buffer.length >= 33 && buffer.readUInt32BE(8) === 13 && buffer.toString('ascii', 12, 16) === 'IHDR') {
        const colorType = buffer[25];
        metadata = {
          width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20),
          bitDepth: buffer[24], colorType, isIndexedPng8: colorType === 3,
        };
      }
    } else if (buffer[0] === 0xff && buffer[1] === 0xd8) {
      format = 'jpeg';
      metadata = jpegDimensions(buffer);
    } else if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
      format = 'webp';
      metadata = webpDimensions(buffer);
    }
  } catch (error) {
    if (!error.code) throw error;
  }
  if (!metadata.width || !metadata.height) {
    return { width: null, height: null, decodedRgbaBytes: 0, format, fileBytes };
  }
  return { ...metadata, decodedRgbaBytes: metadata.width * metadata.height * 4, format, fileBytes };
}

function inspectRpkArchive(rpkPath) {
  const result = { fileBytes: 0, entryCount: 0, entries: [], totalUncompressedBytes: 0 };
  try {
    result.fileBytes = fs.statSync(rpkPath).size;
    const buffer = fs.readFileSync(rpkPath);
    // The ZIP comment may span up to 65,535 bytes.
    for (let end = buffer.length - 22; end >= Math.max(0, buffer.length - 65557); end--) {
      if (buffer.readUInt32LE(end) !== 0x06054b50 || end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length) continue;
      const entryCount = buffer.readUInt16LE(end + 10);
      const start = buffer.readUInt32LE(end + 16);
      const limit = start + buffer.readUInt32LE(end + 12);
      if (limit > end || buffer.readUInt32LE(end + 4) !== 0 || buffer.readUInt16LE(end + 8) !== entryCount) continue;
      const entries = [];
      let offset = start;
      while (entries.length < entryCount && offset + 46 <= limit && buffer.readUInt32LE(offset) === 0x02014b50) {
        const nameStart = offset + 46;
        const nameEnd = nameStart + buffer.readUInt16LE(offset + 28);
        const next = nameEnd + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
        if (next > limit) break;
        entries.push({
          name: buffer.toString('utf8', nameStart, nameEnd),
          compressedBytes: buffer.readUInt32LE(offset + 20),
          uncompressedBytes: buffer.readUInt32LE(offset + 24),
        });
        offset = next;
      }
      if (entries.length === entryCount) {
        return { ...result, entryCount, entries, totalUncompressedBytes: entries.reduce((sum, entry) => sum + entry.uncompressedBytes, 0) };
      }
    }
  } catch (error) {
    if (!error.code) throw error;
  }
  return result;
}

const fallbackProfiles = [
  ['round-466', 466, 466],
  ['round-480', 480, 480],
  ['rect-432x514', 432, 514],
  ['rect-390x450', 390, 450],
  ['rect-336x480', 336, 480, 512, 6],
  ['band-212x520', 212, 520, 512, 6],
  ['band-192x490', 192, 490, 512, 6],
].map(([id, screenWidth, screenHeight, rpkBudgetKB = 1024, memoryBudgetMB = 8]) => ({
  id, screenWidth, screenHeight, rpkBudgetKB, memoryBudgetMB,
}));

function deviceProfile(id) {
  if (!id) return null;
  const fallback = fallbackProfiles.find(profile => profile.id === id.toLowerCase());
  const modulePath = path.join(__dirname, 'devices.js');
  if (fs.existsSync(modulePath)) {
    const { getDeviceProfile } = require(modulePath);
    const profile = getDeviceProfile?.(id);
    if (profile) {
      return { ...fallback, ...profile, screenWidth: profile.screenWidth ?? profile.width, screenHeight: profile.screenHeight ?? profile.height };
    }
  }
  if (!fallback) throw new Error('Unknown device profile: ' + id);
  return fallback;
}

function readManifest(root, buildDir) {
  for (const dir of [buildDir, path.join(root, 'src'), path.join(root, 'src-tsx'), root]) {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
  }
  return {};
}

function listFiles(dir, recursive = true) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
  return entries.flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isFile()) return [file];
    return recursive && entry.isDirectory() ? listFiles(file) : [];
  }).sort();
}

function findRpk(files, manifest, release) {
  const sorted = files.map(file => ({ file, mtime: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file)).map(item => item.file);
  const matchesMode = file => {
    const debug = path.basename(file).slice(0, -4).split('.').includes('debug');
    return release === undefined || debug === !release;
  };
  const { package: pkg, versionName } = manifest;
  const exact = pkg && versionName ? [
    pkg + '.debug.' + versionName + '.rpk',
    pkg + '.release.' + versionName + '.rpk',
    pkg + '.' + versionName + '.rpk',
  ] : [];
  return sorted.find(file => exact.includes(path.basename(file)) && matchesMode(file))
    ?? sorted.find(matchesMode) ?? sorted[0] ?? null;
}

function positiveBudget(value, fallback, name) {
  const budget = value ?? fallback;
  if (!Number.isFinite(budget) || budget <= 0) throw new Error(name + ' must be a positive number');
  return budget;
}

function budgetStatus(bytes, budget, failRatio) {
  const ratio = bytes / budget;
  return ratio > 1 || (failRatio < 1 && ratio >= failRatio) ? 'fail' : ratio >= 0.7 ? 'warn' : 'ok';
}

function analyzeProject(root, options = {}) {
  root = path.resolve(root);
  const buildDir = path.resolve(root, options.buildDir ?? 'build');
  const buildMissing = !fs.statSync(buildDir, { throwIfNoEntry: false })?.isDirectory();
  const imageDir = buildMissing ? path.join(root, 'src') : buildDir;
  const manifest = readManifest(root, buildDir);
  const device = deviceProfile(options.device);
  const screenWidth = device?.screenWidth ?? 466;
  const screenHeight = device?.screenHeight ?? 466;
  const maxRpkKB = positiveBudget(options.maxRpkKB, device?.rpkBudgetKB || 1024, 'maxRpkKB');
  const maxImageKB = positiveBudget(options.maxImageKB, 200, 'maxImageKB');
  const maxMemoryMB = positiveBudget(options.maxMemoryMB, device?.memoryBudgetMB || 8, 'maxMemoryMB');
  const warnings = [];
  const errors = [];
  function diagnose(code, severity, message, file, suggestion) {
    (severity === 'error' ? errors : warnings).push({ code, severity, message, file, suggestion });
  }

  const distFiles = listFiles(path.join(root, 'dist'), false).filter(file => file.endsWith('.rpk'));
  const rpkPath = options.rpk ? path.resolve(root, options.rpk) : findRpk(distFiles, manifest, options.release);
  let rpk = null;
  if (rpkPath && fs.statSync(rpkPath, { throwIfNoEntry: false })?.isFile()) {
    const archive = inspectRpkArchive(rpkPath);
    const budgetBytes = maxRpkKB * KB;
    rpk = {
      ...archive, path: rpkPath, filename: path.basename(rpkPath),
      sizeKB: archive.fileBytes / KB, budgetBytes,
      percent: Math.round(100 * archive.fileBytes / budgetBytes),
      compressionRatio: archive.totalUncompressedBytes ? archive.fileBytes / archive.totalUncompressedBytes : null,
      status: budgetStatus(archive.fileBytes, budgetBytes, 1),
    };
    if (rpk.status !== 'ok') {
      diagnose(rpk.status === 'fail' ? 'RPK_SIZE_FAIL' : 'RPK_SIZE_WARN', rpk.status === 'fail' ? 'error' : 'warning',
        'Package uses ' + rpk.percent + '% of its size budget.', rpk.filename,
        'Run kovo release and reduce bundled resources.');
    }
  } else if (options.rpk) {
    diagnose('RPK_NOT_FOUND', 'warning', 'The requested package could not be found.', rpkPath, 'Check the --rpk path.');
  }
  if (buildMissing && !distFiles.length && !rpk) {
    diagnose('MISSING_BUILD_ARTIFACTS', 'warning', 'No build directory or package found.', null,
      'Run kovo aiot-build to generate build artifacts.');
  }

  const buildFiles = listFiles(buildDir);
  const jsBundles = buildFiles.filter(file => file.endsWith('.js')).map(file => {
    const relative = path.relative(buildDir, file).split(path.sep).join('/');
    const kind = relative === 'app.js' ? 'app' : relative.startsWith('pages/') ? 'page' : 'other';
    const fileBytes = fs.statSync(file).size;
    const statefulComponentCount = kind === 'page'
      ? (fs.readFileSync(file, 'utf8').match(/\b__cc__\b/g) ?? []).length : 0;
    if (kind === 'page' && fileBytes > 128 * KB) {
      diagnose('PAGE_JS_LARGE', 'warning', 'Page bundle exceeds 128 KB.', relative,
        'Reduce page dependencies and move optional features to separate pages.');
    }
    return { path: relative, kind, fileBytes, statefulComponentCount };
  }).sort((a, b) => b.fileBytes - a.fileBytes);
  const pages = jsBundles.filter(bundle => bundle.kind === 'page');
  const appJsBytes = jsBundles.find(bundle => bundle.kind === 'app')?.fileBytes ?? 0;
  const heaviestPageJsBytes = pages[0]?.fileBytes ?? 0;
  // The heuristic budgets one active page. Use the highest component count across all pages.
  const statefulComponentCount = pages.reduce((max, page) => Math.max(max, page.statefulComponentCount), 0);

  const images = (buildMissing ? listFiles(imageDir) : buildFiles)
    .filter(file => Object.hasOwn(imageFormats, path.extname(file).toLowerCase()))
    .map(file => ({ path: path.relative(imageDir, file).split(path.sep).join('/'), ...readImageMetadata(file) }))
    .sort((a, b) => b.decodedRgbaBytes - a.decodedRgbaBytes || b.fileBytes - a.fileBytes);
  for (const image of images) {
    if (image.fileBytes > maxImageKB * KB) {
      diagnose('IMAGE_SIZE_LIMIT', image.fileBytes > 2 * maxImageKB * KB ? 'error' : 'warning',
        'Image exceeds the ' + maxImageKB + ' KB file size limit.', image.path,
        'Resize or compress the image, or run kovo release (uses --enable-image-png8).');
    }
    if (image.width > screenWidth || image.height > screenHeight) {
      diagnose('IMAGE_OVERSIZED_DIMENSIONS', 'warning',
        'Image exceeds the target screen dimensions (' + screenWidth + '×' + screenHeight + ').',
        image.path, 'Resize the asset to the target watch resolution.');
    }
    if (image.format === 'png' && image.isIndexedPng8 === false && image.fileBytes >= 16 * KB) {
      diagnose('IMAGE_NON_PNG8', 'warning', 'PNG uses non-indexed color.', image.path,
        'Run kovo release (uses --enable-image-png8) to reduce the packaged PNG size.');
    }
  }

  const runtimeBaseBytes = 1.5 * MB;
  const jsHeapBytes = (appJsBytes + heaviestPageJsBytes) * 4;
  const viewModelBytes = (1 + statefulComponentCount) * 64 * KB;
  const imageTextureBytes = images.reduce((sum, image) => sum + image.decodedRgbaBytes, 0);
  const largestImageRgbaBytes = images[0]?.decodedRgbaBytes ?? 0;
  const estimatedBytes = runtimeBaseBytes + jsHeapBytes + viewModelBytes + imageTextureBytes;
  const budgetBytes = maxMemoryMB * MB;
  const memory = {
    runtimeBaseBytes, jsHeapBytes, viewModelBytes, imageTextureBytes, largestImageRgbaBytes,
    estimatedBytes, budgetBytes, appJsBytes, heaviestPageJsBytes, statefulComponentCount,
    runtimeBaseMB: runtimeBaseBytes / MB, jsHeapMB: jsHeapBytes / MB, viewModelMB: viewModelBytes / MB,
    imageTextureMB: imageTextureBytes / MB, largestImageRgbaMB: largestImageRgbaBytes / MB,
    estimatedMB: estimatedBytes / MB, budgetMB: maxMemoryMB,
    percent: Math.round(100 * estimatedBytes / budgetBytes),
    status: budgetStatus(estimatedBytes, budgetBytes, 0.9),
  };
  if (memory.status !== 'ok') {
    diagnose(memory.status === 'fail' ? 'MEMORY_BUDGET_FAIL' : 'MEMORY_BUDGET_WARN',
      memory.status === 'fail' ? 'error' : 'warning',
      'Estimated QuickJS memory uses ' + memory.percent + '% of its budget.', null,
      'Resize large textures, reduce page JS, or reduce stateful components on the active page.');
  }
  return {
    root, buildDir, buildMissing, imageDir, appName: manifest.name ?? null, package: manifest.package ?? null,
    device, screenWidth, screenHeight, maxRpkKB, maxImageKB, maxMemoryMB,
    rpk, jsBundles, pages, images, memory, warnings, errors,
    status: errors.length ? 'fail' : warnings.length ? 'warn' : 'ok',
  };
}

function bar(percent) {
  const filled = Math.min(20, Math.round(percent / 5));
  return '[' + '█'.repeat(filled) + '░'.repeat(20 - filled) + '] ' + percent + '%';
}

function kb(bytes) {
  return (bytes / KB).toFixed(1) + ' KB';
}

function formatCompactSummary(report) {
  const { rpk, memory, status } = report;
  const packageLine = rpk ? 'RPK ' + rpk.filename + ' · ' + kb(rpk.fileBytes) + ' (' + rpk.percent + '%)'
    : 'RPK unavailable';
  return [
    packageLine,
    'QuickJS memory estimate ' + memory.estimatedMB.toFixed(2) + ' / ' + memory.budgetMB.toFixed(1)
      + ' MB (' + memory.percent + '%)',
    'Profile ' + status.toUpperCase() + ' · ' + report.warnings.length + ' warnings, ' + report.errors.length + ' errors',
  ].join('\n');
}

function table(headers, rows) {
  const widths = headers.map((header, i) => rows.reduce((max, row) => Math.max(max, row[i].length), header.length));
  return [headers, ...rows].map(row => row.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd());
}

function formatReport(report, { color = true } = {}) {
  const { rpk, memory } = report;
  const paint = (str, status) => {
    const colors = { ok: 32, warn: 33, fail: 31 };
    return color ? '\x1b[' + colors[status] + 'm' + str + '\x1b[0m' : str;
  };
  const target = report.screenWidth + '×' + report.screenHeight;
  const app = [report.appName, report.package].filter(Boolean).join(' · ') || 'Kovo project';
  const lines = [
    app + ' · ' + paint(report.status.toUpperCase(), report.status),
    'Target ' + (report.device ? (report.device.name ?? report.device.id) + ' · ' : '') + target,
    rpk ? 'RPK ' + rpk.filename + ' · ' + kb(rpk.fileBytes) + ' · ' + rpk.entryCount + ' entries'
      : 'RPK unavailable',
  ];
  if (rpk) lines.push('    ' + paint(bar(rpk.percent), rpk.status) + ' of ' + kb(rpk.budgetBytes));
  lines.push(
    '',
    'QuickJS memory estimate · ' + memory.estimatedMB.toFixed(2) + ' MB',
    '    ' + paint(bar(memory.percent), memory.status) + ' of ' + memory.budgetMB.toFixed(1) + ' MB',
    '    Runtime base         ' + kb(memory.runtimeBaseBytes),
    '    JS bytecode/heap     ' + kb(memory.jsHeapBytes),
    '    ViewModels           ' + kb(memory.viewModelBytes),
    '    Decoded RGBA images  ' + kb(memory.imageTextureBytes),
    '',
    'JS bundles',
    ...table(['File', 'Kind', 'Disk', '__cc__'], report.jsBundles.map(bundle => [
      bundle.path, bundle.kind, kb(bundle.fileBytes), String(bundle.statefulComponentCount),
    ])),
    '',
    report.buildMissing ? 'Images (src/ fallback, build directory missing)' : 'Images',
    ...table(['File', 'Dimensions', 'Disk', 'RGBA RAM', 'Format'], report.images.map(image => [
      image.path, image.width ? image.width + '×' + image.height : 'unknown',
      kb(image.fileBytes), kb(image.decodedRgbaBytes), image.isIndexedPng8 ? 'PNG-8' : image.format.toUpperCase(),
    ])),
  );
  if (report.errors.length || report.warnings.length) {
    lines.push('', 'Diagnostics');
    for (const diagnostic of [...report.errors, ...report.warnings]) {
      const status = diagnostic.severity === 'error' ? 'fail' : 'warn';
      lines.push('  ' + paint(diagnostic.code, status) + (diagnostic.file ? ' · ' + diagnostic.file : ''),
        '    ' + diagnostic.message + ' ' + diagnostic.suggestion);
    }
  }
  return lines.join('\n');
}

function runProfileCli(options = {}) {
  const report = analyzeProject(options.root ?? process.cwd(), options);
  console.log(options.json ? JSON.stringify(report, null, 2) : formatReport(report, {
    color: options.color ?? (!options.noColor && Boolean(process.stdout.isTTY) && !process.env.NO_COLOR),
  }));
  if (options.strict && report.status === 'fail') process.exitCode = 1;
  return report;
}

if (require.main === module) {
  try {
    const { values } = parseArgs({ options: {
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
    runProfileCli({
      ...values,
      maxRpkKB: values['max-rpk-kb'] === undefined ? undefined : Number(values['max-rpk-kb']),
      maxMemoryMB: values['max-memory-mb'] === undefined ? undefined : Number(values['max-memory-mb']),
      maxImageKB: values['max-image-kb'] === undefined ? undefined : Number(values['max-image-kb']),
      noColor: values['no-color'],
    });
  } catch (error) {
    console.error('kovo profile: ' + error.message);
    process.exitCode = 1;
  }
}

module.exports = { readImageMetadata, inspectRpkArchive, analyzeProject, formatReport, formatCompactSummary, runProfileCli };
