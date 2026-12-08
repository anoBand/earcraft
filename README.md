# earcraft

좋아하는 곡의 실제 밴드 반주를 들으며 코드를 맞히는 귀 훈련 도구. 지금은 **정답 검수 화면**과 **퀴즈 Lv.3(도수 맞히기)**, **가상 피아노**가 있습니다.

1. 유튜브(뮤직) 링크에서 오디오만 받아 키·박자·코드를 분석합니다(`pipeline/`).
2. 코드표 텍스트가 있으면 분석과 맞대어(카포·조옮김 자동 검출) 일치하는 박자는 확정, 다른 곳은 검수 후보로 냅니다.
3. 웹 화면에서 후보 구간을 반복해 듣고 정답을 고릅니다. 고른 결과는 브라우저(`localStorage`)에 저장되고 JSON으로 복사할 수 있습니다.
   복사한 JSON을 곡 작업 폴더의 `answers.json`으로 두고 `pipeline/run.sh`를 다시 돌리면 `review.json`에 들어가 기본값이 됩니다.
4. 검수가 끝난 곡은 퀴즈로 연습합니다. 코드가 바뀐 뒤 한 마디쯤 들려주고 멈춰서 "방금 코드의 도수"를 묻습니다.
   정답은 믿을 수 있는 박자(코드표와 일치·검수함·직접 고침)만 씁니다. 물을 도수를 고를 수 있고, 도수별 정답률과 자주 고른 오답을 기록합니다.

개인용 비공개 도구입니다. 받은 음원·분석 결과(`data/`)는 저장소에 넣지 않고, 로그인 뒤에서만 내보냅니다.

## 구조

- `index.html`, `src/` 웹 화면 (빌드 없음, ES 모듈)
  - `app.js` 곡 목록과 화면 전환(`#/song/<id>` 검수, `#/quiz/<id>` 퀴즈)
  - `review.js` 마디 격자, 재생·구간 반복, 검수 카드, 마디 고치기, 내보내기
  - `quiz.js` 퀴즈 Lv.3, 기록
  - `common.js` 코드 타임라인(검수 답 반영), 도수 계산, 설정·저장
  - `piano.js` 건반, `drawer.js` 아래 건반 서랍, `sound.js` 피아노 샘플 재생
  - `samples/` 피아노 샘플(FluidR3 GM, CC BY 3.0)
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
