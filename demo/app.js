import { LANGS, T } from './i18n.js';
import { loadDetector, readFrame, matches, setBaseline, THRESHOLDS, relative } from './detect.js';

/* ---------- sozlamalar ---------- */
const CONFIG = {
  sessionSeconds: 30 * 60,  // 2-ekrandagi sessiya taymeri
  rounds: 4,                // seriyadagi tekshiruvlar soni (1/4 … 4/4)
  roundSeconds: 30,         // har bir tekshiruvga ajratilgan vaqt
  promptsPerRound: 4,       // bir tekshiruvdagi harakatlar soni
  promptSeconds: 4,         // har bir harakatga necha soniya
  introSeconds: 2.5,        // "kameraga qarang" / "qimirlamang"
  outroSeconds: 2.5,        // "yuzni kadrda ushlang"
  recordVideo: true,
  detection: true,          // MediaPipe bilan haqiqiy tekshirish
  apiBase: '',              // backend manzili; bo'sh = shu domen
  useServer: true,          // sessiya va ketma-ketlikni serverdan olish
  roundAttempts: 2,         // bir tekshiruvni necha marta qayta urinish mumkin
};

// Harakatlar. angle — doira chetidagi ko'rsatkich burchagi (0° = tepa).
const PROMPTS = [
  { key: 'up',        arrow: '↑', angle: 0 },
  { key: 'upRight',   arrow: '↗', angle: 45 },
  { key: 'right',     arrow: '→', angle: 90 },
  { key: 'downRight', arrow: '↘', angle: 135 },
  { key: 'down',      arrow: '↓', angle: 180 },
  { key: 'downLeft',  arrow: '↙', angle: 225 },
  { key: 'left',      arrow: '←', angle: 270 },
  { key: 'upLeft',    arrow: '↖', angle: 315 },
  { key: 'smile',     emoji: '🙂', angle: null },
];

/* 3-ekrandagi slaydlar.
   Ikki xil formatni qo'llab-quvvatlaydi:
   1) composite — bitta keng rasm (3 panel ichiga qotirilgan, ❌❌✅ bilan)
   2) panels    — 3 ta alohida rasm, ramka va belgilarni kod chizadi
   Rasm topilmasa, emoji placeholder ko'rsatiladi. */
const SLIDES = [
  {
    composite: 'assets/slide1.jpg',
    panels: [
      { mark: 'bad',  ph: '💻', img: 'assets/s1-laptop.jpg' },
      { mark: 'bad',  ph: '🖥️', img: 'assets/s1-desktop.jpg' },
      { mark: 'good', ph: '📱', img: 'assets/s1-phone.jpg' },
    ],
  },
  {
    composite: 'assets/slide2.jpg',
    panels: [
      { mark: 'bad',  ph: '😵‍💫', img: 'assets/s2-blurry.jpg' },
      { mark: 'none', ph: '🧽',  img: 'assets/s2-wipe.jpg' },
      { mark: 'good', ph: '😊',  img: 'assets/s2-sharp.jpg' },
    ],
  },
  {
    composite: 'assets/slide3.jpg',
    panels: [
      { mark: 'bad',  ph: '🙇', img: 'assets/s3-low.jpg' },
      { mark: 'bad',  ph: '🙆', img: 'assets/s3-high.jpg' },
      { mark: 'good', ph: '🧍', img: 'assets/s3-eye.jpg' },
    ],
  },
  {
    composite: 'assets/slide4.jpg',
    panels: [
      { mark: 'bad',  ph: '😐', img: 'assets/s4-neutral.jpg' },
      { mark: 'bad',  ph: '🙂', img: 'assets/s4-soft.jpg' },
      { mark: 'good', ph: '😁', img: 'assets/s4-teeth.jpg' },
    ],
  },
];

/* ---------- holat ---------- */
const state = {
  lang: localStorage.getItem('lang') || 'en',
  slide: 0,
  round: 0,
  aborted: false,
  detector: false,
  raf: 0,
  session: null,      // {sessionId, token, script}
  results: [],        // har bir harakat natijasi (serverga ma'lumot uchun)
  stream: null,
  recorder: null,
  chunks: [],
  timers: [],
};

