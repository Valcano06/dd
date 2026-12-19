const $ = (sel) => document.querySelector(sel);

async function api(path, body) {
  const res = await fetch('/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Xatolik yuz berdi. Qaytadan urinib ko‘ring.');
  return data;
}

// --- Azure jonlilik tekshiruvi -------------------------------------------------
const LIVENESS_MESSAGES = {
  TimedOut: 'Vaqt tugadi. Qaytadan urinib ko‘ring.',
  CameraPermissionDenied: 'Kameraga ruxsat berilmadi. Brauzer sozlamalaridan ruxsat bering.',
  CameraStartupFailure: 'Kamerani ishga tushirib bo‘lmadi.',
  NoFaceDetected: 'Yuz topilmadi. Kameraga to‘g‘ri qarang.',
  FaceTrackingFailed: 'Yuzni kuzatib bo‘lmadi. Kadrdan chiqmang.',
  HeadTurnNotPerformed: 'Bosh harakatlari bajarilmadi. Ko‘rsatmalarga amal qiling.',
  SmileNotPerformed: 'So‘ralgan harakat bajarilmadi. Ko‘rsatmalarga amal qiling.',
  FaceMouthRegionNotVisible: 'Og‘iz sohasi ko‘rinmadi. Yuzingizni to‘liq oching.',
  FaceEyeRegionNotVisible: 'Ko‘zlar ko‘rinmadi. Ko‘zoynak yoki to‘siqni oling.',
  ExcessiveImageBlurDetected: 'Tasvir xira. Kamerani tozalang va qimirlamang.',
  ExcessiveFaceBrightness: 'Yuz juda yorug‘ yoritilgan. Yorug‘likni o‘zgartiring.',
  FaceWithMaskDetected: 'Niqobni yechib, qaytadan urinib ko‘ring.',
  EnvironmentNotSupported: 'Yorug‘lik sharoiti mos emas. Boshqa joyda urinib ko‘ring.',
  UserCanceledSession: 'Tekshiruv bekor qilindi.',
  UserCanceledActiveMotion: 'Tekshiruv bekor qilindi.',
  UserCanceledActiveMotionPrompt: 'Tekshiruv bekor qilindi.',
  FaceNotFound: 'Pasport rasmida yuz topilmadi. Aniqroq rasm yuklang.',
  MultipleFaceFound: 'Pasport rasmida bir nechta yuz bor. Faqat rasmli sahifani yuklang.',
  FaceNotFrontal: 'Pasport rasmidagi yuz to‘g‘ridan ko‘rinishi kerak.',
};

function livenessMessage(err) {
  const codes = [err && err.recognitionError, err && err.livenessError].filter((c) => c && c !== 'None');
  for (const code of codes) if (LIVENESS_MESSAGES[code]) return LIVENESS_MESSAGES[code];
  return 'Yuz tekshiruvi tugallanmadi. Qaytadan urinib ko‘ring.';
}

let sdk;
function loadSdk() {
  sdk ??= import('/vendor/face-ui/FaceLivenessDetector.js').catch((err) => {
    sdk = undefined;
    throw err;
  });
  return sdk;
}

async function runLiveness(authToken) {
  try {
    await loadSdk();
  } catch {
    throw new Error('Yuz tekshiruvi komponenti yuklanmadi.');
  }
  const stage = $('#liveness-stage');
  const el = document.createElement('azure-ai-vision-face-ui');
  stage.replaceChildren(el);
  $('#liveness').hidden = false;
  try {
    return await el.start(authToken);
  } catch (err) {
    throw new Error(livenessMessage(err));
  } finally {
    el.remove();
    $('#liveness').hidden = true;
  }
}

// Parol bosqichidan so'ng jonlilik tekshiruvini o'tkazib, natijani serverga tasdiqlatadi.
async function withFaceCheck(kind, payload) {
  const { pendingId, authToken } = await api(`/${kind}/start`, payload);
  let result;
  try {
    result = await runLiveness(authToken);
  } catch (err) {
    api('/pending/cancel', { pendingId }).catch(() => {});
    throw err;
  }
  $('#busy').hidden = false;
  try {
    return await api(`/${kind}/finish`, { pendingId, digest: result && result.digest });
  } finally {
    $('#busy').hidden = true;
  }
}

