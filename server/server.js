// Local server for Sixfold.
//
// It serves the game's files to your browser and nothing else: the game itself
// runs entirely in the page. It listens on 127.0.0.1 only.

import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4600;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const plain = (res, status, text) => {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
};

// Only this machine's own pages may talk to the server.
function isLocalRequest(req) {
  const host = (req.headers.host || '').toLowerCase();
  const okHost = host === `localhost:${PORT}` || host === `127.0.0.1:${PORT}`;
  if (!okHost) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  return origin === `http://localhost:${PORT}` || origin === `http://127.0.0.1:${PORT}`;
}

async function handleStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const allowed = rel === '/index.html' || rel === '/styles.css' || rel === '/favicon.svg' || rel.startsWith('/src/');
  const file = path.resolve(ROOT, `.${rel}`);
  if (!allowed || !file.startsWith(ROOT + path.sep) || !MIME[path.extname(file)]) return plain(res, 404, 'Not found');
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)], 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    plain(res, 404, 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (!isLocalRequest(req)) return plain(res, 403, 'Forbidden');
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'Method not allowed');
    const { pathname } = new URL(req.url, `http://${HOST}:${PORT}`);
    return await handleStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) plain(res, 500, 'Server error');
    else res.end();
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Start Sixfold on another one with:  PORT=4601 npm start`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  console.log(`\n  Sixfold is running at  http://localhost:${PORT}\n`);
});
