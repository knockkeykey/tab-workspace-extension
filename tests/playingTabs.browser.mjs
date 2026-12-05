// With Vite on 5186: ego-browser nodejs < tests/playingTabs.browser.mjs
import assert from 'node:assert/strict';
const task = await taskSpace('TabSpace 播放标签入口验收');
console.log({ taskSpaceId: task.spaceId });
const page = task.page('p1');
await page.goto('http://127.0.0.1:5186/tests/fixtures/playingTabs.html');
await page.waitForSelector('button[title="定位当前标签所在工作区"]');
console.log(await page.snapshot());
const checks = [];
assert.equal(await page.evaluate(() => document.querySelector('.sp-playing-button')), null);
await page.evaluate(() => window.playingReview.setPlaying([10]));
await page.waitForSelector('.sp-playing-button');
assert.equal(await page.evaluate(() => document.querySelector('.sp-playing-count')), null);
assert(await page.evaluate(() => document.querySelector('.sp-playing-button').nextElementSibling.title === '定位当前标签所在工作区'));
await page.click('.sp-playing-button');
await page.waitForFunction(() => window.playingReview.messages.some(m => m.type === 'ACTIVATE_TAB' && m.tabId === 10));
assert.equal(await page.evaluate(() => document.querySelector('.sp-playing-menu')), null);
checks.push('zero hidden; single directly activates the other-window tab; adjacent to original locate button');

await page.evaluate(() => window.playingReview.setPlaying([10, 20, 30]));
await page.waitForFunction(() => document.querySelector('.sp-playing-count')?.textContent.trim() === '3');
await page.click('.sp-playing-button');
await page.waitForSelector('.sp-playing-menu');
assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.sp-playing-title')].map(el => el.textContent)),
  ['当前窗口的视频', '静音播放的音乐', '另一个窗口的长标题视频 · 浏览器扩展使用教程与工作区整理演示']);
assert(await page.evaluate(() => document.activeElement.textContent.includes('当前窗口的视频')));
await page.keyboard.press('ArrowDown');
assert(await page.evaluate(() => document.activeElement.textContent.includes('已静音')));
await page.keyboard.press('Escape');
assert(await page.evaluate(() => document.activeElement.matches('.sp-playing-button') && !document.querySelector('.sp-playing-menu')));
await page.keyboard.press('ArrowDown');
await page.waitForSelector('.sp-playing-menu');
await page.keyboard.press('End');
await page.keyboard.press('Enter');
await page.waitForFunction(() => !document.querySelector('.sp-playing-menu'));
checks.push('multiple count; current window first; muted labels; arrows/End/Enter; Escape restores focus');

await page.click('.sp-playing-button');
await page.click('.sp-search-input');
assert.equal(await page.evaluate(() => document.querySelector('.sp-playing-menu')), null);
await page.click('.sp-playing-button');
await page.evaluate(() => window.playingReview.setPlaying([20]));
await page.waitForFunction(() => document.querySelectorAll('.sp-playing-item').length === 1);
await page.evaluate(() => window.playingReview.setPlaying([]));
await page.waitForFunction(() => !document.querySelector('.sp-playing-button') && !document.querySelector('.sp-playing-menu'));
await page.evaluate(() => window.playingReview.setPlaying([20]));
await page.waitForSelector('.sp-playing-button');
assert.equal(await page.evaluate(() => document.querySelector('.sp-playing-menu')), null);
checks.push('outside dismissal; live count/list updates; stopping all hides everything; no stale menu on restart');

await page.evaluate(() => { window.playingReview.failActivation = true; });
await page.click('.sp-playing-button');
await page.waitForFunction(() => document.querySelector('.sp-toast')?.textContent.includes('该标签已关闭'));
await page.evaluate(() => { window.playingReview.failActivation = false; window.playingReview.setPlaying([10, 20, 30]); });
await page.waitForFunction(() => !document.querySelector('.sp-toast'));

for (const width of [220, 320, 420]) {
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: 1, mobile: false });
  await page.evaluate(width => { document.getElementById('root').style.width = `${width}px`; }, width);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.click('.sp-playing-button');
    await page.waitForSelector('.sp-playing-menu');
    assert(await page.evaluate(() => {
      const r = document.querySelector('.sp-playing-menu').getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
        && document.documentElement.scrollWidth <= innerWidth;
    }), `Fits ${width}px / ${theme}`);
    console.log(await page.screenshot({ path: `/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/playing-tabs-${width}-${theme}.png` }));
    await page.keyboard.press('Escape');
  }
}
checks.push('220/320/420px, light/dark, menu bounds and no horizontal overflow; activation failure feedback');

await page.evaluate(() => window.playingReview.remove(10));
await page.waitForFunction(() => document.querySelector('.sp-playing-count')?.textContent.trim() === '2');
await page.click('button[title="定位当前标签所在工作区"]');
await page.waitForFunction(() => window.playingReview.messages.some(m => m.type === 'LOCATE_ACTIVE_TAB' && m.windowId === 2));
checks.push('closed tabs removed from count; original locate action preserved');

await page.click('.sp-playing-button');
await page.evaluate(() => {
  const next = window.playingReview.controller.getState();
  for (let id = 100; id < 130; id++) next.tabs[id] = {
    ...next.tabs[20], tabId: id, title: `播放标签 ${id}`, order: id,
  };
  window.playingReview.controller.resetState(next);
});
await page.waitForFunction(() => document.querySelectorAll('.sp-playing-item').length === 32);
assert(await page.evaluate(() => {
  const popup = document.querySelector('.sp-playing-menu');
  const rect = popup.getBoundingClientRect();
  return rect.top >= 0 && rect.bottom <= innerHeight && popup.scrollHeight > popup.clientHeight;
}), 'An open list that gains many tabs stays inside the viewport and scrolls');
checks.push('many live playback additions remain inside viewport with scrolling');
console.log(JSON.stringify({ passed: checks }, null, 2));
