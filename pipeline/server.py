"""earcraft API (파이썬 표준 라이브러리만). 곡 추가 대기열과 검수 답 저장.

  GET  /api/health                     살아 있는지
  GET  /api/jobs                       처리 중·최근 작업
  GET  /api/songs/<id>/sheet           지금 붙어 있는 코드표
  GET/PUT /api/phrases  {phrases}      오늘의 루틴 프레이즈 모음(작업 폴더의 phrases.json)
  POST /api/songs        {url, sheet?} 곡 추가(유튜브·유튜브 뮤직 링크 또는 영상 ID). 코드표는 선택
  PUT  /api/songs/<id>/sheet  {sheet}  코드표 붙이기·바꾸기(빈 문자열이면 지움) → 다시 비교
  PUT  /api/songs/<id>/answers {decisions}  검수 답 저장 → review.json 다시 만듦

쓰기 요청은 X-Requested-With: earcraft 헤더가 있어야 한다. 인증은 앞단(dev 로그인)이 맡는다.
환경 변수: WORK(작업 폴더), PUB(내보낼 폴더), PORT(기본 8000)
"""
import json, os, queue, re, subprocess, sys, threading, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import process as proc  # noqa: E402

WORK = os.environ.get('WORK', '/work')
PUB = os.environ.get('PUB', '/pub')
PORT = int(os.environ.get('PORT', '8000'))
MAX_BODY = 256 * 1024
ID_RE = re.compile(r'^[A-Za-z0-9_-]{11}$')
KEY_RE = re.compile(r'^(b\d{1,5}|s\d{1,5}|bar\d{1,4})$')
CHOICES = {'sheet', 'analysis', 'hold', 'other', 'unknown', 'manual', 'ok', 'alt'}

jobs = {}                      # id → {id, state, step, error, title, at}
jobs_lock = threading.Lock()
build_lock = threading.Lock()  # review.json·songs.json을 동시에 쓰지 않게
q = queue.Queue()


def video_id(s):
    s = (s or '').strip()
    if ID_RE.match(s):
        return s
    for pat in (r'[?&]v=([A-Za-z0-9_-]{11})', r'youtu\.be/([A-Za-z0-9_-]{11})', r'/shorts/([A-Za-z0-9_-]{11})'):
        m = re.search(pat, s)
        if m and re.match(r'^https?://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)/', s):
            return m.group(1)
    return None


def title_of(vid):
    try:
        with open(os.path.join(PUB, vid, 'review.json')) as f:
            r = json.load(f)
        return f"{r.get('title')} · {r.get('artist')}"
    except Exception:
        try:
            with open(os.path.join(WORK, vid, 'audio.info.json')) as f:
                i = json.load(f)
            return f"{i.get('track') or i.get('title')} · {i.get('artist') or i.get('uploader')}"
        except Exception:
            return None


def enqueue(vid):
    with jobs_lock:
        if jobs.get(vid, {}).get('state') in ('queued', 'running'):
            return False
        jobs[vid] = {'id': vid, 'state': 'queued', 'step': '대기 중', 'error': None, 'title': title_of(vid), 'at': time.time()}
    q.put(vid)
    return True


def worker():
    while True:
        vid = q.get()
        j = jobs[vid]
        j.update(state='running', at=time.time())
        try:
            proc.process(vid, WORK, PUB, step=lambda s: j.update(step=s, title=j['title'] or title_of(vid)), build_lock=build_lock)
            j.update(state='done', step='끝', title=title_of(vid), at=time.time())
        except subprocess.TimeoutExpired:
            j.update(state='error', error=f"{j['step']}: 시간 초과", at=time.time())
        except subprocess.CalledProcessError as e:
            tail = (e.stderr or b'').decode('utf-8', 'replace').strip().splitlines()[-3:]
            j.update(state='error', error=f"{j['step']} 실패: {' / '.join(tail)[:400]}", at=time.time())
        except Exception as e:  # noqa: BLE001
            j.update(state='error', error=f"{j['step']}: {e}"[:400], at=time.time())
        print(f"job {vid}: {j['state']} {j.get('error') or ''}", file=sys.stderr, flush=True)


