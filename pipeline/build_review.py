"""검수 화면용 데이터 만들기.

사용: python3 build_review.py <곡 폴더> <출력 폴더>
  곡 폴더: audio.info.json(yt-dlp), analysis.json(analyze.py), compare.json(compare.py, 코드표가 있을 때만),
           answers.json(검수 화면의 "결과 복사"를 저장한 것, 있으면 review.json의 answers로 넣는다)
  출력: <출력 폴더>/review.json

review.json
  beats:    [[시각, 마디, 박 위치, 코드, 도수, 상태], ...]   상태: ok(코드표와 일치) diff(불일치) gap(코드표 없음) auto(코드표 없이 분석만)
  disputes: 검수할 구간. 연속 박자를 묶고, 선택지(코드표/분석)와 재생 구간(start~end)을 준다.
  checks:   코드표가 덮지 않는 박자(코드표 없음·앞뒤)의 분석 코드 구간마다 하나. 귀로 확인한다(빠른 귀 검수).
            답 키 s<첫 박>, 후보: 다른 모델의 답 + 헷갈리기 쉬운 코드(iii↔I, 관계조, 같은 근음 메이저/마이너)
  quizCount: 퀴즈에 쓸 수 있는(믿을 수 있는) 코드 구간 수
"""
import json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from compare import PC, SHARP, FLAT, MAJ_RN, MIN_RN, madmom_chord, parse_chord  # noqa: E402
from keys import find_keys, is_odd  # noqa: E402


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

    key_of = []          # 박마다 (으뜸음, 도수표) — 전조가 있으면 구간 키 기준 (아래에서 채움)

    def roman(label, i=None):
        c = parse_chord(label) if label not in (None, 'N') else None
        if not c:
            return ''
        t, rn = key_of[i] if (i is not None and key_of) else (tonic, RN)
        r = rn[(c['pc'] - t) % 12]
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

    # ── 구간별 키(전조). 도수는 박마다 그 구간 키로 계산한다
    global_key = f"{NAMES[tonic]} {key_mode}"
    keys = find_keys([b['chord'] for b in beats], global_key)
    major_tonic_of = []
    for k, (i0, name, t_major) in enumerate(keys):
        end = keys[k + 1][0] if k + 1 < len(keys) else len(beats)
        kr, km = name.split()
        for _ in range(i0, end):
            key_of.append((PC[kr], MIN_RN if km == 'minor' else MAJ_RN))
            major_tonic_of.append(t_major)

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
            opts.append({'src': 'sheet', 'label': d['sheet'], 'roman': roman(d['sheet'], d['first'])})
        elif d['hold'] and d['hold'] != d['analysis']:
            opts.append({'src': 'hold', 'label': d['hold'], 'roman': roman(d['hold'], d['first'])})   # 코드표에 없음 → 앞 코드가 이어진다고 봄
        if d['analysis'] and d['analysis'] != 'N':
            opts.append({'src': 'analysis', 'label': d['analysis'], 'roman': roman(d['analysis'], d['first'])})
        out_disputes.append({'id': f"b{d['first']}", 'bar': f['bar'], 'lastBar': l['bar'], 'beats': d['last'] - d['first'] + 1,
                             'start': round(d['start'], 2), 'end': round(d['end'], 2),
                             'section': f.get('section') or beats[max(0, d['first'] - 1)].get('section') or '', 'options': opts})

    # ── 빠른 귀 검수: 코드표가 덮지 않는 박자(auto, gap)를 분석 코드 구간으로 나눈다
    dc_by_beat = [b.get('dc') for b in an['beats']]
    def name_of(pc, minor):
        return NAMES[pc % 12] + ('m' if minor else '')
    def alternatives(label, i0, i1):
        c = parse_chord(label) if label not in (None, 'N') else None
        out = []
        dc = madmom_chord(max(set(dc_by_beat[i0:i1 + 1]), key=dc_by_beat[i0:i1 + 1].count) or 'N')
        if dc:
            out.append(name_of(dc['pc'], dc['q'] == 'min'))
        if c:
            r, minor = c['pc'], c['q'] == 'min'
            out += [name_of(r + 8, False), name_of(r + 3, False), name_of(r, False)] if minor \
                else [name_of(r + 4, True), name_of(r + 9, True), name_of(r, True)]
        seen, res = {label}, []
        for a in out:
            if a not in seen:
                seen.add(a)
                res.append({'label': a, 'roman': roman(a, i0)})
        return res[:4]
    in_dispute = set()
    for d in out_disputes:
        in_dispute.update(range(int(d['id'][1:]), int(d['id'][1:]) + d['beats']))
    checkable = lambda x: beats[x]['st'] in ('auto', 'gap') and x not in in_dispute   # 검수 구간과 겹치지 않게
    checks, k = [], 0
    while k < len(beats):
        if not checkable(k):
            k += 1
            continue
        j = k
        while j + 1 < len(beats) and checkable(j + 1) and beats[j + 1]['chord'] == beats[k]['chord']:
            j += 1
        lab = beats[k]['chord']
        if lab != 'N':
            checks.append({'id': f's{k}', 'i0': k, 'n': j - k + 1, 'bar': beats[k]['bar'], 'start': round(beats[k]['t'], 2),
                           'end': round(ends[j], 2), 'label': lab, 'roman': roman(lab, k), 'alts': alternatives(lab, k, j),
                           'odd': is_odd(lab, major_tonic_of[k])})      # 그 구간 키에서 벗어난 코드(먼저 확인)
        k = j + 1

    ans_path = os.path.join(src, 'answers.json')
    answers = json.load(open(ans_path)).get('decisions', {}) if os.path.exists(ans_path) else {}
    ids = {d['id'] for d in out_disputes} | {c['id'] for c in checks}
    answers = {k: v for k, v in answers.items() if k in ids or k.startswith('bar')}   # 검수 구간이 바뀌면 옛 답은 버림

    # 빠른 귀 검수는 마디 단위(화면과 같은 규칙): 코드표가 덮지 않는 박자가 있는 마디 하나 = 항목 하나.
    # 그 마디의 답(bar<n>)이 있거나, 예전 방식(코드 구간 s<박>)으로 그 박들을 모두 답했으면 끝난 것
    check_beat = {}
    for c in checks:
        for x in range(c['i0'], c['i0'] + c['n']):
            check_beat[x] = c['id']
    by_bar = {}
    for i, b in enumerate(beats):
        if b['st'] in ('auto', 'gap') and i not in in_dispute:
            by_bar.setdefault(b['bar'], []).append(i)
    confirm_total = len(by_bar)
    confirm_done = sum(1 for n, idx in by_bar.items()
                       if answers.get(f'bar{n}') or all(check_beat.get(i) in answers for i in idx))

    # 퀴즈에 쓸 수 있는 코드 구간 수(화면의 buildTimeline과 같은 규칙)
    final = []
    dispute_of = {}
    for d in out_disputes:
        for x in range(int(d['id'][1:]), int(d['id'][1:]) + d['beats']):
            dispute_of[x] = d['id']
    check_of = {}
    for c in checks:
        for x in range(c['i0'], c['i0'] + c['n']):
            check_of[x] = c['id']
    for i, b in enumerate(beats):
        fix = answers.get(f"bar{b['bar']}")
        dec = answers.get(dispute_of.get(i)) or answers.get(check_of.get(i))
        if fix and fix.get('choice') == 'unknown':
            final.append((b['chord'], False))
        elif fix and isinstance(fix.get('beats'), list) and fix['beats']:
            final.append((fix['beats'][min(len(fix['beats']), max(1, b.get('pos') or 1)) - 1], True))
        elif fix and fix.get('label'):
            final.append((fix['label'], True))
        elif dec:
            final.append((dec.get('label') or b['chord'], bool(dec.get('label'))))
        else:
            final.append((b['chord'], b['st'] == 'ok'))
    quiz_count, k = 0, 0
    beat_len = 60 / an['bpm']
    while k < len(final):
        j = k
        trusted = final[k][1]
        while j + 1 < len(final) and final[j + 1][0] == final[k][0]:
            j += 1
            trusted = trusted and final[j][1]
        if trusted and final[k][0] != 'N' and ends[j] - beats[k]['t'] >= beat_len * 0.5:
            quiz_count += 1
        k = j + 1

    review = {
        'id': info['id'], 'title': info.get('track') or info.get('title'),
        'artist': re.sub(r'\s*-\s*Topic$', '', info.get('artist') or info.get('uploader') or ''),   # 유튜브 자동 채널 '… - Topic'
        'album': info.get('album'), 'duration': round(duration, 2),
        'key': f"{NAMES[tonic]} {key_mode}", 'bpm': an['bpm'], 'beatsPerBar': an['beats_per_bar'],
        'sheetTranspose': cmp['transpose'] if cmp else None,
        'beats': [[round(b['t'], 2), b['bar'], b['pos'], b['chord'], roman(b['chord'], i), b['st']] for i, b in enumerate(beats)],
        'keys': [{'beat': i0, 'bar': beats[i0]['bar'], 'key': name} for i0, name, _ in keys],
        'disputes': out_disputes,
        'answers': answers,
        'checks': checks,
        'confirmBars': confirm_total,
        'confirmedBars': confirm_done,
        'quizCount': quiz_count,
    }
    os.makedirs(out, exist_ok=True)
    json.dump(review, open(os.path.join(out, 'review.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print(f"{review['title']} / {review['artist']}: 박자 {len(beats)}, 검수 {len(out_disputes)}곳, 저장된 답 {len(answers)}개 → {out}/review.json")


if __name__ == '__main__':
    main()
