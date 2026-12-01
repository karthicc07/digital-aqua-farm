const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { URL } = require('node:url');
const { initDatabase, checkpointDb } = require('./src/db');
const { createEngine } = require('./src/engine');
const { handleApiRequest } = require('./src/routes');
const { getSessionUser } = require('./src/auth');
const { resolveTwinAsset, warmPythonWorker, shutdownPythonBridge } = require('./src/twin_bridge');
const { createFastApiSidecar } = require('./src/python_worker');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.ico': 'image/x-icon',
};
const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.json', '.svg', '.glb']);

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  // SAMEORIGIN keeps /twin/realistic.html working inside the dashboard iframe
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
}

function sendStaticFile(req, res, fullPath, cacheControl) {
  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'File not found' }));
    }

    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl });
      return res.end();
    }

    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const useGzip = stat.size >= 1024 && COMPRESSIBLE_EXTS.has(ext) && /\bgzip\b/i.test(acceptEncoding);

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      ETag: etag,
      Vary: 'Accept-Encoding',
    };

    if (useGzip) {
      headers['Content-Encoding'] = 'gzip';
      res.writeHead(200, headers);
      return fs.createReadStream(fullPath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
    }

    headers['Content-Length'] = stat.size;
    res.writeHead(200, headers);
    return fs.createReadStream(fullPath).pipe(res);
  });
}

function createServerApp(options = {}) {
  const db = initDatabase(options.dbPath || process.env.DB_PATH);
  const sseClients = new Set();

  function broadcast(payload) {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(line);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  // Keep SSE connections alive through reverse proxies (Render, Railway, Nginx, Cloudflare)
  const sseKeepAlive = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': keepalive\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 25000);
  if (typeof sseKeepAlive.unref === 'function') sseKeepAlive.unref();

  const engine = createEngine(db, broadcast);

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    setSecurityHeaders(res);

    // CORS headers so external IoT tools or dashboards can talk to it cleanly
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    if (req.method === 'GET' && urlObj.pathname === '/health') {
      urlObj.pathname = '/api/health';
      return handleApiRequest(req, res, urlObj, db, broadcast, engine);
    }

    if (req.method === 'GET' && urlObj.pathname === '/api/events') {
      if (!getSessionUser(db, req)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'Authentication required' }));
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (urlObj.pathname.startsWith('/api/')) {
      return handleApiRequest(req, res, urlObj, db, broadcast, engine);
    }

    // Serve connected Digital Twin Blender GLB models & HD renders
    if (urlObj.pathname.startsWith('/twin-assets/')) {
      if (!getSessionUser(db, req)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'Authentication required' }));
      }
      const assetName = decodeURIComponent(urlObj.pathname.slice('/twin-assets/'.length));
      const assetPath = resolveTwinAsset(assetName);
      if (!assetPath) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'Digital twin asset not found' }));
      }
      return sendStaticFile(req, res, assetPath, 'public, max-age=3600');
    }

    // Serve static frontend files (redirect unauthenticated root/app visits to /auth/login.html)
    const isAuthRoute = urlObj.pathname.startsWith('/auth/');
    const isProtectedEntry = urlObj.pathname === '/' || urlObj.pathname === '/index.html';
    if (isProtectedEntry && !getSessionUser(db, req)) {
      res.writeHead(302, { Location: '/auth/login.html' });
      return res.end();
    }

    const filePath = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;
    const safePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
    let fullPath = path.join(PUBLIC_DIR, safePath);

    if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      if (!isAuthRoute && !getSessionUser(db, req)) {
        res.writeHead(302, { Location: '/auth/login.html' });
        return res.end();
      }
      fullPath = path.join(PUBLIC_DIR, 'index.html');
    }

    const cacheControl = fullPath.endsWith('.html') ? 'public, max-age=60, must-revalidate' : 'public, max-age=300';
    return sendStaticFile(req, res, fullPath, cacheControl);
  });

  server.on('close', () => {
    clearInterval(sseKeepAlive);
    for (const res of sseClients) {
      try { res.end(); } catch {}
    }
    sseClients.clear();
    engine.stop();
    shutdownPythonBridge();
    checkpointDb(db);
    try { db.close(); } catch {}
  });

  return { server, db, engine, broadcast };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const { server, engine } = createServerApp();
  const twinBackendDir = path.join(__dirname, 'twin', 'backend');
  const sidecar = process.env.DISABLE_TWIN_API === '1'
    ? null
    : createFastApiSidecar(twinBackendDir, { port: Number(process.env.TWIN_API_PORT) || 8000 });

  server.listen(port, host, () => {
    engine.start();
    warmPythonWorker();
    if (sidecar) {
      sidecar.start().catch(() => {});
    }
    console.log(`Digital Aqua Farm running at http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`);
  });

  let shuttingDown = false;
  function gracefulExit(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down Digital Aqua Farm cleanly...`);
    if (sidecar) sidecar.stop();
    const forceTimer = setTimeout(() => process.exit(0), 5000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();
    server.close(() => process.exit(0));
  }

  process.on('SIGTERM', () => gracefulExit('SIGTERM'));
  process.on('SIGINT', () => gracefulExit('SIGINT'));
}

module.exports = { createServerApp };
