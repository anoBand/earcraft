#!/usr/bin/env bash
# 스모크 테스트: 임시 nginx(저장소 + 데이터) + Playwright 컨테이너. 호스트 포트를 쓰지 않는다.
#   test/run-smoke.sh <내보낼 폴더(songs.json이 있는 곳)> [스크린샷 폴더]
#   WORK_DATA=<작업 폴더>  주면 API 컨테이너도 띄운다(작업·내보낼 폴더는 임시 사본을 쓰므로 원본은 그대로)
#   SCRIPT=<다른 스크립트>  smoke.mjs 대신 실행
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"; data="$(realpath "${1:?데이터 폴더}")"
T="$(mktemp -d /tmp/earcraft-e2e.XXXX)"; shots="$(realpath -m "${2:-$T/shots}")"; mkdir -p "$shots"; chmod 777 "$shots"
cp "${SCRIPT:-$repo/test/smoke.mjs}" "$T/smoke.mjs"
net="earcraft-test-$$"
docker network create "$net" >/dev/null
trap 'docker stop "$net-web" "$net-api" >/dev/null 2>&1; docker network rm "$net" >/dev/null 2>&1; rm -rf "$T"' EXIT
api_loc=''
if [[ -n "${WORK_DATA:-}" ]]; then
  mkdir -p "$T/work" "$T/pub"
  for d in "$WORK_DATA"/*/; do [[ -f "$d/analysis.json" ]] && cp -r "$d" "$T/work/"; done
  cp -r "$data/." "$T/pub/"; data="$T/pub"
  docker run -d --rm --name "$net-api" --network "$net" --network-alias api --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -v "$repo/pipeline":/app/pipeline:ro -v "$T/work":/work -v "$T/pub":/pub earcraft-pipeline python -I /app/pipeline/server.py >/dev/null
  api_loc='  location /api/ { proxy_pass http://api:8000; }'
fi
printf '%s\n' 'server { listen 80; root /srv/earcraft;' '  location /data/ { alias /srv/earcraft-data/; }' "$api_loc" \
  '  location / { try_files $uri $uri/ =404; } }' > "$T/site.conf"
docker run -d --rm --name "$net-web" --network "$net" --network-alias web -v "$repo":/srv/earcraft:ro \
  -v "$data":/srv/earcraft-data:ro -v "$T/site.conf":/etc/nginx/conf.d/default.conf:ro nginx:alpine >/dev/null
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp --network "$net" -v "$T":/t -v "$shots":/shots -w /t -e SHOTS=/shots mcr.microsoft.com/playwright:v1.65.1-noble \
  sh -c 'npm i --no-save --silent playwright@1.65.1 >/dev/null 2>&1 && node smoke.mjs'
