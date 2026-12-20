// 화면 아래 가상 피아노 서랍 (검수·퀴즈 화면 공용)
import { playChord, parseChord, setPianoVolume, loadPiano } from './sound.js';
import { createPiano } from './piano.js';
import { prefs, savePrefs, keyInfo, NAMES } from './common.js';

const LABEL_TEXT = { degree: '도수', name: '음이름', none: '표시 없음' };

/**
 * slot: 서랍을 넣을 곳, toggle: 여닫는 버튼.
 * chordAt(t) → { label, roman } | null 을 주면 "지금 코드"를 건반에 표시한다(퀴즈에서는 주지 않음).
 */
export function mountPianoDrawer(slot, toggle, { review, audio, chordAt = null }) {
  const node = document.getElementById('tpl-piano').content.cloneNode(true);
  const $ = (s) => node.querySelector(s);
  const panel = $('.piano-panel');
  const piano = createPiano({ tonic: keyInfo(review.key).tonic });
  piano.setLabels(prefs.labels);
  $('.piano-host').append(piano.el);

  const labelsBtn = $('.pp-labels'), rangeEl = $('.pp-range'), nowEl = $('.pp-now'), nowChk = $('.pp-nowchk');
  labelsBtn.textContent = LABEL_TEXT[prefs.labels];
  labelsBtn.addEventListener('click', () => {
    prefs.labels = { degree: 'name', name: 'none', none: 'degree' }[prefs.labels];
    piano.setLabels(prefs.labels);
    labelsBtn.textContent = LABEL_TEXT[prefs.labels];
    savePrefs();
  });
  piano.el.addEventListener('range', (e) => {
    const { base, span } = e.detail;
    rangeEl.textContent = `${NAMES[base % 12]}${Math.floor(base / 12) - 1}–${NAMES[(base + span) % 12]}${Math.floor((base + span) / 12) - 1}`;
  });
  $('.pp-down').addEventListener('click', () => piano.shift(-1));
  $('.pp-up').addEventListener('click', () => piano.shift(1));
  const volP = $('.pp-vol-piano'), volS = $('.pp-vol-song');
  volP.value = prefs.pianoVol;
  volS.value = prefs.songVol;
  audio.volume = prefs.songVol;
  volP.addEventListener('input', () => { prefs.pianoVol = Number(volP.value); setPianoVolume(prefs.pianoVol); savePrefs(); });
  volS.addEventListener('input', () => { prefs.songVol = Number(volS.value); audio.volume = prefs.songVol; savePrefs(); });

  let lastNow = null;
  if (chordAt) {
    nowChk.checked = prefs.nowChord;
    nowChk.addEventListener('change', () => { prefs.nowChord = nowChk.checked; savePrefs(); lastNow = null; });
  } else {
    $('.pp-chk').remove();
    nowEl.remove();
    $('.pp-hint-now').remove();
  }

  function open(on) {
    panel.hidden = !on;
    document.body.classList.toggle('piano-open', on);
    toggle.setAttribute('aria-pressed', String(on));
    if (on) { loadPiano(); lastNow = null; }
  }
  toggle.addEventListener('click', () => open(panel.hidden));
  $('.pp-close').addEventListener('click', () => open(false));
  slot.append(node);

  return {
    piano,
    /** 코드를 치고 건반에 친 음을 잠깐 표시 */
    hear(label) {
      const midis = playChord(label);
      if (midis.length) piano.mark(midis, 'hl', 1800);
      return midis.length > 0;
    },
    /** 재생 위치가 바뀔 때마다 부른다 */
    update(t) {
      if (!chordAt || panel.hidden) return;
      const c = prefs.nowChord ? chordAt(t) : null;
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
    },
    refresh() { lastNow = null; },
    /** 키가 바뀌면 건반 도수 표시도 그 키로 */
    setKey(key) { if (key) piano.setTonic(keyInfo(key).tonic); },
    destroy() { piano.destroy(); document.body.classList.remove('piano-open'); },
  };
}
