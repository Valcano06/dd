'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { openDb } = require('./lib/db');
const { hashPassword, verifyPassword } = require('./lib/passwords');
const { createAzureFace, AzureFaceError } = require('./lib/azure-face');

// --- Sozlamalar --------------------------------------------------------------
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const MIN_CONFIDENCE = Number(process.env.FACE_MIN_CONFIDENCE || 0);
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX || 10);
const SDK_DIR = process.env.FACE_UI_SDK_DIR || path.join(__dirname, 'node_modules/@azure/ai-vision-face-ui');
const ASSETS_DIR =
  process.env.FACE_UI_ASSETS_DIR ||
  path.join(__dirname, 'node_modules/@azure-ai-vision-face/ui-assets/facelivenessdetector-assets');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_TTL_MS = 10 * 60 * 1000;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;
const RATE_WINDOW_MS = 10 * 60 * 1000;

const azure = createAzureFace({
  endpoint: process.env.AZURE_FACE_ENDPOINT,
  key: process.env.AZURE_FACE_KEY,
  groupId: process.env.AZURE_FACE_GROUP_ID || 'sayt-foydalanuvchilari',
});
const sdkInstalled = () => fs.existsSync(path.join(SDK_DIR, 'FaceLivenessDetector.js')) && fs.existsSync(ASSETS_DIR);

const db = openDb(DATA_DIR);
const q = {
  userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  insertUser: db.prepare(
    'INSERT INTO users (username, password_hash, azure_person_id, created_at) VALUES (?, ?, ?, ?)'
  ),
  deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
  setFailures: db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?'),
  insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
  sessionByHash: db.prepare('SELECT * FROM sessions WHERE token_hash = ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  deleteExpired: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
};

// --- Yordamchi funksiyalar ---------------------------------------------------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const USERNAME_RE = /^[a-z0-9_]{3,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Mavjud bo'lmagan login uchun ham parol tekshiruvi vaqti bir xil bo'lishi kerak.
const dummyHashPromise = hashPassword(crypto.randomBytes(16).toString('hex'));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setCookie(req, res, name, value, maxAgeMs) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  if (req.secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

// Azure "deviceCorrelationId" uchun: har bir brauzerga doimiy tasodifiy ID.
function deviceId(req, res) {
  let id = parseCookies(req).did;
  if (!UUID_RE.test(id || '')) {
    id = crypto.randomUUID();
    setCookie(req, res, 'did', id, 365 * 24 * 60 * 60 * 1000);
  }
  return id;
}

function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  q.insertSession.run(sha256(token), userId, Date.now() + SESSION_TTL_MS);
  setCookie(req, res, 'sid', token, SESSION_TTL_MS);
}

function currentUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const s = q.sessionByHash.get(sha256(token));
  if (!s || s.expires_at < Date.now()) return null;
  return q.userById.get(s.user_id) || null;
}

function parseImage(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(String(dataUrl || ''));
  if (!m) throw new HttpError(400, 'Pasport rasmi JPEG yoki PNG formatida bo‘lishi kerak.');
  const buf = Buffer.from(m[2], 'base64');
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if ((m[1] === 'image/jpeg' && !isJpeg) || (m[1] === 'image/png' && !isPng)) {
    throw new HttpError(400, 'Pasport rasmi buzilgan yoki noto‘g‘ri formatda.');
  }
  if (buf.length < 1024 || buf.length > 6 * 1024 * 1024) {
    throw new HttpError(400, 'Pasport rasmi hajmi 1 KB dan 6 MB gacha bo‘lishi kerak.');
  }
  return { buffer: buf, type: m[1] };
}

// IP bo'yicha cheklov: har bir jonlilik sessiyasi Azure'da pullik.
const hits = new Map();
function rateLimit(req) {
  const now = Date.now();
  const key = req.ip || 'unknown';
  const list = (hits.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_LIMIT_MAX) {
    hits.set(key, list);
    throw new HttpError(429, 'Juda ko‘p urinish. Bir necha daqiqadan so‘ng qayta urinib ko‘ring.');
  }
  list.push(now);
  hits.set(key, list);
}

