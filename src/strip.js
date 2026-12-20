// 코드 띠 (Chordify처럼): 박자 칸이 가로로 흐르고, 재생선은 왼쪽 30% 자리에 고정.
// 코드 이름은 바뀌는 칸에만, 마디 첫 박에는 굵은 선과 마디 번호. 칸을 누르면 그 박으로 이동(onSeek가 있을 때).
// 가로로 밀면 곡 위치가 옮겨진다(onScrub(t, 'start'|'move'|'end')가 있을 때).
// mask(i) → 'show' | 'ask' | 'hide' 로 칸을 가릴 수 있다(퀴즈).
const W = 46;          // 박 한 칸 너비(px)
const ANCHOR = 0.3;    // 재생선 위치(띠 너비 비율)
const EPS = 0.03;      // 마디 시작으로 이동하면 브라우저가 몇 ms 앞을 돌려줄 때가 있어 허용

export function createStrip({ onSeek = null, onScrub = null } = {}) {
  const root = document.createElement('div');
  root.className = 'strip' + (onSeek ? ' seekable' : '') + (onScrub ? ' scrub' : '');
  const track = document.createElement('div');
  track.className = 'strip-track';
  const head = document.createElement('div');
  head.className = 'strip-head';
  root.append(track, head);

  let beats = [], times = [], cells = [], mask = () => 'show';
  let cur = -1, follow = true, offset = 0, lastT = 0;

  function render() {
    cells = beats.map((b, i) => {
      const prev = beats[i - 1];
      const m = mask(i);
      const start = !prev || prev.label !== b.label || mask(i - 1) !== m;
      const c = document.createElement('div');
      c.className = `beat st-${b.status} m-${m}` + (b.pos === 1 ? ' bar-start' : '') + (start ? ' chord-start' : '');
      c.dataset.i = i;
      c.style.width = `${W}px`;          // 이름이 길어도 칸 너비는 그대로(재생선 계산과 맞춤)
      if (b.pos === 1) c.append(Object.assign(document.createElement('span'), { className: 'bn', textContent: b.bar }));
      if (b.keyStart) c.append(Object.assign(document.createElement('span'), { className: 'kc', textContent: `→ ${b.key.replace(' major', '').replace(' minor', 'm')}` }));
      if (start && m === 'show' && b.label !== 'N') {
        c.append(Object.assign(document.createElement('b'), { textContent: b.label }));
        if (b.roman) c.append(Object.assign(document.createElement('small'), { textContent: b.roman }));
      } else if (start && m === 'show' && b.label === 'N' && b.status !== 'auto') {
        c.append(Object.assign(document.createElement('b'), { className: 'nc', textContent: 'N.C.' }));   // 코드 없음으로 정한 곳
      } else if (start && m === 'ask') {
        c.append(Object.assign(document.createElement('b'), { textContent: '?' }));
      }
      return c;
    });
    track.replaceChildren(...cells);
    track.style.width = `${beats.length * W}px`;
    cur = -1;
    place(lastT, true);
  }

  function beatPos(t) {
    // 박 번호(소수): 박 사이를 시간에 비례해 채운다
    if (!times.length) return 0;
    let lo = 0, hi = times.length - 1, k = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t + EPS) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    if (k < 0) return (t - times[0]) / ((times[1] ?? times[0] + 0.5) - times[0]);
    const next = times[k + 1] ?? times[k] + (times[k] - (times[k - 1] ?? times[k] - 0.5));
    return k + Math.max(0, Math.min(1, (t - times[k]) / (next - times[k])));
  }

  function place(t, force = false) {
    lastT = t;
    const f = beatPos(t);
    const i = Math.max(-1, Math.min(beats.length - 1, Math.floor(f)));
    if (i !== cur || force) {
      cells[cur]?.classList.remove('cur');
      cells[i]?.classList.add('cur');
      cur = i;
    }
    if (follow) offset = root.clientWidth * ANCHOR - f * W;
    track.style.transform = `translateX(${offset}px)`;
  }

  // ── 손가락으로 밀기
  // onScrub이 있으면 밀어서 곡 위치를 옮긴다(재생선 아래 박이 새 위치, 튕기면 관성으로 더 감).
  // 없으면 둘러보기만. 짧게 누르면(onSeek) 그 박으로 이동.
  const anchorX = () => root.clientWidth * ANCHOR;
  const clampOff = (o) => Math.min(anchorX(), Math.max(anchorX() - (beats.length - 0.01) * W, o));
  function timeAtOffset(o) {
    const f = Math.max(0, Math.min(beats.length - 0.001, (anchorX() - o) / W));
    const i = Math.floor(f);
    const next = times[i + 1] ?? times[i] + (times[i] - (times[i - 1] ?? times[i] - 0.5));
    return times[i] + (f - i) * (next - times[i]);
  }
  function setOffset(o) { offset = clampOff(o); track.style.transform = `translateX(${offset}px)`; }
  let drag = null, scrubbing = false, lastMove = 0, inertia = 0, wheelTimer = 0;
  function scrubStart() { if (onScrub && !scrubbing) { scrubbing = true; onScrub(timeAtOffset(offset), 'start'); } }
  function scrubMove(force) {
    const now = performance.now();
    if (onScrub && scrubbing && (force || now - lastMove > 60)) { lastMove = now; onScrub(timeAtOffset(offset), 'move'); }
  }
  function scrubEnd() {
    if (onScrub && scrubbing) { scrubbing = false; onScrub(timeAtOffset(offset), 'end'); follow = true; }
  }

  root.addEventListener('pointerdown', (e) => {
    if (inertia) { cancelAnimationFrame(inertia); inertia = 0; }
    drag = { x: e.clientX, off: offset, moved: false, id: e.pointerId, samples: [[e.clientX, e.timeStamp]] };
    root.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 6) { drag.moved = true; follow = false; scrubStart(); root.classList.add('dragging'); }
    if (!drag.moved) return;
    setOffset(drag.off + dx);
    drag.samples.push([e.clientX, e.timeStamp]);
    if (drag.samples.length > 6) drag.samples.shift();
    scrubMove();
  });
  root.addEventListener('pointerup', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag;
    drag = null;
    root.classList.remove('dragging');
    if (!d.moved) {
      if (scrubbing) scrubEnd();           // 관성 중에 눌러 멈춤
      if (!onSeek) return;
      const x = e.clientX - root.getBoundingClientRect().left - offset;
      const i = Math.max(0, Math.min(beats.length - 1, Math.floor(x / W)));
      follow = true;
      onSeek(beats[i].t);
      return;
    }
    // 튕기기: 마지막 80ms 속도로 관성
    const recent = d.samples.filter(([, t]) => e.timeStamp - t < 80);
    const [x0, t0] = recent[0] || d.samples[0];
    let v = recent.length > 1 && e.timeStamp > t0 ? (e.clientX - x0) / (e.timeStamp - t0) : 0;   // px/ms
    if (Math.abs(v) < 0.25) { scrubMove(true); scrubEnd(); return; }
    let prev = performance.now();
    const step = (now) => {
      const dt = now - prev;
      prev = now;
      const before = offset;
      setOffset(offset + v * dt);
      v *= Math.pow(0.94, dt / 16);
      scrubMove();
      if (Math.abs(v) < 0.02 || offset === before) { inertia = 0; scrubMove(true); scrubEnd(); return; }
      inertia = requestAnimationFrame(step);
    };
    inertia = requestAnimationFrame(step);
  });
  root.addEventListener('pointercancel', () => { drag = null; root.classList.remove('dragging'); scrubEnd(); });
  root.addEventListener('wheel', (e) => {
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    e.preventDefault();
    follow = false;
    scrubStart();
    setOffset(offset - d);
    scrubMove();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { scrubMove(true); scrubEnd(); }, 250);
  }, { passive: false });
  new ResizeObserver(() => place(lastT, true)).observe(root);

  return {
    el: root,
    /** beats: [{ t, bar, pos, label, roman, status }] */
    setBeats(b) { beats = b; times = b.map((x) => x.t); render(); },
    setMask(fn) { mask = fn || (() => 'show'); render(); },
    refresh: render,
    /** 매 프레임: 재생 위치. playing이면 따라가기를 다시 켠다 */
    update(t, playing) { if (playing && !scrubbing && !drag) follow = true; place(t); },
    /** 박 번호(소수)와 시각 변환: 다음 코드까지 남은 박 계산 등에 쓴다 */
    beatPos: (t) => beatPos(t),
    follow() { follow = true; place(lastT); },
  };
}
