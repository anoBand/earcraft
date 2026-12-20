// 가상 피아노 건반: 누르는 동안 소리, 여러 손가락 동시, 컴퓨터 키보드(a w s e d f t g y h u j k o l p ;), 구성음 표시.
import { noteOn, loadPiano } from './sound.js';

const LO = 36, HI = 84;                      // C2 – C6
const BLACK = new Set([1, 3, 6, 8, 10]);
const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const DEGREES = ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'];
const KEYMAP = 'awsedftgyhujkolp;';          // 기준 C부터 반음씩

export function createPiano({ tonic: tonic0 = 0, onNote } = {}) {
  let tonic = tonic0;
  const root = document.createElement('div');
  root.className = 'piano';
  const keys = new Map();
  let labelMode = 'degree';
  let base = 48;                              // 화면에 보이는 첫 C (C3)
  let span = 24;

  for (let m = LO; m <= HI; m++) {
    const k = document.createElement('div');
    const pc = m % 12;
    k.className = 'key ' + (BLACK.has(pc) ? 'black' : 'white');
    k.dataset.midi = m;
    k.setAttribute('role', 'button');
    k.setAttribute('aria-label', NAMES[pc] + (Math.floor(m / 12) - 1));
    k.append(Object.assign(document.createElement('span'), { className: 'lab' }));
    keys.set(m, k);
    root.append(k);
  }

  function relabel() {
    for (const [m, k] of keys) {
      const pc = m % 12, deg = (pc - tonic + 12) % 12;
      k.classList.toggle('scale', [0, 2, 4, 5, 7, 9, 11].includes(deg));
      k.classList.toggle('tonic', deg === 0);
      const lab = labelMode === 'degree' ? DEGREES[deg] : NAMES[pc] + (pc === 0 ? Math.floor(m / 12) - 1 : '');
      k.firstChild.textContent = labelMode === 'none' ? '' : lab;
    }
  }

  function layout() {
    const w = root.clientWidth || 360;
    span = w < 520 ? 24 : w < 900 ? 36 : 48;  // 2·3·4 옥타브
    base = Math.max(LO, Math.min(base, HI - span));
    const whites = [];
    for (let m = base; m <= base + span; m++) if (!BLACK.has(m % 12)) whites.push(m);
    const ww = 100 / whites.length;
    for (const [m, k] of keys) {
      const visible = m >= base && m <= base + span;
      k.hidden = !visible;
      if (!visible) continue;
      if (BLACK.has(m % 12)) {
        const left = whites.indexOf(m - 1);
        k.style.left = `${(left + 1) * ww - ww * 0.3}%`;
        k.style.width = `${ww * 0.6}%`;
      } else {
        k.style.left = `${whites.indexOf(m) * ww}%`;
        k.style.width = `${ww}%`;
      }
    }
    root.dispatchEvent(new CustomEvent('range', { detail: { base, span } }));
  }

  const held = new Map();                    // pointerId 또는 'k:a' → { midi, off }
  function press(id, midi) {
    if (held.has(id)) release(id);
    const off = noteOn(midi);
    held.set(id, { midi, off });
    keys.get(midi)?.classList.add('down');
    onNote?.(midi);
  }
  function release(id) {
    const h = held.get(id);
    if (!h) return;
    h.off();
    held.delete(id);
    if (![...held.values()].some((x) => x.midi === h.midi)) keys.get(h.midi)?.classList.remove('down');
  }

  root.addEventListener('pointerdown', (e) => {
    const k = e.target.closest('.key');
    if (!k) return;
    e.preventDefault();
    loadPiano();
    k.releasePointerCapture?.(e.pointerId);   // 손가락을 미끄러뜨리면 옆 건반으로
    press(e.pointerId, Number(k.dataset.midi));
  });
  root.addEventListener('pointerover', (e) => {
    if (!held.has(e.pointerId)) return;
    const k = e.target.closest('.key');
    if (k && Number(k.dataset.midi) !== held.get(e.pointerId).midi) press(e.pointerId, Number(k.dataset.midi));
  });
  for (const ev of ['pointerup', 'pointercancel']) root.addEventListener(ev, (e) => release(e.pointerId));
  root.addEventListener('pointerleave', (e) => release(e.pointerId));
  root.addEventListener('contextmenu', (e) => e.preventDefault());

  function onKey(e) {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    const i = KEYMAP.indexOf(e.key.toLowerCase());
    if (i < 0 || root.hidden || !root.isConnected || root.closest('[hidden]')) return;
    if (e.type === 'keydown') { loadPiano(); press('k:' + e.key.toLowerCase(), base + 12 + i); } else release('k:' + e.key.toLowerCase());
  }
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  const ro = new ResizeObserver(layout);
  ro.observe(root);

  relabel();
  return {
    el: root,
    shift(oct) { base += 12 * oct; layout(); },
    setLabels(mode) { labelMode = mode; relabel(); },
    /** 전조: 도수 표시 기준(으뜸음)을 바꾼다 */
    setTonic(t) { if (t !== tonic) { tonic = t; relabel(); } },
    get labels() { return labelMode; },
    /** midis: 정확한 음(코드를 쳤을 때), cls: 'hl' */
    mark(midis, cls = 'hl', ms = 0) {
      for (const k of keys.values()) k.classList.remove(cls);
      for (const m of midis) keys.get(m)?.classList.add(cls);
      if (ms) setTimeout(() => midis.forEach((m) => keys.get(m)?.classList.remove(cls)), ms);
    },
    /** 지금 코드의 구성음(음 이름 기준, 모든 옥타브) */
    markPcs(pcs, bassPc, cls = 'cur') {
      for (const [m, k] of keys) {
        k.classList.toggle(cls, pcs.includes(m % 12));
        k.classList.toggle(cls + '-bass', bassPc === m % 12);
      }
    },
    destroy() {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      ro.disconnect();
      for (const id of [...held.keys()]) release(id);
    },
  };
}
