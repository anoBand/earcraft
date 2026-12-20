// 피아노 소리: FluidR3 샘플(세 반음마다 하나, C3–C6)을 재생 속도로 옮겨 낸다. 샘플을 받기 전에는 간단한 합성음.
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const FILES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SAMPLE_NOTES = [48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 81, 84];

function pcOf(name) {
  const m = /^([A-G])([#b]?)$/.exec(name);
  return m ? (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? 11 : 0)) % 12 : null;
}

export function parseChord(label) {
  const m = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec((label || '').trim());
  if (!m) return null;
  const pc = pcOf(m[1]);
  const ext = m[2];
  if (!/^(?:maj|min|m|M|dim|aug|sus|add|omit|no|°|ø|△|\+|-|\d|\(|\)|#|b|,)*$/.test(ext)) return null;
  let q = 'maj';
  if (/^(maj|M|△)/.test(ext)) q = 'maj';
  else if (/^(min|m|-)/.test(ext)) q = /b5/.test(ext) ? 'dim' : 'min';
  else if (/^(dim|°|ø)/.test(ext)) q = 'dim';
  else if (/^(aug|\+)/.test(ext)) q = 'aug';
  else if (/^sus2/.test(ext)) q = 'sus2';
  else if (/^sus/.test(ext)) q = 'sus4';
  else if (ext === '5') q = '5';
  const tones = [...{ maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], 5: [0, 7] }[q]];
  if (/7/.test(ext)) tones.push(/(maj|M|△)7/.test(ext) ? 11 : /(dim|°)7/.test(ext) ? 9 : 10);
  if (/9/.test(ext) && !/[b#]9/.test(ext)) tones.push(2);
  const bass = m[3] ? pcOf(m[3]) : pc;
  if (bass == null) return null;
  return { pc, q, tones, bass };
}

/** 코드 → 실제로 칠 MIDI 음들 (베이스 E2–D#3, 나머지 C4–B4). */
export function chordMidis(label) {
  const c = parseChord(label);
  if (!c) return [];
  let bass = 36 + c.bass;
  if (bass < 40) bass += 12;
  const upper = [...new Set(c.tones.map((iv) => 60 + ((c.pc + iv) % 12)))].sort((a, b) => a - b);
  return [bass, ...upper];
}

let ctx = null, master = null, buffers = null, loading = null;

// 창이 안 보이면(다른 탭·앱, 화면 꺼짐) 피아노 소리도 멈춘다. 다음에 건반을 누르면 다시 켜짐
document.addEventListener('visibilitychange', () => { if (document.hidden && ctx && ctx.state === 'running') ctx.suspend(); });
let volume = 0.8;

function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** 샘플 미리 받기 (사용자 동작 뒤에 부르면 좋다). */
export function loadPiano() {
  audio();
  if (!loading) {
    loading = Promise.all(SAMPLE_NOTES.map(async (m) => {
      const r = await fetch(`src/samples/piano/${FILES[m % 12]}${Math.floor(m / 12) - 1}.mp3`);
      if (!r.ok) throw new Error(`piano sample ${m}: ${r.status}`);
      const ab = await r.arrayBuffer();
      return [m, await new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej))];
    })).then((pairs) => { buffers = new Map(pairs); }).catch((e) => { console.warn(e); loading = null; });
  }
  return loading;
}

export const pianoReady = () => !!buffers;

export function setPianoVolume(v) {
  volume = v;
  if (master) master.gain.value = v;
}

/** 한 음 켜기. 돌려준 함수를 부르면 끈다(건반에서 손을 뗄 때). */
export function noteOn(midi, vel = 0.7) {
  const ac = audio();
  if (!buffers) loadPiano();
  const t0 = ac.currentTime + 0.005;
  const g = ac.createGain();
  g.connect(master);
  let stop;
  if (buffers) {
    const base = SAMPLE_NOTES.reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a));
    const src = ac.createBufferSource();
    src.buffer = buffers.get(base);
    src.playbackRate.value = 2 ** ((midi - base) / 12);
    g.gain.setValueAtTime(vel, t0);
    src.connect(g);
    src.start(t0);
    stop = (t) => src.stop(t);
  } else {
    const f = 440 * 2 ** ((midi - 69) / 12);
    const oscs = [['triangle', 1, 1], ['sine', 2, 0.3]].map(([type, mul, amp]) => {
      const o = ac.createOscillator(), a = ac.createGain();
      o.type = type; o.frequency.value = f * mul; a.gain.value = amp;
      o.connect(a).connect(g); o.start(t0);
      return o;
    });
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vel * 0.5, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(vel * 0.15, t0 + 1.2);
    stop = (t) => oscs.forEach((o) => o.stop(t));
  }
  let off = false;
  return () => {
    if (off) return;
    off = true;
    const t = ac.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(Math.max(g.gain.value, 0.0002), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    stop(t + 0.4);
  };
}

/** 코드를 한 번 친다. 친 MIDI 음 목록을 돌려준다(건반 표시용). */
export function playChord(label, { dur = 1.8 } = {}) {
  const midis = chordMidis(label);
  if (!midis.length) return [];
  loadPiano();
  midis.forEach((m, i) => {
    const off = noteOn(m, i === 0 ? 0.8 : 0.55);
    setTimeout(off, dur * 1000);
  });
  return midis;
}

/** 한 음을 dur초 친다(도수 듣기 등). */
export function playNote(midi, { dur = 1.4, vel = 0.7 } = {}) {
  loadPiano();
  const off = noteOn(midi, vel);
  setTimeout(off, dur * 1000);
}

// ── 드론: 으뜸음(낮은 옥타브 + 한 옥타브 위)과 5도를 계속 울린다. 부드러운 첼로/오르간 느낌
let drone = null;
export function startDrone(pc, { volume = 0.5 } = {}) {
  stopDrone(0.05);
  const ac = audio();
  const out = ac.createGain();
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 900;
  lp.Q.value = 0.4;
  out.gain.setValueAtTime(0, ac.currentTime);
  out.gain.linearRampToValueAtTime(0.16 * volume, ac.currentTime + 1.2);
  out.connect(lp).connect(master);
  let root = 36 + pc;
  if (root < 40) root += 12;                       // E2–D#3
  const f = (m) => 440 * 2 ** ((m - 69) / 12);
  const oscs = [];
  const add = (midi, type, amp, detune = 0) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = f(midi); o.detune.value = detune; g.gain.value = amp;
    o.connect(g).connect(out); o.start(); oscs.push(o);
  };
  add(root, 'sawtooth', 0.35, -4); add(root, 'sawtooth', 0.35, 4);   // 근음(두 개를 살짝 어긋나게: 따뜻하게)
  add(root + 12, 'triangle', 0.5);                                   // 한 옥타브 위
  add(root + 19, 'triangle', 0.3);                                   // 5도
  drone = { out, oscs, pc, volume };
  return true;
}
export function stopDrone(fade = 0.6) {
  if (!drone) return;
  const { out, oscs } = drone;
  const t = ctx.currentTime;
  out.gain.cancelScheduledValues(t);
  out.gain.setValueAtTime(out.gain.value, t);
  out.gain.linearRampToValueAtTime(0, t + fade);
  oscs.forEach((o) => o.stop(t + fade + 0.05));
  drone = null;
}
export const droneOn = () => !!drone;
export function setDroneVolume(v) {
  if (drone) { drone.volume = v; drone.out.gain.setTargetAtTime(0.16 * v, ctx.currentTime, 0.1); }
}
/** 화면으로 돌아왔을 때 드론을 다시 울리기(숨겨지면 오디오가 멈춰 있음) */
export function resumeAudio() { if (ctx && ctx.state === 'suspended') ctx.resume(); }
