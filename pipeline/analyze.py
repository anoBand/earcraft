"""오디오 → 키·다운비트·코드 → JSON + 마디별 요약. 사용: python analyze.py <audio.wav> <out.json>"""
import json, sys, time
import numpy as np
from madmom.features.key import CNNKeyRecognitionProcessor, key_prediction_to_label
from madmom.features.downbeats import RNNDownBeatProcessor, DBNDownBeatTrackingProcessor
from madmom.features.chords import (CNNChordFeatureProcessor, CRFChordRecognitionProcessor,
                                    DeepChromaChordRecognitionProcessor)
from madmom.audio.chroma import DeepChromaProcessor

wav, out = sys.argv[1], sys.argv[2]
t0 = time.time(); T = {}
key = key_prediction_to_label(CNNKeyRecognitionProcessor()(wav)); T['key'] = time.time() - t0

t = time.time()
db = DBNDownBeatTrackingProcessor(beats_per_bar=[3, 4], fps=100)(RNNDownBeatProcessor()(wav)); T['beats'] = time.time() - t

t = time.time()
cnn = CRFChordRecognitionProcessor()(CNNChordFeatureProcessor()(wav)); T['chords_cnn'] = time.time() - t
t = time.time()
dc = DeepChromaChordRecognitionProcessor()(DeepChromaProcessor()(wav)); T['chords_deepchroma'] = time.time() - t

def segs(a): return [(float(s), float(e), str(l)) for s, e, l in a]
cnn, dc = segs(cnn), segs(dc)

def chord_at(segments, s, e):
    best, ov = 'N', 0.0
    for a, b, l in segments:
        o = min(b, e) - max(a, s)
        if o > ov: best, ov = l, o
    return best

beats = [(float(t), int(p)) for t, p in db]
end = cnn[-1][1]
per_beat = []
for i, (bt, pos) in enumerate(beats):
    nxt = beats[i + 1][0] if i + 1 < len(beats) else end
    per_beat.append({'t': round(bt, 2), 'pos': pos, 'cnn': chord_at(cnn, bt, nxt), 'dc': chord_at(dc, bt, nxt)})

bars, cur = [], None
for b in per_beat:
    if b['pos'] == 1 or cur is None:
        cur = {'t': b['t'], 'cnn': [], 'dc': []}; bars.append(cur)
    cur['cnn'].append(b['cnn']); cur['dc'].append(b['dc'])

ibi = np.diff([b[0] for b in beats])
info = {'key': key, 'bpm': round(60 / float(np.median(ibi)), 1),
        'beats_per_bar': int(max(p for _, p in beats)), 'timing_sec': {k: round(v, 1) for k, v in T.items()},
        'total_sec': round(time.time() - t0, 1), 'segments_cnn': cnn, 'segments_dc': dc, 'beats': per_beat}
json.dump(info, open(out, 'w'), ensure_ascii=False, indent=1)

def short(l):
    if l == 'N': return '-'
    r, q = l.split(':'); return r + ('m' if q == 'min' else '')
def compact(cs):
    o = []
    for c in map(short, cs):
        if not o or o[-1] != c: o.append(c)
    return ' '.join(o)
print(f"key={key} bpm={info['bpm']} beats/bar={info['beats_per_bar']} bars={len(bars)} time={info['timing_sec']} total={info['total_sec']}s")
for i, b in enumerate(bars, 1):
    a, d = compact(b['cnn']), compact(b['dc'])
    print(f"{i:3d} {b['t']:7.2f}  {a:<14} {'' if a == d else '| dc: ' + d}")
