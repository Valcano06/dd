import { LANGS, T } from './i18n.js';

/* ---------- sozlamalar ---------- */
const CONFIG = {
  sessionSeconds: 30 * 60,   // 2-ekrandagi sessiya taymeri
  stepCount: 4,              // nechta harakat so'raladi
  stepSeconds: 6,            // har bir harakatga necha soniya
  recordVideo: true,         // MediaRecorder bilan yozib olish
};

const ACTIONS = [
  { key: 'smile',   emoji: '🙂', arrow: null, dir: null },
  { key: 'camera',  emoji: null, arrow: null, dir: null },
  { key: 'left',    emoji: null, arrow: '←',  dir: 'left' },
  { key: 'right',   emoji: null, arrow: '→',  dir: 'right' },
  { key: 'up',      emoji: null, arrow: '↑',  dir: 'up' },
  { key: 'upLeft',  emoji: null, arrow: '↖',  dir: 'upleft' },
  { key: 'upRight', emoji: null, arrow: '↗',  dir: 'upright' },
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
  steps: [],
  stepIndex: 0,
  stream: null,
  recorder: null,
  chunks: [],
  timers: [],
};

const $ = (s) => document.querySelector(s);
const t = () => T[state.lang];

function clearTimers() {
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
function pickSteps() {
  // 1-qadam doimo "Smile" — namunadagidek. Qolganlari qarash yo'nalishlari.
  const smile = ACTIONS.find((a) => a.key === 'smile');
  const looks = ACTIONS.filter((a) => a.key !== 'smile');
  const out = [smile];
  while (out.length < CONFIG.stepCount && looks.length) {
    out.push(looks.splice(Math.floor(Math.random() * looks.length), 1)[0]);
  }
  return out;
}

function renderSeriesDots() {
  const box = $('#series-dots');
  box.innerHTML = '';
  for (let i = 0; i < CONFIG.stepCount; i++) {
    const d = document.createElement('i');
    if (i < state.stepIndex) d.className = 'done';
    else if (i === state.stepIndex) d.className = 'on';
    box.appendChild(d);
  }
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

async function startRecording() {
  show('screen-record');
  $('#cam-err').hidden = true;
  $('#btn-retry').hidden = true;
  $('#action-pill').textContent = t().getReady;
  $('#overlay').innerHTML = '';
  $('#blob').className = 'blob';
  state.stepIndex = 0;
  renderSeriesDots();

  // Kamera faqat xavfsiz manzilda ishlaydi: https:// yoki http://localhost.
  // file:// da brauzer hatto so'ramaydi — darhol NotAllowedError beradi.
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
    return camFail(`${hint}`, e.name);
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

  state.steps = pickSteps();
  state.stepIndex = 0;
  runStep();
}

function runStep() {
  const total = CONFIG.stepCount * CONFIG.stepSeconds;
  if (state.stepIndex >= state.steps.length) return finishRecording();

  const act = state.steps[state.stepIndex];
  const label = t().actions[act.key];

  $('#rec-step').innerHTML = `${state.stepIndex + 1}<small>/${CONFIG.stepCount}</small>`;
  $('#action-pill').textContent = label;
  renderSeriesDots();

  // doira ichidagi ko'rsatkich: smile uchun emoji, qolganiga strelka
  const ov = $('#overlay');
  ov.innerHTML = act.arrow
    ? `<span class="arrow">${act.arrow}</span>`
    : act.emoji ? `<span class="emoji">${act.emoji}</span>` : '';

  // yon tomondagi sariq ko'rsatkich
  const blob = $('#blob');
  blob.className = 'blob' + (act.dir ? ` show ${act.dir}` : '');

  let left = CONFIG.stepSeconds;
  let overall = total - state.stepIndex * CONFIG.stepSeconds;
  $('#rec-time').innerHTML = `${overall}<small>s</small>`;

  const id = setInterval(() => {
    left -= 1; overall -= 1;
    $('#rec-time').innerHTML = `${Math.max(0, overall)}<small>s</small>`;
    if (left <= 0) {
      clearInterval(id);
      if (act.dir) blob.classList.add('done');   // sariq -> yashil
      setTimeout(() => { state.stepIndex += 1; runStep(); }, 600);
    }
  }, 1000);
  state.timers.push(id);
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
      // Haqiqiy integratsiyada shu yerda backendga yuboriladi:
      // const fd = new FormData(); fd.append('video', blob, 'liveness.webm');
      // fd.append('actions', JSON.stringify(state.steps.map(s => s.key)));
      // fetch('/api/liveness/submit', { method: 'POST', body: fd });
    } else {
      $('#playback').hidden = true;
    }
  };
  if (state.recorder && state.recorder.state === 'recording') {
    state.recorder.onstop = done;
    state.recorder.stop();
  } else done();
}

/* ---------- ulash ---------- */
buildLangScreen();
applyLang();

$('#go-guide').onclick = goGuide;
$('#session-close').onclick = () => { clearTimers(); show('screen-lang'); };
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
$('#back-instr').onclick = () => { clearTimers(); stopStream(); show('screen-guide'); renderSlide(); };
$('#btn-restart').onclick = () => { clearTimers(); stopStream(); show('screen-lang'); };

window.addEventListener('pagehide', stopStream);
