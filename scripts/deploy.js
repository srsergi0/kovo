const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { isIPv4, isIPv6 } = require('node:net');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { getDeviceProfile, formatDeviceTable, checkDeviceCompatibility } = require('./devices.js');

function resolveRpkArtifact({ root = process.cwd(), rpk, release = false } = {}) {
  const generated = path.resolve(root, 'src/manifest.json');
  const source = path.resolve(root, 'src-tsx/manifest.json');
  const manifestPath = fs.existsSync(generated) ? generated : source;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read project manifest at ${manifestPath}: ${error.message}`, { cause: error });
  }
  const { package: packageName, name = packageName, versionName, versionCode } = manifest ?? {};
  if (typeof packageName !== 'string' || !/^[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/.test(packageName)) {
    throw new Error(`Invalid package name in ${manifestPath}`);
  }

  let rpkPath;
  if (rpk !== undefined) {
    rpkPath = path.resolve(root, rpk);
    if (!fs.statSync(rpkPath, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`RPK file not found: ${rpkPath}`);
    }
  } else {
    const dist = path.resolve(root, 'dist');
    const prefix = `${packageName}.${release ? 'release' : 'debug'}.`;
    const exact = `${prefix}${versionName}.rpk`;
    const entries = fs.existsSync(dist) ? fs.readdirSync(dist) : [];
    const files = entries.filter((file) => file.endsWith('.rpk')).map((file) => ({
      file, stat: fs.statSync(path.join(dist, file), { throwIfNoEntry: false }),
    })).filter(({ stat }) => stat?.isFile());
    files.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs || a.file.localeCompare(b.file));
    const selected = files.find(({ file }) => file === exact)
      ?? files.find(({ file }) => file.startsWith(prefix))
      ?? (release ? undefined : files[0]);
    if (!selected) {
      throw new Error(`No ${release ? 'release ' : ''}.rpk found in ${dist}. Run "kovo aiot-build" first, or pass --build${release ? ' --release' : ''}.`);
    }
    rpkPath = path.join(dist, selected.file);
  }

  // Snapshot the bytes so every response matches the advertised digest, even after a rebuild.
  const bytes = fs.readFileSync(rpkPath);
  return {
    manifest, packageName, name, versionName, versionCode, rpkPath,
    fileName: path.basename(rpkPath), sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), bytes,
  };
}

// Byte-mode QR encoding, adapted from simulator/public/widgets.js.
const QR_VERSIONS = [
  [19, 1, 7, []], [34, 1, 10, [6, 18]], [55, 1, 15, [6, 22]],
  [80, 1, 20, [6, 26]], [108, 1, 26, [6, 30]], [136, 2, 18, [6, 34]],
  [156, 2, 20, [6, 22, 38]], [194, 2, 24, [6, 24, 42]],
  [232, 2, 30, [6, 26, 46]], [274, 4, 18, [6, 28, 50]],
];

function qrMultiply(a, b) {
  let product = 0;
  while (b) {
    if (b & 1) product ^= a;
    a = (a << 1) ^ (a & 0x80 ? 0x11d : 0);
    b >>>= 1;
  }
  return product;
}

function qrParity(data, length) {
  // Build the generator polynomial with roots alpha^0 through alpha^(length-1).
  let generator = [1];
  let root = 1;
  for (let i = 0; i < length; i++) {
    const next = [...generator, 0];
    generator.forEach((coefficient, j) => next[j + 1] ^= qrMultiply(coefficient, root));
    generator = next;
    root = qrMultiply(root, 2);
  }
  const dividend = data.concat(Array(length).fill(0));
  for (let i = 0; i < data.length; i++) {
    const coefficient = dividend[i];
    generator.forEach((value, j) => dividend[i + j] ^= qrMultiply(value, coefficient));
  }
  return dividend.slice(data.length);
}

function qrCodewords(bytes, version, capacity, blockCount, parityLength) {
  const bits = [];
  const append = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  if (bytes.some((byte) => byte >= 128)) {
    append(7, 4); // Extended Channel Interpretation
    append(26, 8); // UTF-8
  }
  append(4, 4);
  append(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((byte) => append(byte, 8));
  append(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    data.push(value);
  }
  for (let i = 0; data.length < capacity; i++) data.push(i % 2 ? 0x11 : 0xec);
  const blocks = [];
  const parity = [];
  let offset = 0;
  for (let i = 0; i < blockCount; i++) {
    const length = Math.floor(capacity / blockCount) + Number(i >= blockCount - capacity % blockCount);
    const block = data.slice(offset, offset + length);
    blocks.push(block);
    parity.push(qrParity(block, parityLength));
    offset += length;
  }
  const interleave = (rows) => {
    const result = [];
    for (let i = 0; i < rows.at(-1).length; i++) {
      for (const row of rows) if (i < row.length) result.push(row[i]);
    }
    return result;
  };
  return interleave(blocks).concat(interleave(parity));
}

function qrBch(value, polynomial, shift) {
  const highBit = 1 << shift;
  let remainder = value;
  for (let i = 0; i < shift; i++) remainder = (remainder << 1) ^ ((remainder << 1) & highBit ? polynomial : 0);
  return (value << shift) | remainder;
}

function qrFormat(matrix, mask) {
  const size = matrix.length;
  const format = qrBch(8 | mask, 0x537, 10) ^ 0x5412;
  const bit = (i) => Boolean((format >>> i) & 1);
  for (let i = 0; i < 6; i++) matrix[i][8] = bit(i);
  matrix[7][8] = bit(6);
  matrix[8][8] = bit(7);
  matrix[8][7] = bit(8);
  for (let i = 9; i < 15; i++) matrix[8][14 - i] = bit(i);
  for (let i = 0; i < 8; i++) matrix[8][size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) matrix[size - 15 + i][8] = bit(i);
  matrix[size - 8][8] = true;
}

function qrPatterns(size, version, alignments) {
  const matrix = Array.from({ length: size }, () => Array(size).fill(null));
  for (let i = 0; i < size; i++) matrix[6][i] = matrix[i][6] = i % 2 === 0;
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        if (cy + dy >= 0 && cy + dy < size && cx + dx >= 0 && cx + dx < size) {
          matrix[cy + dy][cx + dx] = distance !== 2 && distance !== 4;
        }
      }
    }
  }
  const last = alignments.at(-1);
  for (const y of alignments) {
    for (const x of alignments) {
      if ((x === 6 && (y === 6 || y === last)) || (x === last && y === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) matrix[y + dy][x + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
      }
    }
  }
  if (version >= 7) {
    const bits = qrBch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const x = size - 11 + i % 3;
      const y = Math.floor(i / 3);
      matrix[y][x] = matrix[x][y] = Boolean((bits >>> i) & 1);
    }
  }
  qrFormat(matrix, 0);
  return matrix;
}

const QR_MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => x * y % 2 + x * y % 3 === 0,
  (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
];

function qrPenalty(matrix) {
  const size = matrix.length;
  let penalty = 0;
  let dark = 0;
  function linePenalty(line) {
    let run = 1;
    for (let i = 1; i < line.length; i++) {
      run = line[i] === line[i - 1] ? run + 1 : 1;
      if (run >= 5) penalty += run === 5 ? 3 : 1;
    }
    const bits = '0000' + line.map(Number).join('') + '0000';
    for (let i = 0; i <= bits.length - 11; i++) {
      const pattern = bits.slice(i, i + 11);
      if (pattern === '00001011101' || pattern === '10111010000') penalty += 40;
    }
  }
  for (let y = 0; y < size; y++) {
    linePenalty(matrix[y]);
    linePenalty(matrix.map((row) => row[y]));
    for (let x = 0; x < size; x++) {
      const value = matrix[y][x];
      dark += Number(value);
      if (x && y && matrix[y - 1][x] === value && matrix[y][x - 1] === value && matrix[y - 1][x - 1] === value) penalty += 3;
    }
  }
  return penalty + 10 * Math.floor(Math.abs(dark * 20 / (size * size) - 10));
}

function encodeQrMatrix(text) {
  if (typeof text !== 'string' || text.length === 0) throw new TypeError('QR text must be a non-empty string');
  const bytes = Buffer.from(text, 'utf8');
  const eciBits = bytes.some((byte) => byte >= 128) ? 12 : 0;
  const version = QR_VERSIONS.findIndex(([capacity], i) => bytes.length * 8 + eciBits + (i < 9 ? 12 : 20) <= capacity * 8) + 1;
  if (!version) throw new RangeError('QR value exceeds version 10-L byte capacity');
  const [capacity, blockCount, parityLength, alignments] = QR_VERSIONS[version - 1];
  const size = 17 + version * 4;
  const base = qrPatterns(size, version, alignments);
  const words = qrCodewords(bytes, version, capacity, blockCount, parityLength);
  const dataModules = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const y = upward ? size - 1 - i : i;
      for (const x of [right, right - 1]) if (base[y][x] === null) dataModules.push([x, y]);
    }
    upward = !upward;
  }
  let best;
  let bestPenalty = Infinity;
  QR_MASKS.forEach((mask, i) => {
    const matrix = base.map((row) => row.slice());
    qrFormat(matrix, i);
    dataModules.forEach(([x, y], index) => {
      const bit = (words[index >>> 3] >>> (7 - index % 8)) & 1;
      matrix[y][x] = Boolean(bit ^ Number(mask(x, y)));
    });
    const penalty = qrPenalty(matrix);
    if (penalty < bestPenalty) {
      best = matrix;
      bestPenalty = penalty;
    }
  });
  return { size, modules: best };
}

function renderQrTerminal(text, { invert = false, margin = 2 } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const lines = [];
  // Default to black modules on white so terminal themes cannot invert the QR.
  const colors = invert ? '107;30' : '40;97';
  const glyphs = ['█', '▄', '▀', ' '];
  for (let y = -margin; y < size + margin; y += 2) {
    let line = '';
    for (let x = -margin; x < size + margin; x++) {
      const top = Boolean(modules[y]?.[x]);
      const bottom = Boolean(modules[y + 1]?.[x]);
      line += glyphs[Number(top) + 2 * Number(bottom)];
    }
    lines.push(`\x1b[${colors}m${line}\x1b[0m`);
  }
  return lines.join('\n');
}

function renderQrSvg(text, { size = 240, margin = 2 } = {}) {
  const { size: moduleCount, modules } = encodeQrMatrix(text);
  const extent = moduleCount + 2 * margin;
  const pixels = modules.flatMap((row, y) => row.map((dark, x) => dark
    ? `M${x + margin} ${y + margin}h1v1h-1z` : '')).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="QR code" width="${Number(size)}" height="${Number(size)}" viewBox="0 0 ${extent} ${extent}" shape-rendering="crispEdges"><rect width="${extent}" height="${extent}" fill="white"/><path d="${pixels}" fill="black"/></svg>`;
}

function detectLanIp(interfaces = os.networkInterfaces()) {
  const addresses = Object.values(interfaces).flat().filter((entry) =>
    entry && !entry.internal && isIPv4(entry.address) && !entry.address.startsWith('127.'));
  return addresses.find(({ address }) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))?.address
    ?? addresses[0]?.address ?? '127.0.0.1';
}

function deploymentCompatibility(artifact, device) {
  if (device == null) return { profile: null, warnings: [] };
  const profile = getDeviceProfile(device);
  if (!profile) throw new Error(`Unknown device "${device}". Run kovo deploy --list-devices.`);
  return { profile, warnings: checkDeviceCompatibility(artifact.manifest, profile).warnings };
}

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, (char) => entities[char]);
}

