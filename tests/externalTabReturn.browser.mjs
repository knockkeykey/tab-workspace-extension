// With Vite on 5191: ego-browser nodejs < tests/externalTabReturn.browser.mjs
import assert from 'node:assert/strict';
const task = await taskSpace('TabSpace 返回最近标签页验证');
const page = task.page('p1');
await page.goto('http://127.0.0.1:5191/tests/fixtures/externalTabReturn.html');
await page.waitForSelector('.sp-return-button');
const checks = [];
assert(await page.evaluate(() => document.querySelector('.sp-return-button').disabled));
assert(await page.evaluate(() => document.querySelector('.sp-return-button').previousElementSibling.title === '定位当前标签所在工作区'));
checks.push('always visible, initially disabled, placed immediately after locate');

await page.evaluate(() => window.returnReview.setTargets([1]));
await page.waitForFunction(() => !document.querySelector('.sp-return-button').disabled);
assert.equal(await page.evaluate(() => document.querySelector('.sp-return-button').title), '返回：原来的工作页面');
await page.click('.sp-return-button');
await page.waitForFunction(() => window.returnReview.controller.getState().tabs[1].active);
assert(await page.evaluate(() => {
  const state = window.returnReview.controller.getState();
  return state.tabs[1].active && !state.tabs[2].active && state.tabs[3].active
    && state.recentReturnTabs?.[1]?.[0] === 2;
}));
checks.push('left click returns to previous tab and keeps MRU toggle target');

await page.evaluate(() => window.returnReview.setTargets([1, 4]));
await page.waitForFunction(() => document.querySelector('.sp-return-button').title.includes('右键/长按查看最近'));
await page.click('.sp-return-button', { button: 'right' });
await page.waitForSelector('.sp-recent-menu');
assert.equal(await page.evaluate(() => document.querySelectorAll('.sp-recent-item').length), 2);
await page.click('.sp-recent-item:nth-of-type(2)');
await page.waitForFunction(() => window.returnReview.controller.getState().tabs[4].active);
checks.push('right click opens MRU popover and selecting an older item switches directly');

await page.evaluate(() => { window.returnReview.setTargets([1]); window.returnReview.fail = true; });
await page.waitForFunction(() => !document.querySelector('.sp-return-button').disabled);
await page.click('.sp-return-button');
await page.waitForFunction(() => document.querySelector('.sp-toast')?.textContent.includes('返回未完成，请重试'));
assert(await page.evaluate(() => !document.querySelector('.sp-return-button').disabled));
await page.evaluate(() => { window.returnReview.fail = false; });
await page.focus('.sp-return-button');
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.returnReview.controller.getState().tabs[1].active);
checks.push('failure feedback preserves retry, keyboard Enter activates return');

await page.evaluate(() => window.returnReview.setTargets([3]));
await page.waitForFunction(() => document.querySelector('.sp-return-button').disabled);
checks.push('a destination in another window cannot enable return');

await page.evaluate(() => window.returnReview.setTargets([1, 4]));
await page.waitForFunction(() => !document.querySelector('.sp-return-button').disabled);
await page.click('loc=role:tab[name="窗口二"]');
await page.click('.sp-return-button');
assert(await page.evaluate(() => window.returnReview.messages.filter(m => m.type === 'RETURN_TO_RECENT_TAB').every(m => m.windowId === 1)));
await page.click('loc=role:tab[name="当前窗口"]');
checks.push('browsing another window in the sidebar does not change the physical window return target');

console.log(JSON.stringify({ passed: checks, taskSpaceId: task.spaceId }, null, 2));
