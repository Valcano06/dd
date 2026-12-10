// Oddiy statik server. HTTPS kerak — telefonda kamera faqat https yoki localhost da ishlaydi.
// Sertifikat yaratish:  npm run cert   (yoki pastdagi openssl buyrug'i)
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const ROOT = __dirname;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
};

// .wasm va .js katta, shuning uchun qo'llab-quvvatlansa gzip bilan beriladi
const zlib = require('zlib');
const GZIP = new Set(['.js', '.mjs', '.css', '.html', '.wasm', '.task', '.json']);

const handler = (req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const rel = url === '/' ? 'index.html' : url.replace(/^\/+/, '');
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
    const ext = path.extname(file);
    const headers = { 'content-type': TYPES[ext] || 'application/octet-stream' };
    const wantsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (wantsGzip && GZIP.has(ext) && buf.length > 1024) {
      zlib.gzip(buf, (err, out) => {
        if (err) { res.writeHead(200, headers); return res.end(buf); }
        headers['content-encoding'] = 'gzip';
        headers['vary'] = 'Accept-Encoding';
        res.writeHead(200, headers);
        res.end(out);
      });
      return;
    }
    res.writeHead(200, headers);
    res.end(buf);
  });
};

const key = path.join(ROOT, 'certs', 'key.pem');
const cert = path.join(ROOT, 'certs', 'cert.pem');

if (fs.existsSync(key) && fs.existsSync(cert)) {
  https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, handler)
    .listen(PORT, () => console.log(`https://localhost:${PORT}`));
} else {
  http.createServer(handler)
    .listen(PORT, () => console.log(`http://localhost:${PORT}  (kamera uchun telefonda HTTPS kerak)`));
}
