#!/usr/bin/env bash
# 서버에서 cron으로 실행: origin의 브랜치 최신 커밋을 배포 폴더에 반영한다(사본을 만들어 실행할 것: 체크아웃이 이 파일을 바꾸므로).
#   REPO_DIR=<배포 clone> [COMPOSE_FILE=<docker-compose.yml>] [API_SERVICE=earcraft-api] update.sh <브랜치>
# 웹 파일은 바로 반영된다(nginx가 폴더를 그대로 내보냄). 분석 단계 스크립트도 작업마다 새로 읽는다.
# API 서버 코드(pipeline/server.py, process.py)가 바뀌면 API 컨테이너를 재시작하고,
# pipeline/Dockerfile이 바뀌면 이미지를 다시 빌드한 뒤 컨테이너를 다시 만든다(COMPOSE_FILE이 있을 때).
set -euo pipefail
branch="${1:?브랜치}"
REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$REPO_DIR"
git fetch --quiet origin
current="$(git rev-parse HEAD)"
wanted="$(git rev-parse "origin/$branch^{commit}")"
[[ "$current" == "$wanted" ]] && exit 0

changed="$(git diff --name-only "$current" "$wanted")"
git checkout --quiet --detach "$wanted"
echo "$(date '+%F %T') 배포: $branch ($(git rev-parse --short HEAD)) $(git log -1 --format=%s)"

[[ -n "${COMPOSE_FILE:-}" ]] || exit 0
svc="${API_SERVICE:-earcraft-api}"
if grep -qx 'pipeline/Dockerfile' <<<"$changed"; then
  echo "  이미지 다시 빌드"
  docker build -q -t earcraft-pipeline pipeline/ >/dev/null
  docker compose -f "$COMPOSE_FILE" up -d "$svc"
elif grep -qE '^pipeline/(server|process)\.py$' <<<"$changed"; then
  echo "  API 재시작"
  docker compose -f "$COMPOSE_FILE" restart "$svc"
fi
