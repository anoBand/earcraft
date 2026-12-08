"""코드표(붙여넣은 텍스트)와 오디오 분석(analysis.py 결과)을 맞대어 비교한다.

사용: python3 compare.py <analysis.json> <sheet.txt> <out_prefix>
  → <out_prefix>.txt (마디별 비교표), <out_prefix>.json (박자별 정답 후보)

- 코드표에서 코드 줄만 골라낸다(토큰의 70% 이상이 코드인 줄). [Chorus] 같은 구간 이름, 줄 끝 x2 반복을 읽는다.
- 카포·조옮김은 0~11반음을 모두 맞춰 보고 가장 잘 맞는 것을 고른다.
- 코드표 코드 순서를 박자 위에 순서대로 펼친다(DP). 코드표 코드를 건너뛰거나(SKIP), 박자를 코드표 밖으로 두는 것(GAP)도 허용.
- 비교는 3화음 기준(7·9·add9·텐션·슬래시 베이스는 무시). 표기는 키에 맞게 샵/플랫.
"""
import json, re, sys

SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
PC = {n: i for i, n in enumerate(SHARP)}
PC.update({n: i for i, n in enumerate(FLAT)})
PC.update({'Cb': 11, 'Fb': 4, 'E#': 5, 'B#': 0})
TRIAD = {'maj': (0, 4, 7), 'min': (0, 3, 7), 'dim': (0, 3, 6), 'aug': (0, 4, 8),
         'sus2': (0, 2, 7), 'sus4': (0, 5, 7), '5': (0, 7)}

CHORD_RE = re.compile(r'^([A-G])([#b]?)([^/]*)(?:/([A-G][#b]?))?$')
EXT_RE = re.compile(r'^(?:maj|min|m|M|dim|aug|sus|add|omit|no|°|ø|△|\+|-|\d|\(|\)|#|b|,)*$')
SECTION_RE = re.compile(
    r'^\[([^\]]+)\]$|^((?:intro|verse|pre-?chorus|chorus|bridge|outro|instrumental|interlude|hook|'
    r'인트로|벌스|프리코러스|후렴|코러스|브릿지|간주|아웃트로|엔딩)[^:]*):?$', re.I)
REPEAT_RE = re.compile(r'^\(?[xX×](\d+)\)?$|^\(?(\d+)[xX×]\)?$')

GAP = 0.95   # 박자 하나를 코드표 밖으로 둘 때
SKIP = 2.5   # 코드표 코드 하나를 건너뛸 때


def parse_chord(tok):
    tok = tok.strip().replace('♯', '#').replace('♭', 'b')
    m = CHORD_RE.match(tok)
    if not m or not EXT_RE.match(m.group(3)):
        return None
    root, acc, ext, bass = m.groups()
    if ext.startswith(('maj', 'M', '△')):
        q = 'maj'
    elif ext.startswith(('min', 'm', '-')):
        q = 'dim' if 'b5' in ext else 'min'
    elif ext.startswith(('dim', '°', 'ø')):
        q = 'dim'
    elif ext.startswith(('aug', '+')):
        q = 'aug'
    elif ext.startswith('sus2'):
        q = 'sus2'
    elif ext.startswith('sus'):
        q = 'sus4'
    elif ext == '5':
        q = '5'
    else:
        q = 'maj'
    return {'pc': PC[root + acc], 'q': q, 'ext': ext, 'bass': PC[bass] if bass else None}


def parse_sheet(text):
    seq, section = [], ''
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        m = SECTION_RE.match(s)
        if m:
            section = (m.group(1) or m.group(2)).strip()
            continue
        toks = [t for t in re.split(r'[\s|]+', s) if t]
        rep = 1
        if toks and REPEAT_RE.match(toks[-1]):
            r = REPEAT_RE.match(toks[-1])
            rep, toks = int(r.group(1) or r.group(2)), toks[:-1]
        chords = [parse_chord(t) for t in toks]
        good = [c for c in chords if c]
        if not toks or len(good) / len(toks) < 0.7:
            continue
        for _ in range(rep):
            seq += [dict(c, section=section) for c in good]
    return seq


