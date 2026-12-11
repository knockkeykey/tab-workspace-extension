// With Vite running on port 5186: ego-browser nodejs < tests/treeLayout.browser.mjs
import assert from 'node:assert/strict';

const task = await taskSpace('TabSpace 窄侧栏与深层树验收');
const page = (await task.pages())[0];
await page.goto('http://127.0.0.1:5186/tests/fixtures/treeLayout.html');
// A real, narrow browsing context exercises viewport clamping as well as container queries.
await page.evaluate(() => {
  const frame = document.createElement('iframe');
  frame.id = 'test-frame';
  frame.title = '侧栏测试';
  frame.src = `${location.href}?frame=1`;
  frame.style = 'width:220px;height:520px;border:0;display:block';
  document.body.replaceChildren(frame);
});
await page.waitForFunction(() => document.querySelector('iframe')?.contentWindow?.treeReview);
const checks = [];
const checkTreeAlignment = async () => {
  const errors = await page.evaluate(() => {
    const doc = document.querySelector('iframe').contentDocument;
    const view = doc.defaultView;
    return [...doc.querySelectorAll('.tree-children')].flatMap(children => {
      const toggle = children.previousElementSibling.querySelector('.tab-chevron').getBoundingClientRect();
      const guide = view.getComputedStyle(children, '::before');
      const guideCenter = children.getBoundingClientRect().left + parseFloat(guide.left) + parseFloat(guide.width) / 2;
      const errors = [Math.abs(guideCenter - (toggle.left + toggle.width / 2))];
      for (const row of children.querySelectorAll(':scope > .tree-branch > .tab-row')) {
        const connector = view.getComputedStyle(row, '::before');
        if (parseFloat(connector.width) <= 0) continue;
        const edge = row.querySelector('.tab-chevron, .tab-chevron-spacer').getBoundingClientRect().left;
        errors.push(Math.abs(row.getBoundingClientRect().left + parseFloat(connector.left) + parseFloat(connector.width) - edge));
      }
      return errors;
    });
  });
  assert(errors.length > 0 && errors.every(error => error < 0.5), `Tree guides align with toggles: ${JSON.stringify(errors)}`);
};
const openMenu = async (tabId) => {
  await page.hover(`#tab-row-${tabId}`);
  await page.click(`#tab-row-${tabId} button[aria-label="更多操作"]`);
};

for (const width of [220, 260, 320, 420]) {
  await page.evaluate((width) => {
    const frame = document.querySelector('iframe');
    frame.style.width = `${width}px`;
    frame.contentWindow.treeReview.setWidth(width - 16);
  }, width);
  const before = await page.evaluate(() => {
    const doc = document.querySelector('iframe').contentDocument;
    return [...doc.querySelectorAll('.tab-row')].map(row => ({
      id: row.id, title: row.querySelector('.tab-title').clientWidth,
      left: row.getBoundingClientRect().left, right: row.getBoundingClientRect().right,
    }));
  });
  assert(before.every(row => row.title >= 60), `Titles remain readable at ${width}px: ${JSON.stringify(before)}`);
  assert(before[8].left - before[0].left <= 49, 'Deep nesting has a bounded visual indent');
  await checkTreeAlignment();
  for (const row of before) {
    await page.hover(`#${row.id}`);
    const after = await page.evaluate(id => {
      const row = document.querySelector('iframe').contentDocument.getElementById(id);
      return row.querySelector('.tab-title').clientWidth;
    }, row.id);
    assert.equal(after, row.title, 'Hover must not steal title width');
  }
  checks.push(`layout + hover ${width}px`);
}

await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.reset(2));
await page.waitForSelector('#tab-row-102');
await page.waitForFunction(() => !document.querySelector('iframe').contentDocument.querySelector('.tree-list.is-removing'));
await checkTreeAlignment();
await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.reset());
await page.waitForSelector('#tab-row-108');
checks.push('tree guides align with parent toggles and child toggle edges at normal/compressed indentation');