const $ = (s) => document.querySelector(s);
const t = () => T[state.lang];

function clearTimers() {
  cancelAnimationFrame(state.raf);
  state.timers.forEach(clearInterval);
  state.timers.forEach(clearTimeout);
  state.timers = [];
}

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  window.scrollTo(0, 0);
}

/* ---------- tarjima ---------- */
function applyLang() {
  document.documentElement.lang = state.lang;
  localStorage.setItem('lang', state.lang);
  document.querySelectorAll('[data-t]').forEach((el) => {
    const v = t()[el.dataset.t];
    if (typeof v === 'string') el.textContent = v;
  });
  document.querySelectorAll('#lang-tabs button').forEach((b) =>
    b.classList.toggle('on', b.dataset.code === state.lang));
  if ($('#screen-guide').classList.contains('active')) renderSlide();
}

/* ---------- 1. til ---------- */
function buildLangScreen() {
  $('#lang-title').textContent = T.en.chooseLanguage;
  const list = $('#lang-list');
  list.innerHTML = '';
  LANGS.forEach((l) => {
    const b = document.createElement('button');
    b.textContent = l.label;
    b.onclick = () => { state.lang = l.code; applyLang(); startSession(); };
    list.appendChild(b);
  });

  const tabs = $('#lang-tabs');
  tabs.innerHTML = '';
  LANGS.forEach((l) => {
    const b = document.createElement('button');
    b.textContent = l.short;
    b.dataset.code = l.code;
    b.onclick = () => { state.lang = l.code; applyLang(); };
    tabs.appendChild(b);
  });
}

/* ---------- 2. sessiya ---------- */
function startSession() {
  show('screen-session');
  let left = CONFIG.sessionSeconds;
  const paint = () => {
    const m = String(Math.floor(left / 60)).padStart(2, '0');
    const s = String(left % 60).padStart(2, '0');
    $('#session-timer').textContent = `${m}:${s}`;
  };
  paint();
  const id = setInterval(() => { left = Math.max(0, left - 1); paint(); if (!left) clearInterval(id); }, 1000);
  state.timers.push(id);
}

/* ---------- 3. slaydlar ---------- */
function renderSlide() {
  const slide = SLIDES[state.slide];
  const copy = t().slides[state.slide];

  const panels = $('#panels');
  panels.innerHTML = '';

  // 1-variant: bitta keng rasm. Yuklansa — shu ishlatiladi, bo'lmasa 3 panelga qaytadi.
  if (slide.composite) {
    const whole = document.createElement('img');
    whole.className = 'composite';
    whole.alt = '';
    whole.src = slide.composite;
    whole.onerror = () => { whole.remove(); renderPanels(slide); };
    panels.classList.add('one');
    panels.appendChild(whole);
  } else {
    renderPanels(slide);
  }

  renderCaption(copy);
  renderDots();
}

function renderPanels(slide) {
  const panels = $('#panels');
  panels.classList.remove('one');
  panels.innerHTML = '';
  slide.panels.forEach((p) => {
    const d = document.createElement('div');
    d.className = 'panel' + (p.mark === 'good' ? ' ok' : '');
    if (p.mark !== 'bad' && p.mark !== 'good') d.style.borderColor = '#ccc';

    const img = document.createElement('img');
    img.alt = '';
    img.src = p.img;
    img.onerror = () => {                       // rasm yo'q bo'lsa — placeholder
      const ph = document.createElement('div');
      ph.className = 'ph';
      ph.textContent = p.ph;
      img.replaceWith(ph);
    };
    d.appendChild(img);

    if (p.mark === 'bad' || p.mark === 'good') {
      const m = document.createElement('div');
      m.className = 'mark';
      m.textContent = p.mark === 'good' ? '✔' : '✖';
      d.appendChild(m);
    }
    panels.appendChild(d);
  });
}

