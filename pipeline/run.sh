#!/usr/bin/env bash
# 곡 하나 처리(손으로): 받기 → 분석 → (코드표 비교) → 검수 데이터·음원 내보내기. 실제 일은 process.py가 한다(API와 같은 코드).
#   pipeline/run.sh <유튜브(뮤직) 링크 또는 영상 ID> <작업 폴더> <내보낼 폴더> [코드표.txt]
set -euo pipefail
url="${1:?링크}"; work="$(realpath "${2:?작업 폴더}")"; pub="$(realpath "${3:?내보낼 폴더}")"; sheet="${4:-}"
here="$(cd "$(dirname "$0")" && pwd)"
id="$(sed -nE 's/.*[?&]v=([A-Za-z0-9_-]{11}).*/\1/p; s#.*youtu\.be/([A-Za-z0-9_-]{11}).*#\1#p; s/^([A-Za-z0-9_-]{11})$/\1/p' <<<"$url" | head -1)"
[[ -n "$id" ]] || { echo "영상 ID를 찾지 못했습니다: $url" >&2; exit 2; }
mkdir -p "$work/$id" "$pub"
[[ -n "$sheet" ]] && cp "$sheet" "$work/$id/sheet.txt"
docker run --rm --cpus 4 --memory 4g --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$here":/p:ro -v "$work":/work -v "$pub":/pub earcraft-pipeline python -I /p/process.py "$id" /work /pub