function landingPage(artifact, profile, warnings, downloadPath, svg) {
  const name = escapeHtml(artifact.name);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} · Kovo Deploy</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f0f4f8;color:#17233a;font:16px/1.5 system-ui,sans-serif}
main{margin:clamp(0px,5vw,48px) auto;max-width:580px;background:#fff;padding:clamp(20px,5vw,40px);border-radius:20px}
h1{margin:0;line-height:1.15} p,dd{overflow-wrap:anywhere}
dt{font-weight:650} dd{margin:0 0 .65rem}
a{display:inline-block;background:#184ac4;color:white;text-decoration:none;border-radius:10px;padding:12px 18px;font-weight:650}
svg{display:block;max-width:100%;height:auto}
</style></head>
<body><main><h1>${name}</h1>
<dl><dt>Package</dt><dd>${escapeHtml(artifact.packageName)}</dd>
<dt>Version</dt><dd>${escapeHtml(artifact.versionName ?? 'Unknown')}</dd>
<dt>Size</dt><dd>${(artifact.sizeBytes / 1024).toFixed(2)} KB</dd>
<dt>SHA-256 prefix</dt><dd><code>${artifact.sha256.slice(0, 16)}</code></dd>
${profile ? `<dt>Device</dt><dd>${escapeHtml(profile.name)}</dd>` : ''}
</dl>
${warnings.length ? `<ul>${warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>` : ''}
<a href="${escapeHtml(downloadPath)}" download>Download RPK</a>
<h2>Install on your watch</h2>
<p>Connect your phone to the same Wi-Fi network as this computer and pair your watch over Bluetooth. In Mi Fitness, open Developer Tools → Scan QR / Install RPK. Scan the package QR from another screen or select the downloaded file in Install RPK, then confirm the Bluetooth transfer.</p>
${svg}</main></body></html>`;
}

async function startQrDeployServer({
  root, rpk, release, host = detectLanIp(), port = 8090, device, qrTarget = 'page', logger = console,
} = {}) {
  if (!['page', 'rpk'].includes(qrTarget)) throw new Error('--qr-target must be page or rpk');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be an integer from 0 to 65535');
  const urlHost = isIPv6(host) ? `[${host}]` : host;
  if (!/^(?:[a-zA-Z0-9.-]+|\[[a-zA-Z0-9:.]+\])$/.test(urlHost)) throw new Error('Pass a valid IP address or hostname to --host');
  const origin = new URL(`http://${urlHost}`);
  const artifact = resolveRpkArtifact({ root, rpk, release });
  const { profile, warnings } = deploymentCompatibility(artifact, device);
  const downloadPath = '/' + encodeURIComponent(artifact.fileName);
  const { fileName, sizeBytes, sha256, name, packageName, versionName, versionCode } = artifact;
  let page;
  let metadata;
  const server = http.createServer((req, res) => {
    const pathname = req.url.split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET') {
      if (pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
        return;
      }
      if (pathname === '/manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(metadata);
        return;
      }
      if (pathname === '/app.rpk' || pathname === downloadPath) {
        const fallbackName = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
        const utf8Name = encodeURIComponent(fileName).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
        const disposition = `attachment; filename="${fallbackName}"`
          + (fallbackName === fileName ? '' : `; filename*=UTF-8''${utf8Name}`);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': disposition,
          'Content-Length': sizeBytes,
        }).end(artifact.bytes);
        logger.log(`Downloaded ${fileName} by ${req.socket.remoteAddress}`);
        return;
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });
  let closing;
  const close = () => {
    closing ??= new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections?.();
    });
    return closing;
  };
  try {
    port = server.address().port;
    origin.port = String(port);
    const pageUrl = origin.href;
    const rpkUrl = new URL(downloadPath, origin).href;
    page = landingPage(artifact, profile, warnings, downloadPath, renderQrSvg(rpkUrl, { margin: 4 }));
    metadata = JSON.stringify({
      package: packageName, name, versionName: versionName ?? null, versionCode: versionCode ?? null,
      fileName, sizeBytes, sha256, rpkUrl, pageUrl, device: profile?.id ?? null, warnings,
    });
    logger.log(`${name} (${packageName}) v${versionName ?? '?'} · ${(sizeBytes / 1024).toFixed(2)} KB · SHA-256 ${sha256.slice(0, 16)}`);
    logger.log(`Phone page: ${pageUrl}\nRPK download: ${rpkUrl}`);
    warnings.forEach((warning) => (logger.warn ?? logger.log).call(logger, warning));
    logger.log(renderQrTerminal(qrTarget === 'rpk' ? rpkUrl : pageUrl, { margin: 4 }));
    return { server, port, host, pageUrl, rpkUrl, artifact, warnings, close };
  } catch (error) {
    await close();
    throw error;
  }
}

