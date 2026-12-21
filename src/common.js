// 여러 화면이 같이 쓰는 것: DOM 도우미, 저장소, 설정, 코드 타임라인(검수한 답 반영), 도수 계산.
import { parseChord, setPianoVolume } from './sound.js';

export const DATA = 'data';
export const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
};

/** 창이 안 보이면(다른 탭·앱으로 가거나 화면을 끄면) 곡을 멈춘다. 해제 함수를 돌려준다. */
export function pauseWhenHidden(audio, onPause) {
  const h = () => { if (document.hidden && !audio.paused) { audio.pause(); onPause?.(); } };
  document.addEventListener('visibilitychange', h);
  window.addEventListener('pagehide', h);
  return () => { document.removeEventListener('visibilitychange', h); window.removeEventListener('pagehide', h); };
}

/** 화면 아래 고정 바의 높이를 --tb로 (본문 여백, 건반 서랍 위치에 씀). 해제 함수를 돌려준다. */
export function trackDock(dock) {
  const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--tb', `${dock.offsetHeight}px`));
  ro.observe(dock);
  return () => ro.disconnect();
}

// ── 서버 API (dev에서만 있음. 없으면 화면은 예전처럼 브라우저 저장만 쓴다)
let apiCheck = null;
export function apiAvailable() {
  apiCheck ??= fetch('api/health', { cache: 'no-store' })
    .then((r) => r.ok && (r.headers.get('content-type') || '').includes('json'))
    .catch(() => false);
  return apiCheck;
}
export async function api(method, path, body) {
  const r = await fetch(`api/${path}`, {
    method, cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'earcraft' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await r.json(); } catch { /* 본문 없음 */ }
  if (!r.ok) throw new Error(data?.error || `서버 응답 ${r.status}`);
  return data;
}
/** 작업이 끝날 때까지 기다린다(3초마다). onStep으로 진행 상황. */
export async function waitJob(id, onStep, isAlive = () => true) {
  for (;;) {
    const j = (await api('GET', 'jobs')).find((x) => x.id === id);
    if (!j) throw new Error('작업을 찾지 못했어요');
    if (j.state === 'done') return j;
    if (j.state === 'error') throw new Error(j.error || '실패');
    onStep?.(j.step);
    await new Promise((r) => setTimeout(r, 3000));
    if (!isAlive()) throw new Error('화면을 떠났어요');
  }
}

export const getJSON = async (url) => {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
};

// ── 설정 (기기별)
const PREFS = 'earcraft:prefs';
const DEFAULT_PREFS = { pianoVol: 0.8, songVol: 1, labels: 'degree', nowChord: true, quizPrev: true, quizOrder: 'seq' };
export const prefs = (() => {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS)) }; } catch { return { ...DEFAULT_PREFS }; }
})();
export const savePrefs = () => localStorage.setItem(PREFS, JSON.stringify(prefs));
setPianoVolume(prefs.pianoVol);

// ── 검수 답 (곡별, 이 브라우저)
const KEY = (id) => `earcraft:review:v1:${id}`;
export const store = {
  load(id) {
    try { return JSON.parse(localStorage.getItem(KEY(id))) || { decisions: {} }; } catch { return { decisions: {} }; }
  },
  save(id, s) { localStorage.setItem(KEY(id), JSON.stringify(s)); },
};

/** 서버에 저장된 답(answers.json)을 기본으로, 이 브라우저에서 새로 고른 답이 있으면 그것을 쓴다. */
export function loadDecisions(id, review) {
  const state = store.load(id);
  state.decisions = { ...(review.answers || {}), ...state.decisions };
  return state;
}

/** 화면에 보일 코드 이름: 코드 없음(N)은 빈칸 */
export const chordText = (label) => (label === 'N' ? '' : label ?? '');

/** 사용자가 적은 코드 → 표준 이름. 'N', 'NC', 'N.C.'는 코드 없음('N'). 못 읽으면 null */
export function normChord(v) {
  const s = (v || '').trim();
  if (/^n\.?c?\.?$/i.test(s)) return 'N';
  return parseChord(s) ? s : null;
}

/**
 * 마디 고치기 입력 → 박마다 코드. 'E' 마디 전체, 'C#m F#m E E' 박마다, '.'은 앞 박과 같음, 'C#m E' 반 마디씩.
 * 반환 { beats } 또는 { error }
 */
