// With Vite on 5191: ego-browser nodejs < tests/externalTabReturn.browser.mjs
import assert from 'node:assert/strict';
const task = await taskSpace('TabSpace 返回原标签页验证');
const page = task.page('p1');
await page.goto('http://127.0.0.1:5191/tests/fixtures/externalTabReturn.html');
await page.waitForSelector('.sp-return-button');
const checks = [];
assert(await page.evaluate(() => document.querySelector('.sp-return-button').disabled));
assert(await page.evaluate(() => document.querySelector('.sp-return-button').previousElementSibling.title === '定位当前标签所在工作区'));
checks.push('always visible, initially disabled, placed immediately after locate');

await page.evaluate(() => window.returnReview.setTarget());
await page.waitForFunction(() => !document.querySelector('.sp-return-button').disabled);
assert.equal(await page.evaluate(() => document.querySelector('.sp-return-button').title), '返回：原来的工作页面');
await page.click('.sp-return-button');
await page.waitForFunction(() => document.querySelector('.sp-return-button').disabled);
assert(await page.evaluate(() => {
  const state = window.returnReview.controller.getState();
  return state.tabs[1].active && !state.tabs[2].active && state.tabs[3].active
    && Object.keys(state.tabs).length === 3;
}));
checks.push('click returns to origin, retains external page, leaves other window active, disables afterward');

await page.evaluate(() => { window.returnReview.setTarget(); window.returnReview.fail = true; });
await page.waitForFunction(() => !document.querySelector('.sp-return-button').disabled);
await page.click('.sp-return-button');
await page.waitForFunction(() => document.querySelector('.sp-toast')?.textContent.includes('返回未完成，请重试'));
assert(await page.evaluate(() => !document.querySelector('.sp-return-button').disabled));
await page.evaluate(() => { window.returnReview.fail = false; });
await page.focus('.sp-return-button');
await page.keyboard.press('Enter');
await page.waitForFunction(() => document.querySelector('.sp-return-button').disabled);
checks.push('failure feedback preserves retry, keyboard Enter activates return');

await page.evaluate(() => window.returnReview.setTarget(3));
await page.waitForFunction(() => document.querySelector('.sp-return-button').disabled);
checks.push('a destination in another window cannot enable return');
await page.evaluate(() => window.returnReview.setTarget());
await page.waitForFunction(() => !document.querySelector('.sp-return-button').disabled);
await page.click('loc=role:tab[name="窗口二"]');
await page.click('.sp-return-button');
assert(await page.evaluate(() => window.returnReview.messages.filter(m => m.type === 'RETURN_FROM_EXTERNAL_TAB').every(m => m.windowId === 1)));
await page.click('loc=role:tab[name="当前窗口"]');
checks.push('browsing another window in the sidebar does not change the physical window return target');

await page.evaluate(() => window.returnReview.setTarget());
await page.waitForFunction(() => !document.querySelector('.sp-return-button').disabled);
await page.waitForFunction(() => !document.querySelector('.sp-toast'));
for (const width of [220, 320, 420]) {
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 660, deviceScaleFactor: 1, mobile: false });
  await page.evaluate(width => { document.getElementById('root').style.width = `${width}px`; }, width);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    assert(await page.evaluate(() => [...document.querySelectorAll('.sp-actions .icon-btn')].every(button => {
      const rect = button.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom < innerHeight;
    }) && document.documentElement.scrollWidth <= innerWidth), `toolbar fits ${width}px / ${theme}`);
    if (width === 320) console.log(await page.screenshot({
      path: `/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/external-return-${theme}.png`,
    }));
  }
}
checks.push('220/320/420px and light/dark: all toolbar controls visible, no horizontal overflow');
console.log(JSON.stringify({ passed: checks, taskSpaceId: task.spaceId }, null, 2));
console.log(await page.snapshot());
