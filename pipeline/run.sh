#!/usr/bin/env bash
# 곡 하나 처리: 받기 → 분석 → (코드표 비교) → 검수 데이터·음원 내보내기
#   pipeline/run.sh <유튜브(뮤직) 링크> <작업 폴더> <내보낼 폴더> [코드표.txt]
# 작업 폴더에는 원본 음원·중간 결과, 내보낼 폴더에는 <id>/review.json, <id>/audio.m4a, songs.json.
# 모든 처리는 이미지 earcraft-pipeline 안에서 한다(docker build -t earcraft-pipeline pipeline/).
set -euo pipefail
url="${1:?링크}"; work="$(realpath "${2:?작업 폴더}")"; pub="$(realpath "${3:?내보낼 폴더}")"; sheet="${4:-}"
here="$(cd "$(dirname "$0")" && pwd)"
id="$(sed -nE 's/.*[?&]v=([A-Za-z0-9_-]{11}).*/\1/p; s#.*youtu\.be/([A-Za-z0-9_-]{11}).*#\1#p' <<<"$url" | head -1)"
[[ -n "$id" ]] || { echo "영상 ID를 찾지 못했습니다: $url" >&2; exit 2; }
mkdir -p "$work/$id" "$pub/$id"
[[ -n "$sheet" ]] && cp "$sheet" "$work/$id/sheet.txt"

run() { docker run --rm --cpus 4 --memory 4g --user "$(id -u):$(id -g)" -e HOME=/tmp \
          -v "$here":/p:ro -v "$work/$id":/d -v "$pub/$id":/o earcraft-pipeline "$@"; }

if [[ ! -f "$work/$id/audio.wav" ]]; then
  run yt-dlp -q --no-warnings --no-playlist -f bestaudio -x --audio-format wav \
      --postprocessor-args 'ffmpeg:-ac 1 -ar 44100' --write-info-json --no-write-comments \
      -o '/d/audio.%(ext)s' "https://www.youtube.com/watch?v=$id"
fi
[[ -f "$work/$id/analysis.json" ]] || run python -I /p/analyze.py /d/audio.wav /d/analysis.json > "$work/$id/bars.txt" 2>/dev/null
if [[ -f "$work/$id/sheet.txt" ]]; then
  run python -I /p/compare.py /d/analysis.json /d/sheet.txt /d/compare > /dev/null
fi
run python -I /p/build_review.py /d /o
[[ -f "$pub/$id/audio.m4a" ]] || run ffmpeg -loglevel error -i /d/audio.wav -c:a aac -b:a 128k -movflags +faststart /o/audio.m4a
docker run --rm --user "$(id -u):$(id -g)" -v "$here":/p:ro -v "$pub":/o earcraft-pipeline python -I /p/build_index.py /o