// Narrow viewport, popup dismissal, keyboard navigation, and tag preview/save/cancel.
await page.evaluate(() => {
  const frame = document.querySelector('iframe');
  frame.style.width = '220px';
  frame.contentWindow.treeReview.setWidth(204);
});
await openMenu(108);
assert.equal(await page.evaluate(() => document.querySelector('iframe').contentDocument.activeElement.textContent), '新建同级标签页S');
await page.keyboard.press('ArrowDown');
assert.equal(await page.evaluate(() => document.querySelector('iframe').contentDocument.activeElement.textContent), '新建子标签页C');
await page.keyboard.press('Escape');
assert.equal(await page.evaluate(() => document.querySelector('iframe').contentDocument.activeElement.getAttribute('aria-label')), '更多操作');
await openMenu(108);
await page.click('loc=role:menuitem[name="手动设置标签"]');
await page.fill('.tag-input', '重要代码');
const preview = await page.evaluate(() => {
  const w = document.querySelector('iframe').contentWindow;
  const popup = w.document.querySelector('.tab-popover');
  const rect = popup.getBoundingClientRect();
  return {
    text: w.document.querySelector('#tab-row-108 .tab-title').title,
    fits: rect.left >= 0 && rect.right <= w.innerWidth && rect.top >= 0 && rect.bottom <= w.innerHeight,
    color: w.getComputedStyle(popup.querySelector('[data-tone="soft"]')).backgroundColor,
    messages: w.treeReview.messages,
  };
});
assert(preview.fits, 'Tag editor fits a 220px viewport');
assert(preview.text.includes('重要代码') && preview.text.split('\n').at(-1).split(' › ').length === 9,
  'Tooltip includes draft tag and full ancestry');
assert.notEqual(preview.color, 'rgba(0, 0, 0, 0)', 'Portalled editor retains workspace tag colors');
assert.equal(preview.messages.length, 0, 'Menu and draft editing do not activate tabs or save early');
await page.click('loc=role:button[name="取消"]');
assert(!(await page.evaluate(() => document.querySelector('iframe').contentDocument.querySelector('#tab-row-108 .tab-title').title)).includes('重要代码'));
await openMenu(108);
await page.click('loc=role:menuitem[name="手动设置标签"]');
await page.fill('.tag-input', '已保存');
await page.keyboard.press('Enter');
assert.equal(await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.getNodes().find(node => node.tabId === 108).manualTag.label), '已保存');
await openMenu(108);
await page.click('#tab-row-100 .tab-title');
assert.equal(await page.evaluate(() => document.querySelector('iframe').contentDocument.querySelector('.tab-popover')), null, 'Outside click dismisses');
checks.push('keyboard + outside dismissal + live tag preview/cancel/save + viewport clamping');

await openMenu(108);
await page.click('loc=role:menuitem[name*="新建同级标签页"]');
await openMenu(108);
await page.click('loc=role:menuitem[name="新建子标签页"]');
await openMenu(108);
await page.click('loc=role:menuitem[name="复制副本"]');
await openMenu(108);
await page.click('loc=role:menuitem[name="关闭标签"]');
await openMenu(100);
await page.click('loc=role:menuitem[name="关闭整棵子树"]');
const messages = await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.messages);
assert(messages.some(message => message.type === 'CREATE_SIBLING_TAB' && message.sourceTabId === 108));
assert(messages.some(message => message.type === 'CREATE_CHILD_TAB' && message.parentTabId === 108));
assert(messages.some(message => message.type === 'DUPLICATE_TAB' && message.tabId === 108));
assert(messages.some(message => message.type === 'CLOSE_TAB' && message.tabId === 108 && !message.includeSubtree));
assert(messages.some(message => message.type === 'CLOSE_TAB' && message.tabId === 100 && message.includeSubtree));
checks.push('new child + duplicate + close + close subtree message dispatch');

await page.evaluate(() => {
  const frame = document.querySelector('iframe');
  frame.style.width = '320px';
  frame.contentWindow.treeReview.setWidth(304);
  frame.contentWindow.treeReview.messages.length = 0;
});
// Real pointer-driven HTML drag-and-drop through the same handlers used by the extension.
await page.dragAndDrop('#tab-row-200 .tab-title', '#tab-row-108', {
  sourcePosition: { x: 10, y: 5 }, targetPosition: { x: 35, y: 29 },
});
let dragMessage = await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.messages.at(-1));
assert.equal(dragMessage?.type, 'MOVE_TAB');
assert.equal(dragMessage.targetParentTabId, 107, 'Bottom edge keeps the deep sibling parent');
await page.dragAndDrop('#tab-row-200 .tab-title', '#tab-row-108', {
  sourcePosition: { x: 10, y: 5 }, targetPosition: { x: 35, y: 16 },
});
dragMessage = await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.messages.at(-1));
assert.equal(dragMessage.targetParentTabId, 108, 'Middle of row nests under it');
await page.dragAndDrop('#tab-row-108 .tab-title', '#tab-row-108', {
  sourcePosition: { x: 10, y: 5 }, targetPosition: { x: -15, y: 29 },
  // The gutter becomes a target only after dragstart has rendered it.
  force: true,
});
dragMessage = await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.messages.at(-1));
assert.equal(dragMessage.tabId, 108);
assert.equal(dragMessage.targetParentTabId, 104, 'Left gutter maps to the rendered ancestor level');
assert.equal(dragMessage.referenceTabId, 105);
checks.push('pointer drag: sibling + nesting + outdent at compressed depth');

