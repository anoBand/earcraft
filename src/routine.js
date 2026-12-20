// 오늘의 루틴: 폰 하나로 매일 15~20분. ① 드론 + 도수 부르기(5분) ② 퀴즈(10분) ③ 오늘의 프레이즈
import { DATA, NAMES, el, fmt, getJSON, prefs, savePrefs, routine, todayKey, targetsFor, DEGREE_SEMI, phrases } from './common.js';
import { startDrone, stopDrone, droneOn, setDroneVolume, playNote, loadPiano, resumeAudio } from './sound.js';

const DRONE_SEC = 300, QUIZ_SEC = 600;
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

export async function showRoutine(view) {
  const node = document.getElementById('tpl-routine').content.cloneNode(true);
  const $ = (q) => node.querySelector(q) || view.querySelector(q);
  const key = todayKey();
  const now = new Date();
  $('.rt-date').textContent = `${now.getMonth() + 1}월 ${now.getDate()}일 (${WEEK[now.getDay()]})`;

  function renderSteps() {
    const d = routine.day(key);
    const st = [['drone', '① 드론'], ['quiz', '② 퀴즈'], ['phrase', '③ 프레이즈']];
    $('.rt-steps').replaceChildren(...st.map(([k, t]) => el('span', { class: 'rt-step' + (d[k] ? ' done' : '') }, (d[k] ? '✓ ' : '') + t)));
    const n = st.filter(([k]) => d[k]).length;
    $('.rt-streak').textContent = routine.done(d) ? `오늘 끝! 연속 ${routine.streak()}일` : `${n}/3 · 연속 ${routine.streak()}일`;
  }

  // ── ① 드론 + 도수 부르기
  let tonic = Number.isInteger(prefs.droneTonic) ? prefs.droneTonic : 0;
  const targets = targetsFor(key);
  const tonicBox = $('.rt-tonics'), droneBtn = $('.rt-drone'), droneTime = $('.rt-drone-time'), targetBox = $('.rt-targets');
  const noteOf = (deg) => NAMES[(tonic + DEGREE_SEMI[deg]) % 12];
  function renderTonic() {
    tonicBox.replaceChildren(...NAMES.map((n, pc) => el('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(pc === tonic),
      onclick: () => { tonic = pc; prefs.droneTonic = pc; savePrefs(); if (droneOn()) startDrone(tonic, { volume: prefs.droneVol ?? 0.6 }); renderTonic(); },
    }, n)));
    targetBox.replaceChildren(
      el('button', { type: 'button', class: 'rt-deg ref', onclick: () => playNote(60 + tonic) }, el('b', {}, '1'), el('small', {}, NAMES[tonic])),
      ...targets.map((deg) => el('button', { type: 'button', class: 'rt-deg', onclick: () => playNote(60 + tonic + DEGREE_SEMI[deg]) },
        el('b', {}, deg), el('small', {}, noteOf(deg)))));
    $('.rt-target-text').textContent = `오늘의 도수: ${targets.join(' · ')} (으뜸음 ${NAMES[tonic]}에서 ${targets.map(noteOf).join(' · ')})`;
  }
  function renderDrone() {
    const d = routine.day(key);
    const left = Math.max(0, DRONE_SEC - d.droneSec);
    droneTime.textContent = d.drone ? `✓ 5분 끝 (${fmt(d.droneSec)})` : `${fmt(left)} 남음`;
    droneBtn.textContent = droneOn() ? '■ 드론 끄기' : '▶ 드론 켜기';
    droneBtn.classList.toggle('on', droneOn());
    $('.rt-drone-bar').style.width = `${Math.min(100, (100 * d.droneSec) / DRONE_SEC)}%`;
  }
  droneBtn.addEventListener('click', () => {
    if (droneOn()) stopDrone(); else { loadPiano(); startDrone(tonic, { volume: prefs.droneVol ?? 0.6 }); }
    renderDrone();
  });
  const vol = $('.rt-drone-vol');
  vol.value = prefs.droneVol ?? 0.6;
  vol.addEventListener('input', () => { prefs.droneVol = Number(vol.value); savePrefs(); setDroneVolume(prefs.droneVol); });
  $('.rt-drone-done').addEventListener('click', () => { routine.update((d) => ({ ...d, drone: true })); renderDrone(); renderSteps(); });

  // 1초마다: 드론이 켜져 있고 화면을 보고 있을 때만 시간을 센다
  const timer = setInterval(() => {
    if (document.hidden || !droneOn()) return;
    const d = routine.update((x) => {
      const droneSec = x.droneSec + 1;
      return { ...x, droneSec, drone: x.drone || droneSec >= DRONE_SEC };
    }, key);
    renderDrone();
    if (d.droneSec === DRONE_SEC) renderSteps();
  }, 1000);
  const onVis = () => { if (!document.hidden && droneOn()) resumeAudio(); };
  document.addEventListener('visibilitychange', onVis);

  // ── ② 퀴즈 10분
  const songs = await getJSON(`${DATA}/songs.json`).catch(() => []);
  const ready = songs.filter((s) => (s.quizCount ?? 0) >= 8);
  const sel = $('.rt-song'), go = $('.rt-quiz-go');
  sel.replaceChildren(...ready.map((s) => el('option', { value: s.id }, `${s.title} · ${s.artist}`)));
  if (ready.some((s) => s.id === prefs.routineSong)) sel.value = prefs.routineSong;
  const setGo = () => { go.href = `#/quiz/${sel.value}?routine`; prefs.routineSong = sel.value; savePrefs(); };
  sel.addEventListener('change', setGo);
  if (ready.length) setGo(); else { go.hidden = true; sel.hidden = true; $('.rt-quiz-none').hidden = false; }
  const q = routine.day(key);
  $('.rt-quiz-time').textContent = q.quiz ? `✓ 10분 끝 (${fmt(q.quizSec)})` : `오늘 ${fmt(q.quizSec)} / 10:00`;
  $('.rt-quiz-bar').style.width = `${Math.min(100, (100 * q.quizSec) / QUIZ_SEC)}%`;

  // ── ③ 오늘의 프레이즈
  const form = $('.rt-phrase-form'), listEl = $('.rt-phrases'), store = $('.rt-phrase-store');
  $('.rt-song-list').replaceChildren(...songs.map((s) => el('option', { value: s.title })));
  let pl = { list: [], server: false };
  function renderPhrases() {
    $('.rt-phrase-count').textContent = `프레이즈 모음 (${pl.list.length})`;
    store.textContent = pl.server ? '서버에 저장돼요.' : '이 브라우저에만 저장돼요(서버 API가 없는 곳).';
    listEl.replaceChildren(...pl.list.map((p) => el('li', { class: 'rt-phrase' + (p.date === key ? ' today' : '') },
      el('div', { class: 'rp-head' }, el('strong', {}, p.song || '(곡 이름 없음)'), el('span', {}, p.date)),
      el('div', { class: 'rp-notes' }, p.notes),
      p.memo ? el('div', { class: 'rp-memo' }, p.memo) : null,
      el('button', {
        type: 'button', class: 'rp-del', 'aria-label': '지우기',
        onclick: async () => {
          if (!confirm(`"${p.song || ''} ${p.notes}" 프레이즈를 지울까요?`)) return;
          pl.list = pl.list.filter((x) => x.id !== p.id);
          await phrases.save(pl.list, pl.server).catch((e) => alert(`저장하지 못했어요: ${e.message}`));
          renderPhrases();
        },
      }, '🗑'))));
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const notes = form.notes.value.trim();
    const n = notes.split(/[\s,·-]+/).filter(Boolean).length;
    if (n < 2 || n > 4) { form.notes.setCustomValidity('2~4음을 띄어 써 주세요 (예: 3 2 1 또는 E D C)'); form.notes.reportValidity(); return; }
    const song = form.song.value.trim();
    const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: key, song, notes, memo: form.memo.value.trim() || undefined };
    const s = songs.find((x) => x.title === song);
    if (s) item.songId = s.id;
    pl.list = [item, ...pl.list];
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      await phrases.save(pl.list, pl.server);
      routine.update((d) => ({ ...d, phrase: true }));
      form.reset();
      renderSteps();
    } catch (err) {
      pl.list = pl.list.filter((x) => x.id !== item.id);
      alert(`저장하지 못했어요: ${err.message}`);
    }
    btn.disabled = false;
    renderPhrases();
  });
  form.notes.addEventListener('input', () => form.notes.setCustomValidity(''));

  view.replaceChildren(node);
  renderSteps();
  renderTonic();
  renderDrone();
  try { pl = await phrases.load(); } catch { pl = { list: [], server: false }; }
  renderPhrases();

  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVis); stopDrone(); };
}