function renderCaption(copy) {
  const cap = $('#caption');
  cap.innerHTML = '';
  const ic = document.createElement('div');
  ic.className = 'cicon';
  ic.textContent = copy.icon;
  const txt = document.createElement('div');
  if (copy.badge) {
    const b = document.createElement('span');
    b.className = 'badge';
    b.textContent = copy.badge;
    txt.appendChild(b);
  }
  const hl = document.createElement('span');
  hl.className = 'hl';
  hl.textContent = copy.caption[0];
  txt.appendChild(hl);
  txt.appendChild(document.createTextNode(copy.caption[1]));
  cap.append(ic, txt);

}

function renderDots() {
  const dots = $('#dots');
  dots.innerHTML = '';
  SLIDES.forEach((_, i) => {
    const d = document.createElement('i');
    if (i === state.slide) d.className = 'on';
    dots.appendChild(d);
  });

  $('#btn-next').querySelector('[data-t]').textContent =
    state.slide === SLIDES.length - 1 ? t().start : t().next;
}

function goGuide() {
  state.slide = 0;
  show('screen-guide');
  applyLang();
  renderSlide();
}

/* ---------- 4. yozib olish ---------- */
/* ---------- 4. yozib olish: 4 ta tekshiruv ketma-ket ---------- */

// Bir tekshiruvning ssenariysi: kameraga qara -> qimirlama -> harakatlar -> yuzni ushla
function buildRound() {
  const serverKeys = state.session?.script?.[state.round];
  let picks;
  if (serverKeys) {
    // Serverda tanlangan ketma-ketlik
    picks = serverKeys.map((k) => PROMPTS.find((p) => p.key === k)).filter(Boolean);
  } else {
    // Server yo'q bo'lsa: birinchi seriya doim kulish bilan boshlanadi
    picks = [];
    const pool = [...PROMPTS];
    if (state.round === 0) {
      const i = pool.findIndex((p) => p.key === 'smile');
      if (i >= 0) picks.push(pool.splice(i, 1)[0]);
    }
    while (picks.length < CONFIG.promptsPerRound && pool.length) {
      picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    }
  }
  return [
    { key: 'camera', seconds: CONFIG.introSeconds },
    { key: 'hold',   seconds: CONFIG.introSeconds },
    ...picks.map((p) => ({ ...p, seconds: CONFIG.promptSeconds })),
    { key: 'keepFace', seconds: CONFIG.outroSeconds, processing: true },
  ];
}

function renderRoundDots() {
  const box = $('#series-dots');
  box.innerHTML = '';
  for (let i = 0; i < CONFIG.rounds; i++) {
    const d = document.createElement('i');
    if (i < state.round) d.className = 'done';
    else if (i === state.round) d.className = 'on';
    box.appendChild(d);
  }
}

// Ko'rsatkichni doira chetiga, so'ralgan yo'nalishga qo'yadi
function placeBlob(angle) {
  const blob = $('#blob');
  if (angle === null || angle === undefined) { blob.className = 'blob'; return; }
  const r = $('#ring').offsetWidth / 2 + 16;
  blob.style.transform = `rotate(${angle}deg) translateY(-${r}px)`;
  blob.className = 'blob show';
}

function wait(seconds) {
  return new Promise((resolve) => {
    const id = setTimeout(resolve, seconds * 1000);
    state.timers.push(id);
  });
}

function failScreen(hint) {
  const box = $('#cam-err');
  box.hidden = false;
  box.innerHTML = `<b>${t().checksFailed}</b><br>${hint}`;
  $('#btn-retry').hidden = false;
  $('#action-pill').textContent = '—';
  cleanupRound();
}

function camFail(hint, code) {
  const box = $('#cam-err');
  box.hidden = false;
  box.innerHTML = `<b>${t().cameraError}${code ? ' — ' + code : ''}</b><br>${hint}`;
  $('#btn-retry').hidden = false;
  $('#action-pill').textContent = '—';
  $('#blob').className = 'blob';
  $('#overlay').innerHTML = '';
}

