// 코드 이름 → 간단한 피아노풍 소리 (WebAudio, 샘플 없음)
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function parseChord(label) {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec((label || '').trim());
  if (!m) return null;
  const pc = (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? 11 : 0)) % 12;
  const ext = m[3];
  let q = 'maj';
  if (/^(maj|M|△)/.test(ext)) q = 'maj';
  else if (/^(min|m|-)/.test(ext)) q = /b5/.test(ext) ? 'dim' : 'min';
  else if (/^(dim|°|ø)/.test(ext)) q = 'dim';
  else if (/^(aug|\+)/.test(ext)) q = 'aug';
  else if (/^sus2/.test(ext)) q = 'sus2';
  else if (/^sus/.test(ext)) q = 'sus4';
  else if (ext === '5') q = '5';
  const iv = { maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], 5: [0, 7] }[q];
  const tones = [...iv];
  if (/7/.test(ext)) tones.push(/^(maj|M|△)7/.test(ext) || /m(aj|M)7/.test(ext) ? 11 : q === 'dim' && /dim7|°7/.test(ext) ? 9 : 10);
  let bass = pc;
  if (m[4]) { const b = /^([A-G])([#b]?)$/.exec(m[4]); bass = (PC[b[1]] + (b[2] === '#' ? 1 : b[2] === 'b' ? 11 : 0)) % 12; }
  return { pc, q, tones, bass };
}

let ctx = null;
function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function note(ac, out, midi, t0, dur, vel) {
  const f = 440 * 2 ** ((midi - 69) / 12);
  const g = ac.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vel, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(vel * 0.35, t0 + 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  g.connect(out);
  for (const [type, mul, amp] of [['triangle', 1, 1], ['sine', 2, 0.35], ['sine', 3, 0.12]]) {
    const o = ac.createOscillator();
    const a = ac.createGain();
    o.type = type;
    o.frequency.value = f * mul;
    a.gain.value = amp;
    o.connect(a).connect(g);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
}

/** 코드를 한 번 친다(베이스 + 가운데 음역 보이싱). */
export function playChord(label, { dur = 1.6, arpeggio = false } = {}) {
  const c = parseChord(label);
  if (!c) return false;
  const ac = audio();
  const out = ac.createGain();
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 2400;
  out.gain.value = 0.22;
  out.connect(lp).connect(ac.destination);
  const t0 = ac.currentTime + 0.02;
  let bass = 36 + c.bass;
  if (bass < 40) bass += 12;
  note(ac, out, bass, t0, dur, 0.8);
  c.tones.forEach((iv, i) => {
    let m = 60 + ((c.pc + iv) % 12);
    if (m < 57) m += 12;
    note(ac, out, m, t0 + (arpeggio ? 0.12 * (i + 1) : 0.01 * i), dur, 0.5);
  });
  return true;
}
