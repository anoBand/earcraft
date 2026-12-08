// 검수 화면: 분석과 코드표가 다른 구간을 들어 보고 정답을 고른다.
import { parseChord } from './sound.js';
import { DATA, el, fmt, getJSON, store, loadDecisions, buildTimeline } from './common.js';
import { mountPianoDrawer } from './drawer.js';
import { createStrip } from './strip.js';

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

function collapse(items) {
  const out = [];
  for (const b of items) if (!out.length || out[out.length - 1].chord !== b.chord) out.push(b);
  return out;
}

export async function showReview(id, view) {
  const review = await getJSON(`${DATA}/${id}/review.json`);
  const saved = review.answers || {};
  const state = loadDecisions(id, review);
  const node = document.getElementById('tpl-song').content.cloneNode(true);
  const $ = (s) => node.querySelector(s);
  $('.title').textContent = review.title;
  const tr = review.sheetTranspose ? ` · 코드표 +${review.sheetTranspose}반음(카포 ${review.sheetTranspose})` : '';
  $('.meta').textContent = `${review.artist} · ${review.key} · ${Math.round(review.bpm)} BPM${tr}`;
  $('.to-quiz').href = `#/quiz/${id}`;

  const audio = new Audio(`${DATA}/${id}/audio.m4a`);
  audio.preload = 'metadata';
  audio.preservesPitch = true;
  const bars = groupBars(review);
  let tl = buildTimeline(review, state.decisions);
  const { disputeByBeat } = tl;

  let strip = null;
  // ── 재생
  const playBtn = $('.play'), seek = $('.seek'), time = $('.time'), rate = $('.rate'), loopNote = $('.loop-note');
  seek.max = review.duration;
  let loop = null;          // { start, end, btn }
  playBtn.addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
  audio.addEventListener('play', () => { playBtn.textContent = '❚❚'; playBtn.setAttribute('aria-label', '일시 정지'); });
  audio.addEventListener('pause', () => { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '재생'); });
  seek.addEventListener('input', () => { audio.currentTime = Number(seek.value); strip?.follow(); });
  rate.addEventListener('change', () => { audio.playbackRate = Number(rate.value); });

  // ── 가상 피아노 (지금 코드 = 검수한 답 반영)
  const drawer = mountPianoDrawer($('.piano-slot'), $('.piano-toggle'), {
    review, audio,
    chordAt: (t) => { const i = tl.beatAt(t); return i >= 0 ? tl.beats[i] : null; },
  });
  // ── 코드 띠 (누르면 그 박으로)
  strip = createStrip({ onSeek: (t) => { audio.currentTime = t; } });
  $('.strip-slot').append(strip.el);
  strip.setBeats(tl.beats);
  const changed = () => { tl = buildTimeline(review, state.decisions); drawer.refresh(); strip.setBeats(tl.beats); };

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
    drawer.update(t);
    strip.update(t, !audio.paused);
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
    return collapse(b.beats.map((x) => ({ chord: tl.beats[x.i].label, roman: tl.beats[x.i].roman })));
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
    strip.follow();
    const fixed = state.decisions[`bar${b.n}`];
    const input = el('input', { type: 'text', placeholder: '예: Db/F', value: fixed?.label || '', 'aria-label': '이 마디 코드' });
    detail.hidden = false;
    detail.replaceChildren(
      el('strong', {}, `${b.n}마디 · ${fmt(b.start)}`),
      el('div', { class: 'row' },
        el('button', { type: 'button', onclick: () => setLoop({ start: b.start, end: b.end }) }, '▶ 이 마디 반복'),
        el('button', { type: 'button', onclick: () => { setLoop(null); audio.pause(); } }, '■')),
      el('div', { class: 'row' }, input,
        el('button', { type: 'button', onclick: () => drawer.hear(input.value) }, '🎹'),
        el('button', {
          type: 'button', onclick: () => {
            const v = input.value.trim();
            if (v && !parseChord(v)) { input.setCustomValidity('코드 이름을 읽지 못했어요'); input.reportValidity(); return; }
            if (v) state.decisions[`bar${b.n}`] = { choice: 'manual', label: v, at: Date.now() };
            else delete state.decisions[`bar${b.n}`];
            store.save(id, state);
            changed();
            renderBars();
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
    changed();
    renderDispute(d);
    renderBars();
    renderHead();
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
        el('button', { type: 'button', class: 'hear', 'aria-label': `${o.label} 피아노로 듣기`, onclick: () => drawer.hear(o.label) }, '🎹')))),
      el('div', { class: 'row' }, other,
        el('button', { type: 'button', onclick: () => drawer.hear(other.value) }, '🎹'),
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
  return () => { cancelAnimationFrame(raf); audio.pause(); audio.src = ''; drawer.destroy(); };
}