def madmom_chord(label):
    if label == 'N':
        return None
    r, q = label.split(':')
    return {'pc': PC[r], 'q': 'min' if q == 'min' else 'maj', 'ext': 'm' if q == 'min' else '', 'bass': None}


def pcs(c, t=0):
    return frozenset((c['pc'] + t + i) % 12 for i in TRIAD[c['q']])


def dist(a, b):
    if b is None:
        return 0.5
    if a == b:
        return 0.0
    if a <= b or b <= a:
        return 0.1
    return 0.6 if len(a & b) >= 2 else 1.0


def align(S, B):
    """S: 코드표 pcs 목록, B: 박자별 pcs(또는 None). 반환 (비용, 박자별 코드표 인덱스 또는 None)."""
    n, m, INF = len(B), len(S), float('inf')
    A = [[INF] * (m + 1) for _ in range(n + 1)]   # 박자 i-1이 코드표 j-1에 붙음
    G = [[INF] * (m + 1) for _ in range(n + 1)]   # 박자 i-1이 코드표 밖(또는 시작)
    bA = [[None] * (m + 1) for _ in range(n + 1)]
    bG = [[None] * (m + 1) for _ in range(n + 1)]
    G[0][0] = 0.0
    for i in range(n + 1):
        Ai, Gi, bGi = A[i], G[i], bG[i]
        for j in range(m):                         # 같은 박자에서 코드표 코드 건너뛰기
            src = min(Ai[j], Gi[j])
            if src + SKIP < Gi[j + 1]:
                Gi[j + 1] = src + SKIP
                bGi[j + 1] = ('skip', 'A' if Ai[j] <= Gi[j] else 'G')
        if i == n:
            break
        b, An, Gn, bAn, bGn = B[i], A[i + 1], G[i + 1], bA[i + 1], bG[i + 1]
        for j in range(m + 1):
            a, g = Ai[j], Gi[j]
            if a < INF and j >= 1:                  # 같은 코드 이어가기
                v = a + dist(S[j - 1], b)
                if v < An[j]:
                    An[j], bAn[j] = v, ('cont', 'A')
            src = min(a, g)
            if src < INF:
                if src + GAP < Gn[j]:               # 코드표 밖으로
                    Gn[j], bGn[j] = src + GAP, ('gap', 'A' if a <= g else 'G')
                if j < m:                           # 다음 코드 시작
                    v = src + dist(S[j], b)
                    if v < An[j + 1]:
                        An[j + 1], bAn[j + 1] = v, ('start', 'A' if a <= g else 'G')
    state = 'A' if A[n][m] <= G[n][m] else 'G'
    cost, i, j, assign = min(A[n][m], G[n][m]), n, m, [None] * n
    while i > 0 or j > 0:
        if state == 'A':
            op, prev = bA[i][j]
            assign[i - 1] = j - 1
            i -= 1
            if op == 'start':
                j -= 1
                state = prev
        else:
            op, prev = bG[i][j]
            if op == 'skip':
                j -= 1
            else:
                i -= 1
            state = prev
    return cost, assign


MAJ_RN = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII']
MIN_RN = ['I', 'bII', 'II', 'III', '#III', 'IV', '#IV', 'V', 'VI', '#VI', 'VII', '#VII']