/** Serverdan sessiya va harakatlar ketma-ketligini oladi. Server bo'lmasa — null. */
async function openSession() {
  if (!CONFIG.useServer) return null;
  try {
    const res = await fetch(`${CONFIG.apiBase}/api/liveness/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lang: state.lang }),
    });
    if (!res.ok) throw new Error(`session → ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data.script) || !data.script.length) throw new Error('bo\'sh ssenariy');
    return data;
  } catch (e) {
    console.warn('server yo\'q, demo rejimida davom etamiz:', e.message);
    return null;
  }
}

async function startRecording() {
  show('screen-record');
  $('#cam-err').hidden = true;
  $('#btn-retry').hidden = true;
  $('#action-pill').textContent = t().getReady;
  $('#overlay').innerHTML = '';
  $('#blob').className = 'blob';
  $('#spinner').hidden = true;
  $('#stage')?.classList.remove('processing');
  state.round = 0;
  state.aborted = false;
  state.results = [];
  state.session = await openSession();
  renderRoundDots();

  // Kamera faqat xavfsiz manzilda ishlaydi: https:// yoki http://localhost.
  const inFrame = window.self !== window.top;
  const policyBlocks =
    document.featurePolicy && typeof document.featurePolicy.allowsFeature === 'function'
      ? !document.featurePolicy.allowsFeature('camera')
      : false;

  if (location.protocol === 'file:') return camFail(t().hintFile);
  if (inFrame && policyBlocks) return camFail(t().hintFrame);
  if (!window.isSecureContext) return camFail(t().hintInsecure);
  if (!navigator.mediaDevices?.getUserMedia) return camFail(t().hintInsecure);

  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (e) {
    const hint =
      (e.name === 'NotAllowedError' || e.name === 'SecurityError') && inFrame ? t().hintFrame :
      e.name === 'NotAllowedError' || e.name === 'SecurityError' ? t().hintDenied :
      e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? t().hintNotFound :
      t().allowCamera;
    return camFail(hint, e.name);
  }

  $('#cam').srcObject = state.stream;

  if (CONFIG.recordVideo && 'MediaRecorder' in window) {
    state.chunks = [];
    try {
      state.recorder = new MediaRecorder(state.stream);
      state.recorder.ondataavailable = (e) => e.data.size && state.chunks.push(e.data);
      state.recorder.start();
    } catch { state.recorder = null; }
  }

  // Modelni yuklash — progress haqiqiy yuklab olishni ko'rsatadi
  state.detector = false;
  if (CONFIG.detection) {
    $('#loader').hidden = false;
    $('#stage').style.visibility = 'hidden';
    $('#loader-text').textContent = t().loadingModel;
    try {
      await loadDetector((p) => {
        $('#loader-fill').style.width = `${Math.round(p * 100)}%`;
        $('#loader-pct').textContent = `${Math.round(p * 100)}%`;
      });
      state.detector = true;
    } catch (e) {
      console.warn('detector:', e);
      $('#note').hidden = false;
      $('#note').textContent = t().detectorFallback;
    }
    $('#loader').hidden = true;
    $('#stage').style.visibility = '';
  }

  if (state.aborted) return;

  if (state.detector) {
    $('#action-pill').textContent = t().calibrating;
    $('#overlay').innerHTML = '';
    const ok = await calibrate();
    cancelAnimationFrame(state.raf);
    if (state.aborted) return;
    if (!ok) { stopStream(); return failScreen(t().hintNoFace); }
  }

  runSeries();
}

async function runSeries() {
  for (state.round = 0; state.round < CONFIG.rounds; state.round++) {
    if (state.aborted) return;
    const ok = await runRound();
    if (state.aborted) return;
    if (!ok) { stopStream(); return failScreen(t().hintNoFace); }
  }
  finishRecording();
}

