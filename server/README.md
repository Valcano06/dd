# Liveness backend

Sessiyani ochadi, harakatlar ketma-ketligini **serverda** tanlaydi, videoni qabul
qilib saqlaydi va ko'rib chiqish uchun beradi.

## Ishga tushirish

```bash
npm install
ADMIN_TOKEN=$(openssl rand -base64 32) npm start
```

`http://localhost:3000` — `../demo` papkasi shu yerdan beriladi, ya'ni
frontend va API bitta domenda bo'ladi (CORS kerak emas).

## API

| Metod | Yo'l | Nima qiladi |
|---|---|---|
| POST | `/api/liveness/session` | Sessiya ochadi. Qaytaradi: `sessionId`, `token`, `expiresAt`, `script` |
| POST | `/api/liveness/submit` | `sessionId`, `token`, `video` (multipart), `report` |
| GET | `/api/liveness/session/:id` | Holati: `open` / `pending_review` / `approved` / `rejected` / `expired` |
| GET | `/api/admin/sessions` | Ro'yxat (`x-admin-token` sarlavhasi bilan) |
| GET | `/api/admin/video/:id` | Videoni yuklab olish |
| POST | `/api/admin/decide/:id` | `{"decision":"approved"}` yoki `"rejected"` |

### Nima uchun ketma-ketlikni server tanlaydi

Brauzer o'zi tanlasa, kimdir har safar eng oson harakatni tanlab olishi yoki
oldindan tayyorlangan videoni qo'yishi mumkin bo'lardi. Server tasodifiy
tanlaydi (`crypto.randomInt`), har bir sessiya uchun boshqacha.

## Xavfsizlik

Qilingan:

- Sessiya tokeni — boshqa odamning sessiyasiga video yuborib bo'lmaydi
- Video avval tasodifiy vaqtinchalik nom bilan yoziladi, nom faqat tekshiruvdan
  keyin beriladi — aks holda begona odam ustiga yozib yuborishi mumkin edi
- Bir sessiyaga bir marta yuborish (ikkinchisi → 409)
- Hajm (60 MB) va MIME turi cheklovi
- Rate limit: sessiya 10/daqiqa, yuborish 6/daqiqa (IP bo'yicha)
- Admin tokeni `timingSafeEqual` bilan solishtiriladi
- Admin ro'yxatida sessiya tokeni ko'rsatilmaydi

**Qilinmagan, lekin ishlab chiqarishda kerak:**

- **Serverda qayta tekshirish.** Hozir jonlilikni faqat brauzer tekshiradi.
  Brauzerdan kelgan `report` ISHONCHSIZ — uni DevTools orqali o'zgartirish mumkin.
  Jiddiy himoya uchun video serverda qayta tahlil qilinishi kerak.
- Autentifikatsiya: hozir istalgan odam sessiya ocha oladi. O'z foydalanuvchi
  tizimingizga bog'lang.
- Rate limit bitta jarayon xotirasida — bir nechta instans bo'lsa Redis kerak.
- Fayl saqlash lokal diskda — S3 yoki shunga o'xshash joy ma'qul.
- Videolarni qancha saqlash va qachon o'chirish — biometrik ma'lumot,
  qonun talablarini tekshiring.
