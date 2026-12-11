// With Vite on 5191: ego-browser nodejs < tests/panelOrder.browser.mjs
import assert from 'node:assert/strict';
const task = await taskSpace('TabSpace 工作区与未分组排序验收');
const page = task.page('p1');
console.log({ taskSpaceId: task.spaceId });
await page.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 1, mobile: false });
await page.goto('http://127.0.0.1:5191/tests/fixtures/panelOrder.html');
await page.waitForSelector('.ungrouped-header');
await page.dragAndDrop('.ungrouped-title', '#ws-card-a', { targetPosition: { x: 180, y: 4 } });
await page.waitForFunction(() => document.querySelector('.sp-content > section')?.id === 'ungrouped-card');
await page.click('button[aria-label="撤回：面板排序"]');
await page.waitForFunction(() => document.querySelector('.sp-content > section:last-child')?.id === 'ungrouped-card');
await page.click('button[aria-label="重做：面板排序"]');
await page.waitForFunction(() => document.querySelector('.sp-content > section')?.id === 'ungrouped-card');
await page.dragAndDrop('#ws-card-b .ws-header', '#ungrouped-card', {
  sourcePosition: { x: 150, y: 15 }, targetPosition: { x: 180, y: 4 },
});
await page.waitForFunction(() => document.querySelector('.sp-content > section')?.id === 'ws-card-b');
console.log('PASS: card drags in both directions and undo/redo');

// Dispatch HTML drag events to reveal and exercise the target that only exists during a tab drag.
await page.evaluate(() => {
  const row = document.querySelector('#tab-row-1');
  window.reviewDrag = new DataTransfer();
  row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.reviewDrag }));
});
await page.evaluate(() => document.dispatchEvent(new DragEvent('dragover', {
  bubbles: true, clientX: 1, clientY: 1, dataTransfer: window.reviewDrag,
})));
await page.waitForSelector('.quick-drop-chip.is-new');
assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.quick-drop-name')].map(el => el.textContent)),
  ['工作区 B', '未分组', '工作区 A', '新建工作区']);
console.log('PASS: quick-drop list follows the same mixed order');
await page.evaluate(() => {
  const target = document.querySelector('.quick-drop-chip.is-new');
  for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, {
    bubbles: true, cancelable: true, dataTransfer: window.reviewDrag,
  }));
});
await page.waitForFunction(() => window.panelReview.getState().workspaces.length === 3);
assert(await page.evaluate(() => {
  const state = window.panelReview.getState();
  const last = state.panelOrder.at(-1);
  return last.kind === 'workspace' && last.id === state.tabs[1].workspaceId &&
    document.querySelector('.sp-content > section:last-child')?.id === `ws-card-${last.id}`;
}));
console.log('PASS: dropping a tab onto new workspace appends it after every existing section');
await page.fill('.sp-search-input', '标签 3');
await page.waitForFunction(() => document.querySelectorAll('.sp-content > section').length === 1);
assert.equal(await page.evaluate(() => document.querySelector('.sp-content > section').id), 'ungrouped-card');
assert.equal(await page.evaluate(() => document.querySelector('.ungrouped-header').draggable), false);
await page.fill('.sp-search-input', '');
console.log('PASS: search filters the ungrouped card without allowing order changes');
await page.waitForFunction(() => document.querySelectorAll('.sp-content > section').length === 4 &&
  document.getAnimations().every(animation => animation.playState !== 'running'));
console.log(await page.screenshot({ path: '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/panel-order.png' }));
console.log(await page.snapshot());