function requireFaceService() {
  if (!azure.configured) throw new HttpError(503, 'Yuzni tekshirish xizmati sozlanmagan (Azure kaliti kiritilmagan).');
  if (!sdkInstalled()) throw new HttpError(503, 'Yuzni tekshirish komponenti o‘rnatilmagan (npm run setup:face-sdk).');
}

function registerFailure(user) {
  const failed = user.failed_attempts + 1;
  if (failed >= MAX_FAILED) q.setFailures.run(0, Date.now() + LOCK_MS, user.id);
  else q.setFailures.run(failed, 0, user.id);
}

// Tugallanmagan ro'yxatdan o'tish / kirish urinishlari (jonlilik tekshiruvi kutilmoqda).
const pending = new Map();
function takePending(req, kind) {
  const id = String((req.body && req.body.pendingId) || '');
  const p = pending.get(id);
  pending.delete(id);
  if (!p || p.kind !== kind || p.expires < Date.now() || p.deviceId !== parseCookies(req).did) {
    if (p) dropLivenessSession(p);
    throw new HttpError(400, 'Tekshiruv muddati tugagan. Qaytadan boshlang.');
  }
  return p;
}
function dropLivenessSession(p) {
  azure
    .deleteLivenessSession(p.sessionId, { withVerify: p.kind === 'register' })
    .catch((err) => console.error('Azure sessiyasini o‘chirib bo‘lmadi:', err.code, err.message));
}

// Azure sessiya natijasidan oxirgi yakunlangan urinishni oladi.
function lastResult(session) {
  const attempts = (session && session.results && session.results.attempts) || [];
  for (let i = attempts.length - 1; i >= 0; i--) if (attempts[i].result) return attempts[i].result;
  return null;
}
function digestMatches(result, clientDigest) {
  const a = Buffer.from(String(result.digest || ''));
  const b = Buffer.from(String(clientDigest || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

// --- Ilova -------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(self), microphone=()',
    'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  });
  next();
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/face-ui', express.static(SDK_DIR, { index: false, extensions: [] }));
app.use('/facelivenessdetector-assets', express.static(ASSETS_DIR, { index: false }));

const api = express.Router();
api.use(express.json({ limit: '9mb' }));
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!req.body || typeof req.body !== 'object') req.body = {};
  // Boshqa saytlardan yuborilgan so'rovlarni rad etish (CSRF).
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'fetch') {
    return next(new HttpError(403, 'So‘rov rad etildi.'));
  }
  next();
});

api.get('/config', (req, res) => {
  res.json({ azureConfigured: azure.configured, sdkInstalled: sdkInstalled() });
});

api.get('/me', (req, res) => {
  const user = currentUser(req);
  res.json({ user: user ? { username: user.username, createdAt: user.created_at } : null });
});

// 1-qadam: login, parol va pasport rasmi -> pasport bilan solishtiruvchi jonlilik sessiyasi.
api.post('/register/start', async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!USERNAME_RE.test(username)) {
    throw new HttpError(400, 'Login 3–32 ta belgi: lotin harflari, raqamlar va "_".');
  }
  if (password.length < 8 || password.length > 200) {
    throw new HttpError(400, 'Parol kamida 8 ta belgidan iborat bo‘lishi kerak.');
  }
  if (req.body.consent !== true) {
    throw new HttpError(400, 'Yuz ma’lumotlarini qayta ishlashga rozilik berishingiz kerak.');
  }
  const passport = parseImage(req.body.passport);
  requireFaceService();
  rateLimit(req);
  if (q.userByName.get(username)) throw new HttpError(409, 'Bu login band.');

  const passwordHash = await hashPassword(password);
  const did = deviceId(req, res);
  let session;
  try {
    session = await azure.createLivenessWithVerifySession({
      verifyImage: passport.buffer,
      verifyImageType: passport.type,
      deviceCorrelationId: did,
    });
  } catch (err) {
    if (err instanceof AzureFaceError && err.status === 400) {
      throw new HttpError(400, 'Pasport rasmi qabul qilinmadi: unda bitta yuz aniq ko‘rinib turishi kerak.');
    }
    throw err;
  }
  // Pasport rasmi serverda saqlanmaydi: u faqat Azure sessiyasiga uzatildi.
  const pendingId = crypto.randomUUID();
  pending.set(pendingId, {
    kind: 'register',
    username,
    passwordHash,
    sessionId: session.sessionId,
    deviceId: did,
    expires: Date.now() + PENDING_TTL_MS,
  });
  res.json({ pendingId, authToken: session.authToken });
});

