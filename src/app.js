// earcraft 검수 화면: 분석과 코드표가 다른 구간을 들어 보고 정답을 고른다.
import { playChord, parseChord, setPianoVolume, loadPiano } from './sound.js';
import { createPiano } from './piano.js';

const DATA = 'data';
const view = document.getElementById('view');
const KEY = (id) => `earcraft:review:v1:${id}`;

const PREFS = 'earcraft:prefs';
const prefs = (() => { try { return { pianoVol: 0.8, songVol: 1, labels: 'degree', nowChord: true, ...JSON.parse(localStorage.getItem(PREFS)) }; } catch { return { pianoVol: 0.8, songVol: 1, labels: 'degree', nowChord: true }; } })();
const savePrefs = () => localStorage.setItem(PREFS, JSON.stringify(prefs));
setPianoVolume(prefs.pianoVol);

const store = {
  load(id) {
    try { return JSON.parse(localStorage.getItem(KEY(id))) || { decisions: {} }; } catch { return { decisions: {} }; }
  },
  save(id, s) { localStorage.setItem(KEY(id), JSON.stringify(s)); },
};

const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
};
const getJSON = async (url) => {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
};

let cleanup = () => {};

async function route() {
  cleanup();
  cleanup = () => {};
  const m = /^#\/song\/([A-Za-z0-9_-]{11})$/.exec(location.hash);
  try {
    if (m) await showSong(m[1]);
    else await showList();
  } catch (err) {
    view.replaceChildren(el('p', { class: 'error' }, `불러오지 못했습니다: ${err.message}`));
  }
}

async function showList() {
  const songs = await getJSON(`${DATA}/songs.json`);
  const node = document.getElementById('tpl-list').content.cloneNode(true);
  const ul = node.querySelector('.songs');
  for (const s of songs) {
    const ids = new Set([...(s.answered || []), ...Object.keys(store.load(s.id).decisions).filter((k) => /^b\d+$/.test(k))]);
    const done = ids.size;
    const badge = s.disputes ? `검수 ${Math.min(done, s.disputes)}/${s.disputes}` : '코드표 없음';
    ul.append(el('li', {},
      el('a', { href: `#/song/${s.id}` },
        el('strong', {}, s.title),
        el('span', { class: 'artist' }, s.artist),
        el('span', { class: 'badge' + (s.disputes && done >= s.disputes ? ' done' : '') }, badge))));
  }
  view.replaceChildren(node);
}

function groupBars(review) {
  const bars = [];
  review.beats.forEach(([t, bar, pos, chord, roman, st], i) => {
    let b = bars[bars.length - 1];
    if (!b || b.n !== bar) { b = { n: bar, start: t, beats: [] }; bars.push(b); }
    b.beats.push({ i, t, pos, chord, roman, st });
  });
  bars.forEach((b, k) => { b.end = k + 1 < bars.length ? bars[k + 1].start : review.duration; });
  return bars;
}

function collapse(beats) {
  const out = [];
  for (const b of beats) if (!out.length || out[out.length - 1].chord !== b.chord) out.push({ chord: b.chord, roman: b.roman });
  return out;
}