await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.messages.length = 0);
await page.dragAndDrop('#tab-row-100 .tab-title', '#tab-row-108', {
  sourcePosition: { x: 10, y: 5 }, targetPosition: { x: 35, y: 16 },
});
assert.equal(await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.messages.length), 0,
  'An ancestor cannot be nested into its own subtree');
await page.dragAndDrop('#tab-row-108 .tab-title', '#tab-row-108', {
  sourcePosition: { x: 10, y: 5 }, targetPosition: { x: -46, y: 29 }, force: true,
});
dragMessage = await page.evaluate(() => document.querySelector('iframe').contentWindow.treeReview.messages.at(-1));
assert.equal(dragMessage.type, 'REORDER_WORKSPACE_ITEM');
assert.equal(dragMessage.target.tabId, 100, 'Dragging to the root gutter promotes to root');
checks.push('drag: prevent cycles + promote to workspace root');

await page.evaluate(() => {
  const frame = document.querySelector('iframe');
  frame.style.height = '320px';
});
await openMenu(108);
const flip = await page.evaluate(() => {
  const w = document.querySelector('iframe').contentWindow;
  const popup = w.document.querySelector('.tab-popover').getBoundingClientRect();
  const anchor = w.document.querySelector('#tab-row-108 button[aria-label="更多操作"]').getBoundingClientRect();
  return { fits: popup.top >= 0 && popup.bottom <= w.innerHeight, above: popup.bottom <= anchor.top };
});
assert(flip.fits && flip.above, 'Bottom-row menu flips above its anchor');
await page.keyboard.press('Escape');
await page.evaluate(() => {
  const frame = document.querySelector('iframe');
  frame.style.height = '1000px';
  frame.contentWindow.treeReview.reset(24);
});
await page.waitForSelector('#tab-row-124');
assert(await page.evaluate(() => {
  const doc = document.querySelector('iframe').contentDocument;
  return doc.querySelector('#tab-row-124').getBoundingClientRect().left - doc.querySelector('#tab-row-100').getBoundingClientRect().left <= 49;
}), 'Even 25 levels stay within the indent budget');
checks.push('bottom menu flips + 25-level nesting remains bounded');

await page.evaluate(() => {
  const frame = document.querySelector('iframe');
  frame.style.height = '520px';
  frame.contentWindow.treeReview.reset();
});
await page.waitForSelector('#tab-row-108');
await page.evaluate(() => {
  const w = document.querySelector('iframe').contentWindow;
  w.treeReview.updateNode(200, { createdFrom: { tabId: 100, title: '创建时的标题' } });
});
await page.waitForSelector('.tab-origin-links g');
for (const width of [220, 320, 420]) {
  await page.evaluate(width => {
    const frame = document.querySelector('iframe');
    frame.style.width = `${width}px`;
    frame.contentWindow.treeReview.setWidth(width - 16);
  }, width);
  const origin = await page.evaluate(() => {
    const doc = document.querySelector('iframe').contentDocument;
    const source = doc.querySelector('#tab-row-100');
    const sibling = doc.querySelector('#tab-row-200');
    const link = doc.querySelector('.tab-origin-links g');
    return { aligned: source.getBoundingClientRect().left === sibling.getBoundingClientRect().left,
      linked: link.dataset.sourceTab === '100' && link.dataset.targetTab === '200',
      compact: sibling.offsetHeight === source.offsetHeight,
      noCaption: !sibling.textContent.includes('来自'),
      titleWidth: sibling.querySelector('.tab-title').clientWidth };
  });
  assert(origin.aligned && origin.linked && origin.compact && origin.noCaption && origin.titleWidth >= 60, JSON.stringify(origin));
  for (const tabId of [100, 200]) {
    await page.hover(`#tab-row-${tabId}`);
    const presentation = await page.evaluate(() => {
      const doc = document.querySelector('iframe').contentDocument;
      const view = doc.defaultView;
      const linked = [...doc.querySelectorAll('.tab-row.is-origin-related')];
      const source = doc.querySelector('#tab-row-100').getBoundingClientRect();
      const bracket = doc.querySelector('.tab-origin-links g').getBoundingClientRect();
      const tree = doc.querySelector('.tree-list').getBoundingClientRect();
      const toggle = doc.querySelector('#tab-row-100 .tab-chevron').getBoundingClientRect();
      return { count: linked.length, clearOfRow: bracket.right + 1 <= source.left,
        clearOfContent: bracket.right + 0.5 < toggle.left,
        noExtraIndent: source.left === tree.left && source.width === tree.width,
        insideViewport: bracket.left >= 0,
        noFrames: linked.every(row => view.getComputedStyle(row).boxShadow === 'none') };
    });
    assert(presentation.count === 2 && presentation.clearOfRow && presentation.clearOfContent && presentation.noExtraIndent && presentation.insideViewport && presentation.noFrames,
      `Relation bracket sits cleanly in the outer gutter without colliding with active bars or content at ${width}px: ${JSON.stringify(presentation)}`);
  }
}
await page.evaluate(() => {
  const frame = document.querySelector('iframe');
  frame.style.width = '320px';
  frame.contentWindow.treeReview.setWidth(304);
});
await page.hover('#tab-row-200');
assert.equal(await page.evaluate(() => document.querySelector('iframe').contentDocument.querySelectorAll('.tab-row.is-origin-related').length), 2, 'Hover highlights source and target together');