/** Nol nuqtani oladi: yuz topilib, bir muddat qimirlamay tursa. */
function calibrate(timeoutMs = 15000) {
  return new Promise((resolve) => {
    const video = $('#cam');
    const deadline = performance.now() + timeoutMs;
    const window_ = [];

    const tick = () => {
      if (state.aborted) return resolve(false);
      if (performance.now() > deadline) return resolve(false);

      let r = { face: false };
      try { r = readFrame(video, performance.now()); } catch { /* kadr tayyor emas */ }
      window.__face = r;

      if (r.face) {
        window_.push({ t: performance.now(), yaw: r.yaw, pitch: r.pitch });
        while (window_.length && performance.now() - window_[0].t > THRESHOLDS.steadyMs) window_.shift();
        if (window_.length > 5 && performance.now() - window_[0].t >= THRESHOLDS.steadyMs - 50) {
          const ys = window_.map((x) => x.yaw), ps = window_.map((x) => x.pitch);
          const spread = Math.max(Math.max(...ys) - Math.min(...ys), Math.max(...ps) - Math.min(...ps));
          if (spread < THRESHOLDS.steadyDeg) {
            const avg = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
            setBaseline({ yaw: avg(ys), pitch: avg(ps) });
            return resolve(true);
          }
        }
      } else {
        window_.length = 0;
      }
      state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
  });
}

/** Harakat bajarilishini kutadi. Detektor bo'lmasa — vaqt bo'yicha o'tadi. */
const DEBUG = new URLSearchParams(location.search).has('debug');

/** ?debug=1 bo'lsa: burchaklarni ekranga chiqaradi. */
function showDebug(key, r, ok) {
  let box = document.getElementById('dbg');
  if (!box) {
    box = document.createElement('div');
    box.id = 'dbg';
    box.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9999;background:#000c;' +
      'color:#fff;font:13px/1.5 monospace;padding:8px 10px;border-radius:8px;white-space:pre';
    document.body.appendChild(box);
  }
  if (!r.face) { box.textContent = `${key}\nyuz topilmadi`; return; }
  const d = relative(r);
  box.textContent =
    `${key}  ${ok ? 'OK' : '—'}\n` +
    `yaw   ${d.yaw.toFixed(1).padStart(6)}  (+ = chapga)\n` +
    `pitch ${d.pitch.toFixed(1).padStart(6)}  (+ = yuqoriga)\n` +
    `smile ${r.smile.toFixed(2).padStart(6)}`;
}

function awaitStep(step, deadline) {
  return new Promise((resolve) => {
    const video = $('#cam');

    if (!state.detector) {                       // zaxira rejim: taymer
      const id = setTimeout(() => resolve(true), step.seconds * 1000);
      state.timers.push(id);
      return;
    }

    let heldSince = 0;
    const tick = () => {
      if (state.aborted) return resolve(false);
      if (performance.now() > deadline) return resolve(false);

      let r = { face: false };
      try { r = readFrame(video, performance.now()); } catch { /* kadr tayyor emas */ }
      window.__face = r;   // chegaralarni sozlash uchun: konsolda __face ni qarang
      const ok = matches(step.key, r);
      if (DEBUG) showDebug(step.key, r, ok);

      if (ok) {
        if (!heldSince) heldSince = performance.now();
        if (performance.now() - heldSince >= THRESHOLDS.holdMs) return resolve(true);
      } else {
        heldSince = 0;
      }
      state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
  });
}

async function runRound() {
  for (let attempt = 1; attempt <= CONFIG.roundAttempts; attempt++) {
    const ok = await playRound();
    if (state.aborted) return false;
    if (ok) return true;
    $('#action-pill').textContent = t().roundFailed;
    await wait(1.6);
  }
  return false;
}

/** Bitta tekshiruv. true — hammasi bajarildi, false — vaqt tugadi. */
async function playRound() {
  const script = buildRound();
  const stage = $('#stage');
  renderRoundDots();
  $('#rec-step').innerHTML = `${state.round + 1}<small>/${CONFIG.rounds}</small>`;

  let left = CONFIG.roundSeconds;
  const deadline = performance.now() + CONFIG.roundSeconds * 1000;
  $('#rec-time').innerHTML = `${left}<small>s</small>`;
  const tick = setInterval(() => {
    left = Math.max(0, left - 1);
    $('#rec-time').innerHTML = `${left}<small>s</small>`;
  }, 1000);
  state.timers.push(tick);

  for (const step of script) {
    if (state.aborted) { clearInterval(tick); return false; }

    $('#action-pill').textContent = t().actions[step.key];
    stage.classList.toggle('processing', !!step.processing);
    $('#spinner').hidden = !step.processing;

    const ov = $('#overlay');
    if (step.emoji) {
      ov.innerHTML = `<span class="emoji">${step.emoji}</span>` +
                     `<span class="smile-label">${t().actions.smile}</span>`;
    } else if (step.arrow) {
      ov.innerHTML = `<span class="arrow">${step.arrow}</span>`;
    } else {
      ov.innerHTML = '';
    }
    placeBlob(step.angle);

    const startedAt = Date.now();
    const passed = await awaitStep(step, deadline);
    state.results.push({
      round: state.round + 1, prompt: step.key,
      passed, ms: Date.now() - startedAt,
    });
    if (state.aborted) { clearInterval(tick); return false; }
    if (!passed) { clearInterval(tick); cleanupRound(); return false; }

    if (step.angle !== null && step.angle !== undefined) {
      $('#blob').classList.add('done');   // sariq -> yashil
      await wait(0.4);
    }
  }

  clearInterval(tick);
  cleanupRound();
  return true;
}

function cleanupRound() {
  cancelAnimationFrame(state.raf);
  $('#spinner').hidden = true;
  $('#stage').classList.remove('processing');
  $('#blob').className = 'blob';
  $('#overlay').innerHTML = '';
}

function stopStream() {
  if (state.stream) state.stream.getTracks().forEach((tr) => tr.stop());
  state.stream = null;
}

function finishRecording() {
  clearTimers();
  const done = () => {
    stopStream();
    show('screen-done');
    if (state.chunks.length) {
      const blob = new Blob(state.chunks, { type: state.chunks[0].type || 'video/webm' });
      $('#playback').src = URL.createObjectURL(blob);
      $('#playback').hidden = false;
      submitToServer(blob);
    } else {
      $('#playback').hidden = true;
      submitToServer(null);
    }
  };
  if (state.recorder && state.recorder.state === 'recording') {
    state.recorder.onstop = done;
    state.recorder.stop();
  } else done();
}

/** Videoni serverga yuboradi. Server bo'lmasa — jim o'tadi (demo rejimi). */
async function submitToServer(blob) {
  const status = $('#submit-status');
  if (!state.session || !blob) {
    if (status) { status.hidden = false; status.textContent = t().localOnly; }
    return;
  }
  status.hidden = false;
  status.textContent = t().uploading;
  try {
    const fd = new FormData();
    fd.append('sessionId', state.session.sessionId);
    fd.append('token', state.session.token);
    fd.append('report', JSON.stringify({ steps: state.results, detector: state.detector }));
    fd.append('video', blob, 'liveness.webm');

    const res = await fetch(`${CONFIG.apiBase}/api/liveness/submit`, { method: 'POST', body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    status.textContent = t().uploaded;
  } catch (e) {
    status.textContent = `${t().uploadFailed} (${e.message})`;
  }
}

/* ---------- ulash ---------- */
buildLangScreen();
applyLang();

$('#go-guide').onclick = goGuide;
$('#session-close').onclick = () => { state.aborted = true; clearTimers(); show('screen-lang'); };
$('#info-dot').onclick = () => alert(t().slides[state.slide].caption.join(''));

$('#btn-back').onclick = () => {
  if (state.slide === 0) return startSession();
  state.slide -= 1; renderSlide();
};
$('#btn-next').onclick = () => {
  if (state.slide === SLIDES.length - 1) return startRecording();
  state.slide += 1; renderSlide();
};
$('#btn-retry').onclick = startRecording;
$('#back-instr').onclick = () => { state.aborted = true; clearTimers(); stopStream(); show('screen-guide'); renderSlide(); };
$('#btn-restart').onclick = () => { state.aborted = true; clearTimers(); stopStream(); show('screen-lang'); };

window.addEventListener('pagehide', stopStream);
