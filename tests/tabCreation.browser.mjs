// With Vite on 5191: ego-browser nodejs < tests/tabCreation.browser.mjs
import assert from 'node:assert/strict';
const task = await taskSpace('TabSpace 新建标签与自动滚动验收');
console.log({ taskSpaceId: task.spaceId });
const page = task.page('p1');
await page.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 600, deviceScaleFactor: 1, mobile: false });
await page.goto('http://127.0.0.1:5191/tests/fixtures/tabCreation.html');
await page.waitForSelector('.sp-add-wrap > button');
console.log(await page.snapshot());
assert.equal(await page.evaluate(() => document.querySelector('.ungrouped-card')), null);

async function createFromToolbar() {
  const previousId = await page.evaluate(() => window.creationReview.latestTabId);
  await page.click('.sp-add-wrap > button');
  await page.waitForSelector('.sp-add-menu');
  await page.click('.sp-add-menu button:has-text("新建标签页")');
  if (!await page.evaluate(() => window.creationReview.fail)) {
    await page.waitForFunction(previousId => window.creationReview.latestTabId !== previousId, previousId);
  }
}
async function assertLocated(windowId) {
  await page.waitForFunction(() => {
    const id = window.creationReview.latestTabId;
    const row = document.getElementById(`tab-row-${id}`);
    if (!row) return false;
    const rect = row.getBoundingClientRect();
    const content = document.querySelector('.sp-content').getBoundingClientRect();
    return row.closest('.ungrouped-card') && rect.top >= content.top && rect.bottom <= content.bottom;
  });
  assert(await page.evaluate(windowId => {
    const review = window.creationReview;
    const tab = review.controller.getState().tabs[review.latestTabId];
    return tab.workspaceId === null && tab.parentTabId === null && tab.windowId === windowId;
  }, windowId));
  assert.equal(await page.evaluate(() => document.querySelector('.sp-add-menu')), null);
}

await createFromToolbar();
await assertLocated(1);
assert(await page.evaluate(() => document.querySelector('.sp-content').scrollTop > 0));
console.log('PASS: toolbar creates the first ungrouped tab and scrolls after delayed state broadcast');

await page.click('.ungrouped-title');
await page.evaluate(() => { document.querySelector('.sp-content').scrollTop = 0; });
await createFromToolbar();
await assertLocated(1);
console.log('PASS: collapsed ungrouped section expands and the new row becomes visible');

const previousId = await page.evaluate(() => window.creationReview.latestTabId);
await page.click('button[title="在未分组中新建标签页"]');
await page.waitForFunction(previousId => window.creationReview.latestTabId !== previousId, previousId);
await assertLocated(1);
assert.equal(await page.evaluate(() => window.creationReview.controller.getState().workspaces[0].rootOrder.length), 1);
console.log('PASS: ungrouped plus creates another root in ungrouped, preserving the first workspace');

await page.fill('.sp-search-input', '不存在的标签');
await createFromToolbar();
await assertLocated(1);
assert.equal(await page.evaluate(() => document.querySelector('.sp-search-input').value), '');
console.log('PASS: toolbar creation clears search so the new tab can be seen');
console.log(await page.screenshot({ path: '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/tab-creation-ungrouped.png' }));

const workspacePlus = '#ws-card-ws-7 button[title="在工作区中新建标签页"]';
await page.fill('.sp-search-input', '已有标签 8');
const previousWorkspaceTab = await page.evaluate(() => window.creationReview.latestTabId);
await page.click(workspacePlus);
await page.waitForFunction(previousId => {
  const id = window.creationReview.latestTabId;
  const row = document.getElementById(`tab-row-${id}`);
  return id !== previousId && !document.querySelector('.sp-search-input').value &&
    row?.closest('#ws-card-ws-7') && row.classList.contains('locate-pulse');
}, previousWorkspaceTab);
console.log('PASS: workspace plus clears search and locates the new tab in that workspace');

console.log(await page.snapshot({ scope: 'full_page' }));
await page.click('.sp-window-pill:has-text("窗口二")');
await createFromToolbar();
await assertLocated(2);
console.log('PASS: toolbar creation respects the viewed window');

await page.evaluate(() => { window.creationReview.fail = true; });
await createFromToolbar();
await page.waitForFunction(() => document.querySelector('.sp-toast')?.textContent.includes('新建标签页失败'));
console.log('PASS: creation failure shows actionable feedback');

await page.click('.sp-window-pill:has-text("当前窗口")');
await page.waitForFunction(() => !document.querySelector('.sp-toast'));
await page.click(workspacePlus);
await page.waitForFunction(() => document.querySelector('.sp-toast')?.textContent.includes('新建标签页失败'));
console.log('PASS: workspace plus shows feedback when creation fails');
console.log(await page.snapshot());
