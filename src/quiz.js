// 퀴즈 Lv.3: 곡을 들려주다가 코드가 바뀐 뒤 멈추고 "방금 코드의 도수는?"을 묻는다.
// 정답은 검수로 확인된 박자만 쓴다(코드표와 일치, 검수함, 직접 고침).
import { DATA, el, fmt, getJSON, prefs, savePrefs, loadDecisions, buildTimeline, keyInfo, keyAt, romanOrder, trackDock, pauseWhenHidden, routine } from './common.js';
import { mountPianoDrawer } from './drawer.js';
import { createStrip } from './strip.js';
import { parseChord, playNote } from './sound.js';

const LOG = 'earcraft:quiz:v1';
const loadLog = () => { try { return JSON.parse(localStorage.getItem(LOG)) || []; } catch { return []; } };
const saveLog = (log) => localStorage.setItem(LOG, JSON.stringify(log.slice(-3000)));
const askKey = (id) => `earcraft:quiz-ask:v1:${id}`;

/** 퀴즈에 쓸 수 있는 구간(믿을 수 있고, 반 박 이상) */
export function quizSegments(review, decisions) {
  const tl = buildTimeline(review, decisions);
  const beat = 60 / review.bpm;
  return { tl, segs: tl.segments, usable: tl.segments.filter((s) => s.trusted && s.end - s.start >= beat * 0.5) };
}

