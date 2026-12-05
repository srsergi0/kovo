#!/usr/bin/env node
/**
 * Kovo simulator dev server.
 *
 *   node simulator/server.js [--dir build] [--port 4466] [--open]
 *
 * Serves the simulator UI, the toolkit output (`build/`, produced by
 * `aiot build`) under /app/, a CORS-free proxy for @system.fetch, and a
 * server-sent event that reloads the page whenever build/ changes.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const { spawn } = require('child_process');
const PUBLIC = path.join(__dirname, 'public');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

function sendFile(res, file, root) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end(`Not found: ${path.relative(root, file)}`);
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
}

/** Resolves `rel` inside `base`, refusing paths that escape it. */
function safeJoin(base, rel) {
  const p = path.resolve(base, `.${path.posix.normalize(`/${decodeURIComponent(rel)}`)}`);
  return p === base || p.startsWith(base + path.sep) ? p : null;
}

function openBrowser(url) {
  const [command, ...args] = {
    darwin: ['open', url],
    win32: ['cmd', '/c', 'start', "", url],
  }[process.platform] || ['xdg-open', url];
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch (_) {
    // The simulator remains available when a browser cannot be launched.
  }
}

async function proxy(req, res, target) {
  if (!/^https?:\/\//.test(target || '')) {
    res.writeHead(400);
    res.end('bad url');
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (!['host', 'origin', 'referer', 'connection', 'accept-encoding', 'content-length', 'cookie'].includes(k) && !k.startsWith('sec-')) headers[k] = v;
  }
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      redirect: 'follow',
    });
    const out = {};
    upstream.headers.forEach((v, k) => {
      if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) out[k] = v;
    });
    res.writeHead(upstream.status, out);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end(`proxy error: ${e.message}`);
  }
}

async function startSimulatorServer({
  root = process.cwd(), buildDir = 'build', port = Number(process.env.PORT || 4466),
  open = false, watch = true,
} = {}) {
  const build = path.resolve(root, buildDir);
  const clients = new Set();
  let watcher;
  let reloadTimer;
  let lastError;
  let closing;

  function notify(payload) {
    const data = payload === 'reload' ? payload : JSON.stringify(payload);
    const event = `data: ${data}\n\n`;
    if (payload === 'reload') lastError = undefined;
    if (payload?.type === 'error') lastError = event;
    for (const client of clients) client.write(event);
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (p === '/' || p === '/index.html') return sendFile(res, path.join(PUBLIC, 'index.html'), root);
    if (p === '/__events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      if (lastError) res.write(lastError);
      clients.add(res);
      res.on('close', () => clients.delete(res));
      return undefined;
    }
    if (p === '/__proxy') return proxy(req, res, url.searchParams.get('url'));
    if (p.startsWith('/sim/')) {
      const f = safeJoin(PUBLIC, p.slice(5));
      return f ? sendFile(res, f, root) : res.writeHead(403).end();
    }
    if (p.startsWith('/app/')) {
      const f = safeJoin(build, p.slice(5));
      return f ? sendFile(res, f, root) : res.writeHead(403).end();
    }
    res.writeHead(404);
    res.end();
    return undefined;
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  port = server.address().port;
  const url = `http://localhost:${port}`;
  const relativeBuild = path.relative(root, build) || build;

  if (watch) {
    if (!fs.existsSync(path.join(build, 'manifest.json'))) {
      console.warn(`[kovo-sim] ${relativeBuild}/manifest.json not found. Run kovo aiot-build, then restart the simulator if its build directory was missing.`);
    }
    if (fs.existsSync(build)) {
      const onWatchError = (error) => console.warn('[kovo-sim] build watch unavailable:', error.message);
      try {
        watcher = fs.watch(build, { recursive: true }, () => {
          clearTimeout(reloadTimer);
          reloadTimer = setTimeout(() => notify('reload'), 400);
        });
        watcher.on('error', onWatchError);
      } catch (error) {
        onWatchError(error);
      }
    }
  }

  function close() {
    if (!closing) {
      watcher?.close();
      clearTimeout(reloadTimer);
      for (const client of clients) client.end();
      clients.clear();
      closing = new Promise((resolve) => {
        server.close(resolve);
        server.closeIdleConnections?.();
      });
    }
    return closing;
  }

  console.log(`⌚ Kovo simulator: ${url}  (serving ${relativeBuild})`);
  if (open) openBrowser(url);
  return { server, port, url, notify, close };
}

module.exports = { startSimulatorServer };

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  startSimulatorServer({
    buildDir: arg('dir', 'build'),
    port: Number(arg('port', process.env.PORT || 4466)),
    open: args.includes('--open'),
  }).catch((error) => {
    console.error(`[kovo-sim] ${error.message}`);
    process.exitCode = 1;
  });
}
