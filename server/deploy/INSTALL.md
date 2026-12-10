# Serverga o'rnatish (Ubuntu/Debian)

## 1. Tayyorgarlik

```bash
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx curl
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
sudo useradd --system --home /opt/liveness --shell /usr/sbin/nologin liveness
```

## 2. Kodni qo'yish

```bash
sudo mkdir -p /opt/liveness /var/lib/liveness
sudo git clone -b claude/busy-heisenberg-66yo4v https://github.com/Valcano06/dd.git /tmp/dd
sudo cp -r /tmp/dd/demo /tmp/dd/server /opt/liveness/
cd /opt/liveness/server && sudo npm install --omit=dev
sudo chown -R liveness:liveness /opt/liveness /var/lib/liveness
```

## 3. Servis

```bash
sudo cp /opt/liveness/server/deploy/liveness.service /etc/systemd/system/
sudo sed -i "s|BU_YERGA_TOKEN_QOYING|$(openssl rand -base64 32)|" /etc/systemd/system/liveness.service
sudo systemctl daemon-reload && sudo systemctl enable --now liveness
sudo systemctl status liveness --no-pager
```

## 4. Nginx va TLS

```bash
sudo cp /opt/liveness/server/deploy/nginx-proxy.conf /etc/nginx/sites-available/liveness
sudo sed -i 's/liveness.example.com/SIZNING-DOMEN.uz/g' /etc/nginx/sites-available/liveness
sudo ln -sf /etc/nginx/sites-available/liveness /etc/nginx/sites-enabled/
sudo certbot --nginx -d SIZNING-DOMEN.uz
sudo nginx -t && sudo systemctl reload nginx
```

## 5. Tekshirish

```bash
curl -sI https://SIZNING-DOMEN.uz/vendor/wasm/vision_wasm_internal.wasm | grep -i 'content-type\|content-encoding'
curl -s -X POST https://SIZNING-DOMEN.uz/api/liveness/session | head -c 120
```

Birinchisi `application/wasm` va `gzip`, ikkinchisi `sessionId` chiqarishi kerak.
Keyin telefondan ochib, to'liq oqimni o'ting.

## Admin

```bash
TOKEN=$(sudo grep ADMIN_TOKEN /etc/systemd/system/liveness.service | cut -d= -f3-)
curl -s https://SIZNING-DOMEN.uz/api/admin/sessions -H "x-admin-token: $TOKEN"
```

## Loglar

```bash
sudo journalctl -u liveness -f
```
