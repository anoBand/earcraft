#!/usr/bin/env bash
# 스모크 테스트: 임시 nginx(저장소 + 데이터 폴더) + Playwright 컨테이너. 호스트 포트를 쓰지 않는다.
#   test/run-smoke.sh <데이터 폴더(songs.json이 있는 곳)> [스크린샷 폴더]
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"; data="$(realpath "${1:?데이터 폴더}")"
T="$(mktemp -d /tmp/earcraft-e2e.XXXX)"; shots="$(realpath -m "${2:-$T/shots}")"; mkdir -p "$shots"; chmod 777 "$shots"
cp "${SCRIPT:-$repo/test/smoke.mjs}" "$T/smoke.mjs"   # SCRIPT=다른 스크립트로 바꿔 실행 가능
printf '%s\n' 'server { listen 80; root /srv/earcraft;' \
  '  location /data/ { alias /srv/earcraft-data/; }' '  location / { try_files $uri $uri/ =404; } }' > "$T/site.conf"
net="earcraft-test-$$"
docker network create "$net" >/dev/null
trap 'docker stop "$net-web" >/dev/null 2>&1; docker network rm "$net" >/dev/null 2>&1; rm -rf "$T"' EXIT
docker run -d --rm --name "$net-web" --network "$net" --network-alias web -v "$repo":/srv/earcraft:ro \
  -v "$data":/srv/earcraft-data:ro -v "$T/site.conf":/etc/nginx/conf.d/default.conf:ro nginx:alpine >/dev/null
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp --network "$net" -v "$T":/t -v "$shots":/shots -w /t -e SHOTS=/shots mcr.microsoft.com/playwright:v1.65.1-noble \
  sh -c 'npm i --no-save --silent playwright@1.65.1 >/dev/null 2>&1 && node smoke.mjs'