export function parseBarInput(text, nBeats) {
  const toks = text.trim().split(/[\s|]+/).filter(Boolean);
  if (!toks.length) return { beats: null };
  if (/^[.\-%]$/.test(toks[0])) return { error: '첫 칸은 코드여야 해요' };
  const bad = toks.find((t) => !/^[.\-%]$/.test(t) && !normChord(t));
  if (bad) return { error: `코드 이름을 읽지 못했어요: ${bad}` };
  let per;
  if (toks.length === 1) per = nBeats;
  else if (toks.length === nBeats) per = 1;
  else if (nBeats % toks.length === 0) per = nBeats / toks.length;
  else return { error: `이 마디는 ${nBeats}박이에요. 코드 1개, ${nBeats}개, 또는 ${nBeats}의 약수 개수로 적어 주세요` };
  const beats = [];
  let prev = null;
  for (const t of toks) {
    const c = /^[.\-%]$/.test(t) ? prev : normChord(t);
    prev = c;
    for (let k = 0; k < per; k++) beats.push(c);
  }
  return { beats };
}

// ── 도수
const MAJ_RN = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'];
const MIN_RN = ['I', 'bII', 'II', 'III', '#III', 'IV', '#IV', 'V', 'VI', '#VI', 'VII', '#VII'];

export function keyInfo(key) {
  const [root, mode] = key.split(' ');
  return { tonic: parseChord(root)?.pc ?? 0, minor: mode === 'minor', root };
}

/** i번째 박의 키(전조가 있으면 구간 키). review.keys: [{ beat, bar, key }] */
export function keyAt(review, i) {
  const ks = review.keys || [];
  let k = review.key;
  for (const x of ks) if (x.beat <= i) k = x.key;
  return k;
}

export function romanOf(label, key) {
  const c = parseChord(label);
  if (!c) return '';
  const { tonic, minor } = keyInfo(key);
  const r = (minor ? MIN_RN : MAJ_RN)[(c.pc - tonic + 12) % 12];
  return c.q === 'min' ? r.toLowerCase() : c.q === 'dim' ? r.toLowerCase() + '°' : r;
}

/** 도수 정렬용: 근음 반음 거리, 같은 근음이면 메이저 먼저. */
export function romanOrder(r) {
  const m = /^([b#]?)([ivIV]+)/.exec(r);
  if (!m) return 99;
  const base = { i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11 }[m[2].toLowerCase()] ?? 0;
  return base + (m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0) + (m[2] === m[2].toLowerCase() ? 0.5 : 0);
}

/**
 * 박자별 최종 코드와 상태.
 *   ok(코드표와 분석 일치) decided(검수함) fixed(마디 직접 고침) → 믿을 수 있음
 *   confirmed(빠른 귀 검수로 확인) → 믿을 수 있음
 *   unsure(검수 안 함·모르겠음) gap(코드표 밖) auto(코드표 없음, 분석만) → 퀴즈에 쓰지 않음
 */
export function buildTimeline(review, decisions) {
  const disputeByBeat = new Map();
  for (const d of review.disputes) {
    const first = Number(d.id.slice(1));
    for (let i = first; i < first + d.beats; i++) disputeByBeat.set(i, d);
  }
  const checkByBeat = new Map();      // 빠른 귀 검수 답(s<첫 박>, n박)
  for (const [k, v] of Object.entries(decisions)) {
    const m = /^s(\d+)$/.exec(k);
    if (m && v) for (let i = Number(m[1]); i < Number(m[1]) + (v.n || 1); i++) checkByBeat.set(i, v);
  }
  const keyStarts = new Set((review.keys || []).filter((x) => x.beat > 0).map((x) => x.beat));
  const beats = review.beats.map(([t, bar, pos, chord, roman, st], i) => {
    const key = keyAt(review, i);
    const base = { i, t, bar, pos, key, keyStart: keyStarts.has(i) };
    const fix = decisions[`bar${bar}`];
    if (fix?.choice === 'unknown') return { ...base, label: chord, roman, status: 'unsure' };
    const fixLabel = fix?.beats ? fix.beats[Math.min(fix.beats.length, Math.max(1, pos)) - 1] : fix?.label;
    if (fixLabel) return { ...base, label: fixLabel, roman: romanOf(fixLabel, key), status: 'fixed' };
    const d = disputeByBeat.get(i);
    if (d) {
      const dec = decisions[d.id];
      if (dec?.label) return { ...base, label: dec.label, roman: dec.roman || romanOf(dec.label, key), status: 'decided' };
      return { ...base, label: chord, roman, status: 'unsure' };
    }
    const chk = (st === 'auto' || st === 'gap') && checkByBeat.get(i);
    if (chk) {
      if (chk.label) return { ...base, label: chk.label, roman: chk.roman || romanOf(chk.label, key), status: 'confirmed' };
      return { ...base, label: chord, roman, status: 'unsure' };
    }
    return { ...base, label: chord, roman, status: st };
  });
  const TRUSTED = new Set(['ok', 'decided', 'fixed', 'confirmed']);
  const segments = [];
  for (const b of beats) {
    const last = segments[segments.length - 1];
    if (last && last.label === b.label) {
      last.i1 = b.i;
      last.trusted = last.trusted && TRUSTED.has(b.status);
    } else {
      segments.push({ i0: b.i, i1: b.i, start: b.t, bar: b.bar, label: b.label, roman: b.roman, key: b.key, trusted: TRUSTED.has(b.status) && b.label !== 'N' });
    }
  }
  segments.forEach((s, k) => { s.end = k + 1 < segments.length ? segments[k + 1].start : review.duration; s.beats = s.i1 - s.i0 + 1; });
  const times = beats.map((b) => b.t);
  const beatAt = (t) => {
    let lo = 0, hi = times.length - 1, k = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t + 0.03) { k = mid; lo = mid + 1; } else hi = mid - 1; }   // 몇 ms 앞도 그 박으로
    return k;
  };
  return { beats, segments, beatAt, disputeByBeat };
}

