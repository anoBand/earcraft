# earcraft

좋아하는 곡의 실제 밴드 반주를 들으며 코드를 맞히는 귀 훈련 도구. 지금은 **1단계: 정답 검수 화면**입니다.

1. 유튜브(뮤직) 링크에서 오디오만 받아 키·박자·코드를 분석합니다(`pipeline/`).
2. 코드표 텍스트가 있으면 분석과 맞대어(카포·조옮김 자동 검출) 일치하는 박자는 확정, 다른 곳은 검수 후보로 냅니다.
3. 웹 화면에서 후보 구간을 반복해 듣고 정답을 고릅니다. 고른 결과는 브라우저(`localStorage`)에 저장되고 JSON으로 복사할 수 있습니다.

개인용 비공개 도구입니다. 받은 음원·분석 결과(`data/`)는 저장소에 넣지 않고, 로그인 뒤에서만 내보냅니다.

## 구조

- `index.html`, `src/` 웹 화면 (빌드 없음, ES 모듈)
  - `app.js` 곡 목록, 마디 격자, 재생·구간 반복, 검수 카드, 내보내기
  - `synth.js` 코드 이름 → WebAudio 소리 (샘플 없음)
- `pipeline/` 분석 (Docker 이미지 안에서 실행)
  - `Dockerfile` python 3.11 + madmom + yt-dlp(+ deno) + ffmpeg
  - `analyze.py` 오디오 → 키, 다운비트, 코드(CNN/CRF, 메이저·마이너) → `analysis.json`
  - `compare.py` 코드표 텍스트 ↔ 분석, 박자 단위 정렬 → `compare.txt/json`
  - `build_review.py` 화면용 `review.json`, `build_index.py` 곡 목록 `songs.json`
  - `run.sh` 위 과정을 한 번에
- `test/` 스모크 테스트 (임시 nginx + Playwright 컨테이너)

## 곡 추가

```
docker build -t earcraft-pipeline pipeline/
pipeline/run.sh '<유튜브 또는 유튜브 뮤직 링크>' <작업 폴더> <내보낼 폴더> [코드표.txt]
```

- 작업 폴더: 원본 음원과 중간 결과. 내보낼 폴더: `<id>/review.json`, `<id>/audio.m4a`(AAC 128k), `songs.json`. 웹에서는 `data/`로 보입니다.
- 코드표는 아무 형식의 텍스트를 붙여 넣으면 됩니다. 토큰 70% 이상이 코드인 줄만 읽고, `[Chorus]` 같은 구간 이름과 줄 끝 `x2`를 이해합니다. 가사 줄은 무시합니다.
- 분석은 4분 곡 기준 CPU 4개로 약 2분.

## 테스트

```
test/run-smoke.sh <내보낼 폴더> [스크린샷 폴더]
```

## 라이선스 메모

madmom 코드는 BSD지만 학습된 모델은 CC BY-NC-SA 4.0(비상업)입니다. 공개·상업 용도로 바꾸려면 모델을 교체해야 합니다.
