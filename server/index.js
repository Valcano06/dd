const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { buildChallenge } = require('./challenge');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';   // nginx orqasida 127.0.0.1 qo'ying
const STATIC_DIR = process.env.STATIC_DIR || path.join(__dirname, '..', 'demo');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS) || 30 * 60 * 1000;
const MAX_VIDEO_MB = Number(process.env.MAX_VIDEO_MB) || 60;
const ROUNDS = Number(process.env.ROUNDS) || 4;
const PROMPTS_PER_ROUND = Number(process.env.PROMPTS_PER_ROUND) || 4;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));  // nginx dagi X-Forwarded-For
app.use(express.json({ limit: '256kb' }));

/* ---------- oddiy rate limit (bitta jarayon uchun) ---------- */
const hits = new Map();
function rateLimit({ windowMs, max }) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: 'too_many_requests' });
    list.push(now);
    hits.set(key, list);
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (!v.some((t) => now - t < 60 * 60 * 1000)) hits.delete(k);
}, 10 * 60 * 1000).unref();

/* ---------- 1. Sessiya ochish ---------- */
app.post('/api/liveness/session', rateLimit({ windowMs: 60_000, max: 10 }), async (req, res) => {
  const id = crypto.randomUUID();
  const session = {
    id,
    token: crypto.randomBytes(24).toString('base64url'),  // submit uchun
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    lang: typeof req.body?.lang === 'string' ? req.body.lang.slice(0, 5) : null,
    script: buildChallenge({ rounds: ROUNDS, promptsPerRound: PROMPTS_PER_ROUND }),
    status: 'open',
    ip: req.ip,
    userAgent: String(req.get('user-agent') || '').slice(0, 300),
  };
  await store.put(session);
  res.json({
    sessionId: id,
    token: session.token,
    expiresAt: session.expiresAt,
    script: session.script,
  });
});

/* ---------- 2. Video yuborish ---------- */
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, store.VIDEO_DIR),
    // Vaqtinchalik tasodifiy nom. Haqiqiy nom faqat tekshiruvdan keyin beriladi:
    // aks holda birov boshqa sessiyaning videosini ustiga yozib yuborishi mumkin.
    filename: (req, file, cb) => cb(null, `tmp-${crypto.randomUUID()}.part`),
  }),
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /^video\/(webm|mp4|x-matroska)/.test(file.mimetype || '');
    cb(ok ? null : new Error('unsupported_media_type'), ok);
  },
});

app.post('/api/liveness/submit',
  rateLimit({ windowMs: 60_000, max: 6 }),
  upload.single('video'),
  async (req, res) => {
    const { sessionId, token } = req.body;
    const session = store.get(sessionId);

    const reject = (code, status = 400) => {
      if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
      return res.status(status).json({ error: code });
    };

    if (!session) return reject('unknown_session', 404);
    if (session.token !== token) return reject('bad_token', 403);
    if (session.status !== 'open') return reject('already_submitted', 409);
    if (Date.now() > Date.parse(session.expiresAt)) {
      await store.update(sessionId, { status: 'expired' });
      return reject('session_expired', 410);
    }
    if (!req.file) return reject('video_required');

    // Tekshiruvlar o'tdi — endi faylga doimiy nom beramiz
    const ext = (req.file.mimetype || '').includes('mp4') ? 'mp4' : 'webm';
    const finalName = `${sessionId}.${ext}`;
    await fs.promises.rename(req.file.path, path.join(store.VIDEO_DIR, finalName));

    // Brauzer yuborgan natija — ISHONCHSIZ. Faqat yozib qo'yamiz.
    let clientReport = null;
    try { clientReport = JSON.parse(req.body.report || 'null'); } catch { /* e'tiborsiz */ }

    await store.update(sessionId, {
      status: 'pending_review',
      submittedAt: new Date().toISOString(),
      video: { file: finalName, bytes: req.file.size, mime: req.file.mimetype },
      clientReport,
    });

    res.json({ status: 'pending_review', sessionId });
  });

// multer xatolari (hajm, format) uchun
app.use('/api/liveness/submit', (err, req, res, next) => {
  const code = err?.code === 'LIMIT_FILE_SIZE' ? 'video_too_large' : (err?.message || 'upload_failed');
  res.status(400).json({ error: code });
});

/* ---------- 3. Holat ---------- */
app.get('/api/liveness/session/:id', (req, res) => {
  const s = store.get(req.params.id);
  if (!s) return res.status(404).json({ error: 'unknown_session' });
  res.json({ sessionId: s.id, status: s.status, createdAt: s.createdAt, submittedAt: s.submittedAt || null });
});

/* ---------- 4. Ko'rib chiqish (token bilan) ---------- */
function adminOnly(req, res, next) {
  if (!ADMIN_TOKEN) return res.status(503).json({ error: 'admin_disabled' });
  const given = req.get('x-admin-token') || '';
  const a = Buffer.from(given), b = Buffer.from(ADMIN_TOKEN);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}

app.get('/api/admin/sessions', adminOnly, (req, res) => {
  res.json(store.all()
    .sort((x, y) => (y.submittedAt || y.createdAt).localeCompare(x.submittedAt || x.createdAt))
    .slice(0, 200)
    .map(({ token, ...rest }) => rest));   // token tashqariga chiqmaydi
});

app.get('/api/admin/video/:id', adminOnly, (req, res) => {
  const s = store.get(req.params.id);
  if (!s?.video) return res.status(404).json({ error: 'no_video' });
  res.sendFile(path.join(store.VIDEO_DIR, s.video.file));
});

app.post('/api/admin/decide/:id', adminOnly, express.json(), async (req, res) => {
  const decision = req.body?.decision;
  if (!['approved', 'rejected'].includes(decision)) {
    return res.status(400).json({ error: 'decision_must_be_approved_or_rejected' });
  }
  const s = await store.update(req.params.id, {
    status: decision,
    decidedAt: new Date().toISOString(),
    reviewNote: String(req.body?.note || '').slice(0, 500),
  });
  if (!s) return res.status(404).json({ error: 'unknown_session' });
  res.json({ sessionId: s.id, status: s.status });
});

/* ---------- statik sahifa ---------- */
express.static.mime.define({ 'application/wasm': ['wasm'] });
app.use(express.static(STATIC_DIR, {
  setHeaders: (res, filePath) => {
    if (/[/\\](vendor|models)[/\\]/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  },
}));

app.listen(PORT, HOST, () => {
  console.log(`liveness server: http://${HOST}:${PORT}`);
  console.log(`statik papka: ${STATIC_DIR}`);
  if (!ADMIN_TOKEN) console.log('ADMIN_TOKEN berilmagan — /api/admin/* o\'chiq');
});
