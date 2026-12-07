// With Vite on 5186: ego-browser nodejs < tests/tabRemoval.browser.mjs
import assert from 'node:assert/strict';
const task = await taskSpace('TabSpace 删除与树节点移动动效');
const page = (await task.pages())[0];
await page.goto('http://127.0.0.1:5186/tests/fixtures/tabRemoval.html');
await page.waitForSelector('#tab-row-1');
await page.evaluate(() => {
  window.motionReview = { animations: [], freeze: true };
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames, options) {
    const animation = animate.call(this, frames, options);
    if (this.classList.contains('tree-removal-ghost') || this.dataset.treeMotion) {
      window.motionReview.animations.push({ animation, element: this, frames, options,
        key: this.dataset.treeMotion || 'exit' });
      if (window.motionReview.freeze) { animation.pause(); animation.currentTime = 0; }
    }
    return animation;
  };
});
const reset = async (options = {}) => {
  await page.evaluate(options => {
    for (const { animation } of window.motionReview.animations) {
      if (animation.playState !== 'idle') animation.finish();
    }
    window.motionReview.animations.length = 0;
    window.removalReview.reset(options);
  }, options);
  await page.waitForSelector('#tab-row-1');
  await settle();
  await page.evaluate(() => { window.motionReview.animations.length = 0; });
};
const close = async (id) => {
  await page.hover(`#tab-row-${id}`);
  const quickCloseVisible = await page.evaluate(id =>
    document.querySelector(`#tab-row-${id} .tab-quick-close`).getBoundingClientRect().width > 0, id);
  if (quickCloseVisible) await page.click(`#tab-row-${id} button[aria-label="关闭标签"]`);
  else {
    await page.click(`#tab-row-${id} button[aria-label="更多操作"]`);
    await page.click('loc=role:menuitem[name="关闭标签"]');
  }
  await page.waitForFunction(id => !window.removalReview.controller.getState().tabs[id], id);
};
const settle = async () => {
  await page.evaluate(() => {
    for (const { animation } of window.motionReview.animations) {
      if (animation.playState !== 'idle') animation.finish();
    }
  });
  await page.waitForFunction(() => !document.querySelector('.tree-removal-ghost'));
};
const ids = () => page.evaluate(() => [...document.querySelectorAll('[data-tree-motion^="tab:"]')]
  .map(element => Number(element.dataset.treeMotion.slice(4))));
const checks = [];
const before = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-tree-motion]')]
  .map(row => [row.dataset.treeMotion, { x: row.getBoundingClientRect().x, y: row.getBoundingClientRect().y }])));
console.log(await page.screenshot({ path: '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/tab-removal-before.png',
  clip: { x: 0, y: 0, width: 320, height: 440 } }));
await close(1);
const motion = await page.evaluate(() => ({
  effects: window.motionReview.animations.map(({ key, options }) => ({ key, duration: options.duration })),
  start: Object.fromEntries([...document.querySelectorAll('[data-tree-motion]')]
    .map(row => [row.dataset.treeMotion, { x: row.getBoundingClientRect().x, y: row.getBoundingClientRect().y }])),
  inertGhost: [...document.querySelectorAll('.tree-removal-ghost')].every(el =>
    el.inert && el.getAttribute('aria-hidden') === 'true' && !el.id),
  ghost: [...document.querySelectorAll('.tree-removal-ghost')].map(el => ({
    x: el.getBoundingClientRect().x, y: el.getBoundingClientRect().y, position: getComputedStyle(el).position,
  })),
}));
assert(motion.effects.some(effect => effect.key === 'exit' && effect.duration === 130));
for (const key of ['tab:2', 'tab:3', 'tab:4', 'tab:20', 'divider:line']) {
  assert(motion.effects.some(effect => effect.key === key), `Movement exists for ${key}`);
  assert(Math.abs(motion.start[key].x - before[key].x) < 0.5 && Math.abs(motion.start[key].y - before[key].y) < 0.5,
    `Starts at the previous visible position: ${key}`);
}
assert(motion.inertGhost);
assert(motion.ghost.every(ghost => ghost.position === 'absolute' && Math.abs(ghost.x - before['tab:1'].x) < 0.5 &&
  Math.abs(ghost.y - before['tab:1'].y) < 0.5), 'Exit stays at the deleted row, outside document flow');
await page.evaluate(() => window.motionReview.animations.forEach(({ animation }) => { animation.currentTime = 95; }));
console.log(await page.screenshot({ path: '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/tab-removal-during.png',
  clip: { x: 0, y: 0, width: 320, height: 440 } }));
