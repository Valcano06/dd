# Xavfsiz kirish: parol + pasport + jonli yuz (Azure Face)

Ro‘yxatdan o‘tish va kirish sahifasi. Yuzni Microsoft **Azure AI Face** xizmati tekshiradi.

## Qanday ishlaydi

**Ro‘yxatdan o‘tish**

1. Foydalanuvchi login, parol kiritadi va pasportining rasmli sahifasini yuklaydi.
2. Kamera ochiladi va Azure’ning jonlilik tekshiruvi boshlanadi: ekrandagi ko‘rsatmalar bo‘yicha
   boshni burish kerak (`PassiveActive` rejimi). Foto yoki ekrandagi video bu bosqichdan o‘tmaydi.
3. Azure jonli yuzni pasport rasmidagi yuz bilan solishtiradi. Mos kelsa, hisob yaratiladi va
   jonli yuz Azure’da shu foydalanuvchining "shaxsi" sifatida saqlanadi.

**Kirish**

1. Login va parol tekshiriladi.
2. Yana jonlilik tekshiruvi o‘tkaziladi va jonli yuz ro‘yxatdan o‘tishda saqlangan shaxs bilan solishtiriladi.

Himoyalar: parollar `scrypt` bilan xeshlanadi; 5 ta muvaffaqiyatsiz urinishdan so‘ng hisob 15 daqiqaga
bloklanadi; IP bo‘yicha cheklov; natija faqat serverda Azure’dan olinadi (brauzerga ishonilmaydi);
Azure kaliti hech qachon brauzerga chiqmaydi.

**Nimalar saqlanadi:** serverda login, parol xeshi va Azure shaxs ID’si. Pasport rasmi va yuz rasmlari
serverda saqlanmaydi. Yuz belgilari Azure’da saqlanadi va hisob o‘chirilganda u yerdan ham o‘chadi.

**Cheklov:** tizim pasportning haqiqiyligini yoki undagi yozuvlarni tekshirmaydi. U faqat jonli odamning
yuzi yuklangan rasmdagi yuzga mosligini tasdiqlaydi.

## Talablar

- Node.js 22.9 yoki yangiroq
- Azure’da **Face** resursi va unga berilgan **Limited Access** ruxsati (yuzni solishtirish va jonlilik
  tekshiruvi shu ruxsatsiz ishlamaydi; ariza: <https://aka.ms/facerecognition>)
- Kamera faqat HTTPS (yoki `localhost`) da ochiladi

## O‘rnatish

```bash
npm install
```

```bash
cp .env.example .env
```

`.env` ga Azure endpoint va kalitini yozing, so‘ng Azure’ning brauzer komponentini o‘rnating
(u Microsoft’ning yopiq registridan sizning kalitingiz orqali yuklanadi):

```bash
npm run setup:face-sdk
```

```bash
npm start
```

Sayt <http://localhost:3000> da ochiladi. Azure sozlanmagan bo‘lsa, sayt ishga tushadi, lekin kirish va
ro‘yxatdan o‘tish yopiq turadi (yuz tekshiruvisiz hech kim kiritilmaydi).

## Sinov

```bash
npm test
```

Sinov haqiqiy brauzerda (Playwright) to‘liq oqimni soxta Azure serveri (`test/mock-azure.js`) va soxta
kamera bilan tekshiradi. U sayt mantiqini tekshiradi; haqiqiy Azure bilan ishlashni faqat o‘z kalitingiz
bilan sinab ko‘rish mumkin.

## Fayllar

| Fayl | Vazifasi |
|---|---|
| `server.js` | Sayt serveri va API |
| `lib/azure-face.js` | Azure Face REST API klienti |
| `lib/db.js`, `lib/passwords.js` | SQLite baza va parol xeshlash |
| `public/` | Sahifa, uslublar va brauzer kodi |
| `scripts/install-face-sdk.js` | Azure brauzer komponentini o‘rnatish |
| `test/` | Soxta Azure serveri va to‘liq sinov |
