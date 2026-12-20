"""구간별 키 찾기(전조)와 '화성상 어색한 코드' 판정. 코드 흐름만 본다(소리는 analyze.py가 이미 코드로 바꿈).

- 12개 장조 으뜸음 각각에 대해 박마다 점수: 그 키의 3화음(I ii iii IV V vi vii°)이면 1, 흔한 바깥 코드
  (2차 도미넌트 V/V·V/vi·V/ii, 빌려 온 iv·bVI·bVII)면 0.5, 아니면 0. 전체 키(madmom)에는 박마다 조금 더 준다.
- 박 순서대로 비터비로 키 경로를 고른다. 키를 바꿀 때마다 벌점(SWITCH)을 주어 잦은 전환을 막고,
  MIN_BEATS보다 짧은 구간은 앞 구간에 붙인다.
- 단조 곡이면(전체 키가 minor) 그 관계 장조 구간은 원래 단조 이름으로 쓴다.
"""
from compare import parse_chord, PC

SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
DIATONIC = {(0, 'maj'), (2, 'min'), (4, 'min'), (5, 'maj'), (7, 'maj'), (9, 'min'), (11, 'dim')}
COMMON = {(2, 'maj'), (4, 'maj'), (9, 'maj'), (5, 'min'), (8, 'maj'), (10, 'maj')}
SWITCH = 14.0      # 키를 바꾸는 벌점(박 수와 같은 단위)
MIN_BEATS = 24     # 이보다 짧은 키 구간은 인정하지 않음(약 6마디)
GLOBAL_BONUS = 0.12


def fit(label, tonic):
    c = parse_chord(label) if label not in (None, 'N') else None
    if not c:
        return None
    q = c['q'] if c['q'] in ('maj', 'min', 'dim') else 'maj'
    rel = ((c['pc'] - tonic) % 12, q)
    return 1.0 if rel in DIATONIC else 0.5 if rel in COMMON else 0.0


def is_odd(label, tonic):
    f = fit(label, tonic)
    return f == 0.0


def key_name(tonic, global_key):
    root, mode = global_key.split()
    g = PC[root]
    if mode == 'minor' and tonic == (g + 3) % 12:
        return global_key
    names = FLAT if tonic in (5, 10, 3, 8, 1) else SHARP     # F Bb Eb Ab Db는 플랫, F#은 샵
    return f'{names[tonic]} major'


def find_keys(labels, global_key):
    """labels: 박마다 코드 이름. 반환: [(첫 박, '키 이름', 장조 으뜸음)]"""
    root, mode = global_key.split()
    g = PC[root]
    g_major = (g + 3) % 12 if mode == 'minor' else g
    n = len(labels)
    if not n:
        return [(0, global_key, g_major)]
    INF = float('inf')
    score = [[0.0] * 12 for _ in range(n)]
    for i, lab in enumerate(labels):
        for t in range(12):
            f = fit(lab, t)
            score[i][t] = (0.5 if f is None else f) + (GLOBAL_BONUS if t == g_major else 0)
    best = [score[0][t] + (1.0 if t == g_major else 0) for t in range(12)]
    back = [[0] * 12 for _ in range(n)]
    for i in range(1, n):
        top_t = max(range(12), key=lambda t: best[t])
        nb = [0.0] * 12
        for t in range(12):
            stay, jump = best[t], best[top_t] - SWITCH
            if stay >= jump:
                nb[t], back[i][t] = stay + score[i][t], t
            else:
                nb[t], back[i][t] = jump + score[i][t], top_t
        best = nb
    t = max(range(12), key=lambda x: best[x])
    path = [0] * n
    for i in range(n - 1, -1, -1):
        path[i] = t
        t = back[i][t]
    # 구간으로 묶고 짧은 구간은 앞에 붙인다
    segs = []
    for i, t in enumerate(path):
        if not segs or segs[-1][1] != t:
            segs.append([i, t])
    merged = []
    for k, (i0, t) in enumerate(segs):
        end = segs[k + 1][0] if k + 1 < len(segs) else n
        if merged and (end - i0 < MIN_BEATS or merged[-1][1] == t):
            continue
        merged.append([i0, t])
    if merged:
        merged[0][0] = 0
    return [(i0, key_name(t, global_key), t) for i0, t in merged]
