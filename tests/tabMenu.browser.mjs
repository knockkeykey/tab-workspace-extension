// With Vite on 5186: ego-browser nodejs < tests/tabMenu.browser.mjs
import assert from 'node:assert/strict';

const spaceName = 'TabSpace 菜单悬停与快捷键验收';
const existing = (await listTaskSpaces()).find(space => space.name === spaceName);
const task = await taskSpace(existing?.id ?? spaceName);
const page = (await task.pages())[0];
console.log({ taskSpaceId: task.spaceId });
await page.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 600, deviceScaleFactor: 1, mobile: false });
await page.goto('http://127.0.0.1:5186/tests/fixtures/treeLayout.html');
await page.waitForSelector('#tab-row-100');
console.log(await page.snapshot());

const openMenu = async (id = 100) => {
  await page.hover(`#tab-row-${id}`);
  await page.hover(`#tab-row-${id} button[aria-label="更多操作"]`);
  await page.waitForSelector('.tab-popover[role="menu"]');
};
const count = () => page.evaluate(() => window.treeReview.messages.length);
const message = () => page.evaluate(() => window.treeReview.messages.at(-1));
const noMenu = () => page.waitForFunction(() => !document.querySelector('.tab-popover[role="menu"]'));

await page.evaluate(() => {
  const input = document.createElement('input');
  input.id = 'typing-test';
  document.body.append(input);
  input.focus();
});
await openMenu();
assert.equal(await page.evaluate(() => document.activeElement.id), 'typing-test', 'Hover preserves input focus');
assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].map(button => ({
  shortcut: button.getAttribute('aria-keyshortcuts'), hint: button.querySelector('kbd')?.textContent,
}))), ['S', 'C', 'D', 'T', 'X', 'Shift+X'].map(shortcut => ({ shortcut, hint: shortcut })));
await page.keyboard.type('scdtx');
await page.keyboard.press('ArrowDown');
assert.equal(await count(), 0, 'Typing and arrows in an input do not execute or focus the menu');
assert.equal(await page.evaluate(() => document.activeElement.value), 'scdtx');
await page.keyboard.press('Escape');
await noMenu();
assert.equal(await page.evaluate(() => document.activeElement.id), 'typing-test', 'Escape dismisses without stealing input focus');
await openMenu();

// Real pointer movement traverses the four-pixel anchor/popup gap.
await page.hover('.tab-popover button[aria-keyshortcuts="C"]');
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.querySelectorAll('.tab-popover').length), 1, 'Crossing the gap keeps the menu open');
await page.mouse.move(410, 590);
await page.waitForTimeout(80);
assert.equal(await page.evaluate(() => document.querySelectorAll('.tab-popover').length), 1, 'Leaving does not close immediately');
await page.hover('.tab-popover button[aria-keyshortcuts="C"]');
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => document.querySelectorAll('.tab-popover').length), 1, 'Reentry cancels dismissal');
await page.mouse.move(410, 590);
await noMenu();
await page.evaluate(() => document.activeElement.blur());
console.log('PASS: hover opens without focus theft, gap/reentry survive, delayed dismissal works');

for (const [key, expected] of [
  ['s', { type: 'CREATE_SIBLING_TAB', sourceTabId: 100 }],
  ['c', { type: 'CREATE_CHILD_TAB', parentTabId: 100 }],
  ['d', { type: 'DUPLICATE_TAB', tabId: 100 }],
  ['x', { type: 'CLOSE_TAB', tabId: 100, includeSubtree: false }],
  ['Shift+X', { type: 'CLOSE_TAB', tabId: 100, includeSubtree: true }],
]) {
  await openMenu();
  const before = await count();
  await page.keyboard.press(key);
  await noMenu();
  assert.equal(await count(), before + 1, `Exactly one action for ${key}`);
  assert.deepEqual(await message(), expected);
}
await page.keyboard.press('s');
assert.equal((await message()).type, 'CLOSE_TAB', 'Shortcuts stop after menu closes');
await openMenu(108);
const before = await count();
await page.keyboard.press('Shift+X');
await page.keyboard.press('Control+s');
await page.evaluate(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, repeat: true }));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, isComposing: true }));
});
assert.equal(await count(), before, 'Unavailable subtree, modifier, repeat and IME keys are ignored');
await page.keyboard.press('Escape');
console.log('PASS: action shortcuts dispatch once to the correct tab and respect modifiers/IME');

await openMenu(108);
await page.keyboard.press('ArrowUp');
assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-keyshortcuts')), 'X');
await page.keyboard.press('Home');
assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-keyshortcuts')), 'S');
await page.keyboard.press('ArrowDown');
assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-keyshortcuts')), 'C');
await page.mouse.move(410, 590);
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.querySelectorAll('.tab-popover').length), 1, 'Keyboard navigation survives pointer leave');
await page.keyboard.press('Enter');
assert.deepEqual(await message(), { type: 'CREATE_CHILD_TAB', parentTabId: 108 });
await noMenu();
await openMenu(108);
await page.keyboard.press('End');
assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-keyshortcuts')), 'X');
await page.keyboard.press('Escape');
await noMenu();
assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '更多操作');
console.log('PASS: arrows, Home/End, Enter, Escape and focus restoration');

await openMenu(108);
await page.keyboard.press('t');
await page.waitForSelector('.tag-input');
await page.keyboard.type('scdtx');
await page.mouse.move(410, 590);
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.querySelector('.tag-input').value), '代码scdtx', 'Editor keeps focus and treats shortcuts as text');
await page.fill('.tag-input', '已保存');
await page.keyboard.press('Enter');
await page.waitForFunction(() => !document.querySelector('.tag-editor'));
assert.deepEqual(await message(), { type: 'SET_TAB_TAG', tabId: 108, tag: { label: '已保存', tone: 'soft' } });
await openMenu(108);
await page.keyboard.press('t');
await page.fill('.tag-input', '取消的内容');
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.querySelector('.tag-editor'));
assert.equal(await page.evaluate(() => window.treeReview.getNodes().find(node => node.tabId === 108).manualTag.label), '已保存');
console.log('PASS: tag editor survives pointer leave, accepts shortcut letters, saves and cancels');

await openMenu();
await page.click('#typing-test');
await noMenu();
await page.hover('#tab-row-100');
await page.click('#tab-row-100 button[aria-label="更多操作"]');
assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-keyshortcuts')), 'S', 'Click still opens and focuses the menu');
await page.keyboard.press('Escape');

for (const width of [220, 320, 420]) {
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: 1, mobile: false });
  await page.evaluate(width => window.treeReview.setWidth(width - 16), width);
  await openMenu(108);
  assert(await page.evaluate(() => {
    const popup = document.querySelector('.tab-popover');
    const rect = popup.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
      && [...popup.querySelectorAll('button')].every(button => button.scrollWidth <= button.clientWidth);
  }), `Menu and hints fit ${width}px viewport`);
  await page.keyboard.press('Escape');
}
console.log('PASS: outside click, click fallback and 220/320/420px layout');
await openMenu();
console.log(await page.screenshot({ path: '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/tab-menu-hover-shortcuts.png' }));
console.log(await page.snapshot());