function parseAdbDevices(output) {
  return String(output).split(/\r?\n/).flatMap((line) => {
    const match = line.trim().match(/^(\S+)\s+(device|offline|unauthorized|recovery|sideload|bootloader|no permissions)(?:\s|$)/);
    return match ? [{ serial: match[1], state: match[2] }] : [];
  });
}

function deployViaAdb({
  root, rpk, release, serial, connect, device, dryRun = false,
  execAdb = (args) => execFileSync('adb', args, { encoding: 'utf8' }),
  logger = console,
} = {}) {
  const artifact = resolveRpkArtifact({ root, rpk, release });
  const { warnings } = deploymentCompatibility(artifact, device);
  function run(args) {
    try {
      return execAdb(args);
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('ADB was not found. Install Android platform-tools and add adb to PATH.', { cause: error });
      throw new Error(`adb ${args.join(' ')} failed: ${error.message}`, { cause: error });
    }
  }

  if (dryRun && !serial && connect) serial = connect;
  if (!dryRun && connect) {
    const result = run(['connect', connect]);
    if (/failed|unable|cannot/i.test(result)) throw new Error(`adb connect ${connect}: ${result.trim()}`);
  }
  if (!dryRun || !serial) {
    const devices = parseAdbDevices(run(['devices']));
    const ready = devices.filter(({ state }) => state === 'device');
    if (serial && !ready.some((entry) => entry.serial === serial)) {
      const state = devices.find((entry) => entry.serial === serial)?.state ?? 'missing';
      throw new Error(`ADB target ${serial} is ${state}. Check adb devices and authorize USB debugging or use adb connect.`);
    }
    if (!ready.length) {
      const states = devices.map((entry) => `${entry.serial} (${entry.state})`).join(', ');
      throw new Error(`No ready ADB devices${states ? `: ${states}` : ''}. Enable USB debugging, use adb connect, or use --qr for watches without ADB.`);
    }
    if (!serial && ready.length > 1) {
      throw new Error(`Multiple ADB devices. Select --serial from: ${ready.map((entry) => entry.serial).join(', ')}`);
    }
    serial ??= ready[0].serial;
  }

  const remotePath = `/data/app/${artifact.packageName}.rpk`;
  const target = ['-s', serial];
  const commands = [
    [...target, 'push', artifact.rpkPath, remotePath],
    [...target, 'shell', 'pm', 'install', remotePath],
    [...target, 'shell', 'am', 'stop', artifact.packageName],
    [...target, 'shell', 'am', 'start', artifact.packageName],
  ];
  warnings.forEach((warning) => (logger.warn ?? logger.log).call(logger, warning));
  if (dryRun) {
    if (connect) logger.log(`adb connect ${connect}`);
    commands.forEach((args) => logger.log(`adb ${args.map((arg) => /\s/.test(arg) ? JSON.stringify(arg) : arg).join(' ')}`));
  } else {
    run(commands[0]);
    const installed = run(commands[1]);
    if (/^\s*(?:Failure|Error)(?:\b|:)/im.test(installed)) {
      throw new Error(`ADB installation failed on ${serial}: ${installed.trim()}`);
    }
    try {
      run(commands[2]);
    } catch {
      // Vela can reject the stop command when the app has not started yet.
    }
    run(commands[3]);
    logger.log(`Started ${artifact.packageName} on ${serial}`);
  }
  return { serial, commands, dryRun, artifact, warnings };
}