export async function showQuiz(id, view, opts = {}) {
  const review = await getJSON(`${DATA}/${id}/review.json`);
  const { decisions } = loadDecisions(id, review);
  const { tl, segs, usable } = quizSegments(review, decisions);
  const node = document.getElementById('tpl-quiz').content.cloneNode(true);
  const $ = (s) => node.querySelector(s);
  $('.title').textContent = review.title;
  $('.meta').textContent = `${review.artist} · ${review.key} · ${Math.round(review.bpm)} BPM`;
  $('.to-review').href = `#/song/${id}`;

  const audio = new Audio(`${DATA}/${id}/audio.m4a`);
  audio.preload = 'auto';
  audio.preservesPitch = true;
  // 창이 안 보이면 멈춤. 듣는 중이었으면 바로 묻기로 넘어가 돌아와서 다시 듣거나 답할 수 있게
  const unhide = pauseWhenHidden(audio, () => { if (phase === 'listening') { phase = 'ask'; render(); } });
  const drawer = mountPianoDrawer($('.piano-slot'), $('.piano-toggle'), { review, audio });   // 지금 코드 표시 없음
  const strip = createStrip();        // 퀴즈에서는 눌러서 이동하지 않음
  $('.strip-slot').append(strip.el);
  strip.setBeats(tl.beats);
  // 지금 문제 구간의 키 (전조가 있으면 바뀜)
  const keyNow = () => (cur() ? keyAt(review, cur().i0) : review.key);
  const tonicChord = () => { const { root, minor } = keyInfo(keyNow()); return root + (minor ? 'm' : ''); };
  const barDur = (60 / review.bpm) * (review.beatsPerBar || 4);

  // 물을 도수 (곡에 나오는 것 전부가 기본, 곡마다 기억)
  const present = [...new Set(usable.map((s) => s.roman))].sort((a, b) => romanOrder(a) - romanOrder(b));
  let ask = new Set(present);
  try { const a = JSON.parse(localStorage.getItem(askKey(id))); if (Array.isArray(a) && a.some((r) => present.includes(r))) ask = new Set(a.filter((r) => present.includes(r))); } catch { /* 기본값 */ }
  const counts = Object.fromEntries(present.map((r) => [r, usable.filter((s) => s.roman === r).length]));

  const askBox = $('.q-ask');
  function renderAsk() {
    askBox.replaceChildren(...present.map((r) => el('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(ask.has(r)),
      onclick: () => {
        if (ask.has(r) && ask.size > 2) ask.delete(r); else ask.add(r);
        localStorage.setItem(askKey(id), JSON.stringify([...ask]));
        renderAsk();
        rebuild();
      },
    }, r, el('small', {}, counts[r]))));
  }

  const prevChk = $('.q-prev'), orderSel = $('.q-order'), rate = $('.rate');
  prevChk.checked = prefs.quizPrev;
  orderSel.value = prefs.quizOrder;
  prevChk.addEventListener('change', () => { prefs.quizPrev = prevChk.checked; savePrefs(); render(); });
  orderSel.addEventListener('change', () => { prefs.quizOrder = orderSel.value; savePrefs(); rebuild(); });
  rate.addEventListener('change', () => { audio.playbackRate = Number(rate.value); });

  // ── 문제 목록과 진행 상태
  let order = [], qi = 0, phase = 'idle', picked = null, playTo = 0, score = { ok: 0, n: 0, streak: 0 };
  function rebuild() {
    const qs = segs.map((s, j) => j).filter((j) => usable.includes(segs[j]) && ask.has(segs[j].roman));
    if (prefs.quizOrder === 'random') {
      for (let k = qs.length - 1; k > 0; k--) { const r = Math.floor(Math.random() * (k + 1)); [qs[k], qs[r]] = [qs[r], qs[k]]; }
    }
    order = qs;
    qi = 0;
    phase = 'idle';
    picked = null;
    audio.pause();
    prepare();
    render();
  }
  const cur = () => segs[order[qi]];
  const prevSeg = () => segs[order[qi] - 1];

  // 문제 구간: 앞 코드(최대 한 마디)부터, 바뀐 코드를 최대 한 마디까지
  function range() {
    const s = cur(), p = prevSeg();
    return { from: Math.max(0, p ? Math.max(p.start, s.start - barDur) : s.start - barDur), to: Math.min(s.end, s.start + barDur) + 0.05 };
  }
  function prepare() { if (cur()) { audio.currentTime = range().from; strip.follow(); } }
  function listen() {
    const s = cur();
    if (!s) return;
    const { from, to } = range();
    playTo = to;
    audio.currentTime = from;
    audio.play().catch((err) => { status.textContent = `재생하지 못했어요: ${err.message}`; });
    if (phase !== 'answered') phase = 'listening';
    render();
  }

  function answer(r) {
    if (phase !== 'ask' && phase !== 'listening') return;
    const s = cur();
    picked = r;
    const ok = r === s.roman;
    score.n++; score.ok += ok; score.streak = ok ? score.streak + 1 : 0;
    const log = loadLog();
    log.push({ song: id, seg: order[qi], truth: s.roman, ans: r, ok, at: Date.now() });
    saveLog(log);
    phase = 'answered';
    audio.pause();
    render();
    renderStats();
  }

  function next() {
    if (qi + 1 >= order.length) { phase = 'done'; audio.pause(); render(); return; }
    qi++;
    picked = null;
    phase = 'idle';
    prepare();
    listen();
  }

  // ── 그리기
  const meta = $('.q-meta'), prevEl = $('.q-prevchord'), status = $('.q-status'), choices = $('.q-choices'), result = $('.q-result');
  const listenBtn = $('.q-listen'), nextBtn = $('.q-next'), hintI = $('.q-hint-i'), hintPrev = $('.q-hint-prev'), scoreEl = $('.q-score');
  hintI.textContent = `🎹 I`;
  hintI.addEventListener('click', () => drawer.hear(tonicChord()));
  hintPrev.addEventListener('click', () => { const p = prevSeg(); if (p) drawer.hear(p.label); });
  listenBtn.addEventListener('click', listen);
  nextBtn.addEventListener('click', next);
  $('.q-restart').addEventListener('click', () => { score = { ok: 0, n: 0, streak: 0 }; rebuild(); });

  // 코드 띠 가리기: 앞 코드는 보여 주고(설정), 맞힐 코드는 '?', 그 뒤는 비움. 답하면 공개
  function maskFor(i) {
    const s = cur();
    if (phase === 'done' || !s) return 'show';
    if (i < s.i0) return prefs.quizPrev ? 'show' : 'hide';
    if (i <= s.i1) return phase === 'answered' ? 'show' : 'ask';
    return 'hide';
  }

  function render() {
    strip.setMask(maskFor);
    const s = cur();
    if (!order.length) {
      meta.textContent = '퀴즈로 낼 수 있는 구간이 없습니다. 검수를 먼저 끝내 주세요.';
      status.textContent = ''; choices.replaceChildren(); result.replaceChildren();
      listenBtn.hidden = nextBtn.hidden = hintPrev.hidden = true; prevEl.textContent = '';
      return;
    }
    if (phase === 'done') {
      meta.textContent = `한 바퀴 끝 · 맞힘 ${score.ok}/${score.n}`;
      status.textContent = '처음부터 다시 하려면 "처음부터"를 누르세요.';
      choices.replaceChildren(); result.replaceChildren(); prevEl.textContent = '';
      listenBtn.hidden = nextBtn.hidden = hintPrev.hidden = true;
      return;
    }
    const p = prevSeg();
    const k = keyNow();
    drawer.setKey(k);
    hintI.title = `으뜸화음 ${tonicChord()}`;
    meta.textContent = `문제 ${qi + 1}/${order.length} · ${s.bar}마디 · ${fmt(s.start)}${(review.keys || []).length > 1 ? ` · ${k}` : ''}`;
    prevEl.textContent = prefs.quizPrev && p ? `앞 코드: ${p.roman}${phase === 'answered' ? ` (${p.label})` : ''}` : '';
    hintPrev.hidden = !(prefs.quizPrev && p);
    if (p) hintPrev.textContent = `🎹 앞`;
    status.textContent = { idle: '▶ 듣기를 누르면 시작합니다.', listening: '듣는 중… (언제든 답할 수 있어요)', ask: '방금 들린 코드는?', answered: '' }[phase];
    listenBtn.hidden = false;
    listenBtn.textContent = phase === 'idle' ? '▶ 듣기' : '↻ 다시 듣기';
    nextBtn.hidden = phase !== 'answered';
    choices.replaceChildren(...[...ask].sort((a, b) => romanOrder(a) - romanOrder(b)).map((r, k) => {
      const cls = phase !== 'answered' ? '' : r === s.roman ? ' right' : r === picked ? ' wrong' : '';
      return el('button', { type: 'button', class: 'choice' + cls, disabled: phase === 'idle' || phase === 'answered', 'data-r': r, onclick: () => answer(r) },
        r, el('small', {}, String(k + 1)));
    }));
    if (phase === 'answered') {
      const ok = picked === s.roman;
      result.replaceChildren(
        el('p', { class: ok ? 'ok' : 'ng' }, ok ? `맞았어요 · ${s.roman} (${s.label})` : `정답 ${s.roman} (${s.label}) · 고른 답 ${picked}`),
        el('div', { class: 'row' },
          el('button', { type: 'button', onclick: () => drawer.hear(s.label) }, `🎹 정답 ${s.label}`),
          ok ? null : el('button', { type: 'button', onclick: () => drawer.hear(guessLabel(picked)) }, `🎹 고른 답 ${guessLabel(picked)}`)),
        ok && opts.routine ? humHint(s.label) : null);
    } else {
      result.replaceChildren();
    }
    scoreEl.textContent = score.n ? `맞힘 ${score.ok}/${score.n} · 연속 ${score.streak}` : '';
  }

  // 루틴: 맞힌 진행에서 베이스(근음)를 흥얼거리기 안내
  function humHint(label) {
    const c = parseChord(label);
    if (!c) return null;
    const bass = NAMES[c.bass];
    return el('p', { class: 'hum' }, `🎵 이 코드의 베이스(근음) ${bass}를 흥얼거려 보세요 `,
      el('button', { type: 'button', onclick: () => playNote(48 + c.bass, { dur: 1.6 }) }, `🎹 ${bass}`));
  }

  // 도수 → 이 곡 키의 코드 이름 (고른 답을 들려줄 때)
  const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  function guessLabel(r) {
    const seg = usable.find((x) => x.roman === r && x.key === keyNow());
    if (seg) return seg.label;
    const m = /^([b#]?)([ivIV]+)(°?)/.exec(r || '');
    if (!m) return '';
    const semi = { i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11 }[m[2].toLowerCase()] + (m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0);
    return NAMES[(keyInfo(keyNow()).tonic + semi + 12) % 12] + (m[3] ? 'dim' : m[2] === m[2].toLowerCase() ? 'm' : '');
  }

  // ── 기록 (이 곡 / 전체)
  const statsBody = $('.q-stats-body');
  function renderStats() {
    const log = loadLog();
    const table = (rows, title) => {
      const by = {};
      for (const e of rows) {
        const b = (by[e.truth] ||= { n: 0, ok: 0, wrong: {} });
        b.n++; b.ok += e.ok;
        if (!e.ok) b.wrong[e.ans] = (b.wrong[e.ans] || 0) + 1;
      }
      const keys = Object.keys(by).sort((a, b) => romanOrder(a) - romanOrder(b));
      if (!keys.length) return el('p', { class: 'hint' }, `${title}: 아직 기록이 없습니다.`);
      return el('div', {},
        el('strong', {}, `${title} (${rows.length}문제)`),
        el('table', { class: 'stats' },
          el('tr', {}, el('th', {}, '정답'), el('th', {}, '맞힘'), el('th', {}, '자주 고른 오답')),
          keys.map((k) => {
            const b = by[k];
            const top = Object.entries(b.wrong).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([a, c]) => `${a}×${c}`).join(', ');
            return el('tr', {}, el('td', {}, k), el('td', {}, `${b.ok}/${b.n} (${Math.round((100 * b.ok) / b.n)}%)`), el('td', {}, top || '-'));
          })));
    };
    statsBody.replaceChildren(table(log.filter((e) => e.song === id), '이 곡'), table(log, '전체'));
  }

  // ── 재생 감시: 정해 둔 지점에서 멈추고 묻기
  let raf = 0;
  function tick() {
    strip.update(audio.currentTime, !audio.paused);
    if (!audio.paused && audio.currentTime >= playTo && (phase === 'listening' || phase === 'answered')) {
      audio.pause();
      if (phase === 'listening') { phase = 'ask'; render(); }
    }
    raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);

  // ── 컴퓨터 키: 1~9 답, Enter 다음/듣기, r 다시 듣기
  function onKey(e) {
    if (e.repeat || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    if (e.key === 'Enter' && /^(BUTTON|SUMMARY|A)$/.test(document.activeElement?.tagName)) return;   // 그 버튼이 Enter를 받음
    const n = Number(e.key);
    if (n >= 1 && n <= 9) {
      const b = choices.querySelectorAll('.choice')[n - 1];
      if (b && !b.disabled) { e.preventDefault(); b.click(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (phase === 'answered') next(); else listen();
    } else if (e.key === 'r') listen();
  }
  window.addEventListener('keydown', onKey);

  // ── 오늘의 루틴에서 왔으면 10분 타이머
  let rtTimer = 0;
  if (opts.routine) {
    const bar = $('.q-routine'), tEl = $('.qr-time'), labelEl = $('.qr-label');   // 화면에 붙기 전에 잡아 둔다
    bar.hidden = false;
    const show = (d) => {
      const left = Math.max(0, 600 - d.quizSec);
      tEl.textContent = d.quiz ? '✓ 10분 끝' : fmt(left);
      bar.classList.toggle('done', !!d.quiz);
      labelEl.textContent = d.quiz ? '오늘의 퀴즈 끝! 더 해도 돼요' : '오늘의 루틴 · 퀴즈 10분';
    };
    show(routine.day());
    rtTimer = setInterval(() => {
      if (document.hidden) return;
      show(routine.update((d) => { const quizSec = Math.min(600, d.quizSec + 1); return { ...d, quizSec, quiz: d.quiz || quizSec >= 600 }; }));
    }, 1000);
  }

  view.replaceChildren(node);
  const untrack = trackDock(view.querySelector('.q-dock'));
  renderAsk();
  rebuild();
  renderStats();
  return () => { clearInterval(rtTimer); cancelAnimationFrame(raf); untrack(); unhide(); window.removeEventListener('keydown', onKey); audio.pause(); audio.src = ''; drawer.destroy(); };
}
