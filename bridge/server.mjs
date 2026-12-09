// Servidor local: sirve la aplicación ya compilada (dist/) y el puente con el cliente de LoL.
// Uso: npm run build && npm start
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridge } from './core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const port = Number(process.env.PORT ?? 4173);
const bridge = createBridge({ root });

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('No existe dist/. Ejecuta primero: npm run build');
  process.exit(1);
}

http
  .createServer(async (req, res) => {
    try {
      if (await bridge.handle(req, res)) return;
      const url = new URL(req.url ?? '/', 'http://localhost');
      let file = path.normalize(path.join(dist, decodeURIComponent(url.pathname)));
      if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
      res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    } catch {
      res.statusCode = 500;
      res.end('Error interno');
    }
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`Nexo Arena lista en http://localhost:${port}`);
  });