function defaultWatchConfigPath() {
  return path.join(os.homedir(), '.config', 'kovo', 'watch.json');
}

function loadAstroboxWatchConfig({ watchConfig, env = process.env } = {}) {
  const configPath = watchConfig ? path.resolve(watchConfig) : (env.KOVO_WATCH_CONFIG || defaultWatchConfigPath());
  let fileConfig = {};
  if (fs.existsSync(configPath)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (error) {
      throw new Error(`Cannot parse watch config at ${configPath}: ${error.message}`, { cause: error });
    }
  } else if (watchConfig) {
    throw new Error(`Watch config file not found: ${configPath}`);
  }
  const addr = env.KOVO_WATCH_MAC || fileConfig.addr || fileConfig.mac;
  const authkey = env.KOVO_WATCH_AUTHKEY || fileConfig.authkey || fileConfig.token || fileConfig.encryptKey;
  if (!addr || !authkey) {
    throw new Error(
      `Missing watch credentials for --astrobox-connect. Create ${configPath} with {"name","addr","authkey"} (chmod 600) or set KOVO_WATCH_MAC and KOVO_WATCH_AUTHKEY.`
    );
  }
  return {
    configPath,
    name: env.KOVO_WATCH_NAME || fileConfig.name || 'Xiaomi Watch',
    addr: String(addr).toUpperCase(),
    authkey: String(authkey).trim(),
    kind: env.KOVO_WATCH_KIND || fileConfig.kind || 'xiaomi',
    connectType: env.KOVO_WATCH_TRANSPORT || fileConfig.connectType || 'SPP',
    sarVersion: String(env.KOVO_WATCH_SAR_VERSION || fileConfig.sarVersion || '2'),
  };
}

