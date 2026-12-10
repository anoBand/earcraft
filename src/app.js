// earcraft: 곡 목록과 화면 전환. #/song/<id> 검수, #/quiz/<id> 퀴즈.
import { DATA, el, getJSON, store } from './common.js';
import { showReview } from './review.js';
import { showQuiz } from './quiz.js';

const view = document.getElementById('view');
let cleanup = () => {};

async function route() {
  cleanup();
  cleanup = () => {};
  const m = /^#\/(song|quiz)\/([A-Za-z0-9_-]{11})$/.exec(location.hash);
  document.body.classList.toggle('in-song', !!m);       // 곡 화면에서는 위 공통 머리글 대신 얇은 앱 바
  try {
    if (m) cleanup = (await (m[1] === 'song' ? showReview : showQuiz)(m[2], view)) || (() => {});
    else await showList();
    window.scrollTo(0, 0);
  } catch (err) {
    view.replaceChildren(el('p', { class: 'error' }, `불러오지 못했습니다: ${err.message}`));
  }
}

async function showList() {
  const songs = await getJSON(`${DATA}/songs.json`);
  const node = document.getElementById('tpl-list').content.cloneNode(true);
  const ul = node.querySelector('.songs');
  for (const s of songs) {
    const local = Object.entries(store.load(s.id).decisions).filter(([k, v]) => /^b\d+$/.test(k) && v).map(([k]) => k);
    const done = new Set([...(s.answered || []), ...local]).size;
    const reviewed = s.disputes > 0 && done >= s.disputes;
    const badge = s.disputes ? `검수 ${Math.min(done, s.disputes)}/${s.disputes}` : '코드표 없음';
    ul.append(el('li', {},
      el('a', { href: `#/song/${s.id}`, class: 'song-link' },
        el('strong', {}, s.title),
        el('span', { class: 'artist' }, s.artist),
        el('span', { class: 'badge' + (reviewed ? ' done' : '') }, badge)),
      reviewed
        ? el('a', { href: `#/quiz/${s.id}`, class: 'quiz-link' }, '퀴즈 ▶')
        : el('span', { class: 'quiz-link off', title: '검수를 끝내면 퀴즈를 할 수 있어요' }, '퀴즈')));
  }
  view.replaceChildren(node);
}

window.addEventListener('hashchange', route);
route();
