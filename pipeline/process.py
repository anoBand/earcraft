"""곡 하나 처리: 받기 → 분석 → (코드표 비교) → 검수 데이터·음원 내보내기 → 곡 목록.

사용: python -I process.py <영상 ID> <작업 폴더> <내보낼 폴더>
  작업 폴더/<id>/: audio.wav, audio.info.json, analysis.json, bars.txt, sheet.txt(있으면), compare.*, answers.json(있으면)
  내보낼 폴더/<id>/: review.json, audio.m4a  /  내보낼 폴더/songs.json
이미 있는 결과(음원, 분석, m4a)는 다시 만들지 않는다. 코드표 비교와 review.json은 매번 다시 만든다.
"""
import os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
PY = [sys.executable, '-I']


def _run(cmd, timeout, stdout=subprocess.DEVNULL):
    subprocess.run(cmd, check=True, timeout=timeout, stdout=stdout, stderr=subprocess.PIPE)


def build(vid, work, pub):
    """코드표 비교 → review.json → songs.json (빠름, 몇 초)"""
    w, p = os.path.join(work, vid), os.path.join(pub, vid)
    os.makedirs(p, exist_ok=True)
    if os.path.exists(os.path.join(w, 'sheet.txt')):
        _run(PY + [os.path.join(HERE, 'compare.py'), os.path.join(w, 'analysis.json'), os.path.join(w, 'sheet.txt'),
                   os.path.join(w, 'compare')], 120)
    else:
        for f in ('compare.json', 'compare.txt'):
            if os.path.exists(os.path.join(w, f)):
                os.remove(os.path.join(w, f))
    _run(PY + [os.path.join(HERE, 'build_review.py'), w, p], 120)
    _run(PY + [os.path.join(HERE, 'build_index.py'), pub], 60)


def process(vid, work, pub, step=lambda s: None, build_lock=None):
    w, p = os.path.join(work, vid), os.path.join(pub, vid)
    os.makedirs(w, exist_ok=True)
    os.makedirs(p, exist_ok=True)
    if not os.path.exists(os.path.join(w, 'audio.wav')):
        step('음원 받는 중')
        _run(['yt-dlp', '-q', '--no-warnings', '--no-playlist', '-f', 'bestaudio', '-x', '--audio-format', 'wav',
              '--postprocessor-args', 'ffmpeg:-ac 1 -ar 44100', '--write-info-json', '--no-write-comments',
              '-o', os.path.join(w, 'audio.%(ext)s'), f'https://www.youtube.com/watch?v={vid}'], 900)
    if not os.path.exists(os.path.join(w, 'analysis.json')):
        step('분석 중 (키·박자·코드, 2분쯤)')
        with open(os.path.join(w, 'bars.txt'), 'w') as out:
            _run(PY + [os.path.join(HERE, 'analyze.py'), os.path.join(w, 'audio.wav'), os.path.join(w, 'analysis.json')], 1800, stdout=out)
    if not os.path.exists(os.path.join(p, 'audio.m4a')):
        step('재생용 음원 만드는 중')
        _run(['ffmpeg', '-loglevel', 'error', '-y', '-i', os.path.join(w, 'audio.wav'), '-c:a', 'aac', '-b:a', '128k',
              '-movflags', '+faststart', os.path.join(p, 'audio.m4a')], 600)
    step('코드표 비교·정리')
    if build_lock:
        with build_lock:
            build(vid, work, pub)
    else:
        build(vid, work, pub)


if __name__ == '__main__':
    vid, work, pub = sys.argv[1:4]
    process(vid, work, pub, step=lambda s: print(s, flush=True))
    print('끝')