async function showSong(id) {
  const review = await getJSON(`${DATA}/${id}/review.json`);
  const state = store.load(id);
  // 서버에 저장된 답(answers.json)을 기본으로, 이 브라우저에서 새로 고른 답이 있으면 그것을 쓴다
  const saved = review.answers || {};
  state.decisions = { ...saved, ...state.decisions };
  const node = document.getElementById('tpl-song').content.cloneNode(true);
  const $ = (s) => node.querySelector(s);
  $('.title').textContent = review.title;
  const tr = review.sheetTranspose ? ` · 코드표 +${review.sheetTranspose}반음(카포 ${review.sheetTranspose})` : '';
  $('.meta').textContent = `${review.artist} · ${review.key} · ${Math.round(review.bpm)} BPM${tr}`;

  const audio = new Audio(`${DATA}/${id}/audio.m4a`);
  audio.preload = 'metadata';
  audio.preservesPitch = true;
  const bars = groupBars(review);
  const disputeByBeat = new Map();
  for (const d of review.disputes) {
    const first = Number(d.id.slice(1));
    for (let i = first; i < first + d.beats; i++) disputeByBeat.set(i, d);
  }

  // ── 재생
  const playBtn = $('.play'), seek = $('.seek'), time = $('.time'), rate = $('.rate'), loopNote = $('.loop-note');
  seek.max = review.duration;
  let loop = null;          // { start, end, btn }
  playBtn.addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
  audio.addEventListener('play', () => { playBtn.textContent = '❚❚'; playBtn.setAttribute('aria-label', '일시 정지'); });
  audio.addEventListener('pause', () => { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '재생'); });
  seek.addEventListener('input', () => { audio.currentTime = Number(seek.value); });
  rate.addEventListener('change', () => { audio.playbackRate = Number(rate.value); });
  audio.volume = prefs.songVol;

  // ── 가상 피아노
  const panel = $('.piano-panel'), pianoBtn = $('.piano-toggle');
  const tonic = parseChord(review.key.split(' ')[0])?.pc ?? 0;
  const piano = createPiano({ tonic });
  piano.setLabels(prefs.labels);
  $('.piano-host').append(piano.el);
  const labelsBtn = $('.pp-labels'), rangeEl = $('.pp-range'), nowEl = $('.pp-now'), nowChk = $('.pp-nowchk');
  const LABEL_TEXT = { degree: '도수', name: '음이름', none: '표시 없음' };
  labelsBtn.textContent = LABEL_TEXT[prefs.labels];
  labelsBtn.addEventListener('click', () => {
    prefs.labels = { degree: 'name', name: 'none', none: 'degree' }[prefs.labels];
    piano.setLabels(prefs.labels); labelsBtn.textContent = LABEL_TEXT[prefs.labels]; savePrefs();
  });
  const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  piano.el.addEventListener('range', (e) => {
    const { base, span } = e.detail;
    rangeEl.textContent = `${NAMES[base % 12]}${Math.floor(base / 12) - 1}–${NAMES[(base + span) % 12]}${Math.floor((base + span) / 12) - 1}`;
  });
  $('.pp-down').addEventListener('click', () => piano.shift(-1));
  $('.pp-up').addEventListener('click', () => piano.shift(1));
  const volP = $('.pp-vol-piano'), volS = $('.pp-vol-song');
  volP.value = prefs.pianoVol; volS.value = prefs.songVol;
  volP.addEventListener('input', () => { prefs.pianoVol = Number(volP.value); setPianoVolume(prefs.pianoVol); savePrefs(); });
  volS.addEventListener('input', () => { prefs.songVol = Number(volS.value); audio.volume = prefs.songVol; savePrefs(); });
  nowChk.checked = prefs.nowChord;
  nowChk.addEventListener('change', () => { prefs.nowChord = nowChk.checked; savePrefs(); lastNow = null; });
  function openPiano(open) {
    panel.hidden = !open;
    document.body.classList.toggle('piano-open', open);
    pianoBtn.setAttribute('aria-pressed', String(open));
    if (open) { loadPiano(); lastNow = null; }
  }
  pianoBtn.addEventListener('click', () => openPiano(panel.hidden));
  $('.pp-close').addEventListener('click', () => openPiano(false));
  const hear = (label) => { const midis = playChord(label); if (midis.length) piano.mark(midis, 'hl', 1800); return midis.length > 0; };

  // 지금 박자의 코드(검수한 답·직접 고친 마디 반영)
  const times = review.beats.map((b) => b[0]);
  function beatAt(t) {
    let lo = 0, hi = times.length - 1, k = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    return k;
  }
  function chordAtBeat(i) {
    const [, bar, , chord, roman] = review.beats[i];
    const fix = state.decisions[`bar${bar}`];
    if (fix?.label) return { label: fix.label, roman: '' };
    const d = disputeByBeat.get(i), dec = d && state.decisions[d.id];
    if (dec?.label) return { label: dec.label, roman: dec.roman || '' };
    return { label: chord, roman };
  }
  let lastNow = null;
  function updateNow(t) {
    const i = beatAt(t);
    const c = i >= 0 && prefs.nowChord ? chordAtBeat(i) : null;
    const key = c ? c.label + c.roman : '';
    if (key === lastNow) return;
    lastNow = key;
    const p = c && parseChord(c.label);
    if (p) {
      piano.markPcs(p.tones.map((iv) => (p.pc + iv) % 12), p.bass);
      nowEl.textContent = `지금 ${c.label}${c.roman ? ' · ' + c.roman : ''}`;
    } else {
      piano.markPcs([], null);
      nowEl.textContent = prefs.nowChord ? '지금 -' : '';
    }
  }

  function setLoop(l) {
    if (loop?.btn) loop.btn.textContent = '▶ 구간 듣기';
    loop = l;
    if (l) {
      if (l.btn) l.btn.textContent = '■ 그만';
      loopNote.hidden = false;
      loopNote.textContent = `구간 반복 ${fmt(l.start)}–${fmt(l.end)} (앞 한 마디부터)`;
      audio.currentTime = l.start;
      audio.play();
    } else {
      loopNote.hidden = true;
    }
  }

  const barEls = [];
  let curBar = -1, raf = 0;
  function tick() {
    const t = audio.currentTime;
    if (loop && !audio.paused && t >= loop.end) audio.currentTime = loop.start;
    if (document.activeElement !== seek) seek.value = t;
    time.textContent = fmt(t);
    if (!panel.hidden) updateNow(t);
    let k = curBar;
    if (k < 0 || t < bars[k].start || t >= bars[k].end) k = bars.findIndex((b) => t >= b.start && t < b.end);
    if (k !== curBar) {
      barEls[curBar]?.classList.remove('now');
      barEls[k]?.classList.add('now');
      if (k >= 0 && !audio.paused) barEls[k].scrollIntoView({ block: 'nearest', inline: 'nearest' });
      curBar = k;
    }
    raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);
  cleanup = () => { cancelAnimationFrame(raf); audio.pause(); audio.src = ''; piano.destroy(); document.body.classList.remove('piano-open'); };

  const barStart = (n) => bars.find((b) => b.n === n)?.start ?? 0;

  // ── 마디 격자
  const grid = $('.bars');
  const detail = $('.bar-detail');
  function barClass(b) {
    const ds = new Set(b.beats.map((x) => disputeByBeat.get(x.i)).filter(Boolean));
    const fixed = state.decisions[`bar${b.n}`];
    if (ds.size) return [...ds].every((d) => state.decisions[d.id]) ? 'decided' : 'dispute';
    if (fixed) return 'decided';
    return b.beats.every((x) => x.st === 'auto') ? 'auto' : b.beats.some((x) => x.st === 'gap') ? 'gap' : 'ok';
  }
  function barLabel(b) {
    const fixed = state.decisions[`bar${b.n}`];
    if (fixed) return [{ chord: fixed.label, roman: '' }];
    return collapse(b.beats.map((x) => {
      const d = disputeByBeat.get(x.i);
      const dec = d && state.decisions[d.id];
      return dec && dec.label ? { chord: dec.label, roman: dec.roman || '' } : { chord: x.chord, roman: x.roman };
    }));
  }
  function renderBars() {
    grid.replaceChildren(...bars.map((b, k) => {
      const e = el('button', { type: 'button', class: `bar ${barClass(b)}`, 'data-bar': b.n, onclick: () => openBar(b) },
        el('span', { class: 'n' }, b.n),
        el('span', { class: 'ch' }, barLabel(b).map((c) => el('span', {}, c.chord, c.roman ? el('small', {}, c.roman) : null))));
      barEls[k] = e;
      return e;
    }));
    if (curBar >= 0) barEls[curBar]?.classList.add('now');
  }

  function openBar(b) {
    audio.currentTime = b.start;
    const fixed = state.decisions[`bar${b.n}`];
    const input = el('input', { type: 'text', placeholder: '예: Db/F', value: fixed?.label || '', 'aria-label': '이 마디 코드' });
    detail.hidden = false;
    detail.replaceChildren(
      el('strong', {}, `${b.n}마디 · ${fmt(b.start)}`),
      el('div', { class: 'row' },
        el('button', { type: 'button', onclick: () => setLoop({ start: b.start, end: b.end }) }, '▶ 이 마디 반복'),
        el('button', { type: 'button', onclick: () => { setLoop(null); audio.pause(); } }, '■')),
      el('div', { class: 'row' }, input,
        el('button', { type: 'button', onclick: () => hear(input.value) }, '🎹'),
        el('button', {
          type: 'button', onclick: () => {
            const v = input.value.trim();
            if (v && !parseChord(v)) { input.setCustomValidity('코드 이름을 읽지 못했어요'); input.reportValidity(); return; }
            if (v) state.decisions[`bar${b.n}`] = { choice: 'manual', label: v, at: Date.now() };
            else delete state.decisions[`bar${b.n}`];
            store.save(id, state);
            renderBars();
            lastNow = null;
          },
        }, '고치기 저장')),
      el('p', { class: 'hint' }, '분석이 틀린 마디를 직접 고칩니다. 비우고 저장하면 되돌립니다.'));
    input.addEventListener('input', () => input.setCustomValidity(''));
  }

  // ── 검수 목록
  const list = $('.disputes');
  const head = $('.disputes-head');
  function renderHead() {
    const done = review.disputes.filter((d) => state.decisions[d.id]).length;
    const nSaved = review.disputes.filter((d) => saved[d.id]).length;
    head.textContent = review.disputes.length
      ? `검수 ${done}/${review.disputes.length}${nSaved ? ` (서버에 저장된 답 ${nSaved}개)` : ''}`
      : '코드표가 없어 검수할 구간이 없습니다. 틀린 마디는 눌러서 직접 고칠 수 있어요.';
  }
  function decide(d, dec) {
    state.decisions[d.id] = { ...dec, at: Date.now() };
    store.save(id, state);
    renderDispute(d);
    renderBars();
    renderHead();
    lastNow = null;
  }
  const cards = new Map();
  function renderDispute(d) {
    const dec = state.decisions[d.id];
    const ctxStart = barStart(d.bar - 1) || Math.max(0, d.start - 3);
    const loopBtn = el('button', { type: 'button', class: 'loop' }, '▶ 구간 듣기');
    loopBtn.addEventListener('click', () => {
      if (loop?.btn === loopBtn) { setLoop(null); audio.pause(); } else setLoop({ start: ctxStart, end: d.end + 0.25, btn: loopBtn });
    });
    const srcName = { sheet: '코드표', analysis: '분석', hold: '앞 코드 유지(코드표)' };
    const isSaved = saved[d.id] && JSON.stringify(saved[d.id]) === JSON.stringify(dec);
    const other = el('input', { type: 'text', placeholder: '다른 코드', value: dec?.choice === 'other' ? dec.label : '', 'aria-label': '다른 코드' });
    other.addEventListener('input', () => other.setCustomValidity(''));
    const card = el('li', { class: 'dispute' + (dec ? ' has-dec' : ''), id: `d-${d.id}` },
      el('div', { class: 'd-head' },
        el('strong', {}, d.bar === d.lastBar ? `${d.bar}마디` : `${d.bar}–${d.lastBar}마디`),
        el('span', {}, ` · ${fmt(d.start)} · ${d.beats}박${d.section ? ' · ' + d.section : ''}`),
        isSaved ? el('span', { class: 'saved' }, '저장됨') : null,
        loopBtn),
      el('div', { class: 'opts' }, d.options.map((o) => el('div', { class: 'opt' + (dec?.choice === o.src ? ' chosen' : '') },
        el('button', { type: 'button', class: 'pick', onclick: () => decide(d, { choice: o.src, label: o.label, roman: o.roman }) },
          el('b', {}, o.label), el('small', {}, `${o.roman} · ${srcName[o.src]}`)),
        el('button', { type: 'button', class: 'hear', 'aria-label': `${o.label} 피아노로 듣기`, onclick: () => hear(o.label) }, '🎹')))),
      el('div', { class: 'row' }, other,
        el('button', { type: 'button', onclick: () => hear(other.value) }, '🎹'),
        el('button', {
          type: 'button', onclick: () => {
            const v = other.value.trim();
            if (!parseChord(v)) { other.setCustomValidity('코드 이름을 읽지 못했어요'); other.reportValidity(); return; }
            decide(d, { choice: 'other', label: v });
          },
        }, '이걸로'),
        el('button', { type: 'button', class: 'unknown' + (dec?.choice === 'unknown' ? ' chosen' : ''), onclick: () => decide(d, { choice: 'unknown', label: null }) }, '모르겠음')));
    const old = cards.get(d.id);
    if (old) old.replaceWith(card); else list.append(card);
    cards.set(d.id, card);
  }

  // ── 내보내기
  $('.copy').addEventListener('click', async () => {
    const out = JSON.stringify({ id, title: review.title, exportedAt: new Date().toISOString(), decisions: state.decisions }, null, 1);
    const ta = view.querySelector('.export-text');
    ta.value = out;
    ta.hidden = false;
    try { await navigator.clipboard.writeText(out); view.querySelector('.copy').textContent = '복사됨'; } catch { ta.select(); }
  });

  view.replaceChildren(node);
  renderBars();
  renderHead();
  review.disputes.forEach(renderDispute);
}

window.addEventListener('hashchange', route);
route();
