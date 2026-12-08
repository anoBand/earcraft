"""출력 폴더의 곡들(<id>/review.json)을 모아 songs.json을 만든다. 사용: python3 build_index.py <출력 폴더>"""
import json, os, sys

root = sys.argv[1]
songs = []
for d in sorted(os.listdir(root)):
    p = os.path.join(root, d, 'review.json')
    if os.path.isfile(p):
        r = json.load(open(p))
        songs.append({k: r[k] for k in ('id', 'title', 'artist', 'key', 'bpm', 'duration')} | {'disputes': len(r['disputes'])})
json.dump(songs, open(os.path.join(root, 'songs.json'), 'w'), ensure_ascii=False, indent=1)
print(f'songs.json: {len(songs)}곡')
