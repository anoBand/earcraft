"""검수 화면용 데이터 만들기.

사용: python3 build_review.py <곡 폴더> <출력 폴더>
  곡 폴더: audio.info.json(yt-dlp), analysis.json(analyze.py), compare.json(compare.py, 코드표가 있을 때만),
           answers.json(검수 화면의 "결과 복사"를 저장한 것, 있으면 review.json의 answers로 넣는다)
  출력: <출력 폴더>/review.json

review.json
  beats:    [[시각, 마디, 박 위치, 코드, 도수, 상태], ...]   상태: ok(코드표와 일치) diff(불일치) gap(코드표 없음) auto(코드표 없이 분석만)
  disputes: 검수할 구간. 연속 박자를 묶고, 선택지(코드표/분석)와 재생 구간(start~end)을 준다.
"""
import json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from compare import PC, SHARP, FLAT, MAJ_RN, MIN_RN, madmom_chord, parse_chord  # noqa: E402


def main():
    src, out = sys.argv[1], sys.argv[2]
    info = json.load(open(os.path.join(src, 'audio.info.json')))
    an = json.load(open(os.path.join(src, 'analysis.json')))
    cmp_path = os.path.join(src, 'compare.json')
    cmp = json.load(open(cmp_path)) if os.path.exists(cmp_path) else None

    key_root, key_mode = an['key'].split()
    tonic = PC[key_root]
    flats = (key_mode == 'major' and key_root in ('F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb')) or \
            (key_mode == 'minor' and key_root in ('D', 'G', 'C', 'F', 'Bb', 'Eb'))
    NAMES, RN = (FLAT if flats else SHARP), (MAJ_RN if key_mode == 'major' else MIN_RN)

    def respell(label):
        """분석 라벨(샵 표기)을 키에 맞는 표기로."""
        c = parse_chord(label) if label not in (None, 'N') else None
        return (NAMES[c['pc']] + c['ext']) if c else label

    def roman(label):
        c = parse_chord(label) if label not in (None, 'N') else None
        if not c:
            return ''
        r = RN[(c['pc'] - tonic) % 12]
        return r.lower() + ('°' if c['q'] == 'dim' else '') if c['q'] in ('min', 'dim') else r

    beats = []
    if cmp:
        for r in cmp['beats']:
            st = {'ok': 'ok', 'diff': 'diff', '?': 'gap'}[r['status']]
            chord = r['sheet'] if r['status'] == 'ok' else (r['sheet'] or respell(r['analysis']))
            beats.append({**r, 'st': st, 'chord': chord, 'analysis': respell(r['analysis'])})
    else:
        bar = 0
        for i, b in enumerate(an['beats']):
            if b['pos'] == 1 or i == 0:
                bar += 1
            c = madmom_chord(b['cnn'])
            lab = (NAMES[c['pc']] + c['ext']) if c else 'N'
            beats.append({'t': b['t'], 'bar': bar, 'sheet': None, 'analysis': lab, 'st': 'auto', 'chord': lab})
    for b, raw in zip(beats, an['beats']):
        b['pos'] = raw['pos']

    duration = float(info.get('duration') or an['segments_cnn'][-1][1])
    ends = [beats[i + 1]['t'] for i in range(len(beats) - 1)] + [duration]

    # 검수 구간: 불일치(diff)와, 코드표가 덮은 범위 안에서 빠진 박자(gap)
    covered = [i for i, b in enumerate(beats) if b['st'] in ('ok', 'diff')]
    lo, hi = (covered[0], covered[-1]) if covered else (0, -1)
    disputes = []
    for i, b in enumerate(beats):
        hit = b['st'] == 'diff' or (b['st'] == 'gap' and lo < i < hi)
        if not hit:
            continue
        prev = disputes[-1] if disputes else None
        # 같은 선택지면 한 박 정도 끊겨도 한 구간으로 묶는다
        if prev and prev['sheet'] == b['sheet'] and prev['analysis'] == b['analysis'] and i - prev['last'] <= 2:
            prev['last'], prev['end'] = i, ends[i]
            continue
        hold = next((beats[k]['sheet'] for k in range(i - 1, -1, -1) if beats[k]['sheet']), None) if not b['sheet'] else None
        disputes.append({'first': i, 'last': i, 'start': b['t'], 'end': ends[i], 'sheet': b['sheet'],
                         'analysis': b['analysis'], 'hold': hold})

    out_disputes = []
    for d in disputes:
        f, l = beats[d['first']], beats[d['last']]
        opts = []
        if d['sheet']:
            opts.append({'src': 'sheet', 'label': d['sheet'], 'roman': roman(d['sheet'])})
        elif d['hold'] and d['hold'] != d['analysis']:
            opts.append({'src': 'hold', 'label': d['hold'], 'roman': roman(d['hold'])})   # 코드표에 없음 → 앞 코드가 이어진다고 봄
        if d['analysis'] and d['analysis'] != 'N':
            opts.append({'src': 'analysis', 'label': d['analysis'], 'roman': roman(d['analysis'])})
        out_disputes.append({'id': f"b{d['first']}", 'bar': f['bar'], 'lastBar': l['bar'], 'beats': d['last'] - d['first'] + 1,
                             'start': round(d['start'], 2), 'end': round(d['end'], 2),
                             'section': f.get('section') or beats[max(0, d['first'] - 1)].get('section') or '', 'options': opts})

    ans_path = os.path.join(src, 'answers.json')
    answers = json.load(open(ans_path)).get('decisions', {}) if os.path.exists(ans_path) else {}
    ids = {d['id'] for d in out_disputes}
    answers = {k: v for k, v in answers.items() if k in ids or k.startswith('bar')}   # 검수 구간이 바뀌면 옛 답은 버림

    review = {
        'id': info['id'], 'title': info.get('track') or info.get('title'), 'artist': info.get('artist') or info.get('uploader'),
        'album': info.get('album'), 'duration': round(duration, 2),
        'key': f"{NAMES[tonic]} {key_mode}", 'bpm': an['bpm'], 'beatsPerBar': an['beats_per_bar'],
        'sheetTranspose': cmp['transpose'] if cmp else None,
        'beats': [[round(b['t'], 2), b['bar'], b['pos'], b['chord'], roman(b['chord']), b['st']] for b in beats],
        'disputes': out_disputes,
        'answers': answers,
    }
    os.makedirs(out, exist_ok=True)
    json.dump(review, open(os.path.join(out, 'review.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print(f"{review['title']} / {review['artist']}: 박자 {len(beats)}, 검수 {len(out_disputes)}곳, 저장된 답 {len(answers)}개 → {out}/review.json")


if __name__ == '__main__':
    main()
