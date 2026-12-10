# Liveness Check — demo

Selfie-liveness (jonlilikni tekshirish) oqimining ishlaydigan demosi. Hech qanday
dependency yo'q — toza HTML + CSS + vanilla JS.

## Bosqichlar

1. **Til tanlash** — EN / PT / ES / RU
2. **Sessiya** — taymer, Profile Progress, "Proceed to Recording"
3. **Yo'riqnoma** — 4 ta slayd (❌ ❌ ✅), tepada til tablari, BACK / NEXT
4. **Yozib olish** — doira ichida kamera, 4 ta tasodifiy harakat ("Smile" doimo birinchi),
   har biriga 6 soniya, umumiy taymer
5. **Yakun** — yozilgan videoni ko'rish

## Ishga tushirish

```bash
npm start
```

Keyin `http://localhost:8080` ni oching.

Telefonda sinash uchun **HTTPS shart** (kamera `localhost` dan boshqa joyda faqat https da ishlaydi):

```bash
npm run cert && npm start
```

Yoki tunnel orqali: `npx cloudflared tunnel --url http://localhost:8080`

## Sozlash

`app.js` ning boshidagi `CONFIG`:

| Kalit | Ma'nosi |
|---|---|
| `sessionSeconds` | 2-ekrandagi sessiya taymeri |
| `stepCount` | nechta harakat so'raladi |
| `stepSeconds` | har bir harakatga necha soniya |
| `recordVideo` | MediaRecorder bilan yozib olish |

- **Matnlar** — `i18n.js`. Yangi til qo'shish: `LANGS` ga element, `T` ga blok.
- **Harakatlar** — `app.js` dagi `ACTIONS`.
- **Slayd rasmlari** — `assets/` papkasiga `s1-laptop.jpg`, `s1-desktop.jpg`, `s1-phone.jpg`,
  `s2-blurry.jpg`, `s2-wipe.jpg`, `s2-sharp.jpg`, `s3-low.jpg`, `s3-high.jpg`, `s3-eye.jpg`,
  `s4-neutral.jpg`, `s4-soft.jpg`, `s4-teeth.jpg` nomlari bilan tashlang.
  Rasm bo'lmasa, o'rniga emoji placeholder ko'rsatiladi (hozir shunday).

## Backendga ulash

`app.js` → `finishRecording()` ichida izohga olingan joy bor:

```js
const fd = new FormData();
fd.append('video', blob, 'liveness.webm');
fd.append('actions', JSON.stringify(state.steps.map(s => s.key)));
fetch('/api/liveness/submit', { method: 'POST', body: fd });
```

Serverda qanday tekshirish kerakligini aytsangiz, shu qismini ham qo'shib beraman.

## Eslatma

Bu faqat **UI oqimi**. Hozir haqiqiy yuzni aniqlash yoki anti-spoofing yo'q —
harakatlar taymer bo'yicha almashadi, foydalanuvchi rostdan jilmayganini tekshirmaydi.
Haqiqiy tekshiruv serverda (yoki MediaPipe / face-api.js bilan brauzerda) qilinadi.
