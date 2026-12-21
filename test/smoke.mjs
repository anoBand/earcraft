// 검수 화면 스모크 테스트. BASE(기본 http://web) 에 사이트와 /data/ 가 떠 있어야 한다.
import { chromium } from 'playwright';
const BASE = process.env.BASE || 'http://web';
const SHOTS = process.env.SHOTS || '.';
const errors = [];
const ok = (cond, msg) => { if (!cond) throw new Error('실패: ' + msg + (errors.length ? '\n  콘솔: ' + errors.join('\n  ') : '')); console.log('✓', msg); };

const browser = await chromium.launch();
// Galaxy S23 Ultra의 Chrome 화면 크기(CSS px), 터치
const page = await browser.newPage({ viewport: { width: 384, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const tab = async (name) => { await page.click(`.tab[data-tab=${name}]`); await page.waitForTimeout(50); };
// /api/의 4xx(잘못된 링크 거절, API 없는 환경의 404)는 일부러 낸 것이라 뺀다
page.on('console', (m) => m.type() === 'error' && !(m.text().startsWith('Failed to load resource') && (m.location()?.url || '').includes('/api/')) && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(BASE + '/');
await page.waitForSelector('.songs li');
ok(await page.locator('.songs li').count() >= 2, '곡 목록 2곡 이상');
await page.screenshot({ path: `${SHOTS}/list.png` });

const songs = await (await page.request.get(BASE + '/data/songs.json')).json();
const withSheet = songs.find((s) => s.disputes > 0);
await page.click(`a[href="#/song/${withSheet.id}"]`);
await page.waitForSelector('.bar');
const review = await (await page.request.get(`${BASE}/data/${withSheet.id}/review.json`)).json();
const nBars = new Set(review.beats.map((b) => b[1])).size;
ok(await page.locator('.bar').count() === nBars, `마디 ${nBars}개`);
ok(!(await page.isVisible('header.top')), '곡 화면에서는 공통 머리글 숨김');
ok((await page.getAttribute('.tab[data-tab=bars]', 'aria-selected')) === 'true', '검수가 끝난 곡은 마디 탭부터');
ok((await page.textContent('.tab-count')).includes('/'), `검수 탭 개수: ${await page.textContent('.tab-count')}`);
const dock = await page.locator('.transport').boundingBox();
ok(Math.abs(dock.y + dock.height - 740) < 2, '재생 바가 화면 맨 아래');
ok(await page.locator('.disputes > li').count() === review.disputes.length, `검수 카드 ${review.disputes.length}개`);
const N = review.disputes.length;
const savedIds = review.disputes.filter((d) => (review.answers || {})[d.id]).map((d) => d.id);
ok((await page.textContent('.disputes-head')).includes(`${savedIds.length}/${N}`), `검수 ${savedIds.length}/N (서버 답 반영)`);
ok(await page.locator('.disputes .saved').count() === savedIds.length, '저장됨 표시');

const audio = await page.request.get(`${BASE}/data/${withSheet.id}/audio.m4a`, { headers: { Range: 'bytes=0-99' } });
ok(audio.status() === 206, '음원 범위 요청 206');

// 첫 카드에서 마지막 선택지를 고른다(서버 답과 다르면 이 브라우저 답이 우선)
const first = page.locator('.disputes > li').first();
const nOpt = await first.locator('.pick').count();
await tab('disputes');
await first.locator('.pick').nth(nOpt - 1).click();
const expectDone = savedIds.length + (savedIds.includes(review.disputes[0].id) ? 0 : 1);
ok((await page.textContent('.disputes-head')).includes(`${expectDone}/${N}`), '선택 후 개수');
await page.reload();
await page.waitForSelector('.tab'); await tab('disputes');
ok((await page.textContent('.disputes-head')).includes(`${expectDone}/${N}`), '새로고침 뒤에도 유지');
ok(await page.locator('.disputes > li').first().locator('.opt').nth(nOpt - 1).evaluate((e) => e.classList.contains('chosen')), '이 브라우저 선택이 우선');
ok(await page.locator('.bar.decided').count() >= 1, '검수한 마디 표시');

await tab('bars');
await page.locator('.bar').nth(4).click();
ok(await page.locator('.bar-detail').isVisible(), '마디 누르면 상세');
await page.fill('.bar-detail input', 'Db/F');
await page.click('.bar-detail >> text=고치기 저장');
ok((await page.locator('.bar').nth(4).textContent()).includes('Db/F'), '마디 직접 고치기');
await page.fill('.bar-detail input', 'Db Ab Gb');
await page.click('.bar-detail >> text=고치기 저장');
ok(await page.$eval('.bar-detail input', (e) => !e.validity.valid && e.validationMessage.includes('4박')), '박 수가 안 맞으면 안내');
await page.fill('.bar-detail input', 'Db Ab . Gb');
await page.click('.bar-detail >> text=고치기 저장');
const bar5 = await page.locator('.bar').nth(4).locator('.ch').textContent();
ok(bar5.includes('Db') && bar5.includes('Ab') && bar5.includes('Gb') && !bar5.includes('Db/F'), `박마다 고치기: ${bar5}`);
const b5 = review.beats.map((b, i) => [b, i]).filter(([b]) => b[1] === 5).map(([, i]) => i);
const labels5 = await page.$$eval('.strip .beat', (cs, idx) => idx.map((i) => cs[i].querySelector('b')?.textContent || '·'), b5);
ok(labels5.join(' ') === 'Db Ab · Gb', `띠에도 반영: ${labels5.join(' ')}`);

// 코드 띠
ok(await page.locator('.strip .beat').count() === review.beats.length, `코드 띠 ${review.beats.length}칸`);
const misplaced = await page.$$eval('.strip .beat', (cs) => cs.filter((c, i) => c.offsetLeft !== i * 46 || c.offsetWidth !== 46).length);
ok(misplaced === 0, `모든 칸이 46px 자리에 (어긋난 칸 ${misplaced})`);
await page.locator('.bar').nth(6).click();
await page.waitForTimeout(200);
ok((await page.locator('.strip .beat.cur .bn').textContent()) === '7', '마디를 누르면 띠도 그 마디로');
const curI = Number(await page.locator('.strip .beat.cur').getAttribute('data-i'));
const tb = await page.locator(`.strip .beat[data-i="${curI + 3}"]`).boundingBox();
await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
await page.waitForTimeout(200);
ok(Number(await page.locator('.strip .beat.cur').getAttribute('data-i')) === curI + 3, '띠의 칸을 누르면 그 박으로');
const sb = await page.locator('.strip').boundingBox();
const t0 = await page.textContent('.transport .time');
await page.mouse.move(sb.x + sb.width * 0.7, sb.y + 30); await page.mouse.down();
await page.mouse.move(sb.x + sb.width * 0.3, sb.y + 30, { steps: 8 });
await page.waitForTimeout(120);                       // 멈춘 뒤 놓기 → 관성 없음
await page.mouse.up();
await page.waitForTimeout(300);
const afterI = Number(await page.locator('.strip .beat.cur').getAttribute('data-i'));
ok(afterI >= curI + 3 + 2 && afterI <= curI + 3 + 4, `밀어서 곡 위치 이동: 박 ${curI + 3} → ${afterI}`);
ok((await page.textContent('.transport .time')) !== t0, '시간 표시도 바뀜');
await page.mouse.move(sb.x + sb.width * 0.3, sb.y + 30); await page.mouse.down();
await page.mouse.move(sb.x + sb.width * 0.9, sb.y + 30, { steps: 3 }); await page.mouse.up();   // 빠르게 튕기기
await page.waitForTimeout(1200);
const flickI = Number(await page.locator('.strip .beat.cur').getAttribute('data-i'));
ok(flickI < afterI - Math.round((sb.width * 0.6) / 46), `튕기면 관성으로 더 감: ${afterI} → ${flickI}`);

// 아래 재생 바
const barNo = async () => Number(await page.locator('.strip .beat.cur').evaluate((e) => {
  for (let c = e; c; c = c.previousElementSibling) { const bn = c.querySelector('.bn'); if (bn) return bn.textContent; }
  return 0;
}));
await page.locator('.bar').nth(9).click();
await page.waitForTimeout(150);
const b10 = await barNo(); ok(b10 === 10, `마디 10 (지금 ${b10}, 시간 ${await page.textContent('.transport .time')})`);
await page.click('.next-bar'); await page.waitForTimeout(150);
ok(await barNo() === 11, '⏭ 한 마디 앞으로');
await page.click('.prev-bar'); await page.waitForTimeout(150);
ok(await barNo() === 10, '⏮ 한 마디 뒤로');
await page.click('.loop-bar');
ok((await page.getAttribute('.loop-bar', 'aria-pressed')) === 'true' && (await page.textContent('.loop-note')).includes('10마디 반복'), '🔁 지금 마디 반복');
await page.click('.loop-bar');
ok((await page.getAttribute('.loop-bar', 'aria-pressed')) === 'false', '반복 끄기');
const nowLabel = await page.textContent('.nb-label');
const curBeatLabel = await page.locator('.strip .beat.cur').evaluate((e) => {
  for (let c = e; c; c = c.previousElementSibling) { const b = c.querySelector('b'); if (b) return b.textContent; }
  return '';
});
ok(nowLabel === curBeatLabel, `지금 코드 크게: ${nowLabel}`);
ok(/^다음 \S+/.test(await page.textContent('.nx-label')) && /박 뒤/.test(await page.textContent('.nx-when')), `다음 코드: ${await page.textContent('.nx-label')} ${await page.textContent('.nx-when')}`);
for (const n of [20, 60]) {
  await tab('bars');
  await page.locator('.bar').nth(n - 1).click();
  await page.waitForTimeout(250);
  const [head, cell] = await Promise.all([page.locator('.strip-head').boundingBox(), page.locator('.strip .beat.cur').boundingBox()]);
  const x = head.x + head.width / 2;
  ok(x >= cell.x - 1 && x <= cell.x + cell.width + 1, `${n}마디: 재생선이 지금 칸 안 (선 ${x.toFixed(1)}, 칸 ${cell.x.toFixed(1)}–${(cell.x + cell.width).toFixed(1)})`);
}
await page.screenshot({ path: `${SHOTS}/strip-review.png` });

await tab('disputes');
await page.locator('.disputes > li').first().locator('.loop').click();
await page.waitForTimeout(1500);
ok((await page.locator('.disputes > li').first().locator('.loop').textContent()).includes('그만'), '구간 듣기 버튼 상태');
ok(!(await page.locator('.loop-note').isHidden()), '구간 반복 표시');

await page.locator('.disputes > li').first().locator('.loop').click();
await page.screenshot({ path: `${SHOTS}/song-mobile.png`, fullPage: false });
await page.setViewportSize({ width: 1100, height: 900 });
await page.screenshot({ path: `${SHOTS}/song-desktop.png`, fullPage: true });

// 가상 피아노 (휴대폰 폭)
await page.setViewportSize({ width: 384, height: 740 });
const samples = [];
page.on('response', (r) => r.url().includes('/src/samples/piano/') && samples.push(r.status()));
await page.click('.piano-toggle');
ok(await page.locator('.piano-panel').isVisible(), '건반 열기');
await page.waitForTimeout(800);
const visibleKeys = await page.locator('.piano .key:not([hidden])').count();
ok(visibleKeys === 25, `건반 2옥타브(25개) 표시: ${visibleKeys}`);
ok(samples.length === 13 && samples.every((s) => s === 200), `피아노 샘플 13개 받음: ${samples.length}`);
const key = page.locator('.piano .key.white:not([hidden])').nth(3);
const box = await key.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height - 10);
await page.mouse.down();
ok(await key.evaluate((e) => e.classList.contains('down')), '건반 누르면 눌림 표시');
await page.mouse.up();
ok(!(await key.evaluate((e) => e.classList.contains('down'))), '떼면 풀림');
await page.keyboard.down('a');
ok(await page.locator('.piano .key.down').count() === 1, '컴퓨터 키 a로 소리');
await page.keyboard.up('a');
const range0 = await page.textContent('.pp-range');
await page.click('.pp-up');
ok((await page.textContent('.pp-range')) !== range0, `옥타브 이동 ${range0} → ${await page.textContent('.pp-range')}`);
await page.click('.pp-down');
await tab('disputes');
await page.locator('.disputes > li').nth(1).locator('.hear').first().click();
ok(await page.locator('.piano .key.hl').count() >= 3, `🎹 누른 코드 구성음 표시: ${await page.locator('.piano .key.hl').count()}개`);
await tab('bars');
await page.locator('.bar').nth(6).click();
await page.waitForTimeout(300);
ok(/지금 \S+/.test(await page.textContent('.pp-now')), `지금 코드 표시: ${await page.textContent('.pp-now')}`);
ok(await page.locator('.piano .key.cur').count() >= 3, '지금 코드 구성음 건반 표시');
await page.click('.pp-labels');
ok((await page.textContent('.pp-labels')) === '음이름', '표시 바꾸기');
await page.screenshot({ path: `${SHOTS}/piano-mobile.png` });
await page.click('.pp-labels'); await page.click('.pp-labels');

await tab('disputes');
await page.click('.copy');
ok((await page.inputValue('.export-text')).includes('"decisions"'), '결과 내보내기');

const other = await browser.newPage();
await other.goto(BASE + '/');
await other.click(`a[href="#/song/${songs.find((s) => !s.disputes).id}"]`);
await other.waitForSelector('.bar.auto', { state: 'attached' });
ok((await other.textContent('.disputes-head')).includes('코드표가 없어'), '코드표 없는 곡 안내');

// 빠른 귀 검수 (코드표 없는 곡)
ok((await other.getAttribute('.tab[data-tab=confirm]', 'aria-selected')) === 'true', '코드표 없는 곡은 확인 탭부터');
const cfTotal = Number(/\/(\d+)/.exec(await other.textContent('.cf-count'))[1]);
ok(cfTotal > 50 && (await other.textContent('.cf-meta')).startsWith(`1/${cfTotal}`), `확인할 코드 ${cfTotal}개`);
ok((await other.textContent('.cf-label')).length > 0 && await other.locator('.cf-alts .pick').count() >= 1, `분석 추측 ${await other.textContent('.cf-label')} + 후보 ${await other.locator('.cf-alts .pick').count()}개`);
await other.click('.cf-ok');
ok((await other.textContent('.cf-meta')).startsWith(`2/${cfTotal}`) && (await other.textContent('.cf-count')).startsWith('1/'), '✓ 누르면 다음 코드로');
const altLabel = await other.locator('.cf-alts .pick b').first().textContent();
await other.locator('.cf-alts .pick').first().click();
ok((await other.textContent('.cf-count')).startsWith('2/'), `후보 고르기: ${altLabel}`);
await other.click('.cf-back');
ok((await other.textContent('.cf-meta')).includes('확인함') && await other.locator('.cf-alts .opt.chosen').count() === 1, '◀ 이전: 고른 후보 표시');
await other.click('.tab[data-tab=bars]');
ok((await other.locator('.bar.decided').count()) >= 1, '확인한 마디는 검수함 색');
ok((await other.locator('.bar').nth(0).textContent()).length > 0, '마디 칸에 확인한 코드');
await other.click('.tab[data-tab=confirm]');
await other.screenshot({ path: `${SHOTS}/confirm.png` });

// 탭 간 동기화: 마디로 옮기면 확인 카드도 따라오고, 마디를 고치면 그 안의 확인 항목이 정해진 것으로
const cfBar = async () => Number(/· (\d+)마디/.exec(await other.textContent('.cf-meta'))[1]);
const cfDone = async () => Number(/^(\d+)\//.exec(await other.textContent('.cf-count'))[1]);
await other.click('.tab[data-tab=bars]');
await other.locator('.bar').nth(9).click();
await other.click('.tab[data-tab=confirm]');
const cfb10 = await cfBar();
ok(cfb10 >= 10 && cfb10 <= 11, `10마디를 누르면 확인 카드도 그 자리로 (${cfb10}마디)`);
const cfBefore = await cfDone();
await other.click('.tab[data-tab=bars]');
await other.locator('.bar').nth(11).click();
await other.fill('.bar-detail input', 'E');
await other.click('.bar-detail >> text=고치기 저장');
await other.click('.tab[data-tab=confirm]');
ok((await other.textContent('.cf-meta')).includes('마디에서 고침'), `마디를 고치면 확인 카드에 표시: ${await other.textContent('.cf-meta')}`);
ok(await cfDone() > cfBefore, `확인 개수도 늘어남 ${cfBefore} → ${await cfDone()}`);
// 코드 없음(N)
const beforeN = await cfDone();
await other.click('.cf-skip');
const nBar = await cfBar();
await other.fill('.cf-other', 'n.c.');
await other.click('.cf-other-ok');
ok(await cfDone() === beforeN + 1, `"N.C."로 코드 없음 답하기 (${beforeN} → ${await cfDone()})`);
await other.click('.tab[data-tab=bars]');
await other.locator('.bar').nth(nBar - 1).click();
await other.click('.tab[data-tab=confirm]');
ok((await other.textContent('.cf-label')) === '빈 마디' && (await other.textContent('.cf-guess .hint')) === '내 답:', `돌아오면 카드에 내 답: ${await other.textContent('.cf-guess')}`);
ok((await other.locator('.bar').nth(nBar - 1).locator('.ch').textContent()) === '', '마디 칸은 빈칸');
// 빈 마디 버튼
const beforeE = await cfDone();
await other.click('.cf-skip');
await other.click('.cf-empty');
ok(await cfDone() === beforeE + 1, '빈 마디 버튼');
// 분석이 두 마디에 걸친 코드에서 둘째 마디만 고쳐도 확인 순서·개수에 반영 (그런 곳이 있는 곡을 찾아서)
let pairIdx = -1;
for (const sng of songs.filter((x) => !x.disputes)) {
  await other.goto(`${BASE}/#/song/${sng.id}`); await other.waitForSelector('.tab');
  await other.click('.tab[data-tab=bars]');
  pairIdx = await other.$$eval('.bar', (bs) => { for (let k = 1; k < bs.length - 1; k++) { const a = bs[k].querySelector('.ch').textContent, b = bs[k + 1].querySelector('.ch').textContent; if (a && a === b && bs[k].classList.contains('auto') && bs[k + 1].classList.contains('auto')) return k; } return -1; });
  if (pairIdx > 0) break;
}
ok(pairIdx > 0, `같은 코드가 두 마디: ${pairIdx + 1}~${pairIdx + 2}마디`);
const before2 = await cfDone();
await other.locator('.bar').nth(pairIdx + 1).click();
await other.fill('.bar-detail input', 'A');
await other.click('.bar-detail >> text=고치기 저장');
await other.click('.tab[data-tab=confirm]');
ok(await cfDone() === before2 + 1 && (await other.textContent('.cf-meta')).includes(`${pairIdx + 2}마디 · `) && (await other.textContent('.cf-meta')).includes('마디에서 고침'), `둘째 마디만 고쳐도 확인에 반영: ${await other.textContent('.cf-meta')}`);
await other.click('.cf-back');
ok((await other.textContent('.cf-meta')).includes(`${pairIdx + 1}마디 · `) && !(await other.textContent('.cf-meta')).includes('확인함'), `첫째 마디는 아직 확인할 곳: ${await other.textContent('.cf-meta')}`);
await other.goto(`${BASE}/#/song/${songs.find((x) => !x.disputes).id}`); await other.waitForSelector('.tab');
await other.click('.tab[data-tab=bars]');
await other.locator('.bar').nth(13).click();
await other.fill('.bar-detail input', 'E . N .');
await other.click('.bar-detail >> text=고치기 저장');
ok(await other.$eval('.bar-detail input', (e) => e.validity.valid) && (await other.locator('.bar').nth(13).textContent()).includes('E') && !(await other.locator('.bar').nth(13).textContent()).includes('N'), `마디 고치기에 N (빈 박): ${(await other.locator('.bar').nth(13).textContent()).replace(/\s+/g, ' ')}`);
await other.click('.tab[data-tab=confirm]');
ok((await other.textContent('.nb-label')) !== 'N' && !(await other.textContent('.nx-label')).includes('다음 N'), '다음 코드에 N 안 나옴');

// 창이 안 보이면 곡 멈춤
await page.goto(BASE + `/#/song/${withSheet.id}`); await page.waitForSelector('.tab');
await page.click('.transport .play'); await page.waitForTimeout(800);
ok((await page.getAttribute('.transport .play', 'aria-label')) === '일시 정지', '재생 중');
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
await page.waitForTimeout(200);
ok((await page.getAttribute('.transport .play', 'aria-label')) === '재생', '다른 탭·앱으로 가면 멈춤');
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });

// 퀴즈
await page.goto(BASE + '/');
await page.waitForSelector('.songs li');
ok(await page.locator(`a.quiz-link[href="#/quiz/${withSheet.id}"]`).count() === 1, '검수 끝난 곡에 퀴즈 버튼');
ok(await page.locator('span.quiz-link.off').count() >= 1, '검수 안 된 곡은 퀴즈 꺼짐');
await page.click(`a.quiz-link[href="#/quiz/${withSheet.id}"]`);
await page.waitForSelector('.q-ask .chip', { state: 'attached' });
const chips = await page.locator('.q-ask .chip').allTextContents();
ok((await page.locator('.q-dock').boundingBox()).y > 500, '퀴즈 답 버튼은 아래 고정 바');
await page.click('.q-settings summary');
ok(chips.length >= 4, `물을 도수 ${chips.length}개: ${chips.join(' ')}`);
const total = Number(/문제 1\/(\d+)/.exec(await page.textContent('.q-meta'))?.[1]);
ok(total > 20, `문제 수 ${total}`);
ok(await page.locator('.choice:disabled').count() === await page.locator('.choice').count(), '듣기 전에는 답 버튼 잠김');
ok((await page.locator('.strip .beat.m-ask b').first().textContent()) === '?', '띠에서 맞힐 칸은 ?');
ok(await page.locator('.strip .beat.m-hide').count() > 0, '띠의 뒤 칸은 가림');
await page.click('.q-listen');
await page.waitForFunction(() => document.querySelector('.q-status')?.textContent.includes('방금'), null, { timeout: 15000 });
ok(true, '한 마디쯤 듣고 멈춰서 묻기');
await page.locator('.choice').first().click();
ok(await page.locator('.q-result p').count() === 1, `답하면 결과: ${await page.textContent('.q-result p')}`);
ok(await page.locator('.choice.right').count() === 1, '정답 표시');
ok(await page.locator('.strip .beat.m-ask').count() === 0, '답하면 띠에 공개');
await page.screenshot({ path: `${SHOTS}/strip-quiz.png` });
ok(await page.isVisible('.q-next'), '다음 버튼');
ok((await page.textContent('.q-score')).includes('/1'), '점수');
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press('Enter');
ok((await page.textContent('.q-meta')).startsWith('문제 2/'), 'Enter로 다음 문제');
await page.keyboard.press('2');
ok(await page.locator('.q-result p').count() === 1, '숫자 키로 답');
await page.click('.q-stats summary');
ok((await page.textContent('.q-stats-body')).includes('이 곡 (2문제)'), '기록 표');
const before = chips.length;
await page.locator('.q-ask .chip').first().click();
ok(await page.locator('.q-ask .chip[aria-pressed=false]').count() === 1, '도수 하나 빼기');
const total2 = Number(/문제 1\/(\d+)/.exec(await page.textContent('.q-meta'))?.[1]);
ok(total2 < total, `문제 수 줄어듦 ${total} → ${total2}`);
await page.click('.piano-toggle');
ok(await page.locator('.pp-now').count() === 0, '퀴즈 건반에는 지금 코드 표시 없음');
await page.click('.q-hint-i');
ok(await page.locator('.piano .key.hl').count() >= 3, 'I 화음 힌트');
await page.screenshot({ path: `${SHOTS}/quiz-mobile.png` });

// 서버 API (WORK_DATA를 주고 돌렸을 때만)
const hasApi = (await page.request.get(BASE + '/api/health')).ok();
await page.goto(BASE + '/');
await page.waitForSelector('.songs li');
await page.waitForTimeout(300);
if (!hasApi) {
  ok(!(await page.isVisible('.add-song')), 'API 없으면 곡 추가 숨김');
} else {
  const jm = songs.find((s) => !s.disputes).id;
  await page.click('.add-song summary');
  await page.fill('.add-form input[name=url]', 'https://example.com/x');
  await page.click('.add-form button');
  await page.waitForFunction(() => document.querySelector('.add-msg').textContent.includes('못했어요'));
  ok(true, `잘못된 링크는 거절: ${await page.textContent('.add-msg')}`);
  await page.fill('.add-form input[name=url]', `https://music.youtube.com/watch?v=${jm}&si=x`);
  await page.fill('.add-form textarea', '[Verse]\nC#m A E x8\n[Chorus]\nB C#m B C#m F#m\n');
  await page.click('.add-form button');
  await page.waitForSelector('.jobs li');
  ok(true, `작업 표시: ${await page.textContent('.jobs li')}`);
  await page.waitForFunction(() => document.querySelector('.jobs li.done'), null, { timeout: 90000 });
  await page.waitForFunction((id) => !document.querySelector(`.songs a[href="#/song/${id}"] .badge`).textContent.includes('코드표 없음'), jm, { timeout: 10000 });
  ok(true, `분석 끝나면 목록 갱신: ${await page.textContent(`.songs a[href="#/song/${jm}"] .badge`)}`);
  await page.click(`.songs a[href="#/song/${jm}"]`);
  await page.waitForSelector('.tab');
  await page.waitForFunction(() => !document.querySelector('.sheet-box').hidden);
  ok((await page.getAttribute('.tab[data-tab=disputes]', 'aria-selected')) === 'true', '검수할 곳이 있으면 검수 탭부터');
  await page.click('.sheet-box summary');
  ok((await page.inputValue('.sheet-box textarea')).includes('C#m A E'), '붙인 코드표가 채워져 있음');
  await page.locator('.disputes > li').first().locator('.pick').first().click();
  await page.waitForFunction(() => document.querySelector('.save-state').textContent.includes('저장됨'), null, { timeout: 10000 });
  ok(true, '고르면 서버에 저장');
  await page.reload();
  await page.waitForSelector('.tab'); await tab('disputes');
  ok(await page.locator('.disputes > li').first().locator('.saved').count() === 1, '새로고침해도 서버 답(저장됨)');
  ok(await page.evaluate((id) => Object.keys(JSON.parse(localStorage.getItem(`earcraft:review:v1:${id}`) || '{"decisions":{}}').decisions).length, jm) === 0, '브라우저 사본은 비움');
  await page.waitForFunction(() => !document.querySelector('.sheet-box').hidden);
  if (!(await page.evaluate(() => document.querySelector('.sheet-box').open))) await page.click('.sheet-box summary');
  await page.fill('.sheet-box textarea', '');
  await page.click('.sheet-save');
  await page.waitForFunction(() => document.querySelector('.sheet-msg').textContent.includes('다시 비교'), null, { timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('.disputes-head')?.textContent.includes('코드표가 없어'), null, { timeout: 10000 });
  ok(true, '코드표를 떼면 다시 분석만');
  await page.waitForSelector('.tab[data-tab=confirm]:not([hidden])');
  ok((await page.getAttribute('.tab[data-tab=confirm]', 'aria-selected')) === 'true', '코드표 떼면 확인 탭');
  await page.click('.cf-ok'); await page.click('.cf-ok'); await page.click('.cf-ok');
  await page.waitForFunction(() => document.querySelector('.save-state').textContent.includes('저장됨'), null, { timeout: 10000 });
  ok(true, '확인한 답도 서버에 저장');
  await page.goto(BASE + '/'); await page.waitForSelector('.songs li');
  const jmBadge = await page.textContent(`.songs a[href="#/song/${jm}"] .badge`);
  ok(Number(/확인 (\d+)\//.exec(jmBadge)?.[1]) >= 3, `목록에 확인 진행: ${jmBadge}`);
  await page.screenshot({ path: `${SHOTS}/api-review.png` });
}

// 오늘의 루틴 (새 컨텍스트: 앞선 퀴즈 설정이 섞이지 않게)
{
  const ctx2 = await browser.newContext({ viewport: { width: 384, height: 740 }, isMobile: true, hasTouch: true });
  const r = await ctx2.newPage();
  r.on('pageerror', (e) => errors.push(String(e)));
  r.on('console', (m) => m.type() === 'error' && !(m.text().startsWith('Failed to load resource') && (m.location()?.url || '').includes('/api/')) && errors.push(m.text()));
  r.on('dialog', (d) => d.accept());
  await r.goto(BASE + '/');
  await r.waitForSelector('.routine-card');
  ok((await r.textContent('.routine-card .rc-sub')).includes('0/3'), `목록에 루틴 카드: ${await r.textContent('.routine-card .rc-sub')}`);
  await r.click('.routine-card');
  await r.waitForSelector('.rt-deg');
  const degs = await r.$$eval('.rt-targets .rt-deg:not(.ref) b', (bs) => bs.map((b) => b.textContent));
  ok(degs.length === 2 && degs.every((d) => ['b3', '4', 'b7', '6', '2', '7'].includes(d)) && degs[0] !== degs[1], `오늘의 도수 ${degs.join(', ')}`);
  await r.locator('.rt-tonics .chip', { hasText: /^G$/ }).click();
  ok((await r.textContent('.rt-target-text')).includes('으뜸음 G'), `으뜸음 바꾸기: ${await r.textContent('.rt-target-text')}`);
  await r.click('.rt-drone');
  ok((await r.textContent('.rt-drone')).includes('끄기'), '드론 켜기');
  await r.waitForTimeout(2300);
  ok(/4:5\d 남음/.test(await r.textContent('.rt-drone-time')), `드론 타이머: ${await r.textContent('.rt-drone-time')}`);
  await r.locator('.rt-targets .rt-deg').nth(1).click();
  await r.click('.rt-drone');
  ok((await r.textContent('.rt-drone')).includes('켜기'), '드론 끄기');
  await r.click('.rt-drone-done');
  ok((await r.textContent('.rt-steps')).includes('✓ ① 드론'), '① 완료 표시');
  ok(await r.locator('.rt-song option').count() >= 1, `퀴즈 곡 ${await r.locator('.rt-song option').count()}개`);
  await r.click('.rt-quiz-go');
  await r.waitForSelector('.q-routine:not([hidden])');
  ok(/^(10:00|9:5\d)$/.test(await r.textContent('.qr-time')), `퀴즈에 10분 타이머: ${await r.textContent('.qr-time')}`);
  await r.click('.q-listen');
  await r.locator('.choice').first().click();
  ok((await r.textContent('.q-result')).includes('맞았어요') && await r.locator('.q-result .hum').count() === 1, `맞히면 근음 흥얼거리기 안내: ${await r.textContent('.q-result .hum')}`);
  await r.waitForTimeout(1500);
  await r.click('.qr-back');
  await r.waitForSelector('.rt-quiz-time');
  ok(/오늘 0:0[1-9]/.test(await r.textContent('.rt-quiz-time')), `퀴즈 시간 쌓임: ${await r.textContent('.rt-quiz-time')}`);
  await r.fill('.rt-phrase-form input[name=notes]', '1');
  await r.click('.rt-phrase-form button');
  ok(await r.$eval('.rt-phrase-form input[name=notes]', (e) => !e.validity.valid), '음이 2~4개가 아니면 안내');
  await r.fill('.rt-phrase-form input[name=song]', '오늘이야');
  await r.fill('.rt-phrase-form input[name=notes]', '3 2 1');
  await r.fill('.rt-phrase-form input[name=memo]', '후렴 첫 소절');
  await r.click('.rt-phrase-form button');
  await r.waitForFunction(() => document.querySelectorAll('.rt-phrase').length === 1);
  ok((await r.textContent('.rt-steps')).includes('✓ ③ 프레이즈'), '③ 프레이즈 저장');
  await r.reload(); await r.waitForSelector('.rt-phrase');
  ok((await r.textContent('.rt-phrase .rp-notes')) === '3 2 1', `새로고침해도 프레이즈: ${await r.textContent('.rt-phrase-store')}`);
  await r.screenshot({ path: `${SHOTS}/routine.png`, fullPage: true });
  await r.click('.rp-del');
  await r.waitForFunction(() => document.querySelectorAll('.rt-phrase').length === 0);
  ok(true, '프레이즈 지우기');
  await ctx2.close();
}

ok(errors.length === 0, '콘솔 오류 없음 ' + errors.join(' | '));
await browser.close();
