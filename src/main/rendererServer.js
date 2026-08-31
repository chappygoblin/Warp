// Tiny static file server for the renderer.
//
// The renderer is loaded over http://localhost:<RENDERER_PORT> instead of
// file:// so the page has a hostname the Twitch / YouTube embeds can validate
// their `parent=` / `embed_domain=` against. It serves only src/renderer/,
// binds to 127.0.0.1, does no dynamic execution, and blocks path traversal.

const http = require('http');
const fs = require('fs');
const path = require('path');
const log = require('./logger');
const { RENDERER_PORT } = require('../shared/constants');

// Web root is src/ so that renderer modules can import ../shared/*.js over HTTP.
// Only these top-level subtrees are actually served.
const ROOT = path.normalize(path.join(__dirname, '..'));
const ALLOWED_DIRS = new Set(['renderer', 'shared']);
const INDEX = '/renderer/index.html';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

let server = null;

function start() {
  if (server) return Promise.resolve(RENDERER_PORT);
  return new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        res.end();
        return;
      }
      let rel;
      try {
        rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      } catch (_) {
        res.writeHead(400);
        res.end();
        return;
      }
      if (rel.includes('\0')) {
        res.writeHead(400);
        res.end();
        return;
      }
      if (rel === '/' || rel === '') rel = INDEX;
      const full = path.normalize(path.join(ROOT, rel));
      const relToRoot = path.relative(ROOT, full);
      const seg0 = relToRoot.split(path.sep)[0];
      if (
        relToRoot.startsWith('..') ||
        path.isAbsolute(relToRoot) ||
        !ALLOWED_DIRS.has(seg0)
      ) {
        res.writeHead(403);
        res.end('forbidden');
        return;
      }
      fs.readFile(full, (err, buf) => {
        if (err) {
          res.writeHead(404);
          res.end('not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(req.method === 'HEAD' ? undefined : buf);
      });
    });
    server.on('error', (e) => {
      log.error('Renderer server failed to bind:', e.message);
      reject(e);
    });
    server.listen(RENDERER_PORT, '127.0.0.1', () => {
      log.info(`Renderer server on http://localhost:${RENDERER_PORT} (root ${ROOT})`);
      resolve(RENDERER_PORT);
    });
  });
}

function stop() {
  if (server) {
    try {
      server.close();
    } catch (_) {}
    server = null;
  }
}

module.exports = { start, stop };
