'use strict';
// Sinov uchun soxta Azure Face serveri. Haqiqiy tanish yo'q: "shaxs" rasmning
// ustun rangi bilan belgilanadi (qizil / ko'k), yashil rasm "soxta yuz" (spoof),
// qorong'i rasm esa "yuz yo'q" deb hisoblanadi. FAQAT sinovlar uchun.
const http = require('node:http');
const crypto = require('node:crypto');
const jpeg = require('jpeg-js');

const KEY = 'test-key';
const PREFIX = '/face/v1.2';

function identityOf(buffer) {
  let img;
  try {
    img = jpeg.decode(buffer, { useTArray: true });
  } catch {
    return null;
  }
  let r = 0, g = 0, b = 0;
  const n = img.width * img.height;
  for (let i = 0; i < img.data.length; i += 4) {
    r += img.data[i];
    g += img.data[i + 1];
    b += img.data[i + 2];
  }
  r /= n; g /= n; b /= n;
  if (Math.max(r, g, b) < 60) return null;
  if (r >= g && r >= b) return 'red';
  return g >= b ? 'green' : 'blue';
}

function createMock() {
  const state = {
    groups: new Set(),
    persons: new Map(), // personId -> { name, identities: [] }
    sessions: new Map(), // sessionId -> { withVerify, verifyIdentity, token, attempts }
    images: new Map(), // sessionImageId -> Buffer
    faces: new Map(), // faceId -> identity
  };

  const send = (res, status, body, headers = {}) => {
    const isBuf = Buffer.isBuffer(body);
    res.writeHead(status, {
      'Content-Type': isBuf ? 'image/jpeg' : 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'authorization, content-type',
      ...headers,
    });
    res.end(isBuf ? body : body === undefined ? '' : JSON.stringify(body));
  };
  const fail = (res, status, code, message) => send(res, status, { error: { code, message } });
  const publicSession = (id, s) => ({
    sessionId: id,
    authToken: s.token,
    status: s.attempts.length ? 'Succeeded' : 'NotStarted',
    modelVersion: '2024-11-15',
    results: { ...(s.withVerify ? { verifyReferences: [] } : {}), attempts: s.attempts },
  });

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://mock');
    const json = () => JSON.parse(body.toString('utf8') || '{}');
    if (req.method === 'OPTIONS') return send(res, 204);

    // --- Soxta SDK shu yerga kamera kadrini yuboradi --------------------------
    if (url.pathname === '/mock/complete' && req.method === 'POST') {
      const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
      const entry = [...state.sessions].find(([, s]) => s.token === token);
      if (!entry) return fail(res, 401, 'InvalidToken', 'bad token');
      const [, s] = entry;
      const identity = identityOf(body);
      if (!identity) return fail(res, 400, 'NoFaceDetected', 'no face');
      const sessionImageId = crypto.randomUUID();
      state.images.set(sessionImageId, body);
      const digest = crypto.randomBytes(16).toString('hex');
      const result = {
        livenessDecision: identity === 'green' ? 'spoofface' : 'realface',
        targets: { color: { faceRectangle: { top: 0, left: 0, width: 100, height: 100 } } },
        digest,
        sessionImageId,
      };
      if (s.withVerify) {
        const same = identity === s.verifyIdentity;
        result.verifyResult = { isIdentical: same, matchConfidence: same ? 0.93 : 0.08 };
      }
      s.attempts.push({ attemptId: s.attempts.length + 1, attemptStatus: 'Succeeded', result });
      return send(res, 200, { digest });
    }
    if (url.pathname === '/mock/state') {
      return send(res, 200, {
        persons: state.persons.size,
        sessions: state.sessions.size,
        personNames: [...state.persons.values()].map((p) => p.name),
      });
    }

    if (!url.pathname.startsWith(PREFIX)) return fail(res, 404, 'NotFound', 'not found');
    if (req.headers['ocp-apim-subscription-key'] !== KEY) return fail(res, 401, 'Unauthorized', 'bad key');
    const p = url.pathname.slice(PREFIX.length);
    const m = (re) => re.exec(p);
    let a;

    if ((a = m(/^\/largepersongroups\/([^/]+)$/))) {
      if (req.method === 'GET') {
        return state.groups.has(a[1]) ? send(res, 200, { largePersonGroupId: a[1] }) : fail(res, 404, 'LargePersonGroupNotFound', 'no group');
      }
      if (req.method === 'PUT') {
        if (state.groups.has(a[1])) return fail(res, 409, 'LargePersonGroupExists', 'exists');
        state.groups.add(a[1]);
        return send(res, 200);
      }
    }
    if ((a = m(/^\/largepersongroups\/([^/]+)\/persons$/)) && req.method === 'POST') {
      if (!state.groups.has(a[1])) return fail(res, 404, 'LargePersonGroupNotFound', 'no group');
      const personId = crypto.randomUUID();
      state.persons.set(personId, { name: json().name, identities: [] });
      return send(res, 200, { personId });
    }
    if ((a = m(/^\/largepersongroups\/[^/]+\/persons\/([^/]+)\/persistedfaces$/)) && req.method === 'POST') {
      const person = state.persons.get(a[1]);
      if (!person) return fail(res, 404, 'PersonNotFound', 'no person');
      const identity = identityOf(body);
      if (!identity) return fail(res, 400, 'InvalidImage', 'no face');
      person.identities.push(identity);
      return send(res, 200, { persistedFaceId: crypto.randomUUID() });
    }
    if ((a = m(/^\/largepersongroups\/[^/]+\/persons\/([^/]+)$/)) && req.method === 'DELETE') {
      return state.persons.delete(a[1]) ? send(res, 200) : fail(res, 404, 'PersonNotFound', 'no person');
    }

    if (p === '/detectLivenessWithVerify-sessions' && req.method === 'POST') {
      const form = await new Response(body, { headers: { 'content-type': req.headers['content-type'] } }).formData();
      const file = form.get('verifyImage');
      if (form.get('livenessOperationMode') !== 'PassiveActive' || !file || typeof file === 'string') {
        return fail(res, 400, 'BadArgument', 'bad form');
      }
      const verifyIdentity = identityOf(Buffer.from(await file.arrayBuffer()));
      if (!verifyIdentity) return fail(res, 400, 'InvalidImage', 'no face in verify image');
      const id = crypto.randomUUID();
      const s = { withVerify: true, verifyIdentity, token: `mock|${state.baseUrl}|${id}`, attempts: [] };
      state.sessions.set(id, s);
      return send(res, 200, publicSession(id, s));
    }
    if (p === '/detectLiveness-sessions' && req.method === 'POST') {
      if (json().livenessOperationMode !== 'PassiveActive') return fail(res, 400, 'BadArgument', 'bad mode');
      const id = crypto.randomUUID();
      const s = { withVerify: false, token: `mock|${state.baseUrl}|${id}`, attempts: [] };
      state.sessions.set(id, s);
      return send(res, 200, publicSession(id, s));
    }
    if ((a = m(/^\/(detectLivenessWithVerify|detectLiveness)-sessions\/([^/]+)$/))) {
      const s = state.sessions.get(a[2]);
      if (!s || s.withVerify !== (a[1] === 'detectLivenessWithVerify')) return fail(res, 404, 'SessionNotFound', 'no session');
      if (req.method === 'GET') return send(res, 200, publicSession(a[2], s));
      if (req.method === 'DELETE') {
        for (const at of s.attempts) state.images.delete(at.result.sessionImageId);
        state.sessions.delete(a[2]);
        return send(res, 204);
      }
    }
    if ((a = m(/^\/sessionImages\/([^/]+)$/)) && req.method === 'GET') {
      const img = state.images.get(a[1]);
      return img ? send(res, 200, img) : fail(res, 404, 'NotFound', 'no image');
    }
    if (p === '/detect' && req.method === 'POST') {
      const img = state.images.get(json().sessionImageId);
      if (!img) return fail(res, 404, 'NotFound', 'no image');
      const faceId = crypto.randomUUID();
      state.faces.set(faceId, identityOf(img));
      return send(res, 200, [{ faceId, faceRectangle: { top: 0, left: 0, width: 100, height: 100 } }]);
    }
    if (p === '/verify' && req.method === 'POST') {
      const { faceId, personId } = json();
      const person = state.persons.get(personId);
      if (!person || !state.faces.has(faceId)) return fail(res, 404, 'NotFound', 'no face or person');
      const same = person.identities.includes(state.faces.get(faceId));
      return send(res, 200, { isIdentical: same, confidence: same ? 0.91 : 0.07 });
    }
    return fail(res, 404, 'NotFound', `${req.method} ${p}`);
  });

  return {
    key: KEY,
    listen: () =>
      new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () => {
          state.baseUrl = `http://127.0.0.1:${server.address().port}`;
          resolve(state.baseUrl);
        })
      ),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

module.exports = { createMock };
