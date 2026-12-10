# Serverga qo'yish

Bu statik sayt — PHP, Node yoki DB kerak emas. Papkani serverga ko'chirish kifoya.

## Majburiy shartlar

1. **HTTPS** — kamera `http://` da ishlamaydi (faqat `localhost` istisno).
   Let's Encrypt bepul: `certbot --nginx -d sizning-domen.uz`
2. **`.wasm` fayl `application/wasm` MIME turi bilan berilishi** — aks holda
   `WebAssembly.instantiateStreaming` ishlamaydi va model yuklanmaydi.
3. **gzip yoki brotli** — `vision_wasm_internal.wasm` 15 MB, siqilganda ~4 MB.

## Qadamlar

```bash
rsync -av --exclude certs/ demo/ user@server:/var/www/liveness/
```

Keyin `deploy/nginx.conf` yoki `deploy/Caddyfile` dagi domen nomini o'zgartirib qo'llang.

## Tekshirish ro'yxati

- [ ] `https://domen/` ochiladi
- [ ] `curl -sI https://domen/vendor/wasm/vision_wasm_internal.wasm | grep -i content-type`
      → `application/wasm`
- [ ] `curl -sI -H 'Accept-Encoding: gzip' .../vision_wasm_internal.wasm | grep -i content-encoding`
      → `gzip`
- [ ] Telefonda ochilib, kamera so'rovi chiqadi
- [ ] "Loading model" 100% gacha boradi
- [ ] Kalibrlash o'tadi, harakatlar aniqlanadi

## Hali yo'q narsa

Yozilgan video hech qayerga yuborilmaydi — brauzerda qoladi.
Saqlash yoki serverda tekshirish kerak bo'lsa, `app.js` → `finishRecording()`
ichidagi izohga olingan `fetch('/api/liveness/submit', ...)` ni yoqish va
backend yozish kerak.
