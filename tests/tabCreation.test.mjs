import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    get state() { return state; },
    setState(next) { state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); },
    initial: createInitialState, message: handleMessage, refresh: tabFromChrome,
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ workspaceId = 'ws', nested = false, eventTiming = 'before', fail = false } = {}) {
  let onCreated;
  const calls = [];
  const event = { addListener() {} };
  const api = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? event : async () => undefined });
  let created;
  const chrome = { runtime: api, windows: api, alarms: api, notifications: api, sidePanel: api,
    storage: { local: { set: async () => {} } },
    tabs: { ...api, onCreated: { addListener(fn) { onCreated = fn; } }, onUpdated: event,
      onRemoved: event, onActivated: event, onMoved: event, onAttached: event, onDetached: event,
      query: async () => [{ id: 1, index: 4 }, { id: 2, index: 5 }, { id: 3, index: 6 }],
      create: async props => {
        calls.push(props);
        if (fail) throw new Error('creation refused');
        created = { id: 10, windowId: 1, index: props.index, url: 'chrome://newtab/', title: '新标签页', groupId: -1 };
        if (eventTiming === 'before') await onCreated(created);
        return created;
      }, group: async () => 7 },
    tabGroups: { ...api, onCreated: event, onUpdated: event, onRemoved: event, onMoved: event },
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const h = context.harness;
  const state = h.initial();
  const tab = (tabId, parentTabId, order) => ({ tabId, parentTabId, order, workspaceId, windowId: 1,
    title: `来源 ${tabId}`, url: 'https://example.com', active: false, collapsed: true, autoTag: null, manualTag: null });
  state.tabs = { 1: tab(1, nested ? 3 : null, 0), 2: tab(2, 1, 1), 3: tab(3, null, 2) };
  state.workspaces = workspaceId ? [{ id: 'ws', name: '测试', color: 'red', chromeGroupId: 7,
    windowId: 1, collapsed: false, activeTab: 'tree', todos: [], dividers: [{ id: 'divider' }],
    rootOrder: [{ kind: 'tab', tabId: nested ? 3 : 1 }, { kind: 'divider', id: 'divider' }] }] : [];
  state.widgets = []; state.panelOrder = [];
  h.setState(state);
  return { h, calls, lateEvent: () => onCreated(created) };
}

for (const workspaceId of ['ws', null]) for (const nested of [false, true]) for (const eventTiming of ['before', 'after']) {
  test(`sibling keeps hierarchy + provenance (${workspaceId}, nested=${nested}, event=${eventTiming})`, async () => {
    const { h, calls, lateEvent } = setup({ workspaceId, nested, eventTiming });
    const result = await h.message({ type: 'CREATE_SIBLING_TAB', sourceTabId: 1 });
    assert.equal(result.ok, true);
    if (eventTiming === 'after') await lateEvent();
    const node = h.state.tabs[10];
    assert.equal(node.parentTabId, nested ? 3 : null);
    assert.equal(node.workspaceId, workspaceId);
    assert.equal(node.createdFrom.tabId, 1);
    assert.equal(node.createdFrom.title, '来源 1');
    assert.equal(calls[0].index, 6, 'insert after the source and its child using real browser indexes');
    if (workspaceId && !nested) assert.deepEqual(Array.from(h.state.workspaces[0].rootOrder, e => e.kind === 'tab' ? e.tabId : e.id), [1, 10, 'divider', 3]);
    delete h.state.tabs[1];
    const refreshed = h.refresh({ id: 10, windowId: 1, index: 6, title: '导航后', url: 'https://new.test' }, node);
    assert.equal(refreshed.createdFrom.title, '来源 1', 'source survives navigation and source closure');
  });
}
test('child remains a child and expands its source', async () => {
  const { h } = setup();
  assert.equal((await h.message({ type: 'CREATE_CHILD_TAB', parentTabId: 1 })).ok, true);
  assert.equal(h.state.tabs[10].parentTabId, 1);
  assert.equal(h.state.tabs[10].createdFrom, undefined);
  assert.equal(h.state.tabs[1].collapsed, false);
});
test('missing source and refused browser creation do not create a tree entry', async () => {
  const { h } = setup({ fail: true });
  assert.equal((await h.message({ type: 'CREATE_SIBLING_TAB', sourceTabId: 99 })).ok, false);
  assert.equal((await h.message({ type: 'CREATE_SIBLING_TAB', sourceTabId: 1 })).ok, false);
  assert.equal(h.state.tabs[10], undefined);
});
