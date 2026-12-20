// earcraft: 곡 목록과 화면 전환. #/song/<id> 검수, #/quiz/<id> 퀴즈.
import { DATA, el, getJSON, store, api, apiAvailable, routine } from './common.js';
import { showReview } from './review.js';
import { showQuiz } from './quiz.js';
import { showRoutine } from './routine.js';

const view = document.getElementById('view');
let cleanup = () => {};

async function route() {
  cleanup();
  cleanup = () => {};
  const m = /^#\/(song|quiz)\/([A-Za-z0-9_-]{11})(\?routine)?$/.exec(location.hash);
  const isRoutine = location.hash === '#/routine';
  document.body.classList.toggle('in-song', !!m || isRoutine);       // 곡·루틴 화면은 위 공통 머리글 대신 얇은 앱 바
  try {
    if (isRoutine) cleanup = (await showRoutine(view)) || (() => {});
    else if (m) cleanup = (await (m[1] === 'song' ? showReview : showQuiz)(m[2], view, { routine: !!m[3] })) || (() => {});
    else cleanup = (await showList()) || (() => {});
    window.scrollTo(0, 0);
  } catch (err) {
    view.replaceChildren(el('p', { class: 'error' }, `불러오지 못했습니다: ${err.message}`));
  }
}

function songItem(s) {
  const local = Object.entries(store.load(s.id).decisions).filter(([k, v]) => /^b\d+$/.test(k) && v).map(([k]) => k);
  const done = new Set([...(s.answered || []), ...local]).size;
  const localChecks = Object.keys(store.load(s.id).decisions).filter((k) => /^s\d+$/.test(k)).length;
  const confirmed = Math.max(s.confirmed || 0, localChecks);
  // 퀴즈: 믿을 수 있는 코드 구간이 8개 이상이면 (서버가 센 값, 없으면 예전 규칙)
  const reviewed = (s.quizCount ?? 0) >= 8 || (s.disputes > 0 && done >= s.disputes);
  const parts = [];
  if (s.disputes) parts.push(`검수 ${Math.min(done, s.disputes)}/${s.disputes}`);
  if (s.checks > (s.disputes ? 2 : 0)) parts.push(`확인 ${Math.min(confirmed, s.checks)}/${s.checks}`);
  const badge = parts.join(' · ') || '코드표 없음';
  const complete = (!s.disputes || done >= s.disputes) && (!s.checks || confirmed >= s.checks);
  return el('li', {},
    el('a', { href: `#/song/${s.id}`, class: 'song-link' },
      el('strong', {}, s.title),
      el('span', { class: 'artist' }, s.artist),
      el('span', { class: 'badge' + (complete ? ' done' : '') }, badge)),
    reviewed
      ? el('a', { href: `#/quiz/${s.id}`, class: 'quiz-link' }, '퀴즈 ▶')
      : el('span', { class: 'quiz-link off', title: '검수를 끝내면 퀴즈를 할 수 있어요' }, '퀴즈'));
}

const JOB_TEXT = { queued: '대기 중', running: '처리 중', done: '끝', error: '실패' };

async function showList() {
  const node = document.getElementById('tpl-list').content.cloneNode(true);
  const $ = (q) => node.querySelector(q);
  const ul = $('.songs'), jobsUl = $('.jobs');
  const renderSongs = async () => ul.replaceChildren(...(await getJSON(`${DATA}/songs.json`)).map(songItem));
  await renderSongs();
  const d = routine.day();
  const n = ['drone', 'quiz', 'phrase'].filter((k) => d[k]).length;
  node.querySelector('.rc-sub').textContent = routine.done(d) ? `오늘 끝! 연속 ${routine.streak()}일` : `드론 · 퀴즈 · 프레이즈 ${n}/3 · 연속 ${routine.streak()}일`;
  if (routine.done(d)) node.querySelector('.routine-card').classList.add('done');
  view.replaceChildren(node);

  let alive = true, timer = 0;
  const seen = new Map();          // id → 마지막 상태 (끝나면 목록 새로)
  async function poll() {
    clearTimeout(timer);
    let jobs = [];
    try { jobs = await api('GET', 'jobs'); } catch { return; }
    if (!alive) return;
    let refresh = false;
    for (const j of jobs) {
      if (j.state === 'done' && seen.get(j.id) && seen.get(j.id) !== 'done') refresh = true;
      seen.set(j.id, j.state);
    }
    jobsUl.replaceChildren(...jobs.filter((j) => j.state !== 'done' || Date.now() / 1000 - j.at < 120).map((j) =>
      el('li', { class: `job ${j.state}` },
        el('strong', {}, j.title || j.id),
        el('span', {}, j.state === 'running' ? j.step : j.state === 'error' ? `실패: ${j.error}` : JOB_TEXT[j.state]),
        j.state === 'done' ? el('a', { href: `#/song/${j.id}` }, '검수하러 가기 ▶') : null)));
    if (refresh) await renderSongs();
    if (jobs.some((j) => j.state === 'queued' || j.state === 'running')) timer = setTimeout(poll, 3000);
  }

  if (await apiAvailable()) {
    const box = view.querySelector('.add-song'), form = view.querySelector('.add-form'), msg = view.querySelector('.add-msg');
    box.hidden = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        const r = await api('POST', 'songs', { url: form.url.value, sheet: form.sheet.value || undefined });
        msg.textContent = r.queued ? '추가했어요. 아래에서 진행 상황을 볼 수 있어요.' : '이미 처리 중인 곡이에요.';
        form.reset();
        seen.set(r.id, 'queued');
        poll();
      } catch (err) {
        msg.textContent = `추가하지 못했어요: ${err.message}`;
      } finally {
        btn.disabled = false;
      }
    });
    poll();
  }
  return () => { alive = false; clearTimeout(timer); };
}

window.addEventListener('hashchange', route);
route();
