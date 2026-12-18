// Servidor local que imita o GitHub Pages: serve a raiz do repositório,
// /pasta/ → pasta/index.html, e 404.html para rotas desconhecidas.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, join } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const port = Number(process.env.PORT || 5190);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json',
};

async function file(p) {
  try { const s = await stat(p); if (s.isDirectory()) return file(join(p, 'index.html')); return p; } catch { return null; }
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = decodeURIComponent(url.pathname);
  if (path.startsWith('/_') || path.includes('..')) { res.writeHead(404); return res.end(); }
  if (!path.endsWith('/') && !extname(path)) {
    const dir = await stat(join(root, path)).catch(() => null);
    if (dir?.isDirectory()) { res.writeHead(301, { Location: `${path}/${url.search}` }); return res.end(); }
  }
  let p = await file(join(root, path));
  let code = 200;
  if (!p) { p = join(root, '404.html'); code = 404; }
  res.writeHead(code, { 'Content-Type': types[extname(p)] || 'application/octet-stream' });
  res.end(await readFile(p));
}).listen(port, '127.0.0.1', () => console.log(`Site local em http://127.0.0.1:${port}`));
