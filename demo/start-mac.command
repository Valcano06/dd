#!/bin/bash
# Ikki marta bosing. Lokal server ko'taradi va brauzerda ochadi.
cd "$(dirname "$0")"
PORT=8080
echo "Server: http://localhost:$PORT  (to'xtatish uchun bu oynada Ctrl+C)"
( sleep 1; open "http://localhost:$PORT" ) &
if command -v node >/dev/null 2>&1; then
  node server.js
else
  python3 -m http.server $PORT
fi
