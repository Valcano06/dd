#!/usr/bin/env bash
# shareface.co.uk ni mustaqil liveness demoga ulaydi. VFS portalga tegmaydi — faqat to'xtatadi.
set -euo pipefail
BRANCH=claude/busy-heisenberg-66yo4v
REPO=https://github.com/Valcano06/dd.git

echo "==> 1/5  Kodni yangilash"
if [ -d /tmp/dd/.git ]; then git -C /tmp/dd fetch -q origin "$BRANCH" && git -C /tmp/dd reset -q --hard "origin/$BRANCH"
else rm -rf /tmp/dd && git clone -q -b "$BRANCH" "$REPO" /tmp/dd; fi
mkdir -p /opt/liveness/demo /opt/liveness/server /var/lib/liveness
cp -a /tmp/dd/demo/. /opt/liveness/demo/
cp -a /tmp/dd/server/. /opt/liveness/server/

echo "==> 2/5  Backend paketlari"
( cd /opt/liveness/server && npm install --omit=dev --silent )
id liveness >/dev/null 2>&1 || useradd --system --home-dir /opt/liveness --shell /usr/sbin/nologin liveness
chown -R liveness:liveness /opt/liveness /var/lib/liveness

echo "==> 3/5  Admin token va xizmat"
if [ ! -f /etc/systemd/system/liveness.service ]; then
  cp /opt/liveness/server/deploy/liveness.service /etc/systemd/system/
fi
if grep -q BU_YERGA_TOKEN_QOYING /etc/systemd/system/liveness.service; then
  sed -i "s|BU_YERGA_TOKEN_QOYING|$(openssl rand -base64 32)|" /etc/systemd/system/liveness.service
fi
systemctl daemon-reload
systemctl enable --now liveness
systemctl restart liveness

echo "==> 4/5  VFS portalni to'xtatish (fayllari qoladi)"
systemctl disable --now vfs-liveness-portal 2>/dev/null || true

echo "==> 5/5  nginx: shareface.co.uk -> liveness"
cat >/etc/nginx/sites-available/liveness <<'NGINX'
server {
    listen 80;
    server_name shareface.co.uk www.shareface.co.uk;
    root /opt/liveness/demo;
    client_max_body_size 80M;
    types {
        application/wasm  wasm;
        text/javascript   js mjs;
        text/css          css;
        text/html         html;
        image/jpeg        jpg jpeg;
        image/png         png;
        image/svg+xml     svg;
    }
    location ~ \.task$ { default_type application/octet-stream; }
    gzip on;
    gzip_types text/css text/javascript application/javascript application/wasm application/octet-stream;
    gzip_min_length 1024;
    location ~ ^/(vendor|models)/ { expires 1y; add_header Cache-Control "public, immutable"; }
    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;
        proxy_read_timeout 120s;
    }
    location / { try_files $uri $uri/ /index.html; }
}
NGINX
rm -f /etc/nginx/sites-enabled/default /etc/nginx/sites-enabled/vfs-liveness-portal
ln -sf /etc/nginx/sites-available/liveness /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx

if [ ! -d /etc/letsencrypt/live/shareface.co.uk ]; then
  command -v certbot >/dev/null || { apt-get update -qq && apt-get install -y certbot python3-certbot-nginx; }
  certbot --nginx -d shareface.co.uk -d www.shareface.co.uk \
    --agree-tos --register-unsafely-without-email --redirect --non-interactive
fi

echo "=========================================="
echo "TAYYOR"
systemctl is-active liveness && echo "backend: active"
curl -s -o /dev/null -w "lokal backend javobi: %{http_code}\n" -X POST localhost:3000/api/liveness/session
echo "Oching: https://shareface.co.uk"
