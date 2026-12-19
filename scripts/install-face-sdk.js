'use strict';
// Azure Face UI (jonlilik) brauzer komponentini o'rnatadi.
// Uning asosiy qismi (@azure-ai-vision-face/ui-assets) Microsoft'ning yopiq npm
// registrida turadi; kirish tokeni sizning Face resursingiz orqali olinadi va
// faqat Limited Access ruxsati berilgan resurslarda ishlaydi.
// Ishga tushirish: npm run setup:face-sdk   (.env da endpoint va kalit bo'lishi kerak)
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const NPMRC = path.join(ROOT, '.npmrc');
const MARKER = '; faceid-sayt: Azure Face UI SDK registri (avtomatik yaratilgan, git’ga qo‘shmang)';
const FEED = '//pkgs.dev.azure.com/msface/SDK/_packaging/AzureAIVision/npm';

async function main() {
  const endpoint = (process.env.AZURE_FACE_ENDPOINT || '').replace(/\/+$/, '');
  const key = process.env.AZURE_FACE_KEY;
  if (!endpoint || !key) {
    throw new Error('.env faylida AZURE_FACE_ENDPOINT va AZURE_FACE_KEY ni kiriting.');
  }
  if (fs.existsSync(NPMRC) && !fs.readFileSync(NPMRC, 'utf8').startsWith(MARKER)) {
    throw new Error('.npmrc fayli allaqachon mavjud va bu skript yaratmagan. Uni o‘zgartirmadim.');
  }

  const res = await fetch(`${endpoint}/face/v1.3-preview.1/settings/getClientAssetsAccessToken`, {
    headers: { 'Ocp-Apim-Subscription-Key': key },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.base64AccessToken) {
    const detail = (data.error && data.error.message) || `HTTP ${res.status}`;
    throw new Error(
      `Azure SDK tokenini olib bo‘lmadi: ${detail}\n` +
        'Kalit/endpoint to‘g‘riligini va resursga Face Limited Access ruxsati berilganini tekshiring.'
    );
  }

  const auth = (base) =>
    [`${base}:username=msface`, `${base}:_password=${data.base64AccessToken}`, `${base}:email=not-used@example.com`];
  fs.writeFileSync(
    NPMRC,
    [MARKER, `@azure-ai-vision-face:registry=https:${FEED}/registry/`, ...auth(`${FEED}/registry/`), ...auth(`${FEED}/`), ''].join('\n'),
    { mode: 0o600 }
  );
  console.log(`Token olindi (amal qilish muddati: ${data.expiry}). SDK o‘rnatilmoqda…`);

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const r = spawnSync(npm, ['install'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('npm install muvaffaqiyatsiz tugadi.');

  const assets = path.join(ROOT, 'node_modules/@azure-ai-vision-face/ui-assets/facelivenessdetector-assets');
  if (!fs.existsSync(assets)) throw new Error('SDK fayllari o‘rnatilmadi (ui-assets topilmadi).');
  console.log('Tayyor: Azure Face UI SDK o‘rnatildi. Endi "npm start".');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