// Chained sibling origins (100 -> 200 -> 300) should share the same rail instead of shifting into a second lane.
await page.evaluate(() => {
  const w = document.querySelector('iframe').contentWindow;
  const nodes = w.treeReview.getNodes();
  nodes.push({
    ...nodes.find(n => n.tabId === 200),
    tabId: 300,
    order: 200,
    title: '链式同级标签页',
    createdFrom: { tabId: 200, title: '项目管理 · ONES' },
  });
  w.treeReview.updateNode(300, {});
});
await page.waitForSelector('.tab-origin-links g[data-source-tab="200"]');
const chained = await page.evaluate(() => {
  const doc = document.querySelector('iframe').contentDocument;
  const first = doc.querySelector('.tab-origin-links g[data-source-tab="100"] .origin-source-dot');
  const second = doc.querySelector('.tab-origin-links g[data-source-tab="200"] .origin-source-dot');
  const brackets = [...doc.querySelectorAll('.tab-origin-links g')].map(el => el.getBoundingClientRect());
  return {
    firstX: Number(first.getAttribute('cx')),
    secondX: Number(second.getAttribute('cx')),
    allInsideViewport: brackets.every(rect => rect.left >= 0),
  };
});
assert.equal(chained.firstX, chained.secondX, `Chained sibling origins should share the same x rail: ${JSON.stringify(chained)}`);
assert(chained.allInsideViewport, `Chained origin brackets stay inside viewport: ${JSON.stringify(chained)}`);

// Truly overlapping (non-chained) sibling ranges (100 -> 300 and 200 -> 400) should still separate into distinct lanes.
await page.evaluate(() => {
  const w = document.querySelector('iframe').contentWindow;
  const nodes = w.treeReview.getNodes();
  nodes.push({
    ...nodes.find(n => n.tabId === 200),
    tabId: 400,
    order: 300,
    title: '交叉重叠标签页',
    createdFrom: { tabId: 200, title: '项目管理 · ONES' },
  });
  w.treeReview.updateNode(200, { createdFrom: undefined });
  w.treeReview.updateNode(300, { createdFrom: { tabId: 100, title: '创建时的标题' } });
});
await page.waitForSelector('.tab-origin-links g[data-source-tab="200"][data-target-tab="400"]');
const overlapping = await page.evaluate(() => {
  const doc = document.querySelector('iframe').contentDocument;
  const first = doc.querySelector('.tab-origin-links g[data-source-tab="100"] .origin-source-dot');
  const second = doc.querySelector('.tab-origin-links g[data-source-tab="200"] .origin-source-dot');
  return {
    firstX: Number(first.getAttribute('cx')),
    secondX: Number(second.getAttribute('cx')),
  };
});
assert.notEqual(overlapping.firstX, overlapping.secondX, `Overlapping non-chained origins should separate lanes: ${JSON.stringify(overlapping)}`);

checks.push('sibling visual bracket, paired hover, no caption, same depth and row height at 220/320/420px');
checks.push('chained sibling origins share one rail; overlapping non-chained origins still split lanes');
console.log(JSON.stringify({ passed: checks }, null, 2));
console.log(await page.screenshot({
  path: '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs/tree-layout-verified.png',
  clip: { x: 0, y: 0, width: 340, height: 380 },
}));
