#!/bin/bash
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=5173
URL="http://localhost:${PORT}"

if ! lsof -iTCP:${PORT} -sTCP:LISTEN -t >/dev/null 2>&1; then
  nohup /usr/bin/python3 -m http.server ${PORT} --bind 127.0.0.1 --directory "${DIR}/dist" >/tmp/daylog-24h.log 2>&1 &
  sleep 0.6
fi

open "${URL}"
echo "24小时日程本已在浏览器打开：${URL}"
