'use strict';
// To'liq oqim sinovi: soxta Azure serveri + soxta kamera bilan haqiqiy brauzerda.
// Ishga tushirish: npm test   (Playwright va Chromium o'rnatilgan bo'lishi kerak)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const jpeg = require('jpeg-js');
const { chromium } = require('playwright');
const { createMock } = require('./mock-azure');

const ROOT = path.join(__dirname, '..');
const SHOTS = process.env.SCREENSHOT_DIR;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'faceid-e2e-'));

function solidJpeg([r, g, b], width = 640, height = 480) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i);
  return jpeg.encode({ data, width, height }, 90).data;
}
function fixture(name, color, frames = 1) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, Buffer.concat(Array(frames).fill(solidJpeg(color))));
  return file;
}
const cams = {
  red: fixture('red.mjpeg', [200, 30, 30], 10),
  blue: fixture('blue.mjpeg', [30, 30, 200], 10),
  green: fixture('green.mjpeg', [30, 200, 30], 10),
};
const passportRed = fixture('passport-red.jpg', [200, 30, 30]);
const passportDark = fixture('passport-dark.jpg', [5, 5, 5]);

async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server javob bermadi: ${url}`);
}

async function main() {
  const mock = createMock();
  const mockUrl = await mock.listen();
  const port = 3900 + Math.floor(Math.random() * 500);
  const site = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
    cwd: ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: path.join(tmp, 'data'),
      AZURE_FACE_ENDPOINT: mockUrl,
      AZURE_FACE_KEY: mock.key,
      FACE_UI_SDK_DIR: path.join(__dirname, 'stub-sdk'),
      FACE_UI_ASSETS_DIR: path.join(__dirname, 'stub-sdk/assets'),
      RATE_LIMIT_MAX: '100',
    },
  });
  const browsers = [];
  const mockState = async () => (await fetch(`${mockUrl}/mock/state`)).json();
  const step = (name) => console.log(`  ✓ ${name}`);

  async function openPage(cam) {
    const browser = await chromium.launch({
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-video-capture=${cams[cam]}`,
      ],
    });
    browsers.push(browser);
    const page = await browser.newPage({ viewport: { width: 420, height: 820 }, deviceScaleFactor: SHOTS ? 2 : 1 });
    await page.goto(site);
    await page.waitForSelector('#auth:not([hidden])');
    return page;
  }
  const shot = async (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, name) });

  async function register(page, username, password, passport) {
    await page.click('#tab-register');
    await page.fill('#form-register [name=username]', username);
    await page.fill('#form-register [name=password]', password);
    await page.setInputFiles('#passport', passport);
    await page.waitForSelector('#passport-preview:not([hidden])');
    await page.check('#form-register [name=consent]');
    await page.click('#form-register button[type=submit]');
  }
  async function login(page, username, password) {
    await page.click('#tab-login');
    await page.fill('#form-login [name=username]', username);
    await page.fill('#form-login [name=password]', password);
    await page.click('#form-login button[type=submit]');
  }
  const errorText = async (page, form) => {
    await page.waitForSelector(`${form} .error:not([hidden])`);
    return page.textContent(`${form} .error`);
  };
  const post = (p, body, headers = {}) =>
    fetch(`${site}/api${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...headers },
      body: JSON.stringify(body),
    });

  try {
    await waitFor(`${site}/api/config`);
    assert.deepEqual(await (await fetch(`${site}/api/config`)).json(), { azureConfigured: true, sdkInstalled: true });

    // --- Haqiqiy egasi (qizil "yuz") ----------------------------------------
    let page = await openPage('red');
    await shot(page, '1-kirish.png');
    await register(page, 'Alice', 'parol-12345', passportRed);
    await page.waitForSelector('#dashboard:not([hidden])');
    assert.equal(await page.textContent('#me-name'), 'alice');
    assert.equal((await mockState()).persons, 1);
    await shot(page, '3-kabinet.png');
    step('pasportga mos jonli yuz bilan ro‘yxatdan o‘tish');

    await page.reload();
    await page.waitForSelector('#dashboard:not([hidden])');
    step('sahifa yangilanganda sessiya saqlanadi');

    await page.click('#logout');
    await page.waitForSelector('#auth:not([hidden])');
    await login(page, 'alice', 'parol-12345');
    await page.waitForSelector('#dashboard:not([hidden])');
    step('parol + jonli yuz bilan kirish');

    await page.click('#logout');
    await page.waitForSelector('#auth:not([hidden])');
    await login(page, 'alice', 'xato-parol-1');
    assert.match(await errorText(page, '#form-login'), /Login yoki parol/);
    step('noto‘g‘ri parol rad etiladi (kamera ochilmaydi)'); // alice: 1 ta xato

    await register(page, 'alice', 'boshqa-parol-1', passportRed);
    assert.match(await errorText(page, '#form-register'), /band/);
    step('band login qayta ro‘yxatdan o‘tmaydi');

    await register(page, 'qorongi', 'parol-12345', passportDark);
    assert.match(await errorText(page, '#form-register'), /Pasport rasmi qabul qilinmadi/);
    step('yuzsiz pasport rasmi rad etiladi');
    await page.click('#tab-register');
    await page.fill('#form-register [name=username]', 'yangi_foydalanuvchi');
    await shot(page, '2-royxat.png');

    // --- Boshqa odam (ko'k "yuz") --------------------------------------------
    page = await openPage('blue');
    await register(page, 'bob', 'parol-12345', passportRed);
    assert.match(await errorText(page, '#form-register'), /pasport rasmidagi yuzga mos kelmadi/);
    assert.equal((await mockState()).persons, 1);
    step('pasportga mos kelmagan yuz ro‘yxatdan o‘tmaydi');

    await login(page, 'alice', 'parol-12345');
    assert.match(await errorText(page, '#form-login'), /Yuz tekshiruvidan o‘tilmadi/);
    assert.equal((await (await page.request.get(`${site}/api/me`)).json()).user, null);
    step('to‘g‘ri parol + begona yuz bilan kirib bo‘lmaydi'); // alice: 2 ta xato

    // --- Soxta yuz: foto/ekran (yashil = spoof) ------------------------------
    page = await openPage('green');
    await login(page, 'alice', 'parol-12345');
    assert.match(await errorText(page, '#form-login'), /Yuz tekshiruvidan o‘tilmadi/);
    step('jonlilik tekshiruvidan o‘tmagan (spoof) yuz rad etiladi'); // alice: 3 ta xato

    // --- API darajasidagi himoyalar ------------------------------------------
    let r = await fetch(`${site}/api/login/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'parol-12345' }),
    });
    assert.equal(r.status, 403);
    step('maxsus sarlavhasiz (CSRF) so‘rov rad etiladi');

    r = await post('/register/finish', { pendingId: 'yoq', digest: 'x' });
    assert.equal(r.status, 400);
    step('mavjud bo‘lmagan tekshiruvni yakunlab bo‘lmaydi');

    // Jonlilik natijasi bor, lekin brauzer bergan digest mos emas.
    r = await post('/login/start', { username: 'alice', password: 'parol-12345' });
    assert.equal(r.status, 200);
    const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const started = await r.json();
    await fetch(`${mockUrl}/mock/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${started.authToken}` },
      body: solidJpeg([200, 30, 30]),
    });
    r = await post('/login/finish', { pendingId: started.pendingId, digest: 'soxta' }, { Cookie: cookie });
    assert.equal(r.status, 400);
    r = await post('/login/finish', { pendingId: started.pendingId, digest: 'soxta' }, { Cookie: cookie });
    assert.equal(r.status, 400);
    step('digest mos kelmasa kirish berilmaydi va urinish bir martalik');

    // Jonlilik umuman o'tkazilmagan sessiya.
    r = await post('/login/start', { username: 'alice', password: 'parol-12345' });
    const s2 = await r.json();
    const c2 = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    r = await post('/login/finish', { pendingId: s2.pendingId, digest: '' }, { Cookie: c2 });
    assert.equal(r.status, 400);
    step('jonlilik o‘tkazilmasdan kirish yakunlanmaydi');

    for (let i = 0; i < 2; i++) await post('/login/start', { username: 'alice', password: 'xato-parol-2' });
    r = await post('/login/start', { username: 'alice', password: 'parol-12345' });
    assert.equal(r.status, 429);
    step('5 ta muvaffaqiyatsiz urinishdan so‘ng hisob bloklanadi');

    // --- Hisobni o'chirish ---------------------------------------------------
    page = await openPage('red');
    await register(page, 'dave', 'parol-12345', passportRed);
    await page.waitForSelector('#dashboard:not([hidden])');
    assert.deepEqual((await mockState()).personNames.sort(), ['alice', 'dave']);
    await page.click('#dashboard summary');
    await page.fill('#form-delete [name=password]', 'xato');
    await page.click('#form-delete button[type=submit]');
    assert.match(await errorText(page, '#form-delete'), /Parol noto/);
    await page.fill('#form-delete [name=password]', 'parol-12345');
    await page.click('#form-delete button[type=submit]');
    await page.waitForSelector('#auth:not([hidden])');
    assert.deepEqual((await mockState()).personNames, ['alice']);
    await login(page, 'dave', 'parol-12345');
    assert.match(await errorText(page, '#form-login'), /Login yoki parol/);
    step('hisob o‘chirilganda Azure’dagi yuz ma’lumoti ham o‘chadi');

    await new Promise((res) => setTimeout(res, 300));
    assert.equal((await mockState()).sessions, 0);
    step('Azure jonlilik sessiyalari tozalanadi');

    console.log('\nBarcha sinovlar muvaffaqiyatli o‘tdi.');
  } finally {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
    server.kill();
    await mock.close();
  }
}

main().catch((err) => {
  console.error('\nSINOV MUVAFFAQIYATSIZ:', err);
  process.exit(1);
});