// ── 오늘의 루틴 (날짜별 기록은 이 기기, 프레이즈는 서버가 있으면 서버)
export const DEGREE_SEMI = { 1: 0, 2: 2, b3: 3, 3: 4, 4: 5, 5: 7, 6: 9, b7: 10, 7: 11 };
// b3·4·b7·6·2·7 중 두 개씩 15가지. 이웃한 날은 같은 도수가 겹치지 않게 순서를 짰다
const TARGET_PAIRS = [['b3', '6'], ['4', '7'], ['b7', '2'], ['b3', '4'], ['6', '7'], ['4', 'b7'], ['b3', '2'], ['4', '6'],
  ['b7', '7'], ['6', '2'], ['b3', 'b7'], ['4', '2'], ['b3', '7'], ['b7', '6'], ['2', '7']];
export function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const dayNumber = (key) => { const [y, m, d] = key.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
export const targetsFor = (key = todayKey()) => TARGET_PAIRS[((dayNumber(key) % 15) + 15) % 15];

const ROUTINE = 'earcraft:routine:v1';
export const routine = {
  all() { try { return JSON.parse(localStorage.getItem(ROUTINE)) || { days: {} }; } catch { return { days: {} }; } },
  day(key = todayKey()) { return { droneSec: 0, quizSec: 0, ...(this.all().days[key] || {}) }; },
  update(fn, key = todayKey()) {
    const a = this.all();
    a.days[key] = fn({ droneSec: 0, quizSec: 0, ...(a.days[key] || {}) });
    localStorage.setItem(ROUTINE, JSON.stringify(a));
    return a.days[key];
  },
  done: (d) => !!(d.drone && d.quiz && d.phrase),
  /** 연속 일수: 오늘 다 했으면 오늘부터, 아니면 어제부터 거꾸로 센다 */
  streak() {
    const days = this.all().days;
    const t = new Date();
    if (!this.done(days[todayKey(t)] || {})) t.setDate(t.getDate() - 1);
    let n = 0;
    while (this.done(days[todayKey(t)] || {})) { n++; t.setDate(t.getDate() - 1); }
    return n;
  },
};

const PHRASES = 'earcraft:phrases:v1';
const localPhrases = () => { try { return JSON.parse(localStorage.getItem(PHRASES)) || []; } catch { return []; } };
export const phrases = {
  /** 서버가 있으면 서버 목록(브라우저에만 있던 것은 합쳐 올림), 없으면 브라우저 목록. 최신이 앞 */
  async load() {
    const local = localPhrases();
    if (!(await apiAvailable())) return { list: local, server: false };
    const server = (await api('GET', 'phrases')).phrases || [];
    const ids = new Set(server.map((p) => p.id));
    const extra = local.filter((p) => !ids.has(p.id));
    let list = server;
    if (extra.length) { list = [...extra, ...server]; await api('PUT', 'phrases', { phrases: list }); }
    localStorage.removeItem(PHRASES);
    return { list, server: true };
  },
  async save(list, server) {
    if (server) await api('PUT', 'phrases', { phrases: list });
    else localStorage.setItem(PHRASES, JSON.stringify(list));
  },
};
