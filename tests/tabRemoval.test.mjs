import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

async function load(path) {
  const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
}
const { buildWorkspaceRootRows, flattenTreeTabIds, removeTabFromTree } = await load('../src/shared/tree.ts');
const { createDemoRuntime } = await load('../src/demo/mockRuntime.ts');
const tab = (tabId, parentTabId, order) => ({ tabId, parentTabId, order, workspaceId: 'ws', windowId: 1 });
function fixture(rootOrder = []) {
  return {
    tabs: { 1: tab(1, null, 0), 2: tab(2, null, 1), 3: tab(3, 2, 30),
      4: tab(4, 2, 20), 5: tab(5, 3, 31), 6: tab(6, null, 3) },
    ws: { id: 'ws', rootOrder, dividers: [{ id: 'line' }] },
  };
}
const rowIds = (tabs, ws) => buildWorkspaceRootRows(Object.values(tabs), ws.dividers, ws.rootOrder)
  .map(row => row.kind === 'tab' ? row.item.node.tabId : row.divider.id);

for (const rootOrder of [[], [{ kind: 'tab', tabId: 1 }], [
  { kind: 'tab', tabId: 1 }, { kind: 'tab', tabId: 2 },
  { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: 6 },
]]) {
  test(`promoted roots replace their parent's slot, preserving child order and divider (${JSON.stringify(rootOrder)})`, () => {
    const { tabs, ws } = fixture(rootOrder);
    const expected = rowIds(tabs, ws).flatMap(id => id === 2 ? [4, 3] : [id]);
    removeTabFromTree(tabs, 2, ws);
    assert.deepEqual(rowIds(tabs, ws), expected);
    assert.equal(tabs[4].parentTabId, null);
    assert.equal(tabs[3].parentTabId, null);
    assert.equal(tabs[5].parentTabId, 3);
  });
}
test('nested children keep the deleted parent\'s sibling slot despite later browser indexes', () => {
  const { tabs, ws } = fixture();
  tabs[2].parentTabId = 1;
  tabs[6].parentTabId = 1;
  removeTabFromTree(tabs, 2, ws);
  const roots = buildWorkspaceRootRows(Object.values(tabs), [], ws.rootOrder).map(row => row.item);
  assert.deepEqual(flattenTreeTabIds(roots), [1, 4, 3, 5, 6]);
  assert.equal(tabs[4].parentTabId, 1);
});
test('closing a whole subtree leaves other rows and dividers in place', () => {
  const { tabs, ws } = fixture();
  for (const id of [2, 4, 3, 5]) removeTabFromTree(tabs, id, ws, false);
  assert.deepEqual(rowIds(tabs, ws), [1, 6, 'line']);
});
test('demo close uses the same ordering and undo restores the original tree', async () => {
  globalThis.window = { setInterval: () => 1, clearInterval() {} };
  const { tabs, ws } = fixture([{ kind: 'tab', tabId: 1 }]);
  const runtime = createDemoRuntime({ tabs, workspaces: [ws], widgets: [], archives: [], panelOrder: [], settings: {} });
  const before = rowIds(tabs, ws);
  await runtime.bridge.sendMessage({ type: 'CLOSE_TAB', tabId: 2 });
  let state = runtime.getState();
  assert.deepEqual(rowIds(state.tabs, state.workspaces[0]), before.flatMap(id => id === 2 ? [4, 3] : [id]));
  await runtime.bridge.sendMessage({ type: 'UNDO' });
  state = runtime.getState();
  assert.deepEqual(rowIds(state.tabs, state.workspaces[0]), before);
  assert.equal(state.tabs[3].parentTabId, 2);
  runtime.destroy();
});
