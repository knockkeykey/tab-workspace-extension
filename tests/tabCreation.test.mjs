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
    rootRows: buildWorkspaceRootRows,
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ workspaceId = 'ws', nested = false, eventTiming = 'before', fail = false, inheritedGroup = false } = {}) {
  let onCreated;
  let onUpdated;
  const calls = [];
  const timers = [];
  const event = { addListener() {} };
  const api = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? event : async () => undefined });
  let created;
  const chrome = { runtime: api, windows: api, alarms: api, notifications: api, sidePanel: api,
    storage: { local: { set: async () => {} } },
    tabs: { ...api, onCreated: { addListener(fn) { onCreated = fn; } }, onUpdated: { addListener(fn) { onUpdated = fn; } },
      onRemoved: event, onActivated: event, onMoved: event, onAttached: event, onDetached: event,
      query: async () => [{ id: 1, index: 4 }, { id: 2, index: 5 }, { id: 3, index: 6 }],
      get: async () => ({ ...created }),
      create: async props => {
        calls.push(props);
        if (fail) throw new Error('creation refused');
        created = { id: 10, windowId: props.windowId ?? 1, index: props.index ?? 7, url: 'chrome://newtab/', title: '新标签页', groupId: -1 };
        if (eventTiming === 'before') await onCreated(created);
        return created;
      }, group: async () => 7,
      ungroup: async id => {
        calls.push({ ungroup: id });
        // Chrome's create snapshot can precede its inherited group update.
        if (inheritedGroup) await onUpdated(id, { groupId: 7 }, { ...created, groupId: 7 });
        await onUpdated(id, { groupId: -1 }, { ...created, groupId: -1 });
      } },
    tabGroups: { ...api, onCreated: event, onUpdated: event, onRemoved: event, onMoved: event },
  };
  const context = vm.createContext({ chrome, console, URL,
    setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; }, clearTimeout() {} });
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
  return { h, calls, lateEvent: () => onCreated(created),
    finishGrouping: () => timers.filter(timer => timer.delay === 400).forEach(timer => timer.fn()),
    inheritedUpdate: () => {
      created.groupId = 7;
      return onUpdated(10, { groupId: 7 }, { ...created });
    } };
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

for (const eventTiming of ['before', 'after']) {
  test(`explicit ungrouped creation removes browser grouping and ignores queued inherited group updates (${eventTiming})`, async () => {
    const { h, calls, lateEvent, inheritedUpdate, finishGrouping } = setup({ eventTiming, inheritedGroup: true });
    const result = await h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: null, windowId: 1 });
    assert.equal(result.ok, true);
    assert.equal(result.tabId, 10);
    if (eventTiming === 'after') await lateEvent();
    await inheritedUpdate();
    assert.equal(h.state.tabs[10].workspaceId, null);
    assert.ok(calls.some(call => call.ungroup === 10), 'ungroup even when the create snapshot reports no group');
    assert.equal(h.state.tabs[10].parentTabId, null);
    assert.equal(h.state.tabs[10].windowId, 1);
    assert.ok(!h.state.workspaces[0].rootOrder.some(entry => entry.tabId === 10));
    finishGrouping();
    await inheritedUpdate();
    assert.equal(h.state.tabs[10].workspaceId, 'ws', 'later manual browser grouping still takes effect');
  });
}

test('workspace creation still appends a root tab to the requested workspace', async () => {
  const { h } = setup();
  const result = await h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: 'ws', windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(h.state.tabs[10].workspaceId, 'ws');
  assert.equal(h.state.tabs[10].parentTabId, null);
  assert.ok(h.state.workspaces[0].rootOrder.some(entry => entry.tabId === 10));
});

for (const eventTiming of ['before', 'after']) {
  for (const { rootOrder, dividers } of [
    { rootOrder: [], dividers: [] },
    { rootOrder: [{ kind: 'tab', tabId: 1 }], dividers: [] },
    { rootOrder: [], dividers: [{ id: 'divider' }] },
    { rootOrder: [{ kind: 'tab', tabId: 1 }], dividers: [{ id: 'divider' }] },
    { rootOrder: [{ kind: 'divider', id: 'divider' }], dividers: [{ id: 'divider' }] },
    { rootOrder: [{ kind: 'tab', tabId: 3 }, { kind: 'divider', id: 'divider' }, { kind: 'tab', tabId: 1 }], dividers: [{ id: 'divider' }] },
  ]) {
    test(`workspace new tab follows all existing rows (${eventTiming}, dividers=${dividers.length}, order=${JSON.stringify(rootOrder)})`, async () => {
      const { h, lateEvent } = setup({ eventTiming });
      const ws = h.state.workspaces[0];
      ws.rootOrder = structuredClone(rootOrder);
      ws.dividers = structuredClone(dividers);
      const visibleRows = () => Array.from(h.rootRows(Object.values(h.state.tabs), ws.dividers, ws.rootOrder),
        row => row.kind === 'tab' ? row.item.node.tabId : row.divider.id);
      const previousRows = visibleRows();

      const result = await h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: 'ws', windowId: 1 });
      assert.equal(result.ok, true);
      if (eventTiming === 'after') await lateEvent();

      assert.deepEqual(visibleRows(), [...previousRows, 10], 'keep every old row in place and append the new tab last');
      assert.equal(h.state.tabs[10].parentTabId, null);
      assert.equal(h.state.tabs[2].parentTabId, 1, 'existing child stays attached to its parent');
    });
  }
}