// 2-qadam: jonlilik natijasini Azure'dan olib, hisobni yaratish.
api.post('/register/finish', async (req, res) => {
  const p = takePending(req, 'register');
  try {
    const result = lastResult(await azure.getLivenessSession(p.sessionId, { withVerify: true }));
    if (!result || !digestMatches(result, req.body.digest)) {
      throw new HttpError(400, 'Tekshiruv tugallanmagan. Qaytadan urinib ko‘ring.');
    }
    if (result.livenessDecision !== 'realface') {
      throw new HttpError(403, 'Jonlilik tekshiruvidan o‘tilmadi. Yorug‘ joyda qaytadan urinib ko‘ring.');
    }
    const v = result.verifyResult;
    if (!v || v.isIdentical !== true || !(v.matchConfidence >= MIN_CONFIDENCE)) {
      throw new HttpError(403, 'Yuzingiz pasport rasmidagi yuzga mos kelmadi.');
    }
    if (!result.sessionImageId) throw new AzureFaceError('Sessiya rasmi qaytmadi', { code: 'NoSessionImage' });
    if (q.userByName.get(p.username)) throw new HttpError(409, 'Bu login band.');

    // Keyingi kirishlar uchun tekshirilgan jonli yuz Azure'da shaxs sifatida saqlanadi.
    const image = await azure.getSessionImage(result.sessionImageId);
    const personId = await azure.createPerson(p.username);
    let userId;
    try {
      await azure.addPersonFace(personId, image);
      userId = q.insertUser.run(p.username, p.passwordHash, personId, Date.now()).lastInsertRowid;
    } catch (err) {
      await azure.deletePerson(personId).catch(() => {});
      if (String(err.message).includes('UNIQUE')) throw new HttpError(409, 'Bu login band.');
      throw err;
    }
    startSession(req, res, Number(userId));
    res.json({ ok: true, username: p.username });
  } finally {
    dropLivenessSession(p);
  }
});

const BAD_LOGIN = 'Login yoki parol noto‘g‘ri.';

// 1-qadam: login va parol -> jonlilik sessiyasi.
api.post('/login/start', async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!username || !password || password.length > 200) throw new HttpError(400, BAD_LOGIN);
  requireFaceService();
  rateLimit(req);

  const user = q.userByName.get(username);
  if (user && user.locked_until > Date.now()) {
    throw new HttpError(429, 'Hisob vaqtincha bloklangan. 15 daqiqadan so‘ng urinib ko‘ring.');
  }
  const ok = await verifyPassword(password, user ? user.password_hash : await dummyHashPromise);
  if (!user || !ok) {
    if (user) registerFailure(user);
    throw new HttpError(401, BAD_LOGIN);
  }
  const did = deviceId(req, res);
  const session = await azure.createLivenessSession({ deviceCorrelationId: did });
  const pendingId = crypto.randomUUID();
  pending.set(pendingId, {
    kind: 'login',
    userId: user.id,
    sessionId: session.sessionId,
    deviceId: did,
    expires: Date.now() + PENDING_TTL_MS,
  });
  res.json({ pendingId, authToken: session.authToken });
});