function formatAstroboxCommand(args) {
  const safe = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--authkey' && i + 1 < args.length) {
      safe.push('--authkey', '<REDACTED>');
      i++;
    } else {
      safe.push(/\s/.test(args[i]) ? JSON.stringify(args[i]) : args[i]);
    }
  }
  return `astrobox-cli ${safe.join(' ')}`;
}

async function deployViaAstrobox({
  root, rpk, release, device, astroboxDevice, astroboxConnect = false, watchConfig, wait = true, dryRun = false,
  settleMs = 2500,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  execAstrobox = (args) => execFileSync(process.platform === 'win32' ? 'astrobox-cli.cmd' : 'astrobox-cli', args, { stdio: 'inherit' }),
  execAstroboxCapture = (args) => execFileSync(process.platform === 'win32' ? 'astrobox-cli.cmd' : 'astrobox-cli', args, { encoding: 'utf8' }),
  logger = console,
} = {}) {
  const artifact = resolveRpkArtifact({ root, rpk, release });
  const { warnings } = deploymentCompatibility(artifact, device);
  const args = ['install', artifact.rpkPath];
  if (astroboxDevice) args.push('--device', astroboxDevice);
  if (wait) args.push('--wait');

  let connectArgs = null;
  let watchProfile = null;
  if (astroboxConnect) {
    watchProfile = loadAstroboxWatchConfig({ watchConfig });
    connectArgs = [
      'device', 'connect',
      '--name', watchProfile.name,
      '--addr', watchProfile.addr,
      '--kind', watchProfile.kind,
      '--connectType', watchProfile.connectType,
      '--sarVersion', watchProfile.sarVersion,
      '--authkey', watchProfile.authkey,
    ];
  }

  warnings.forEach((warning) => (logger.warn ?? logger.log).call(logger, warning));
  if (dryRun) {
    if (connectArgs) logger.log(formatAstroboxCommand(connectArgs));
    logger.log(formatAstroboxCommand(args));
    return {
      command: args,
      connectCommand: connectArgs ? connectArgs.map((arg, idx, arr) => arr[idx - 1] === '--authkey' ? '<REDACTED>' : arg) : null,
      dryRun: true, wait, astroboxDevice: astroboxDevice ?? null, artifact, warnings,
    };
  }

  if (connectArgs) {
    let alreadyConnected = false;
    try {
      const status = execAstroboxCapture(['status']);
      alreadyConnected = status.toUpperCase().includes(watchProfile.addr) && /\[connected\]/i.test(status);
    } catch {
      // Fall through to connect attempt so real errors surface clearly.
    }
    if (alreadyConnected) {
      logger.log(`Watch ${watchProfile.name} (${watchProfile.addr}) is already connected in AstroBox.`);
    } else {
      logger.log(`Connecting ${watchProfile.name} (${watchProfile.addr}) via ${watchProfile.connectType} (SAR v${watchProfile.sarVersion})...`);
      try {
        execAstrobox(connectArgs);
      } catch (error) {
        if (error.code === 'ENOENT') {
          throw new Error('astrobox-cli was not found. Install it from AstralSightStudios/AstroBoxCli (Local API v2) and open AstroBox.', { cause: error });
        }
        // On macOS, the first SPP connect pairs the watch and can exceed the 15s L1 deadline; a single retry succeeds immediately.
        if (/exceeded the deadline/i.test(error.message || '')) {
          logger.log('Initial Bluetooth SPP pairing timed out; retrying connection once...');
          execAstrobox(connectArgs);
        } else {
          const safeMessage = String(error.message || '').replace(/(--authkey\s+)\S+/gi, '$1<REDACTED>');
          throw new Error(`astrobox-cli device connect failed: ${safeMessage}`, { cause: error });
        }
      }
      if (settleMs > 0) {
        logger.log(`Waiting ${(settleMs / 1000).toFixed(1)}s for Bluetooth SAR session to settle...`);
        await sleep(settleMs);
      }
    }
  }

  logger.log(`Installing ${artifact.fileName} (${(artifact.sizeBytes / 1024).toFixed(2)} KB) via AstroBox...`);
  try {
    execAstrobox(args);
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('astrobox-cli was not found. Install it with "npm install -g astrobox-cli" and open AstroBox with your watch connected.', { cause: error });
    }
    throw new Error(
      `astrobox-cli install failed (make sure AstroBox is open, your watch is connected, and try --no-wait on AstroBox v2.2.6): ${error.message}`,
      { cause: error }
    );
  }
  logger.log(wait
    ? `Installed ${artifact.packageName} via AstroBox`
    : `Queued ${artifact.packageName} in AstroBox`);
  return {
    command: args,
    connectCommand: connectArgs ? connectArgs.map((arg, idx, arr) => arr[idx - 1] === '--authkey' ? '<REDACTED>' : arg) : null,
    dryRun: false, wait, astroboxDevice: astroboxDevice ?? null, artifact, warnings,
  };
}