def write_json(path, obj):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def clean_decisions(d):
    if not isinstance(d, dict) or len(d) > 2000:
        raise ValueError('decisions 형식이 아닙니다')
    out = {}
    for k, v in d.items():
        if not KEY_RE.match(str(k)) or not isinstance(v, dict) or v.get('choice') not in CHOICES:
            raise ValueError(f'잘못된 답: {str(k)[:20]}')
        label, roman = v.get('label'), v.get('roman')
        if label is not None and (not isinstance(label, str) or len(label) > 24):
            raise ValueError(f'잘못된 코드 이름: {str(k)[:20]}')
        if roman is not None and (not isinstance(roman, str) or len(roman) > 12):
            raise ValueError(f'잘못된 도수: {str(k)[:20]}')
        item = {'choice': v['choice'], 'label': label}
        if roman:
            item['roman'] = roman
        if isinstance(v.get('at'), (int, float)):
            item['at'] = int(v['at'])
        if isinstance(v.get('n'), int) and 0 < v['n'] <= 256:
            item['n'] = v['n']
        if v.get('beats') is not None:                  # 마디 고치기: 박마다 코드
            bs = v['beats']
            if not isinstance(bs, list) or not 0 < len(bs) <= 16 or not all(isinstance(x, str) and 0 < len(x) <= 24 for x in bs):
                raise ValueError(f'잘못된 박 코드: {str(k)[:20]}')
            item['beats'] = bs
            if isinstance(v.get('text'), str) and len(v['text']) <= 120:
                item['text'] = v['text']
        out[str(k)] = item
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = 'earcraft-api'

    def _send(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get('Content-Length') or 0)
        if n > MAX_BODY:
            raise ValueError('요청이 너무 큽니다')
        return json.loads(self.rfile.read(n) or b'{}')

    def _writable(self):
        if self.headers.get('X-Requested-With') != 'earcraft':
            self._send(403, {'error': 'X-Requested-With 헤더가 필요합니다'})
            return False
        return True

    def log_message(self, fmt, *args):  # 본문은 남기지 않는다
        sys.stderr.write(f"{self.command} {self.path.split('?')[0]} {args[1] if len(args) > 1 else ''}\n")

    def do_GET(self):
        if self.path == '/api/health':
            return self._send(200, {'ok': True})
        if self.path == '/api/jobs':
            now = time.time()
            with jobs_lock:
                out = [j for j in jobs.values() if j['state'] in ('queued', 'running') or now - j['at'] < 3600]
            return self._send(200, sorted(out, key=lambda j: -j['at']))
        if self.path == '/api/phrases':
            path = os.path.join(WORK, 'phrases.json')
            data = json.load(open(path, encoding='utf-8')) if os.path.exists(path) else {'phrases': []}
            return self._send(200, data)
        m = re.match(r'^/api/songs/([A-Za-z0-9_-]{11})/sheet$', self.path)
        if m:
            path = os.path.join(WORK, m.group(1), 'sheet.txt')
            sheet = open(path, encoding='utf-8').read() if os.path.exists(path) else ''
            return self._send(200, {'sheet': sheet})
        self._send(404, {'error': 'not found'})

    def do_POST(self):
        if not self._writable():
            return
        if self.path != '/api/songs':
            return self._send(404, {'error': 'not found'})
        try:
            b = self._body()
            vid = video_id(b.get('url'))
            if not vid:
                return self._send(400, {'error': '유튜브 또는 유튜브 뮤직 링크가 아닙니다'})
            sheet = b.get('sheet')
            if sheet is not None:
                if not isinstance(sheet, str) or len(sheet) > 50000:
                    return self._send(400, {'error': '코드표가 너무 깁니다'})
            os.makedirs(os.path.join(WORK, vid), exist_ok=True)
            if sheet and sheet.strip():
                with open(os.path.join(WORK, vid, 'sheet.txt'), 'w', encoding='utf-8') as f:
                    f.write(sheet)
            started = enqueue(vid)
            return self._send(202, {'id': vid, 'queued': started})
        except (ValueError, json.JSONDecodeError) as e:
            return self._send(400, {'error': str(e)})

    def do_PUT(self):
        if not self._writable():
            return
        if self.path == '/api/phrases':
            try:
                items = self._body().get('phrases')
                if not isinstance(items, list) or len(items) > 2000:
                    raise ValueError('phrases 형식이 아닙니다')
                clean = []
                for p in items:
                    if not isinstance(p, dict):
                        raise ValueError('프레이즈 형식이 아닙니다')
                    item = {}
                    for k, lim in (('id', 40), ('date', 10), ('song', 120), ('songId', 11), ('notes', 80), ('memo', 300)):
                        v = p.get(k)
                        if v is None:
                            continue
                        if not isinstance(v, str) or len(v) > lim:
                            raise ValueError(f'프레이즈의 {k}가 너무 깁니다')
                        item[k] = v
                    if not item.get('id') or not item.get('notes'):
                        raise ValueError('프레이즈에 id와 음이 필요합니다')
                    clean.append(item)
                write_json(os.path.join(WORK, 'phrases.json'), {'phrases': clean})
                return self._send(200, {'saved': len(clean)})
            except (ValueError, json.JSONDecodeError) as e:
                return self._send(400, {'error': str(e)})
        m = re.match(r'^/api/songs/([A-Za-z0-9_-]{11})/(answers|sheet)$', self.path)
        if not m:
            return self._send(404, {'error': 'not found'})
        vid, what = m.groups()
        w = os.path.join(WORK, vid)
        if not os.path.exists(os.path.join(w, 'analysis.json')):
            return self._send(404, {'error': '아직 분석되지 않은 곡입니다'})
        try:
            b = self._body()
            if what == 'sheet':
                sheet = b.get('sheet')
                if not isinstance(sheet, str) or len(sheet) > 50000:
                    return self._send(400, {'error': '코드표 형식이 아닙니다'})
                path = os.path.join(w, 'sheet.txt')
                if sheet.strip():
                    with open(path, 'w', encoding='utf-8') as f:
                        f.write(sheet)
                elif os.path.exists(path):
                    os.remove(path)
                enqueue(vid)
                return self._send(202, {'id': vid})
            decisions = clean_decisions(b.get('decisions'))
            path = os.path.join(w, 'answers.json')
            if os.path.exists(path):                       # 바로 전 것 하나는 남겨 둔다
                os.replace(path, os.path.join(w, 'answers.prev.json'))
            write_json(path, {'id': vid, 'savedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'decisions': decisions})
            busy = jobs.get(vid, {}).get('state') in ('queued', 'running')
            if not busy:                                   # 처리 중이면 그 작업이 다시 만든다
                with build_lock:
                    proc.build(vid, WORK, PUB)
            with open(os.path.join(PUB, vid, 'review.json')) as f:
                answers = json.load(f).get('answers', {})
            return self._send(200, {'saved': len(decisions), 'answers': answers, 'rebuilding': busy})
        except (ValueError, json.JSONDecodeError) as e:
            return self._send(400, {'error': str(e)})
        except subprocess.CalledProcessError as e:
            return self._send(500, {'error': '정리 실패: ' + (e.stderr or b'').decode('utf-8', 'replace')[-300:]})


if __name__ == '__main__':
    threading.Thread(target=worker, daemon=True).start()
    print(f'earcraft api :{PORT} work={WORK} pub={PUB}', file=sys.stderr, flush=True)
    ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()