// 2-qadam: jonli yuzni saqlangan shaxs bilan solishtirish.
api.post('/login/finish', async (req, res) => {
  const p = takePending(req, 'login');
  try {
    const user = q.userById.get(p.userId);
    if (!user) throw new HttpError(401, BAD_LOGIN);
    if (user.locked_until > Date.now()) {
      throw new HttpError(429, 'Hisob vaqtincha bloklangan. 15 daqiqadan so‘ng urinib ko‘ring.');
    }
    const result = lastResult(await azure.getLivenessSession(p.sessionId, { withVerify: false }));
    if (!result || !digestMatches(result, req.body.digest)) {
      throw new HttpError(400, 'Tekshiruv tugallanmagan. Qaytadan urinib ko‘ring.');
    }
    let matched = false;
    if (result.livenessDecision === 'realface' && result.sessionImageId) {
      const faces = await azure.detectFromSessionImage(result.sessionImageId);
      if (Array.isArray(faces) && faces.length === 1 && faces[0].faceId) {
        const v = await azure.verify(faces[0].faceId, user.azure_person_id);
        matched = v.isIdentical === true && v.confidence >= MIN_CONFIDENCE;
      }
    }
    if (!matched) {
      registerFailure(user);
      throw new HttpError(403, 'Yuz tekshiruvidan o‘tilmadi.');
    }
    q.setFailures.run(0, 0, user.id);
    startSession(req, res, user.id);
    res.json({ ok: true, username: user.username });
  } finally {
    dropLivenessSession(p);
  }
});

// Foydalanuvchi tekshiruvni bekor qilsa yoki komponent xato bersa.
api.post('/pending/cancel', (req, res) => {
  const id = String(req.body.pendingId || '');
  const p = pending.get(id);
  if (p && p.deviceId === parseCookies(req).did) {
    pending.delete(id);
    dropLivenessSession(p);
  }
  res.json({ ok: true });
});

api.post('/logout', (req, res) => {
  const token = parseCookies(req).sid;
  if (token) q.deleteSession.run(sha256(token));
  setCookie(req, res, 'sid', '', 0);
  res.json({ ok: true });
});

// Hisobni va Azure'dagi yuz ma'lumotini butunlay o'chirish.
api.post('/account/delete', async (req, res) => {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, 'Avval tizimga kiring.');
  const ok = await verifyPassword(String(req.body.password || ''), user.password_hash);
  if (!ok) throw new HttpError(403, 'Parol noto‘g‘ri.');
  await azure.deletePerson(user.azure_person_id);
  q.deleteUser.run(user.id);
  setCookie(req, res, 'sid', '', 0);
  res.json({ ok: true });
});

api.use((req, res) => res.status(404).json({ error: 'Topilmadi.' }));

// eslint-disable-next-line no-unused-vars
api.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof AzureFaceError) {
    console.error(`Azure Face xatosi [${err.status} ${err.code}]: ${err.message}`);
    if (err.status === 401 || err.status === 403) {
      console.error('  -> Kalit/endpoint noto‘g‘ri yoki resursda Limited Access ruxsati yo‘q.');
    }
    return res.status(503).json({ error: 'Yuzni tekshirish xizmati hozircha ishlamayapti. Keyinroq urinib ko‘ring.' });
  }
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Rasm juda katta.' });
  if (err && err.status === 400) return res.status(400).json({ error: 'So‘rov noto‘g‘ri.' });
  console.error(err);
  res.status(500).json({ error: 'Serverda xatolik yuz berdi.' });
});

app.use('/api', api);

setInterval(() => {
  const now = Date.now();
  q.deleteExpired.run(now);
  for (const [id, p] of pending) {
    if (p.expires < now) {
      pending.delete(id);
      dropLivenessSession(p);
    }
  }
  for (const [key, list] of hits) if (list.every((t) => now - t >= RATE_WINDOW_MS)) hits.delete(key);
}, 60 * 1000).unref();

app.listen(PORT, () => {
  console.log(`Sayt ishga tushdi: http://localhost:${PORT}`);
  if (!azure.configured) console.warn('DIQQAT: AZURE_FACE_ENDPOINT / AZURE_FACE_KEY kiritilmagan, yuz tekshiruvi ishlamaydi.');
  else if (!sdkInstalled()) console.warn('DIQQAT: Azure Face UI SDK o‘rnatilmagan. "npm run setup:face-sdk" ni ishga tushiring.');
});
