// 코드 띠 (Chordify처럼): 박자 칸이 가로로 흐르고, 재생선은 왼쪽 30% 자리에 고정.
// 코드 이름은 바뀌는 칸에만, 마디 첫 박에는 굵은 선과 마디 번호. 칸을 누르면 그 박으로 이동(onSeek가 있을 때).
// mask(i) → 'show' | 'ask' | 'hide' 로 칸을 가릴 수 있다(퀴즈).
const W = 46;          // 박 한 칸 너비(px)
const ANCHOR = 0.3;    // 재생선 위치(띠 너비 비율)

export function createStrip({ onSeek = null } = {}) {
  const root = document.createElement('div');
  root.className = 'strip' + (onSeek ? ' seekable' : '');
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
      if (b.pos === 1) c.append(Object.assign(document.createElement('span'), { className: 'bn', textContent: b.bar }));
      if (start && m === 'show' && b.label !== 'N') {
        c.append(Object.assign(document.createElement('b'), { textContent: b.label }));
        if (b.roman) c.append(Object.assign(document.createElement('small'), { textContent: b.roman }));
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
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    if (k < 0) return (t - times[0]) / ((times[1] ?? times[0] + 0.5) - times[0]);
    const next = times[k + 1] ?? times[k] + (times[k] - (times[k - 1] ?? times[k] - 0.5));
    return k + Math.min(1, (t - times[k]) / (next - times[k]));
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

  // 끌어서 둘러보기, 짧게 누르면 그 박으로 이동
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, off: offset, moved: false, id: e.pointerId };
    root.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 6) drag.moved = true;
    if (drag.moved) { follow = false; offset = drag.off + dx; track.style.transform = `translateX(${offset}px)`; }
  });
  root.addEventListener('pointerup', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const moved = drag.moved;
    drag = null;
    if (moved || !onSeek) return;
    const x = e.clientX - root.getBoundingClientRect().left - offset;
    const i = Math.max(0, Math.min(beats.length - 1, Math.floor(x / W)));
    follow = true;
    onSeek(beats[i].t);
  });
  root.addEventListener('pointercancel', () => { drag = null; });
  root.addEventListener('wheel', (e) => {
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    e.preventDefault();
    follow = false;
    offset -= d;
    track.style.transform = `translateX(${offset}px)`;
  }, { passive: false });
  new ResizeObserver(() => place(lastT, true)).observe(root);

  return {
    el: root,
    /** beats: [{ t, bar, pos, label, roman, status }] */
    setBeats(b) { beats = b; times = b.map((x) => x.t); render(); },
    setMask(fn) { mask = fn || (() => 'show'); render(); },
    refresh: render,
    /** 매 프레임: 재생 위치. playing이면 따라가기를 다시 켠다 */
    update(t, playing) { if (playing) follow = true; place(t); },
    follow() { follow = true; place(lastT); },
  };
}
