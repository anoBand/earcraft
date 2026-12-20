// 검수 화면: 분석과 코드표가 다른 구간을 들어 보고 정답을 고른다.
import { parseChord } from './sound.js';
import { DATA, el, fmt, getJSON, store, loadDecisions, buildTimeline, trackDock, api, apiAvailable, waitJob, parseBarInput, pauseWhenHidden, normChord, chordText } from './common.js';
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
  const tr = review.sheetTranspose ? ` · 카포 ${review.sheetTranspose}` : '';
  const keyText = (review.keys || []).length > 1 ? review.keys.map((k) => k.key).join(' → ') : review.key;
  $('.meta').textContent = `${review.artist} · ${keyText} · ${Math.round(review.bpm)} BPM${tr}`;

  // ── 탭: 마디 / 검수 (검수할 곳이 남아 있으면 검수부터)
  const tabs = [...node.querySelectorAll('.tab')], panes = [...node.querySelectorAll('.pane')];
  function showTab(name) {
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
    panes.forEach((p) => { p.hidden = p.dataset.pane !== name; });
  }
  tabs.forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  const pending = review.disputes.filter((d) => !state.decisions[d.id]).length;
  const checks = review.checks || [];
  const hasConfirm = checks.length >= 3;
  node.querySelector('.tab[data-tab=confirm]').hidden = !hasConfirm;
  const checksPending = checks.filter((c) => !state.decisions[c.id]).length;
  showTab(review.disputes.length && pending ? 'disputes' : hasConfirm && checksPending && !review.disputes.length ? 'confirm' : 'bars');
  $('.to-quiz').href = `#/quiz/${id}`;

  const audio = new Audio(`${DATA}/${id}/audio.m4a`);
  audio.preload = 'metadata';
  audio.preservesPitch = true;
  const unhide = pauseWhenHidden(audio);
  const bars = groupBars(review);
  let tl = buildTimeline(review, state.decisions);
  const { disputeByBeat } = tl;

  let strip = null;
  // ── 재생
  const playBtn = $('.play'), seek = $('.seek'), time = $('.time'), rate = $('.rate'), loopNote = $('.loop-note');
  seek.max = review.duration;
  $('.dur').textContent = fmt(review.duration);
  let loop = null;          // { start, end, btn }
  playBtn.addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
  audio.addEventListener('play', () => { playBtn.textContent = '❚❚'; playBtn.setAttribute('aria-label', '일시 정지'); });
  audio.addEventListener('pause', () => { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '재생'); });
  seek.addEventListener('input', () => { audio.currentTime = Number(seek.value); strip?.follow(); syncTo(Number(seek.value)); });
  rate.addEventListener('change', () => { audio.playbackRate = Number(rate.value); });

  // ── 가상 피아노 (지금 코드 = 검수한 답 반영)
  const drawer = mountPianoDrawer($('.piano-slot'), $('.piano-toggle'), {
    review, audio,
    chordAt: (t) => { const i = tl.beatAt(t); return i >= 0 ? tl.beats[i] : null; },
  });
  // ── 코드 띠 (누르면 그 박으로)
  // 밀어서 이동: 미는 동안은 멈추고, 놓으면 원래 재생 중이었으면 이어서 재생
  let wasPlaying = false;
  strip = createStrip({
    onSeek: (t) => { audio.currentTime = t; syncTo(t); },
    onScrub: (t, phase) => {
      if (phase === 'start') { wasPlaying = !audio.paused; if (loop) setLoop(null); audio.pause(); }
      audio.currentTime = t;
      if (phase === 'end') { syncTo(t); if (wasPlaying) audio.play(); }
    },
  });
  $('.strip-slot').append(strip.el);
  strip.setBeats(tl.beats);
  // 답이 바뀌면 타임라인을 다시 만들고 모든 탭(마디·검수·확인), 띠, 개수를 함께 다시 그린다
  const changed = () => { tl = buildTimeline(review, state.decisions); drawer.refresh(); strip.setBeats(tl.beats); nowKey = ''; renderAll(); };

  const loopBarBtn = $('.loop-bar');
  function setLoop(l) {
    if (loop?.btn) loop.btn.textContent = '▶ 구간 듣기';
    loopBarBtn.setAttribute('aria-pressed', 'false');
    loop = l;
    if (l) {
      if (l.btn) l.btn.textContent = '■ 그만';
      if (l.bar) loopBarBtn.setAttribute('aria-pressed', 'true');
      loopNote.hidden = false;
      loopNote.textContent = l.bar ? `${l.bar}마디 반복 ${fmt(l.start)}–${fmt(l.end)}` : `구간 반복 ${fmt(l.start)}–${fmt(l.end)} (앞 한 마디부터)`;
      audio.currentTime = l.start;
      audio.play();
    } else {
      loopNote.hidden = true;
    }
  }

  // ── 아래 재생 바: 마디 단위 이동, 지금 마디 반복
  const barIndexAt = (t) => { t += 0.03; const k = bars.findIndex((b) => t >= b.start && t < b.end); return k < 0 ? (t < bars[0].start ? 0 : bars.length - 1) : k; };
  function goBar(k) { k = Math.max(0, Math.min(bars.length - 1, k)); if (loop) setLoop(null); audio.currentTime = bars[k].start; strip.follow(); syncTo(bars[k].start); }
  $('.prev-bar').addEventListener('click', () => {
    const t = audio.currentTime, k = barIndexAt(t);
    goBar(t - bars[k].start > 0.6 ? k : k - 1);     // 마디 시작 근처면 앞 마디로
  });
  $('.next-bar').addEventListener('click', () => goBar(barIndexAt(audio.currentTime) + 1));
  loopBarBtn.addEventListener('click', () => {
    if (loop) { setLoop(null); return; }
    const b = bars[barIndexAt(audio.currentTime)];
    setLoop({ start: b.start, end: b.end, bar: b.n });
  });
  const untrack = trackDock($('.transport'));

  // ── 지금 / 다음 코드 (크게)
  const nbLabel = $('.nb-label'), nbRoman = $('.nb-roman'), nxLabel = $('.nx-label'), nxWhen = $('.nx-when');
  let nowKey = '';
  function updateNowNext(t) {
    const i = tl.beatAt(t);
    const segs = tl.segments;
    const k = i < 0 ? -1 : segs.findIndex((g) => i >= g.i0 && i <= g.i1);
    const nowSeg = segs[k];
    const nextSeg = segs.slice(k + 1).find((g) => g.label !== 'N') ?? null;   // '코드 없음'(N)은 건너뜀
    const left = nextSeg ? Math.max(1, Math.ceil(nextSeg.i0 - strip.beatPos(t))) : 0;
    const key = `${k}|${left}`;
    if (key === nowKey) return;
    nowKey = key;
    nbLabel.textContent = nowSeg ? chordText(nowSeg.label) : '-';
    nbRoman.textContent = nowSeg?.roman || '';
    nxLabel.textContent = nextSeg ? `다음 ${nextSeg.label}` : '';
    nxWhen.textContent = nextSeg ? `${nextSeg.roman ? nextSeg.roman + ' · ' : ''}${left}박 뒤` : '';
  }

  const barEls = [];
  let curBar = -1, raf = 0, stopAt = 0;
  function tick() {
    const t = audio.currentTime;
    if (loop && !audio.paused && t >= loop.end) audio.currentTime = loop.start;
    if (stopAt && !audio.paused && t >= stopAt) { audio.pause(); stopAt = 0; }
    if (document.activeElement !== seek) seek.value = t;
    time.textContent = fmt(t);
    drawer.update(t);
    drawer.setKey(tl.beats[Math.max(0, tl.beatAt(t))]?.key);
    strip.update(t, !audio.paused);
    updateNowNext(t);
    let k = curBar;
    const te = t + 0.03;
    if (k < 0 || te < bars[k].start || te >= bars[k].end) k = bars.findIndex((b) => te >= b.start && te < b.end);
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
  // 마디 색은 타임라인(우선순위: 마디 고치기 > 검수 답 > 확인 답 > 분석) 상태 하나로 정한다
  function barClass(b) {
    const sts = b.beats.map((x) => tl.beats[x.i].status);
    if (sts.includes('unsure')) return 'dispute';
    if (sts.some((x) => x === 'decided' || x === 'fixed' || x === 'confirmed')) return sts.some((x) => x === 'auto' || x === 'gap') ? 'decided part' : 'decided';
    return sts.every((x) => x === 'ok') ? 'ok' : 'auto';
  }
  // 검수·확인 항목이 마디 고치기로 이미 정해졌는지(그 박이 모두 고친 마디 안)
  const coveredByFix = (i0, n) => { for (let i = i0; i < i0 + n; i++) if (tl.beats[i].status !== 'fixed') return false; return true; };
  const disputeDone = (d) => !!state.decisions[d.id] || coveredByFix(Number(d.id.slice(1)), d.beats);
  const checkDone = (c) => !!state.decisions[c.id] || coveredByFix(c.i0, c.n);
  function barLabel(b) {
    return collapse(b.beats.map((x) => ({ chord: tl.beats[x.i].label, roman: tl.beats[x.i].roman })));
  }
  function renderBars() {
    grid.replaceChildren(...bars.map((b, k) => {
      const e = el('button', { type: 'button', class: `bar ${barClass(b)}`, 'data-bar': b.n, onclick: () => openBar(b) },
        el('span', { class: 'n' }, b.n, b.beats.some((x) => tl.beats[x.i].keyStart) ? el('em', { class: 'kc' }, ` → ${tl.beats[b.beats.find((x) => tl.beats[x.i].keyStart).i].key}`) : null),
        el('span', { class: 'ch' }, barLabel(b).map((c) => el('span', {}, chordText(c.chord), c.roman ? el('small', {}, c.roman) : null))));
      barEls[k] = e;
      return e;
    }));
    if (curBar >= 0) barEls[curBar]?.classList.add('now');
  }

  function openBar(b) {
    audio.currentTime = b.start;
    strip.follow();
    syncTo(b.start);
    const fixed = state.decisions[`bar${b.n}`];
    const input = el('input', { type: 'text', placeholder: '예: E 또는 C#m F#m E E', value: fixed?.text || fixed?.label || '', 'aria-label': '이 마디 코드' });
    detail.hidden = false;
    detail.replaceChildren(
      el('strong', {}, `${b.n}마디 · ${fmt(b.start)}`),
      el('div', { class: 'row' },
        el('button', { type: 'button', onclick: () => setLoop({ start: b.start, end: b.end }) }, '▶ 이 마디 반복'),
        el('button', { type: 'button', onclick: () => { setLoop(null); audio.pause(); } }, '■')),
      el('div', { class: 'row' }, input,
        el('button', { type: 'button', onclick: () => drawer.hear(input.value.trim().split(/\s+/)[0]) }, '🎹'),
        el('button', {
          type: 'button', onclick: () => {
            const v = input.value.trim();
            const r = parseBarInput(v, b.beats.length);
            if (r.error) { input.setCustomValidity(r.error); input.reportValidity(); return; }
            if (v) {
              const one = r.beats.every((x) => x === r.beats[0]);
              state.decisions[`bar${b.n}`] = one ? { choice: 'manual', label: r.beats[0], at: Date.now() }
                : { choice: 'manual', label: r.beats[0], beats: r.beats, text: v, at: Date.now() };
            }
            else delete state.decisions[`bar${b.n}`];
            store.save(id, state);
            scheduleSave();
            changed();
            renderBars();
          },
        }, '고치기 저장')),
      el('p', { class: 'hint' }, `분석이 틀린 마디를 직접 고칩니다(이 마디 ${b.beats.length}박). 코드 하나면 마디 전체, 박마다 적으려면 "C#m F#m E E", 앞 박과 같으면 ".", 코드가 없으면 "N", 두 개면 반 마디씩. 비우고 저장하면 되돌립니다.`));
    input.addEventListener('input', () => input.setCustomValidity(''));
  }

  // ── 검수 목록
  const list = $('.disputes');
  const head = $('.disputes-head');
  function renderHead() {
    const done = review.disputes.filter(disputeDone).length;
    const nSaved = review.disputes.filter((d) => saved[d.id]).length;
    view.querySelector('.tab-count').textContent = review.disputes.length ? `${done}/${review.disputes.length}` : '';
    head.textContent = review.disputes.length
      ? `검수 ${done}/${review.disputes.length}${nSaved ? ` (서버에 저장된 답 ${nSaved}개)` : ''}`
      : '코드표가 없어요. [확인] 탭에서 귀로 확인하거나, 위에서 코드표를 붙이세요. 틀린 마디는 [마디] 탭에서 직접 고칠 수도 있어요.';
  }
  // ── 서버 저장: 답을 고르면 잠깐 뒤 서버에 저장(실패하면 브라우저에만 남고 다음에 다시 시도)
  let apiReady = false, saveTimer = 0, saveState = '';
  const saveEl = () => view.querySelector('.save-state');
  function showSave() {
    const e = saveEl();
    if (!e) return;
    e.textContent = !apiReady ? '' : saveState === 'saving' ? '서버에 저장 중…' : saveState === 'saved' ? '✓ 서버에 저장됨'
      : saveState.startsWith('error') ? `저장 실패(이 브라우저에는 남아 있어요): ${saveState.slice(6)}` : '고른 답은 바로 서버에 저장됩니다.';
    e.classList.toggle('err', saveState.startsWith('error'));
  }
  function scheduleSave() {
    if (!apiReady) return;
    clearTimeout(saveTimer);
    saveState = 'saving';
    showSave();
    saveTimer = setTimeout(async () => {
      try {
        const r = await api('PUT', `songs/${id}/answers`, { decisions: state.decisions });
        for (const k of Object.keys(saved)) delete saved[k];
        Object.assign(saved, r.answers);
        store.save(id, { decisions: {} });       // 서버가 기준. 브라우저 사본은 비움
        saveState = 'saved';
        review.disputes.forEach(renderDispute);
        renderHead();
      } catch (err) {
        saveState = `error:${err.message}`;
      }
      showSave();
    }, 700);
  }

  function decide(d, dec) {
    state.decisions[d.id] = { ...dec, at: Date.now() };
    store.save(id, state);
    scheduleSave();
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
    const other = el('input', { type: 'text', placeholder: '다른 코드 (없으면 N)', value: dec?.choice === 'other' ? dec.label : '', 'aria-label': '다른 코드' });
    other.addEventListener('input', () => other.setCustomValidity(''));
    const byFix = !dec && coveredByFix(Number(d.id.slice(1)), d.beats);
    const card = el('li', { class: 'dispute' + (dec || byFix ? ' has-dec' : '') + (hereId === d.id ? ' here' : ''), id: `d-${d.id}` },
      el('div', { class: 'd-head' },
        el('strong', {}, d.bar === d.lastBar ? `${d.bar}마디` : `${d.bar}–${d.lastBar}마디`),
        el('span', {}, ` · ${fmt(d.start)} · ${d.beats}박${d.section ? ' · ' + d.section : ''}`),
        isSaved ? el('span', { class: 'saved' }, '저장됨') : null,
        byFix ? el('span', { class: 'saved' }, `마디에서 고침: ${tl.beats[Number(d.id.slice(1))].label}`) : null,
        loopBtn),
      el('div', { class: 'opts' }, d.options.map((o) => el('div', { class: 'opt' + (dec?.choice === o.src ? ' chosen' : '') },
        el('button', { type: 'button', class: 'pick', onclick: () => decide(d, { choice: o.src, label: o.label, roman: o.roman }) },
          el('b', {}, o.label), el('small', {}, `${o.roman} · ${srcName[o.src]}`)),
        el('button', { type: 'button', class: 'hear', 'aria-label': `${o.label} 피아노로 듣기`, onclick: () => drawer.hear(o.label) }, '🎹')))),
      el('div', { class: 'row' }, other,
        el('button', { type: 'button', onclick: () => drawer.hear(other.value) }, '🎹'),
        el('button', {
          type: 'button', onclick: () => {
            const v = normChord(other.value);
            if (!v) { other.setCustomValidity('코드 이름을 읽지 못했어요 (코드가 없으면 N)'); other.reportValidity(); return; }
            decide(d, { choice: 'other', label: v });
          },
        }, '이걸로'),
        el('button', { type: 'button', class: 'unknown' + (dec?.choice === 'unknown' ? ' chosen' : ''), onclick: () => decide(d, { choice: 'unknown', label: null }) }, '모르겠음')));
    const old = cards.get(d.id);
    if (old) old.replaceWith(card); else list.append(card);
    cards.set(d.id, card);
  }

  // ── 빠른 귀 검수: 코드가 바뀔 때마다 들려주고 분석의 추측을 ✓ 하거나 후보에서 고른다
  const barDur = (60 / review.bpm) * (review.beatsPerBar || 4);
  // 어색한 곳(그 구간 키에서 벗어난 코드)을 먼저, 그다음 나머지를 곡 순서대로
  const nextCheck = (from) => {
    const pend = (c) => !checkDone(c);
    const odd = checks.findIndex((c, k) => k > from && c.odd && pend(c));
    if (odd >= 0) return odd;
    const oddAny = checks.findIndex((c) => c.odd && pend(c));
    if (oddAny >= 0) return oddAny;
    const after = checks.findIndex((c, k) => k > from && pend(c));
    return after >= 0 ? after : checks.findIndex(pend);
  };
  let cfIdx = Math.max(0, nextCheck(-1));
  const cf = (q) => node.querySelector(q) || view.querySelector(q);
  function cfCount() {
    const n = checks.filter(checkDone).length;
    cf('.cf-count').textContent = `${n}/${checks.length}`;
    return n;
  }
  function cfPlay() {
    const c = checks[cfIdx];
    if (!c) return;
    const p = tl.segments.find((g) => c.i0 - 1 >= g.i0 && c.i0 - 1 <= g.i1);
    const from = Math.max(0, p ? Math.max(p.start, c.start - barDur) : c.start - barDur);
    if (loop) setLoop(null);
    audio.currentTime = from;
    stopAt = Math.min(c.end, c.start + barDur) + 0.05;
    strip.follow();
    audio.play().catch(() => {});
  }
  function cfRender() {
    const n = cfCount();
    const c = checks[cfIdx];
    if (!c) {
      cf('.cf-meta').textContent = `다 확인했어요 (${n}/${checks.length}). 퀴즈에서 연습해 보세요.`;
      for (const q of ['.cf-prev', '.cf-guess', '.cf-ok', '.cf-alt-hint', '.cf-alts']) cf(q).hidden = true;
      return;
    }
    for (const q of ['.cf-prev', '.cf-guess', '.cf-ok', '.cf-alt-hint', '.cf-alts']) cf(q).hidden = false;
    const dec = state.decisions[c.id];
    const prev = c.i0 > 0 ? tl.beats[c.i0 - 1] : null;
    const byFix = !dec && coveredByFix(c.i0, c.n);
    const oddLeft = checks.filter((x) => x.odd && !checkDone(x)).length;
    cf('.cf-meta').textContent = `${cfIdx + 1}/${checks.length} · ${c.bar}마디 · ${fmt(c.start)} · ${c.n}박${dec ? ' · 확인함' : byFix ? ` · 마디에서 고침(${tl.beats[c.i0].label})` : ''}`;
    cf('.cf-odd').hidden = !c.odd;
    cf('.cf-odd').textContent = `⚠ ${tl.beats[c.i0].key}에서 벗어난 코드라 먼저 확인해요${oddLeft ? ` (어색한 곳 남음 ${oddLeft})` : ''}`;
    cf('.cf-card').classList.toggle('odd', !!c.odd);
    cf('.cf-prev').textContent = prev ? `앞 코드: ${prev.label}${prev.roman ? ' · ' + prev.roman : ''}` : '곡의 첫 코드';
    const mine = dec ? (dec.label ? chordText(dec.label) : '모르겠음') : byFix ? chordText(tl.beats[c.i0].label) : null;
    cf('.cf-guess .hint').textContent = mine ? '내 답:' : '분석:';
    cf('.cf-label').textContent = mine ?? c.label;
    cf('.cf-roman').textContent = mine ? `${dec?.roman || ''} (분석 ${c.label})` : c.roman;
    cf('.cf-guess').classList.toggle('decided', !!mine);
    // 이 구간 안에 마디 고치기가 일부만 걸려 있으면 알려 준다(마디 고치기가 우선)
    const fixedBars = [...new Set(tl.beats.slice(c.i0, c.i0 + c.n).filter((x) => x.status === 'fixed').map((x) => x.bar))];
    if (fixedBars.length && !byFix) {
      cf('.cf-meta').textContent += ` · ${fixedBars.map((n) => `${n}마디`).join(', ')}는 마디에서 고침(${fixedBars.map((n) => chordText(tl.beats.find((x) => x.bar === n).label)).join(', ')})`;
    }
    cf('.cf-ok').classList.toggle('chosen', dec?.choice === 'ok');
    cf('.cf-alts').replaceChildren(...c.alts.map((a) => el('div', { class: 'opt' + (dec?.label === a.label && dec.choice === 'alt' ? ' chosen' : '') },
      el('button', { type: 'button', class: 'pick', onclick: () => cfDecide({ choice: 'alt', label: a.label, roman: a.roman }) },
        el('b', {}, a.label), el('small', {}, a.roman)),
      el('button', { type: 'button', class: 'hear', 'aria-label': `${a.label} 피아노로 듣기`, onclick: () => drawer.hear(a.label) }, '🎹'))));
    cf('.cf-other').value = dec?.choice === 'other' ? dec.label : '';
  }
  function cfDecide(dec) {
    const c = checks[cfIdx];
    state.decisions[c.id] = { ...dec, n: c.n, at: Date.now() };
    store.save(id, state);
    scheduleSave();
    changed();
    renderBars();
    // 다음 확인 안 한 곳으로 (없으면 그다음)
    const next = nextCheck(cfIdx);
    cfIdx = next >= 0 ? next : checks.length;
    cfRender();
    if (checks[cfIdx]) cfPlay(); else audio.pause();
  }
  if (hasConfirm) {
    cf('.cf-ok').addEventListener('click', () => { const c = checks[cfIdx]; cfDecide({ choice: 'ok', label: c.label, roman: c.roman }); });
    cf('.cf-hear-guess').addEventListener('click', () => drawer.hear(checks[cfIdx]?.label));
    cf('.cf-replay').addEventListener('click', cfPlay);
    cf('.cf-back').addEventListener('click', () => { cfIdx = Math.max(0, cfIdx - 1); cfRender(); cfPlay(); });
    cf('.cf-skip').addEventListener('click', () => { cfIdx = Math.min(checks.length, cfIdx + 1); cfRender(); if (checks[cfIdx]) cfPlay(); });
    const other = cf('.cf-other');
    other.addEventListener('input', () => other.setCustomValidity(''));
    cf('.cf-other-hear').addEventListener('click', () => drawer.hear(other.value));
    cf('.cf-other-ok').addEventListener('click', () => {
      const v = normChord(other.value);
      if (!v) { other.setCustomValidity('코드 이름을 읽지 못했어요 (코드가 없으면 N)'); other.reportValidity(); return; }
      cfDecide({ choice: 'other', label: v });
    });
    cf('.cf-unknown').addEventListener('click', () => cfDecide({ choice: 'unknown', label: null }));
    cfRender();
  }

  // ── 모든 탭을 함께 다시 그리기 / 사용자가 옮긴 위치에 탭들을 맞추기
  let hereId = null;
  function renderAll() {
    renderBars();
    renderHead();
    review.disputes.forEach(renderDispute);
    if (hasConfirm) cfRender();
  }
  function syncTo(t) {
    const i = tl.beatAt(t);
    if (hasConfirm) {
      let k = checks.findIndex((c) => i >= c.i0 && i < c.i0 + c.n);
      if (k < 0) k = checks.findIndex((c) => c.start > t);
      if (k >= 0 && k !== cfIdx) { cfIdx = k; cfRender(); }
    }
    const d = review.disputes.find((x) => i >= Number(x.id.slice(1)) && i < Number(x.id.slice(1)) + x.beats);
    const id2 = d?.id ?? null;
    if (id2 !== hereId) {
      cards.get(hereId)?.classList.remove('here');
      hereId = id2;
      cards.get(hereId)?.classList.add('here');
    }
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

  // ── API가 있으면: 서버 저장, 코드표 붙이기
  let alive = true;
  apiAvailable().then(async (ok) => {
    if (!ok || !alive) return;
    apiReady = true;
    view.querySelector('.export .hint').textContent = '고른 답은 바로 서버에 저장됩니다. 이 버튼은 백업용이에요.';
    // 브라우저에만 있던 답(서버 저장 전에 고른 것)이 있으면 올린다
    if (Object.keys(store.load(id).decisions).length) scheduleSave(); else showSave();
    const box = view.querySelector('.sheet-box'), ta = box.querySelector('textarea'), msg = box.querySelector('.sheet-msg');
    box.hidden = false;
    try { ta.value = (await api('GET', `songs/${id}/sheet`)).sheet; } catch { /* 없으면 빈칸 */ }
    if (!review.disputes.length && !ta.value && !hasConfirm) { box.open = true; showTab('disputes'); }
    box.querySelector('.sheet-save').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        await api('PUT', `songs/${id}/sheet`, { sheet: ta.value });
        await waitJob(id, (s) => { msg.textContent = `${s}…`; }, () => alive);
        msg.textContent = '다시 비교했어요. 새로 불러옵니다.';
        if (alive) setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')), 400);
      } catch (err) {
        msg.textContent = `실패: ${err.message}`;
        e.target.disabled = false;
      }
    });
  });
  return () => { alive = false; clearTimeout(saveTimer); cancelAnimationFrame(raf); untrack(); unhide(); audio.pause(); audio.src = ''; drawer.destroy(); };
}
