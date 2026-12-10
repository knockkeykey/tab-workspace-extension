import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    initial: createInitialState, message: handleMessage, refresh: tabFromChrome,
    deduplicate: tryDeduplicateTab, cleanup: planWorkspaceCleanup, plan: planSmartOrganize,
    restore: restoreWorkspaceTabs, load: loadAppState, entry: createHistoryEntry,
    subtree: collectSubtreeIds, syncGroup: syncTabsToChromeGroup,
    get state() { return state; }, get history() { return history; },
    setState(next) { state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); },
    setHistory(next) { history = next; },
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});
const copy = value => JSON.parse(JSON.stringify(value));

function setup({ workspaceId = 'ws' } = {}) {
  const calls = [];
  const storage = {};
  const listeners = {};
  const inert = new Proxy({}, { get: (_, key) => String(key).startsWith('on')
    ? { addListener(fn) { listeners[key] = fn; } }
    : async (...args) => { calls.push([key, ...args]); } });
  const chrome = {
    runtime: new Proxy(inert, { get: (target, key) => key === 'sendMessage' ? async () => {} : target[key] }),
    windows: inert, tabGroups: inert, sidePanel: inert, alarms: inert, notifications: inert,
    storage: { local: {
      get: async () => copy(storage), set: async value => Object.assign(storage, copy(value)),
    } },
    tabs: new Proxy({}, { get: (_, key) => {
      if (String(key).startsWith('on')) return { addListener(fn) { listeners[key] = fn; } };
      if (key === 'query') return async () => [];
      return async (...args) => { calls.push([key, ...args]); };
    } }),
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const h = context.harness;
  const state = h.initial();
  const tab = (tabId, parentTabId) => ({ tabId, parentTabId, workspaceId, windowId: 1,
    order: tabId, url: `https://example.test/${tabId}`, title: `Page ${tabId}`,
    active: false, audible: false, collapsed: false, manualTag: null, autoTag: null, domainTag: null, openedExternally: false });
  state.tabs = { 1: tab(1, null), 2: tab(2, 1), 3: tab(3, 2), 4: tab(4, null) };
  state.workspaces = workspaceId ? [{ id: 'ws', name: 'Test', windowId: 1, chromeGroupId: null,
    color: 'blue', todos: [], dividers: [], rootOrder: [{ kind: 'tab', tabId: 1 }, { kind: 'tab', tabId: 4 }] }] : [];
  h.setState(state);
  calls.length = 0;
  return { h, state, calls, storage, listeners };
}

for (const workspaceId of ['ws', null]) {
  test(`pin persists through navigation and storage reload (${workspaceId})`, async () => {
    const { h, state } = setup({ workspaceId });
    assert.equal((await h.message({ type: 'SET_TAB_POSITION_PINNED', tabId: 2, pinned: true })).ok, true);
    assert.equal(state.tabs[2].parentTabId, 1);
    assert.equal(state.tabs[2].order, 2);
    assert.equal(h.refresh({ id: 2, windowId: 1, index: 99, url: 'https://new.test/', title: 'New' }, state.tabs[2]).positionPinned, true);
    assert.equal((await h.load()).tabs[2].positionPinned, true);
    assert.equal(h.history.undo.length, 0, 'pin cannot be implicitly undone by general history');
  });
}

for (const [name, message] of [
  ['single close', { type: 'CLOSE_TAB', tabId: 2 }],
  ['subtree close', { type: 'CLOSE_TAB', tabId: 1, includeSubtree: true }],
  ['ancestor close that would promote the pin', { type: 'CLOSE_TAB', tabId: 1 }],
  ['move', { type: 'MOVE_TAB', tabId: 2, targetWorkspaceId: null, targetParentTabId: null }],
  ['ancestor move', { type: 'MOVE_TAB', tabId: 1, targetWorkspaceId: null, targetParentTabId: null }],
  ['root reorder', { type: 'REORDER_WORKSPACE_ITEM', workspaceId: 'ws', item: { kind: 'tab', tabId: 1 }, target: { kind: 'tab', tabId: 4 }, position: 'after' }],
  ['create workspace from pin', { type: 'CREATE_WORKSPACE_WITH_TAB', tabId: 2 }],
  ['archive', { type: 'ARCHIVE_WORKSPACE', workspaceId: 'ws' }],
  ['dissolve and close', { type: 'DELETE_WORKSPACE', workspaceId: 'ws', closeTabs: true }],
  ['dissolve and retain', { type: 'DELETE_WORKSPACE', workspaceId: 'ws', closeTabs: false }],
  ['move workspace', { type: 'MOVE_WORKSPACE_TO_WINDOW', workspaceId: 'ws', targetWindowId: 2 }],
  ['organize workspace', { type: 'QUICK_ORGANIZE_WORKSPACE', workspaceId: 'ws' }],
  ['AI organize', { type: 'APPLY_AI_ORGANIZE_WORKSPACE', workspaceId: 'ws', sections: [] }],
  ['stale cleanup selection', { type: 'EXECUTE_WORKSPACE_CLEANUP', workspaceId: 'ws', tabIds: [2, 4] }],
]) {
  test(`${name} rejects before any browser side effects`, async () => {
    const { h, state, calls } = setup();
    await h.message({ type: 'SET_TAB_POSITION_PINNED', tabId: 2, pinned: true });
    const before = copy(state);
    const result = await h.message(message);
    assert.equal(result.ok, false);
    assert.match(result.error, /解除固定/);
    assert.deepEqual(copy(h.state), before);
    assert.deepEqual(calls, []);
  });
}

test('children remain independent and unpin restores closure', async () => {
  const { h, state, calls } = setup();
  await h.message({ type: 'SET_TAB_POSITION_PINNED', tabId: 2, pinned: true });
  assert.equal((await h.message({ type: 'CLOSE_TAB', tabId: 3 })).ok, true);
  assert.equal(state.tabs[3], undefined);
  assert.equal(state.tabs[2].positionPinned, true);
  await h.message({ type: 'SET_TAB_POSITION_PINNED', tabId: 2, pinned: false });
  assert.equal((await h.message({ type: 'CLOSE_TAB', tabId: 2 })).ok, true);
  assert.equal(state.tabs[2], undefined);
  assert.deepEqual(copy(calls), [['remove', [3]], ['remove', [2]]]);
});

test('automatic dedup never closes a pinned page or its ancestor after navigation', async () => {
  const { h, state, calls } = setup();
  state.settings.dedupEnabled = true;
  state.tabs[1].url = state.tabs[2].url = state.tabs[4].url;
  state.tabs[2].positionPinned = true;
  assert.equal(await h.deduplicate(2, state.tabs[2].url), false);
  assert.equal(await h.deduplicate(1, state.tabs[1].url), false);
  assert.deepEqual(calls, []);
});

test('cleanup omits a pinned stale duplicate and retains unrelated candidates', () => {
  const { h, state } = setup();
  state.tabs[2].positionPinned = true;
  state.tabs[2].parentTabId = null;
  state.tabs[3].parentTabId = null;
  for (const tab of Object.values(state.tabs)) { tab.url = 'https://duplicate.test/'; tab.lastAccessed = 1; }
  const plan = h.cleanup('ws', Object.values(state.tabs), state.settings);
  assert.ok(!plan.candidates.some(tab => tab.tabId === 2));
  assert.ok(plan.candidates.length > 0);
});

test('ungrouped smart planning skips pins and their ancestors, leaving children independent', () => {
  const { h, state } = setup({ workspaceId: null });
  state.tabs[2].positionPinned = true;
  state.settings.smartGroupRules = [{ id: 'rule', name: 'Docs', enabled: true, tagRuleIds: [], domainKeywords: ['example.test'] }];
  const ids = Array.from(h.plan(state), group => Array.from(group.tabs, tab => tab.tabId)).flat();
  assert.deepEqual(ids, [3, 4]);
});

for (const direction of ['undo', 'redo']) for (const kind of ['creation', 'position', 'rootOrder']) {
  test(`${direction} cannot bypass a later pin (${kind})`, async () => {
    const { h, state, calls } = setup();
    const previous = copy(state);
    if (kind === 'creation') { delete previous.tabs[2]; delete previous.tabs[3]; }
    if (kind === 'position') previous.tabs[2].parentTabId = 4;
    if (kind === 'rootOrder') previous.workspaces[0].rootOrder.reverse();
    const entry = direction === 'undo' ? h.entry(previous, state, 'Earlier action') : h.entry(state, previous, 'Earlier action');
    h.setHistory({ undo: direction === 'undo' ? [entry] : [], redo: direction === 'redo' ? [entry] : [] });
    await h.message({ type: 'SET_TAB_POSITION_PINNED', tabId: 2, pinned: true });
    const before = copy(h.state);
    const result = await h.message({ type: direction.toUpperCase() });
    assert.equal(result.ok, false);
    assert.match(result.error, /解除固定/);
    assert.deepEqual(copy(h.state), before);
    assert.equal(h.history[direction].length, 1, 'blocked history remains retryable after unpin');
    assert.deepEqual(calls, []);
  });
}

test('browser tab reordering preserves the saved fixed tree position', async () => {
  const { h, state, listeners } = setup({ workspaceId: null });
  await h.message({ type: 'SET_TAB_POSITION_PINNED', tabId: 2, pinned: true });
  await listeners.onMoved(2, { toIndex: 90 });
  await listeners.onMoved(1, { toIndex: 91 });
  assert.equal(state.tabs[2].order, 2);
  assert.equal(state.tabs[1].order, 1);
});

test('restart URL matching preserves pin after browser IDs change', () => {
  const { h, state } = setup();
  state.workspaces[0].chromeGroupId = 7;
  state.tabs[2].positionPinned = true;
  const live = Object.values(state.tabs).map(tab => ({ id: tab.tabId + 10, windowId: 1,
    index: tab.order, groupId: state.workspaces[0].chromeGroupId, url: tab.url }));
  const restored = h.restore(state, live);
  assert.equal(restored.get(12).positionPinned, true);
  assert.equal(restored.get(12).parentTabId, 11);
});

for (const target of [
  { targetWorkspaceId: 'missing', targetParentTabId: null },
  { targetWorkspaceId: null, targetParentTabId: 2 },
  { targetWorkspaceId: 'ws', targetParentTabId: 99 },
  { targetWorkspaceId: 'ws', targetParentTabId: null, referenceTabId: 3, position: 'after' },
]) {
  test(`invalid move cannot leave cross-workspace or dangling ownership (${JSON.stringify(target)})`, async () => {
    const { h, state } = setup();
    const before = copy({ tabs: state.tabs, workspaces: state.workspaces });
    assert.equal((await h.message({ type: 'MOVE_TAB', tabId: 4, ...target })).ok, false);
    assert.deepEqual(copy({ tabs: state.tabs, workspaces: state.workspaces }), before);
  });
}

test('a corrupt parent link from another workspace never joins a subtree close', async () => {
  const { h, state, calls } = setup();
  state.tabs[3].workspaceId = 'other';
  assert.deepEqual([...h.subtree(state.tabs, 1)], [1, 2]);
  assert.equal((await h.message({ type: 'CLOSE_TAB', tabId: 1, includeSubtree: true })).ok, true);
  assert.ok(state.tabs[3]);
  assert.deepEqual(copy(calls.find(call => call[0] === 'remove')[1]), [1, 2]);
});

test('deduplication never closes a page because the same URL exists in another workspace', async () => {
  const { h, state, calls } = setup();
  state.settings.dedupEnabled = true;
  state.tabs[3].workspaceId = 'other';
  state.tabs[3].url = state.tabs[1].url;
  assert.equal(await h.deduplicate(1, state.tabs[1].url), false);
  assert.deepEqual(calls, []);
});

test('a grouping request cannot take IDs currently owned by another workspace', async () => {
  const { h, state, calls } = setup();
  state.workspaces[0].chromeGroupId = 7;
  state.tabs[3].workspaceId = 'other';
  assert.equal(await h.syncGroup(state.workspaces[0], [1, 3]), true);
  assert.deepEqual(copy(calls.find(call => call[0] === 'group')[1].tabIds), [1]);
});