def main():
    an = json.load(open(sys.argv[1]))
    sheet = parse_sheet(open(sys.argv[2], encoding='utf-8').read())
    out = sys.argv[3]
    key_root, key_mode = an['key'].split()
    tonic = PC[key_root]
    flats = (key_mode == 'major' and key_root in ('F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb')) or \
            (key_mode == 'minor' and key_root in ('D', 'G', 'C', 'F', 'Bb', 'Eb'))
    NAMES, RN = (FLAT if flats else SHARP), (MAJ_RN if key_mode == 'major' else MIN_RN)

    def name(c, t=0):
        s = NAMES[(c['pc'] + t) % 12] + c['ext']
        return s + ('/' + NAMES[(c['bass'] + t) % 12] if c.get('bass') is not None else '')

    def roman(c, t=0):
        r = RN[(c['pc'] + t - tonic) % 12]
        if c['q'] in ('min', 'dim'):
            r = r.lower() + ('°' if c['q'] == 'dim' else '')
        return r

    beats = an['beats']
    B = [None if madmom_chord(b['cnn']) is None else pcs(madmom_chord(b['cnn'])) for b in beats]
    results = []
    for t in range(12):
        S = [pcs(c, t) for c in sheet]
        results.append((*align(S, B), t))
    cost, assign, t = min(results)
    S = [pcs(c, t) for c in sheet]

    # 박자별 결과
    rows, bar = [], 0
    for i, b in enumerate(beats):
        if b['pos'] == 1 or i == 0:
            bar += 1
        ac = madmom_chord(b['cnn'])
        j = assign[i]
        st = '?' if j is None else ('ok' if dist(S[j], B[i]) <= 0.1 else 'diff')
        rows.append({'t': b['t'], 'bar': bar, 'analysis': name(ac) if ac else 'N',
                     'sheet': name(sheet[j], t) if j is not None else None,
                     'roman': roman(sheet[j], t) if j is not None else (roman(ac) if ac else None),
                     'section': sheet[j]['section'] if j is not None else None, 'status': st, 'sheet_idx': j})
    aligned = [r for r in rows if r['status'] != '?']
    agree = sum(r['status'] == 'ok' for r in aligned)
    used = {r['sheet_idx'] for r in aligned}
    skipped = [k for k in range(len(sheet)) if k not in used]

    # 불일치 구간(연속 박자 묶기)
    disputes, cur = [], None
    first = next((k for k, r in enumerate(rows) if r['status'] != '?'), 0)
    last = max((k for k, r in enumerate(rows) if r['status'] != '?'), default=-1)
    for k, r in enumerate(rows):
        if r['status'] == 'diff' or (r['status'] == '?' and first < k < last):   # 중간에 코드표가 빠진 박자도 후보
            if cur and cur['sheet'] == r['sheet'] and cur['analysis'] == r['analysis']:
                cur['beats'] += 1; cur['last'] = r['bar']
            else:
                cur = {'bar': r['bar'], 'last': r['bar'], 't': r['t'], 'sheet': r['sheet'], 'analysis': r['analysis'], 'beats': 1}
                disputes.append(cur)
        else:
            cur = None

    def collapse(xs):
        o = []
        for x in xs:
            if not o or o[-1] != x:
                o.append(x)
        return ' '.join(o)

    lines = [f"키 {an['key']}, 코드표 조옮김 +{t} (카포 {t}로 적힌 코드표면 맞음), 코드표 코드 {len(sheet)}개 중 {len(sheet) - len(skipped)}개 사용",
             f"코드표가 덮은 박자 {len(aligned)}/{len(rows)} ({100 * len(aligned) / len(rows):.0f}%), 그중 일치 {agree} ({100 * agree / max(1, len(aligned)):.0f}%)",
             f"건너뛴 코드표 코드: {', '.join(name(sheet[k], t) + '(' + sheet[k]['section'] + ')' for k in skipped) or '없음'}",
             '', ' 마디   시각  구간            코드표                 분석                 도수(코드표)']
    for bn in range(1, bar + 1):
        rs = [r for r in rows if r['bar'] == bn]
        stats = {r['status'] for r in rs}
        mark = '✗' if 'diff' in stats else ('?' if stats == {'?'} else ('~' if '?' in stats else '✓'))
        sec = next((r['section'] for r in rs if r['section']), '')
        sh = collapse([r['sheet'] or '·' for r in rs])
        anl = collapse([r['analysis'] for r in rs])
        rn = collapse([r['roman'] for r in rs if r['sheet']])
        lines.append(f"{bn:4d} {rs[0]['t']:7.2f}  {sec[:14]:<14} {sh:<22} {anl:<20} {rn:<16} {mark}")
    lines += ['', '불일치 구간 (검수 후보):']
    for d in disputes:
        lines.append(f"  {d['bar']}~{d['last']}마디 ({d['t']:.1f}초~, {d['beats']}박): 코드표 {d['sheet'] or '(없음)'} / 분석 {d['analysis']}")
    open(out + '.txt', 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    json.dump({'key': an['key'], 'transpose': t, 'cost': round(cost, 2), 'beats': rows, 'disputes': disputes,
               'skipped_sheet': [name(sheet[k], t) for k in skipped]},
              open(out + '.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('\n'.join(lines))


if __name__ == '__main__':
    main()
