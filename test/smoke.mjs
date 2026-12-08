// 검수 화면 스모크 테스트. BASE(기본 http://web) 에 사이트와 /data/ 가 떠 있어야 한다.
import { chromium } from 'playwright';
const BASE = process.env.BASE || 'http://web';
const SHOTS = process.env.SHOTS || '.';
const errors = [];
const ok = (cond, msg) => { if (!cond) throw new Error('실패: ' + msg + (errors.length ? '\n  콘솔: ' + errors.join('\n  ') : '')); console.log('✓', msg); };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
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
ok(await page.locator('.disputes > li').count() === review.disputes.length, `검수 카드 ${review.disputes.length}개`);
ok((await page.textContent('.disputes-head')).includes(`0/${review.disputes.length}`), '검수 0/N');

const audio = await page.request.get(`${BASE}/data/${withSheet.id}/audio.m4a`, { headers: { Range: 'bytes=0-99' } });
ok(audio.status() === 206, '음원 범위 요청 206');

await page.locator('.disputes > li').first().locator('.pick').first().click();
ok((await page.textContent('.disputes-head')).includes(`1/${review.disputes.length}`), '선택 후 1/N');
await page.reload();
await page.waitForSelector('.disputes > li');
ok((await page.textContent('.disputes-head')).includes(`1/${review.disputes.length}`), '새로고침 뒤에도 유지');
ok(await page.locator('.bar.decided').count() >= 1, '검수한 마디 표시');

await page.locator('.bar').nth(4).click();
ok(await page.locator('.bar-detail').isVisible(), '마디 누르면 상세');
await page.fill('.bar-detail input', 'Db/F');
await page.click('.bar-detail >> text=고치기 저장');
ok((await page.locator('.bar').nth(4).textContent()).includes('Db/F'), '마디 직접 고치기');

await page.locator('.disputes > li').first().locator('.loop').click();
await page.waitForTimeout(1500);
ok((await page.locator('.disputes > li').first().locator('.loop').textContent()).includes('그만'), '구간 듣기 버튼 상태');
ok(!(await page.locator('.loop-note').isHidden()), '구간 반복 표시');

await page.locator('.disputes > li').first().locator('.loop').click();
await page.screenshot({ path: `${SHOTS}/song-mobile.png`, fullPage: false });
await page.setViewportSize({ width: 1100, height: 900 });
await page.screenshot({ path: `${SHOTS}/song-desktop.png`, fullPage: true });

await page.click('.copy');
ok((await page.inputValue('.export-text')).includes('"decisions"'), '결과 내보내기');

const other = await browser.newPage();
await other.goto(BASE + '/');
await other.click(`a[href="#/song/${songs.find((s) => !s.disputes).id}"]`);
await other.waitForSelector('.bar.auto');
ok((await other.textContent('.disputes-head')).includes('코드표가 없어'), '코드표 없는 곡 안내');

ok(errors.length === 0, '콘솔 오류 없음 ' + errors.join(' | '));
await browser.close();