function buildForDeploy(root, release) {
  root = path.resolve(root);
  const scriptOptions = { cwd: root, env: { ...process.env, KOVO_PROJECT_ROOT: root }, stdio: 'inherit' };
  if (release) {
    execFileSync(process.execPath, [path.join(__dirname, 'release.js')], scriptOptions);
    return;
  }
  const aiot = require.resolve('aiot-toolkit/lib/bin.js', { paths: [root, __dirname] });
  for (const script of ['copy-static.js', 'build-jsx.js']) {
    execFileSync(process.execPath, [path.join(__dirname, script)], scriptOptions);
  }
  execFileSync(process.execPath, [aiot, 'build', '--complete-feature'], scriptOptions);
}

async function runDeployCli(options = {}) {
  const { root = process.cwd(), logger = console, adb, qr, astrobox, build, release } = options;
  const dryRun = options.dryRun ?? options['dry-run'];
  const astroboxDevice = options.astroboxDevice ?? options['astrobox-device'];
  const astroboxConnect = Boolean(options.astroboxConnect ?? options['astrobox-connect']);
  const watchConfig = options.watchConfig ?? options['watch-config'];
  const noWait = options.noWait ?? options['no-wait'];
  if (options.listDevices ?? options['list-devices']) {
    logger.log(formatDeviceTable());
    return;
  }
  const modes = [qr, adb, astrobox].filter(Boolean).length;
  if (modes > 1) throw new Error('Choose one deployment mode: --qr, --adb, or --astrobox');
  if (!adb && !astrobox && dryRun) throw new Error('--dry-run requires --adb or --astrobox');
  if (!adb && (options.serial || options.connect)) throw new Error('--serial and --connect require --adb');
  if (!astrobox && (astroboxDevice || astroboxConnect || watchConfig || noWait)) {
    throw new Error('--astrobox-device, --astrobox-connect, --watch-config, and --no-wait require --astrobox');
  }
  if (build && !dryRun) buildForDeploy(root, release);
  if (adb) return deployViaAdb({ ...options, root, logger, dryRun });
  if (astrobox) {
    return deployViaAstrobox({
      ...options, root, logger, dryRun, astroboxDevice, astroboxConnect, watchConfig, wait: !noWait,
    });
  }
  const port = typeof options.port === 'string' && /^\d+$/.test(options.port) ? Number(options.port) : options.port;
  const result = await startQrDeployServer({ ...options, root, logger, port, qrTarget: options.qrTarget ?? options['qr-target'] });
  const shutdown = () => result.close().catch((error) => {
    (logger.error ?? logger.log).call(logger, error.message);
    process.exitCode = 1;
  });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  result.server.once('close', () => {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
  });
  return result;
}

if (require.main === module) {
  Promise.resolve().then(() => {
    const { values } = parseArgs({ options: {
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
    return runDeployCli(values);
  }).catch((error) => {
    console.error(`kovo deploy: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  resolveRpkArtifact, encodeQrMatrix, renderQrTerminal, renderQrSvg, detectLanIp,
  startQrDeployServer, parseAdbDevices, deployViaAdb, loadAstroboxWatchConfig,
  deployViaAstrobox, runDeployCli,
};
