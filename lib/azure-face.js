'use strict';
// Azure AI Face REST API (v1.2) bilan ishlash uchun kichik klient.
// Spetsifikatsiya: Azure/azure-rest-api-specs -> specification/ai/data-plane/Face/stable/v1.2

class AzureFaceError extends Error {
  constructor(message, { status = 0, code = 'Unknown' } = {}) {
    super(message);
    this.name = 'AzureFaceError';
    this.status = status;
    this.code = code;
  }
}

function createAzureFace({ endpoint, key, groupId, apiVersion = 'v1.2', timeoutMs = 20000 }) {
  const configured = Boolean(endpoint && key);
  const base = configured ? `${endpoint.replace(/\/+$/, '')}/face/${apiVersion}` : '';
  const group = encodeURIComponent(groupId);
  let groupReady = null;

  async function call(method, path, { query, json, binary, form, raw } = {}) {
    if (!configured) throw new AzureFaceError('Azure Face sozlanmagan', { code: 'NotConfigured' });
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));
    const headers = { 'Ocp-Apim-Subscription-Key': key };
    let body;
    if (binary) {
      headers['Content-Type'] = 'application/octet-stream';
      body = binary;
    } else if (json) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) {
      body = form; // fetch multipart chegarasini o'zi qo'yadi
    }
    let res;
    try {
      res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new AzureFaceError(`Azure Face bilan aloqa yo'q: ${err.message}`, { code: 'Network' });
    }
    if (res.ok && raw) return Buffer.from(await res.arrayBuffer());
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const e = (data && data.error) || {};
      throw new AzureFaceError(e.message || `Azure Face xatosi (HTTP ${res.status})`, {
        status: res.status,
        code: e.code || `HTTP${res.status}`,
      });
    }
    return data;
  }

  // Foydalanuvchilar saqlanadigan guruh mavjudligini ta'minlaydi (bir marta).
  function ensureGroup() {
    if (!groupReady) {
      groupReady = (async () => {
        try {
          await call('GET', `/largepersongroups/${group}`);
        } catch (err) {
          if (err.status !== 404) throw err;
          try {
            await call('PUT', `/largepersongroups/${group}`, {
              json: { name: 'Sayt foydalanuvchilari', recognitionModel: 'recognition_04' },
            });
          } catch (err2) {
            if (err2.status !== 409) throw err2; // parallel yaratilgan bo'lsa, mayli
          }
        }
      })().catch((err) => {
        groupReady = null;
        throw err;
      });
    }
    return groupReady;
  }

  // --- Jonlilik (liveness) sessiyalari -------------------------------------
  // "PassiveActive" rejimida foydalanuvchidan bosh harakatlari so'raladi.

  // Ro'yxatdan o'tish: jonli yuz pasport rasmidagi yuz bilan solishtiriladi.
  function createLivenessWithVerifySession({ verifyImage, verifyImageType, deviceCorrelationId }) {
    const form = new FormData();
    form.append('livenessOperationMode', 'PassiveActive');
    form.append('deviceCorrelationId', deviceCorrelationId);
    form.append('enableSessionImage', 'true');
    form.append('authTokenTimeToLiveInSeconds', '600');
    const ext = verifyImageType === 'image/png' ? 'png' : 'jpg';
    form.append('verifyImage', new Blob([verifyImage], { type: verifyImageType }), `passport.${ext}`);
    return call('POST', '/detectLivenessWithVerify-sessions', { form });
  }

  // Kirish: faqat jonlilik; yuz keyin saqlangan shaxs bilan solishtiriladi.
  function createLivenessSession({ deviceCorrelationId }) {
    return call('POST', '/detectLiveness-sessions', {
      json: {
        livenessOperationMode: 'PassiveActive',
        deviceCorrelationId,
        enableSessionImage: true,
        authTokenTimeToLiveInSeconds: 600,
      },
    });
  }

  const sessionPath = (withVerify, id) =>
    `/${withVerify ? 'detectLivenessWithVerify' : 'detectLiveness'}-sessions/${encodeURIComponent(id)}`;

  function getLivenessSession(sessionId, { withVerify }) {
    return call('GET', sessionPath(withVerify, sessionId));
  }

  async function deleteLivenessSession(sessionId, { withVerify }) {
    try {
      await call('DELETE', sessionPath(withVerify, sessionId));
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }

  function getSessionImage(sessionImageId) {
    return call('GET', `/sessionImages/${encodeURIComponent(sessionImageId)}`, { raw: true });
  }

  // Jonlilik sessiyasida olingan rasmdagi yuzlar: [{ faceId, faceRectangle }].
  function detectFromSessionImage(sessionImageId) {
    return call('POST', '/detect', {
      json: { sessionImageId },
      query: {
        detectionModel: 'detection_03',
        recognitionModel: 'recognition_04',
        returnFaceId: true,
        faceIdTimeToLive: 120,
      },
    });
  }

  // --- Doimiy saqlanadigan shaxslar ----------------------------------------

  async function createPerson(name) {
    await ensureGroup();
    const r = await call('POST', `/largepersongroups/${group}/persons`, { json: { name } });
    return r.personId;
  }

  async function addPersonFace(personId, image) {
    const r = await call('POST', `/largepersongroups/${group}/persons/${personId}/persistedfaces`, {
      binary: image,
      query: { detectionModel: 'detection_03' },
    });
    return r.persistedFaceId;
  }

  async function deletePerson(personId) {
    try {
      await call('DELETE', `/largepersongroups/${group}/persons/${personId}`);
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }

  // Aniqlangan yuz shu shaxsga tegishlimi: { isIdentical, confidence }.
  function verify(faceId, personId) {
    return call('POST', '/verify', { json: { faceId, personId, largePersonGroupId: groupId } });
  }

  return {
    configured,
    ensureGroup,
    createLivenessWithVerifySession,
    createLivenessSession,
    getLivenessSession,
    deleteLivenessSession,
    getSessionImage,
    detectFromSessionImage,
    createPerson,
    addPersonFace,
    deletePerson,
    verify,
  };
}

module.exports = { createAzureFace, AzureFaceError };