// --- Formalar ----------------------------------------------------------------
function bindForm(form, handler) {
  const error = form.querySelector('.error');
  const button = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    if (!form.reportValidity()) return;
    button.disabled = true;
    try {
      await handler(new FormData(form));
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}

// Pasport rasmini brauzerda kichraytirib, JPEG'ga o'tkazadi.
let passportDataUrl = null;
async function readPassport(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.92);
}

$('#passport').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  const preview = $('#passport-preview');
  passportDataUrl = null;
  preview.hidden = true;
  $('#passport-text').textContent = 'Rasm tanlash yoki suratga olish';
  if (!file) return;
  try {
    passportDataUrl = await readPassport(file);
    preview.src = passportDataUrl;
    preview.hidden = false;
    $('#passport-text').textContent = 'Boshqa rasm tanlash';
  } catch {
    event.target.value = '';
    $('#passport-text').textContent = 'Bu rasmni o‘qib bo‘lmadi. JPEG yoki PNG tanlang.';
  }
});

bindForm($('#form-register'), async (data) => {
  if (!passportDataUrl) throw new Error('Pasport rasmini tanlang.');
  const res = await withFaceCheck('register', {
    username: data.get('username'),
    password: data.get('password'),
    consent: data.get('consent') === 'on',
    passport: passportDataUrl,
  });
  showDashboard(res.username);
});

bindForm($('#form-login'), async (data) => {
  const res = await withFaceCheck('login', {
    username: data.get('username'),
    password: data.get('password'),
  });
  showDashboard(res.username);
});

bindForm($('#form-delete'), async (data) => {
  await api('/account/delete', { password: data.get('password') });
  showAuth();
});

$('#logout').addEventListener('click', async () => {
  await api('/logout', {}).catch(() => {});
  showAuth();
});

// --- Ko'rinishlar ------------------------------------------------------------
function selectTab(name) {
  for (const tab of ['login', 'register']) {
    $(`#tab-${tab}`).setAttribute('aria-selected', String(tab === name));
    $(`#form-${tab}`).hidden = tab !== name;
  }
}
$('#tab-login').addEventListener('click', () => selectTab('login'));
$('#tab-register').addEventListener('click', () => selectTab('register'));

function resetForms() {
  for (const form of document.forms) {
    form.reset();
    const error = form.querySelector('.error');
    if (error) error.hidden = true;
  }
  passportDataUrl = null;
  $('#passport-preview').hidden = true;
  $('#passport-text').textContent = 'Rasm tanlash yoki suratga olish';
}

function showAuth() {
  resetForms();
  $('#dashboard').hidden = true;
  $('#auth').hidden = false;
  selectTab('login');
}

function showDashboard(username) {
  resetForms();
  $('#me-name').textContent = username;
  $('#auth').hidden = true;
  $('#dashboard').hidden = false;
}

async function init() {
  const [config, me] = await Promise.all([api('/config'), api('/me')]);
  if (!config.azureConfigured || !config.sdkInstalled) {
    const notice = $('#notice');
    notice.textContent = config.azureConfigured
      ? 'Yuz tekshiruvi komponenti hali o‘rnatilmagan, shuning uchun kirish va ro‘yxatdan o‘tish vaqtincha ishlamaydi.'
      : 'Yuz tekshiruvi xizmati hali sozlanmagan, shuning uchun kirish va ro‘yxatdan o‘tish vaqtincha ishlamaydi.';
    notice.hidden = false;
  }
  if (me.user) showDashboard(me.user.username);
  else showAuth();
}

init().catch(() => {
  const notice = $('#notice');
  notice.textContent = 'Server bilan aloqa yo‘q. Sahifani yangilab ko‘ring.';
  notice.hidden = false;
  showAuth();
});