await settle();
assert.deepEqual(await ids(), [10, 2, 4, 3, 20]);
assert(await page.evaluate(() => document.querySelector('#tab-row-2').getBoundingClientRect().left ===
  document.querySelector('#tab-row-10').getBoundingClientRect().left));
console.log(await page.screenshot({ path: '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/tab-removal-after.png',
  clip: { x: 0, y: 0, width: 320, height: 440 } }));
checks.push('root: exit + continuous x/y moves for children, descendants, divider and following rows; stable final order');

await reset({ nested: true });
await close(1);
await settle();
assert.deepEqual(await ids(), [10, 2, 4, 3, 20]);
assert.equal(await page.evaluate(() => window.removalReview.controller.getState().tabs[2].parentTabId), 10);
checks.push('nested deletion keeps the sibling slot despite later browser indexes');

await reset({ partial: true });
const partialBefore = await ids();
await close(1);
await settle();
assert.deepEqual(await ids(), partialBefore.filter(id => id !== 1));
// Compare root order directly: an unindexed parent retains its pre-close root slot.
assert.deepEqual(await page.evaluate(() => window.removalReview.controller.getState().workspaces[0].rootOrder
  .map(ref => ref.kind === 'tab' ? ref.tabId : ref.id)), [10, 'line', 20, 2, 3]);
checks.push('partial root ordering completes before deletion');

await reset({ collapsed: true });
await close(1);
await settle();
assert.deepEqual(await ids(), [10, 2, 4, 3, 20]);
checks.push('collapsed parent promotes its children without losing descendants');

await reset();
await page.keyboard.down('Shift');
await close(1);
await page.keyboard.up('Shift');
assert.equal(await page.evaluate(() => window.motionReview.animations.filter(entry => entry.key === 'exit').length), 4);
await settle();
assert.deepEqual(await ids(), [10, 20]);
checks.push('close subtree animates all deleted visible rows');

await reset();
await close(1);
await page.evaluate(() => window.motionReview.animations.forEach(({ animation }) => { animation.currentTime = 95; }));
await close(2);
await settle();
assert.deepEqual(await ids(), [10, 4, 3, 20]);
assert.equal(await page.evaluate(() => new Set([...document.querySelectorAll('[id]')].map(el => el.id)).size === document.querySelectorAll('[id]').length), true);
checks.push('interrupted consecutive closes settle without duplicate ids or stale ghosts');

await reset({ onlyTree: true });
await page.keyboard.down('Shift');
await close(1);
await page.keyboard.up('Shift');
assert.equal(await page.evaluate(() => document.querySelectorAll('.tree-removal-ghost').length), 4);
await settle();
assert.deepEqual(await ids(), []);
checks.push('last subtree exits even when the workspace becomes empty');

await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await reset();
await close(1);
const reduced = await page.evaluate(() => window.motionReview.animations.map(({ key, frames, options }) => ({ key, frames, duration: options.duration })));
assert(reduced.length === 1 && reduced[0].key === 'exit' && reduced[0].duration === 90);
assert(reduced[0].frames.every(frame => frame.transform === 'none'));
await settle();
await page.cdp('Emulation.setEmulatedMedia', { features: [] });
checks.push('reduced motion: short fade feedback without spatial movement');

for (const width of [220, 420]) {
  await reset();
  const parentWidth = await page.evaluate(async width => {
    document.getElementById('root').style.width = `${width}px`;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return document.querySelector('#tab-row-1').getBoundingClientRect().width;
  }, width);
  await close(1);
  assert(Math.abs(await page.evaluate(() => document.querySelector('.tree-removal-ghost').getBoundingClientRect().width) - parentWidth) < 0.5);
  await settle();
}
await page.evaluate(() => { document.getElementById('root').style.width = '320px'; });
checks.push('220px / 420px resize preserves exit geometry');

await reset();
await page.evaluate(() => {
  const state = window.removalReview.controller.getState();
  state.tabs[3].createdFrom = { tabId: 2, title: state.tabs[2].title, url: state.tabs[2].url };
  window.removalReview.controller.resetState(state);
});
await page.waitForSelector('.tab-origin-links g');
await close(1);
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.tab-origin-links')).visibility), 'hidden');
await settle();
await page.waitForFunction(() => {
  const tree = document.querySelector('.tree-list').getBoundingClientRect();
  const row = document.querySelector('#tab-row-2').getBoundingClientRect();
  const dot = document.querySelector('.origin-source-dot');
  return dot && Math.abs(Number(dot.getAttribute('cy')) - (row.top - tree.top + row.height / 2)) < 0.5;
});
checks.push('origin links remeasure at the final positions after movement');

await reset();
await page.evaluate(() => { window.motionReview.freeze = false; });
console.log(JSON.stringify({ passed: checks }, null, 2));
