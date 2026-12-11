import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    get state() { return state; }, get history() { return history; },
    setState(next) { state = next; initPromise = Promise.resolve(); registerTrackedWindow(1, true); registerTrackedWindow(2); },
    restart() { initPromise = null; history = { undo: [], redo: [] }; },
    settleGroups() { internalGroupingTabs.clear(); internalMovingTabs.clear(); internalActiveTabMoves.clear(); internalMovingSourceWindows.clear(); },
    initial: createInitialState, message: handleMessage,
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ sessions = true, lateClose = false, loadingRestore = false, restoredGroupId = -1, restoreWindowId } = {}) {
  const listeners = {};
  const events = (prefix) => Object.fromEntries([
    'onInstalled', 'onStartup', 'onMessage', 'onCreated', 'onUpdated', 'onRemoved',
    'onActivated', 'onMoved', 'onAttached', 'onDetached', 'onFocusChanged',
  ].map((name) => [name, { addListener(fn) { listeners[`${prefix}.${name}`] = fn; } }]));
  const inert = new Proxy({}, { get: (_, name) => String(name).startsWith('on') ? { addListener() {} } : async () => {} });
  const live = new Map();
  const groups = new Map([[7, { id: 7, title: '工作', color: 'red', windowId: 1 }]]);
  const wins = new Set([1, 2]);
  const recent = [];
  const local = {};
  const sessionStorage = {};
  const pendingEvents = [];
  const calls = [];
  let nextId = 100;
  let nextGroup = 8;
  let failCreate = false;
  let failGroup = false;
  let refusedCloseIds = [];
  let refuseNextCrossWindowMoveAfter;
  let focusedWindowId = 1;
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const event = async (name, ...args) => { if (listeners[name]) await listeners[name](...copy(args)); };
  const byWindow = (windowId) => [...live.values()].filter((tab) => tab.windowId === windowId).sort((a, b) => a.index - b.index);
  const reindex = (windowId) => byWindow(windowId).forEach((tab, index) => { tab.index = index; });
  const makeTab = (id, windowId, index, groupId = -1) => ({ id, windowId, index, groupId, url: `https://example.test/${id}`, title: `页面 ${id}`, active: false, status: 'complete' });
  const storage = (data) => ({
    get: async (key) => ({ [key]: data[key] === undefined ? undefined : copy(data[key]) }),
    set: async (values) => Object.assign(data, copy(values)),
  });
  const chrome = {
    runtime: { ...events('runtime'), sendMessage: async () => {} },
    alarms: inert, notifications: inert, sidePanel: inert,
    storage: { local: storage(local), session: storage(sessionStorage) },
    windows: {
      ...events('windows'), WINDOW_ID_NONE: -1,
      get: async (id) => { if (!wins.has(id)) throw new Error('missing window'); return { id, type: 'normal', incognito: false }; },
      getAll: async () => [...wins].map((id) => ({ id, type: 'normal', focused: id === focusedWindowId, incognito: false })),
      update: async (id, props) => {
        if (!wins.has(id)) throw new Error('missing window');
        if (props.focused) focusedWindowId = id;
        calls.push(['windowUpdate', id, props]);
        return { id, focused: id === focusedWindowId };
      },
      create: async () => {
        const id = Math.max(...wins) + 1;
        wins.add(id);
        const tab = makeTab(nextId++, id, 0);
        live.set(tab.id, tab);
        return { id, tabs: [copy(tab)] };
      },
    },
    tabGroups: {
      ...events('tabGroups'), TAB_GROUP_ID_NONE: -1,
      get: async (id) => { if (!groups.has(id)) throw new Error('missing group'); return copy(groups.get(id)); },
      update: async (id, props) => { Object.assign(groups.get(id), props); },
      query: async () => [...groups.values()].map(copy),
    },
    tabs: {
      ...events('tabs'),
      query: async (query) => [...live.values()].filter((tab) => query.windowId === undefined || query.windowId === tab.windowId).map(copy),
      get: async (id) => { if (!live.has(id)) throw new Error('missing tab'); return copy(live.get(id)); },
      update: async (id, props) => {
        const tab = live.get(id);
        if (!tab) throw new Error('missing tab');
        if (props.active) {
          for (const candidate of byWindow(tab.windowId)) candidate.active = candidate.id === id;
          await event('tabs.onActivated', { tabId: id, windowId: tab.windowId });
        }
        calls.push(['tabUpdate', id, props]);
        return copy(tab);
      },
      create: async (props) => {
        if (failCreate) throw new Error('creation refused');
        const windowId = props.windowId ?? 1;
        const tab = { ...makeTab(nextId++, windowId, props.index ?? byWindow(windowId).length), url: props.url ?? 'chrome://newtab/' };
        live.set(tab.id, tab);
        await event('tabs.onCreated', tab);
        calls.push(['create', tab.id]);
        return copy(tab);
      },
      remove: async (ids) => {
        for (const id of Array.isArray(ids) ? ids : [ids]) {
          if (refusedCloseIds.includes(id)) throw new Error('closure refused');
          const tab = live.get(id);
          if (!tab) throw new Error('missing tab');
          recent.unshift({ ...copy(tab), sessionId: `session-${nextId++}` });
          live.delete(id);
          reindex(tab.windowId);
          const notify = () => event('tabs.onRemoved', id, { windowId: tab.windowId, isWindowClosing: false });
          if (lateClose) pendingEvents.push(notify); else await notify();
          calls.push(['remove', id]);
        }
      },
      group: async ({ tabIds, groupId, createProperties }) => {
        if (failGroup) throw new Error('group refused');
        for (const id of tabIds) if (!live.has(id)) throw new Error('missing tab');
        const id = groupId ?? nextGroup++;
        if (!groups.has(id)) groups.set(id, { id, windowId: createProperties.windowId, title: '', color: 'blue' });
        for (const tabId of tabIds) live.get(tabId).groupId = id;
        return id;
      },
      ungroup: async (ids) => { for (const id of Array.isArray(ids) ? ids : [ids]) if (live.has(id)) live.get(id).groupId = -1; },
      move: async (ids, props) => {
        let moving = (Array.isArray(ids) ? ids : [ids]).map((id) => live.get(id));
        if (moving.some((tab) => !tab)) throw new Error('missing tab');
        const targetWindow = props.windowId ?? moving[0].windowId;
        const partial = refuseNextCrossWindowMoveAfter !== undefined && moving.some(tab => tab.windowId !== targetWindow);
        if (partial) {
          moving = moving.slice(0, refuseNextCrossWindowMoveAfter);
          refuseNextCrossWindowMoveAfter = undefined;
        }
        const others = byWindow(targetWindow).filter((tab) => !moving.includes(tab));
        const index = props.index < 0 ? others.length : Math.min(props.index, others.length);
        for (const tab of moving) { if (tab.windowId !== targetWindow) tab.groupId = -1; tab.windowId = targetWindow; }
        others.splice(index, 0, ...moving);
        others.forEach((tab, i) => { tab.index = i; });
        calls.push(['move', moving.map((tab) => tab.id), props]);
        if (partial) throw new Error('partial move refused');
        return copy(moving);
      },
    },
  };
  if (sessions) chrome.sessions = {
    getRecentlyClosed: async () => recent.map((tab) => ({ tab: { ...copy(tab), windowId: 0 }, lastModified: 0 })),
    restore: async (sessionId) => {
      const index = recent.findIndex((tab) => tab.sessionId === sessionId);
      if (index < 0) throw new Error('session expired');
      const saved = recent.splice(index, 1)[0];
      const tab = { ...saved, id: nextId++, groupId: restoredGroupId, windowId: restoreWindowId ?? saved.windowId, active: true };
      delete tab.sessionId;
      for (const candidate of byWindow(tab.windowId)) candidate.active = false;
      focusedWindowId = tab.windowId;
      live.set(tab.id, tab);
      await event('tabs.onCreated', loadingRestore ? { ...tab, url: '', status: 'loading' } : tab);
      if (loadingRestore) await event('tabs.onUpdated', tab.id, { url: tab.url }, tab);
      calls.push(['restore', tab.id]);
      return { tab: copy(tab) };
    },
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const h = context.harness;
  const state = h.initial();
  const ws = (id, windowId, chromeGroupId) => ({ id, name: id === 'ws' ? '工作' : '其他', color: 'red', windowId, chromeGroupId,
    collapsed: false, activeTab: 'tree', todos: [], dividers: [], rootOrder: [], createdAt: 1, updatedAt: 1 });
  state.workspaces = [ws('ws', 1, 7), ws('other', 2, null)];
  state.panelOrder = state.workspaces.map(({ id }) => ({ kind: 'workspace', id }));
  for (const [id, windowId, order, parentTabId] of [[1, 1, 0, null], [2, 1, 1, 1], [3, 1, 2, null]]) {
    const ct = makeTab(id, windowId, order, id === 3 ? -1 : 7);
    live.set(id, ct);
    state.tabs[id] = { tabId: id, windowId, order, parentTabId, workspaceId: id === 3 ? null : 'ws', url: ct.url, title: ct.title,
      active: false, collapsed: false, manualTag: null, autoTag: null, openedExternally: false, discarded: false, audible: false, muted: false };
  }
  state.workspaces[0].rootOrder = [{ kind: 'tab', tabId: 1 }];
  h.setState(state);
  sessionStorage.tabspace_layout_session = true;
  return { h, live, wins, calls, sessionStorage, event, chrome,
    refuseClosing: ids => { refusedCloseIds = ids; },
    refuseMoveAfter: count => { refuseNextCrossWindowMoveAfter = count; },
    failCreation: () => { failCreate = true; }, failGrouping: () => { failGroup = true; },
    allowGrouping: () => { failGroup = false; },
    flush: async () => { for (const notify of pendingEvents.splice(0)) await notify(); } };
}

const tag = (tabId, label) => ({ type: 'SET_TAB_TAG', tabId, tag: { label, tone: 'soft' } });
const plain = (value) => JSON.parse(JSON.stringify(value));

for (const sessions of [true, false]) for (const closeActive of [true, false]) {
  test(`undo close keeps the current page selected through repeated undo/redo (sessions=${sessions}, close active=${closeActive})`, async () => {
    const { h, live, chrome } = setup({ sessions });
    await chrome.tabs.update(3, { active: true });
    if (closeActive) await chrome.tabs.update(1, { active: true });
    await h.message({ type: 'CLOSE_TAB', tabId: 1, includeSubtree: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await h.message({ type: 'UNDO' })).ok, true);
      assert.equal(live.get(3).active, true);
      assert.equal(h.state.tabs[3].active, true);
      assert.equal(Object.values(h.state.tabs).filter(tab => tab.active).length, 1);
      if (attempt === 0) assert.equal((await h.message({ type: 'REDO' })).ok, true);
    }
  });
}

for (const failGroup of [false, true]) {
  test(`session restore into another window preserves both selections and focused window (group failure=${failGroup})`, async () => {
    const { h, live, chrome, failGrouping } = setup({ restoreWindowId: 2 });
    await chrome.tabs.update(3, { active: true });
    live.set(4, { ...live.get(3), id: 4, windowId: 2, active: true });
    await h.message({ type: 'CLOSE_TAB', tabId: 1, includeSubtree: true });
    if (failGroup) failGrouping();
    assert.equal((await h.message({ type: 'UNDO' })).ok, !failGroup);
    assert.equal(live.get(3).active, true);
    assert.equal(live.get(4).active, true);
    assert.equal((await chrome.windows.getAll()).find(win => win.focused).id, 1);
  });
}

for (const external of [false, true]) for (const loadingRestore of [false, true]) {
  test(`native reopen after moving under an ungrouped parent cannot return to the old Chrome group (external close=${external}, loading=${loadingRestore})`, async () => {
    const { h, live, chrome, event } = setup({ restoredGroupId: 7, loadingRestore });
    await h.message(tag(1, '移动后保留'));
    await h.message({ type: 'MOVE_TAB', tabId: 1, targetWorkspaceId: null, targetParentTabId: 3 });
    assert.equal(h.state.tabs[1].workspaceId, null);
    assert.equal(h.state.tabs[1].parentTabId, 3);
    if (external) await chrome.tabs.remove(1);
    else await h.message({ type: 'CLOSE_TAB', tabId: 1 });
    const { tab } = await chrome.sessions.restore((await chrome.sessions.getRecentlyClosed())[0].tab.sessionId);
    assert.equal(live.get(tab.id).groupId, -1, 'native restoration must remove the stale browser group');
    h.settleGroups();
    await event('tabs.onUpdated', tab.id, { groupId: 7 }, { ...live.get(tab.id), groupId: 7 });
    assert.equal(h.state.tabs[tab.id].workspaceId, null);
    assert.equal(h.state.tabs[tab.id].parentTabId, 3);
    assert.equal(h.state.tabs[tab.id].manualTag.label, '移动后保留');
    assert.equal(h.state.tabs[2].parentTabId, tab.id);
    assert.equal(h.state.tabs[2].workspaceId, null);
    // A second close/restore must use the current placement and remapped IDs too.
    await h.message({ type: 'CLOSE_TAB', tabId: tab.id });
    const again = (await chrome.sessions.restore((await chrome.sessions.getRecentlyClosed())[0].tab.sessionId)).tab;
    assert.equal(live.get(again.id).groupId, -1);
    assert.equal(h.state.tabs[again.id].workspaceId, null);
    assert.equal(h.state.tabs[again.id].parentTabId, 3);
    assert.equal(h.state.tabs[2].parentTabId, again.id);
    assert.equal((await h.message({ type: 'UNDO' })).ok, true);
    assert.equal(h.state.tabs[again.id].workspaceId, null);
    assert.equal(h.state.tabs[again.id].parentTabId, 3);
  });
}

test('native reopen restores the original workspace, tag, parent and divider slot', async () => {
  const { h, live, chrome } = setup();
  h.state.tabs[2].manualTag = { label: '保留', tone: 'soft' };
  await chrome.tabs.remove(2);
  const { tab } = await chrome.sessions.restore((await chrome.sessions.getRecentlyClosed())[0].tab.sessionId);
  assert.equal(h.state.tabs[tab.id].workspaceId, 'ws');
  assert.equal(h.state.tabs[tab.id].parentTabId, 1);
  assert.equal(h.state.tabs[tab.id].manualTag.label, '保留');
  assert.equal(live.get(tab.id).groupId, 7);
});

test('native reopen followed by undo/redo reuses the reopened tab without losing metadata', async () => {
  const { h, live, chrome } = setup();
  await h.message(tag(1, '保留'));
  await h.message({ type: 'CLOSE_TAB', tabId: 1 });
  const { tab } = await chrome.sessions.restore((await chrome.sessions.getRecentlyClosed())[0].tab.sessionId);
  const count = live.size;
  assert.equal((await h.message({ type: 'UNDO' })).ok, true);
  assert.equal(live.size, count, 'undo must not open a duplicate of a natively restored tab');
  assert.equal(h.state.tabs[2].parentTabId, tab.id);
  assert.equal((await h.message({ type: 'UNDO' })).ok, true);
  assert.equal(h.state.tabs[tab.id].manualTag, null);
  assert.equal((await h.message({ type: 'REDO' })).ok, true);
  assert.equal(h.state.tabs[tab.id].manualTag.label, '保留');
});

test('delayed ungroup events after native restoration cannot erase the recovered tree', async () => {
  const { h, live, chrome, event } = setup();
  await chrome.tabs.remove(1);
  const { tab } = await chrome.sessions.restore((await chrome.sessions.getRecentlyClosed())[0].tab.sessionId);
  h.settleGroups();
  await event('tabs.onUpdated', tab.id, { groupId: -1 }, { ...live.get(tab.id), groupId: -1 });
  await event('tabs.onUpdated', 2, { groupId: -1 }, { ...live.get(2), groupId: -1 });
  assert.equal(h.state.tabs[tab.id].workspaceId, 'ws');
  assert.equal(h.state.tabs[2].workspaceId, 'ws');
  assert.equal(h.state.tabs[2].parentTabId, tab.id);
});

test('updates to another matching URL cannot steal an already undone tab layout', async () => {
  const { h, live, chrome, event } = setup();
  h.state.tabs[3].url = live.get(3).url = h.state.tabs[2].url;
  await h.message({ type: 'CLOSE_TAB', tabId: 2 });
  await h.message({ type: 'UNDO' });
  const restored = Object.values(h.state.tabs).find(tab => tab.parentTabId === 1);
  await event('tabs.onUpdated', 3, { audible: false }, live.get(3));
  assert.equal(h.state.tabs[3].workspaceId, null);
  assert.equal(h.state.tabs[3].parentTabId, null);
  assert.equal(h.state.tabs[restored.tabId].parentTabId, 1);
});

test('undoing a legacy close record cannot regroup unrelated tabs or erase workspace metadata', async () => {
  const { h } = setup();
  await h.message({ type: 'CLOSE_TAB', tabId: 1 });
  h.history.undo.at(-1).tabs.push({ id: '3', before: { workspaceId: 'ws', order: 20 }, after: { workspaceId: null, order: 1 } });
  h.state.workspaces[0].todos.push({ id: 'todo', text: '保留待办', completed: false });
  assert.equal((await h.message({ type: 'UNDO' })).ok, true);
  assert.equal(h.state.tabs[3].workspaceId, null, 'unrelated browser regrouping must not be replayed');
  assert.equal(h.state.workspaces[0].todos[0].text, '保留待办');
});

for (const loadingRestore of [false, true]) {
  test(`native reopen keeps divider slot after other root edits (loading=${loadingRestore})`, async () => {
    const { h, live, chrome } = setup({ loadingRestore });
    h.state.tabs[3].workspaceId = 'ws'; live.get(3).groupId = 7;
    h.state.workspaces[0].dividers = [{ id: 'line', label: '分类' }];
    h.state.workspaces[0].rootOrder = [{ kind: 'tab', tabId: 1 }, { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: 3 }];
    await chrome.tabs.remove(3);
    h.state.workspaces[0].rootOrder.unshift({ kind: 'divider', id: 'new-line' });
    h.state.workspaces[0].dividers.push({ id: 'new-line', label: '新分类' });
    const { tab } = await chrome.sessions.restore((await chrome.sessions.getRecentlyClosed())[0].tab.sessionId);
    assert.deepEqual(plain(h.state.workspaces[0].rootOrder), [
      { kind: 'divider', id: 'new-line' }, { kind: 'tab', tabId: 1 },
      { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: tab.id },
    ]);
  });
}

test('opening a closed URL normally does not steal its layout; native restore survives worker restart', async () => {
  const { h, live, chrome } = setup();
  await chrome.tabs.remove(2);
  const normal = await chrome.tabs.create({ url: 'https://example.test/2', windowId: 1 });
  assert.equal(h.state.tabs[normal.id].workspaceId, null);
  await h.message(tag(1, '保存状态'));
  h.restart();
  await h.message({ type: 'GET_STATE' });
  const { tab } = await chrome.sessions.restore((await chrome.sessions.getRecentlyClosed())[0].tab.sessionId);
  assert.equal(h.state.tabs[tab.id].workspaceId, 'ws');
  assert.equal(h.state.tabs[tab.id].parentTabId, 1);
  assert.ok(live.has(normal.id));
});

test('duplicate closed URLs restore one-to-one and a child can reopen before its parent', async () => {
  const { h, live, chrome } = setup();
  live.get(2).url = live.get(1).url;
  h.state.tabs[2].url = h.state.tabs[1].url;
  h.state.tabs[1].manualTag = { label: '父', tone: 'soft' };
  h.state.tabs[2].manualTag = { label: '子', tone: 'soft' };
  await chrome.tabs.remove(2);
  await chrome.tabs.remove(1);
  const recent = await chrome.sessions.getRecentlyClosed();
  const child = (await chrome.sessions.restore(recent[1].tab.sessionId)).tab;
  const parent = (await chrome.sessions.restore(recent[0].tab.sessionId)).tab;
  assert.equal(h.state.tabs[parent.id].manualTag.label, '父');
  assert.equal(h.state.tabs[child.id].manualTag.label, '子');
  assert.equal(h.state.tabs[child.id].parentTabId, parent.id);
});

test('multiple children reopened before their parent all retain the pending parent', async () => {
  const { h, live, chrome } = setup();
  h.state.tabs[3].workspaceId = 'ws'; h.state.tabs[3].parentTabId = 1; live.get(3).groupId = 7;
  await chrome.tabs.remove(2);
  await chrome.tabs.remove(3);
  await chrome.tabs.remove(1);
  const recent = await chrome.sessions.getRecentlyClosed();
  const first = (await chrome.sessions.restore(recent[2].tab.sessionId)).tab;
  const second = (await chrome.sessions.restore(recent[1].tab.sessionId)).tab;
  const parent = (await chrome.sessions.restore(recent[0].tab.sessionId)).tab;
  assert.equal(h.state.tabs[first.id].parentTabId, parent.id);
  assert.equal(h.state.tabs[second.id].parentTabId, parent.id);
});

for (const lateClose of [false, true]) for (const external of [false, true]) {
  test(`root close promotes children into the original slot (late=${lateClose}, external=${external})`, async () => {
    const { h, event, flush } = setup({ lateClose });
    h.state.tabs[3].workspaceId = 'ws';
    h.state.tabs[2].order = 20;
    h.state.workspaces[0].rootOrder = [{ kind: 'tab', tabId: 3 }];
    if (external) await event('tabs.onRemoved', 1, { windowId: 1, isWindowClosing: false });
    else await h.message({ type: 'CLOSE_TAB', tabId: 1 });
    await flush();
    assert.equal(h.state.tabs[2].parentTabId, null);
    assert.deepEqual(plain(h.state.workspaces[0].rootOrder).map(ref => ref.tabId), [3, 2]);
    assert.equal(h.state.tabs[1], undefined);
  });
}

test('tag undo preserves later navigation; no-op preserves redo; new changes clear redo', async () => {
  const { h, live, event } = setup();
  await h.message(tag(1, '重要'));
  Object.assign(live.get(1), { url: 'https://new.test/', title: '新标题' });
  await event('tabs.onUpdated', 1, { url: 'https://new.test/' }, live.get(1));
  assert.equal((await h.message({ type: 'UNDO' })).ok, true);
  assert.equal(h.state.tabs[1].manualTag, null);
  assert.equal(h.state.tabs[1].url, 'https://new.test/');
  assert.equal(h.state.tabs[1].title, '新标题');
  await h.message({ type: 'SET_TAB_TAG', tabId: 1, tag: null });
  assert.equal(h.history.redo.length, 1);
  await h.message({ type: 'REDO' });
  assert.equal(h.state.tabs[1].manualTag.label, '重要');
  await h.message({ type: 'UNDO' });
  await h.message(tag(1, '新修改'));
  assert.equal(h.history.redo.length, 0);
});

for (const sessions of [true, false]) for (const lateClose of [true, false]) {
  test(`continuous undo/redo survives closed subtree IDs (sessions=${sessions}, late events=${lateClose})`, async () => {
    const { h, live, flush } = setup({ sessions, lateClose });
    await h.message(tag(1, '根标签'));
    await h.message({ type: 'MOVE_TAB', tabId: 1, targetWorkspaceId: null, targetParentTabId: null });
    await h.message({ type: 'CLOSE_TAB', tabId: 1, includeSubtree: true });
    await flush();
    assert.equal(h.history.undo.length, 3);
    assert.equal(Object.keys(h.state.tabs).length, 1);
    const restored = await h.message({ type: 'UNDO' });
    assert.equal(restored.ok, true);
    assert.equal(restored.reopened, sessions ? 0 : 2);
    const root = Object.values(h.state.tabs).find((tab) => tab.url.endsWith('/1'));
    const child = Object.values(h.state.tabs).find((tab) => tab.url.endsWith('/2'));
    assert.notEqual(root.tabId, 1);
    assert.equal(child.parentTabId, root.tabId);
    assert.equal(root.manualTag.label, '根标签');
    assert.equal((await h.message({ type: 'UNDO' })).ok, true);
    assert.equal(h.state.tabs[root.tabId].workspaceId, 'ws');
    await h.message({ type: 'UNDO' });
    assert.equal(h.state.tabs[root.tabId].manualTag, null);
    await h.message({ type: 'REDO' });
    await h.message({ type: 'REDO' });
    await h.message({ type: 'REDO' });
    await flush();
    assert.equal(live.size, 1);
    assert.equal(h.state.tabs[root.tabId], undefined);
  });
}

for (const closeTabs of [false, true]) {
  test(`dissolve workspace reverses browser group and tree (closeTabs=${closeTabs})`, async () => {
    const { h, live } = setup();
    await h.message({ type: 'DELETE_WORKSPACE', workspaceId: 'ws', closeTabs });
    assert.equal(h.state.workspaces.some((ws) => ws.id === 'ws'), false);
    assert.equal((await h.message({ type: 'UNDO' })).ok, true);
    const ws = h.state.workspaces.find((ws) => ws.id === 'ws');
    const tabs = Object.values(h.state.tabs).filter((tab) => tab.workspaceId === 'ws');
    assert.equal(tabs.length, 2);
    assert.equal(live.get(tabs[0].tabId).groupId, ws.chromeGroupId);
    assert.equal(tabs.find((tab) => tab.parentTabId !== null).parentTabId, tabs.find((tab) => tab.parentTabId === null).tabId);
    await h.message({ type: 'REDO' });
    assert.equal(h.state.workspaces.some((ws) => ws.id === 'ws'), false);
  });
}

test('archive undo/redo restores workspace without duplicating archive records', async () => {
  const { h } = setup();
  await h.message({ type: 'ARCHIVE_WORKSPACE', workspaceId: 'ws' });
  assert.equal(h.state.archives.length, 1);
  await h.message({ type: 'UNDO' });
  assert.equal(h.state.archives.length, 0);
  assert.equal(h.state.workspaces.filter((ws) => ws.id === 'ws').length, 1);
  await h.message({ type: 'REDO' });
  assert.equal(h.state.archives.length, 1);
  assert.equal(h.state.workspaces.filter((ws) => ws.id === 'ws').length, 0);
});

test('new workspace + moving subtree is one step', async () => {
  const { h } = setup();
  const result = await h.message({ type: 'CREATE_WORKSPACE_WITH_TAB', tabId: 1, windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(h.history.undo.length, 1);
  assert.equal(h.state.workspaces.at(-1).id, result.workspace.id);
  assert.deepEqual(plain(h.state.panelOrder), [
    { kind: 'workspace', id: 'ws' }, { kind: 'workspace', id: 'other' },
    { kind: 'ungrouped', id: 'ungrouped' }, { kind: 'workspace', id: result.workspace.id },
  ]);
  assert.equal(h.state.tabs[2].workspaceId, result.workspace.id);
  await h.message({ type: 'UNDO' });
  assert.equal(h.state.workspaces.length, 2);
  assert.equal(h.state.tabs[1].workspaceId, 'ws');
  assert.equal(h.state.tabs[2].parentTabId, 1);
});

test('history is capped at 50 steps and survives worker reinitialization', async () => {
  const { h, sessionStorage } = setup();
  for (let i = 0; i < 53; i++) await h.message(tag(1, `标签${i}`));
  assert.equal(h.history.undo.length, 50);
  assert.equal(sessionStorage.tabspace_history_v1.undo.length, 50);
  h.restart();
  await h.message({ type: 'GET_STATE' });
  assert.equal(h.history.undo.length, 50);
  await h.message({ type: 'UNDO' });
  assert.equal(h.state.tabs[1].manualTag.label, '标签51');
});

test('concurrent requests are serialized as distinct undo steps', async () => {
  const { h } = setup();
  await Promise.all([h.message(tag(1, '先')), h.message(tag(1, '后'))]);
  await h.message({ type: 'UNDO' });
  assert.equal(h.state.tabs[1].manualTag.label, '先');
  await h.message({ type: 'UNDO' });
  assert.equal(h.state.tabs[1].manualTag, null);
});

test('externally closed tab is not resurrected by undoing its previous tag edit', async () => {
  const { h, live, event } = setup();
  await h.message(tag(1, '标记'));
  live.delete(1);
  await event('tabs.onRemoved', 1, { windowId: 1, isWindowClosing: false });
  const result = await h.message({ type: 'UNDO' });
  assert.equal(result.ok, true);
  assert.equal(h.state.tabs[1], undefined);
  assert.equal(live.size, 2);
});

test('failed reopen leaves history retryable and no phantom tab', async () => {
  const { h, failCreation } = setup({ sessions: false });
  await h.message({ type: 'CLOSE_TAB', tabId: 1, includeSubtree: true });
  failCreation();
  const result = await h.message({ type: 'UNDO' });
  assert.equal(result.ok, false);
  assert.equal(h.history.undo.length, 1);
  assert.equal(h.history.redo.length, 0);
  assert.equal(h.state.tabs[1], undefined);
});

test('cross-window undo recreates a missing source window', async () => {
  const { h, live, wins } = setup();
  await h.message({ type: 'MOVE_WORKSPACE_TO_WINDOW', workspaceId: 'ws', targetWindowId: 2 });
  wins.delete(1);
  live.delete(3);
  delete h.state.tabs[3];
  assert.equal((await h.message({ type: 'UNDO' })).ok, true);
  const workspace = h.state.workspaces.find((ws) => ws.id === 'ws');
  assert.notEqual(workspace.windowId, 1);
  assert.equal(live.get(1).windowId, workspace.windowId);
  assert.equal(live.get(2).windowId, workspace.windowId);
  assert.equal(h.state.tabs[2].parentTabId, 1);
});

test('single-page close promotes children, undo restores tree and browser order', async () => {
  const { h, live } = setup();
  await h.message({ type: 'CLOSE_TAB', tabId: 1 });
  assert.equal(h.state.tabs[2].parentTabId, null);
  const result = await h.message({ type: 'UNDO' });
  assert.equal(result.ok, true);
  const root = Object.values(h.state.tabs).find((tab) => tab.url.endsWith('/1'));
  assert.equal(h.state.tabs[2].parentTabId, root.tabId);
  assert.ok(live.get(root.tabId).index < live.get(2).index);
});

test('grouping failure after reopening can be retried without duplicate tabs', async () => {
  const { h, live, failGrouping, allowGrouping } = setup({ sessions: false });
  await h.message({ type: 'ARCHIVE_WORKSPACE', workspaceId: 'ws' });
  failGrouping();
  assert.equal((await h.message({ type: 'UNDO' })).ok, false);
  assert.equal(live.size, 3);
  allowGrouping();
  assert.equal((await h.message({ type: 'UNDO' })).ok, true);
  assert.equal(live.size, 3);
  const tabs = Object.values(h.state.tabs).filter((tab) => tab.workspaceId === 'ws');
  assert.equal(tabs.length, 2);
  assert.equal(tabs.find((tab) => tab.url.endsWith('/2')).parentTabId, tabs.find((tab) => tab.url.endsWith('/1')).tabId);
  assert.equal((await h.message({ type: 'REDO' })).ok, true);
  assert.equal(live.size, 1, 'redo after retry repeats the entire archive operation');
  assert.equal(h.state.archives.length, 1);
  assert.equal(h.state.workspaces.some((ws) => ws.id === 'ws'), false);
});

test('smart organize multiple groups is a single reversible step', async () => {
  const { h } = setup();
  await h.message({ type: 'DELETE_WORKSPACE', workspaceId: 'ws', closeTabs: false });
  const before = plain(h.state);
  const { plan } = await h.message({ type: 'PREVIEW_SMART_ORGANIZE', windowId: 1 });
  const count = h.history.undo.length;
  assert.equal((await h.message({ type: 'SMART_ORGANIZE_UNGROUPED', windowId: 1, plan })).ok, true);
  assert.equal(h.history.undo.length, count + 1);
  await h.message({ type: 'UNDO' });
  assert.deepEqual(plain(h.state.workspaces.map((ws) => ws.id)), before.workspaces.map((ws) => ws.id));
  assert.equal(Object.values(h.state.tabs).every((tab) => tab.workspaceId === null), true);
});


for (const position of ['before', 'after']) {
  test(`ungrouped card order persists and supports undo/redo (${position})`, async () => {
    const { h } = setup();
    const ungrouped = { kind: 'ungrouped', id: 'ungrouped' };
    // A migrated layout starts with the ungrouped slot at the bottom.
    await h.message({ type: 'UPDATE_WORKSPACE', workspaceId: 'ws', patch: { name: 'Before' } });
    const before = plain(h.state.panelOrder);
    assert.equal((await h.message({ type: 'REORDER_PANEL_ITEM', item: ungrouped,
      target: { kind: 'workspace', id: 'ws' }, position })).ok, true);
    const expected = position === 'before'
      ? [ungrouped, { kind: 'workspace', id: 'ws' }, { kind: 'workspace', id: 'other' }]
      : [{ kind: 'workspace', id: 'ws' }, ungrouped, { kind: 'workspace', id: 'other' }];
    assert.deepEqual(plain(h.state.panelOrder), expected);
    h.restart();
    await h.message({ type: 'GET_STATE' });
    assert.deepEqual(plain(h.state.panelOrder), expected, 'saved position survives background restart');
    await h.message({ type: 'UNDO' });
    assert.deepEqual(plain(h.state.panelOrder), before);
    await h.message({ type: 'REDO' });
    assert.deepEqual(plain(h.state.panelOrder), expected);
    const result = await h.message({ type: 'CREATE_WORKSPACE', name: 'Last', windowId: 1 });
    assert.deepEqual(plain(h.state.panelOrder), [...expected, { kind: 'workspace', id: result.workspace.id }]);
  });
}

test('workspace and widget can be placed after ungrouped without changing tab ownership', async () => {
  const { h } = setup();
  const widget = await h.message({ type: 'CREATE_WIDGET', widgetType: 'quickLinks' });
  const ungrouped = { kind: 'ungrouped', id: 'ungrouped' };
  for (const item of [{ kind: 'workspace', id: 'ws' }, { kind: 'widget', id: widget.widget.id }]) {
    assert.equal((await h.message({ type: 'REORDER_PANEL_ITEM', item, target: ungrouped, position: 'after' })).ok, true);
    const order = plain(h.state.panelOrder);
    assert.deepEqual(order[order.findIndex(ref => ref.kind === 'ungrouped') + 1], item);
  }
  assert.equal(h.state.tabs[1].workspaceId, 'ws');
  assert.equal(h.state.tabs[3].workspaceId, null);
});

test('workspace image references survive archive, restore, snapshots and deleting/undoing a workspace', async () => {
  const { h } = setup();
  const images = [{ id: 'img_original', name: '原图.png', type: 'image/png', size: 123, createdAt: 1 }];
  h.state.workspaces[0].stashedImages = images;
  await h.message({ type: 'ARCHIVE_WORKSPACE', workspaceId: 'ws' });
  const archive = h.state.archives[0];
  assert.deepEqual(plain(archive.stashedImages), images);
  assert.equal((await h.message({ type: 'RESTORE_ARCHIVE', archiveId: archive.id, deleteAfter: true })).ok, true);
  const restored = h.state.workspaces.find(workspace => workspace.name === '工作');
  assert.deepEqual(plain(restored.stashedImages), images);
  const captured = await h.message({ type: 'CREATE_SNAPSHOT' });
  assert.equal(captured.ok, true);
  const list = await h.message({ type: 'LIST_SNAPSHOTS' });
  const selected = list.snapshots[0];
  assert.equal((await h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: selected.id, workspaceIds: [restored.id], windowId: 1 })).ok, true);
  assert.deepEqual(plain(h.state.workspaces.find(workspace => workspace.name.includes('恢复副本')).stashedImages), images);
  await h.message({ type: 'DELETE_WORKSPACE', workspaceId: restored.id });
  assert.equal(h.state.workspaces.some(workspace => workspace.id === restored.id), false);
  await h.message({ type: 'UNDO' });
  assert.deepEqual(plain(h.state.workspaces.find(workspace => workspace.id === restored.id).stashedImages), images);
});

test('closing one of multiple windows archives an image-only workspace', async () => {
  const { h, event, wins } = setup();
  const images = [{ id: 'img_only', name: '截图.png', type: 'image/png', size: 321, createdAt: 1 }];
  h.state.tabs = {};
  h.state.workspaces[0].stashedImages = images;
  wins.delete(1);
  await event('windows.onRemoved', 1);
  assert.equal(h.state.workspaces.some(workspace => workspace.id === 'ws'), false);
  assert.deepEqual(plain(h.state.archives.find(archive => archive.name === '工作').stashedImages), images);
});

for (const closing of ['workspace archive', 'subtree close']) for (const lateClose of [false, true]) {
  test(`partial ${closing} leaves recoverable data and no phantom tabs (lateClose=${lateClose})`, async () => {
    const env = setup({ lateClose });
    const { h, live } = env;
    env.refuseClosing([2]);
    const action = closing === 'workspace archive'
      ? { type: 'ARCHIVE_WORKSPACE', workspaceId: 'ws' }
      : { type: 'CLOSE_TAB', tabId: 1, includeSubtree: true };
    const result = await h.message(action);
    await env.flush();
    assert.equal(result.ok, false);
    assert.deepEqual([...live.keys()], [2, 3]);
    assert.deepEqual(Object.keys(h.state.tabs), ['2', '3']);
    assert.equal(h.state.tabs[2].workspaceId, 'ws');
    assert.equal(h.state.archives.length, 0);
    if (closing === 'workspace archive') {
      const ws = h.state.workspaces.find(ws => ws.id === 'ws');
      assert.deepEqual(plain(ws.recoveryTabs.map(tab => tab.tabId)), [1]);
      assert.equal(h.state.tabs[2].parentTabId, 1);
      env.refuseClosing([]);
      assert.equal((await h.message(action)).ok, true);
      assert.equal(h.state.archives.length, 1);
      const archive = h.state.archives[0];
      assert.deepEqual(plain(archive.tabs.map(tab => tab.url)), ['https://example.test/1', 'https://example.test/2']);
      assert.equal(archive.tabs[1].parentId, archive.tabs[0].id);
    } else {
      assert.equal(h.state.tabs[2].parentTabId, null);
      assert.equal((await h.message({ type: 'UNDO' })).ok, true);
      const restored = Object.values(h.state.tabs).find(tab => tab.url === 'https://example.test/1');
      assert.ok(restored);
      assert.equal(h.state.tabs[2].parentTabId, restored.tabId);
    }
    assert.equal(live.has(3), true);
  });
}

for (const type of ['MOVE_TAB', 'MOVE_WORKSPACE_TO_WINDOW']) {
  const move = type === 'MOVE_TAB'
    ? { type, tabId: 1, targetWorkspaceId: 'other', targetParentTabId: null }
    : { type, workspaceId: 'ws', targetWindowId: 2 };
  test(`cross-window ${type} moves exactly one subtree and round-trips through undo and redo`, async () => {
    const { h, live } = setup();
    for (const action of [move, { type: 'UNDO' }, { type: 'REDO' }]) {
      const result = await h.message(action);
      assert.equal(result.ok, true, result.error);
      const window = action.type === 'UNDO' ? 1 : 2;
      const owner = type === 'MOVE_TAB' && window === 2 ? 'other' : 'ws';
      assert.deepEqual([...live.keys()], [1, 2, 3]);
      assert.deepEqual([1, 2].map(id => [h.state.tabs[id].workspaceId, h.state.tabs[id].windowId, live.get(id).windowId]),
        [[owner, window, window], [owner, window, window]]);
      assert.equal(h.state.tabs[2].parentTabId, 1);
      assert.equal(live.get(1).groupId, live.get(2).groupId);
      assert.equal(live.get(3).windowId, 1);
    }
  });

  test(`cross-window ${type} rolls back a partially moved subtree and leaves it retryable`, async () => {
    const env = setup();
    env.refuseMoveAfter(1);
    const result = await env.h.message(move);
    assert.equal(result.ok, false);
    assert.deepEqual([...env.live.values()].map(tab => [tab.id, tab.windowId, tab.groupId]), [[1, 1, 7], [2, 1, 7], [3, 1, -1]]);
    assert.equal(env.h.state.tabs[1].workspaceId, 'ws');
    assert.equal(env.h.state.tabs[2].parentTabId, 1);
    assert.equal((await env.h.message(move)).ok, true);
    assert.deepEqual([1, 2, 3].map(id => env.live.get(id).windowId), [2, 2, 1]);
  });
}

test('dissolving a workspace without closing leaves pending-only tabs available in the archive and supports undo', async () => {
  const { h, live } = setup();
  h.state.workspaces[0].recoveryTabs = [{ ...h.state.tabs[1], tabId: -1, url: 'https://pending.test/' }];
  assert.equal((await h.message({ type: 'DELETE_WORKSPACE', workspaceId: 'ws', closeTabs: false })).ok, true);
  assert.equal(h.state.archives[0].tabs[0].url, 'https://pending.test/');
  assert.equal(live.size, 3);
  assert.equal((await h.message({ type: 'UNDO' })).ok, true);
  assert.equal(h.state.workspaces.find(ws => ws.id === 'ws').recoveryTabs[0].url, 'https://pending.test/');
  assert.equal(h.state.archives.length, 0);
  assert.equal(live.size, 3);
});

test('failed Chrome session lookup cannot mistake a normal same-URL visit for native reopening', async () => {
  const env = setup();
  const { h, chrome, live } = env;
  const originalUrl = h.state.tabs[1].url;
  await h.message({ type: 'CLOSE_TAB', tabId: 1 });
  chrome.sessions.getRecentlyClosed = async () => { throw new Error('sessions unavailable'); };
  const visiting = await chrome.tabs.create({ windowId: 1, url: originalUrl });
  assert.equal(h.state.tabs[visiting.id].workspaceId, null);
  assert.equal(h.state.tabs[2].parentTabId, null);
  assert.equal(live.size, 3);
});

test('native ungroup of a parent promotes its children in the source without crossing a divider', async () => {
  const env = setup();
  const { h, live } = env;
  h.state.workspaces[0].dividers = [{ id: 'line', label: '分类' }];
  h.state.workspaces[0].rootOrder.push({ kind: 'divider', id: 'line' });
  live.get(1).groupId = -1;
  await env.event('tabs.onUpdated', 1, { groupId: -1 }, live.get(1));
  assert.equal(h.state.tabs[1].workspaceId, null);
  assert.equal(h.state.tabs[2].workspaceId, 'ws');
  assert.equal(h.state.tabs[2].parentTabId, null);
  assert.deepEqual(plain(h.state.workspaces[0].rootOrder),
    [{ kind: 'tab', tabId: 2 }, { kind: 'divider', id: 'line' }]);
  assert.equal(live.size, 3);
});

test('a saturated session list does not assign evicted closed layouts to ordinary visits', async () => {
  const { h, chrome } = setup();
  const originalUrl = h.state.tabs[1].url;
  await h.message({ type: 'CLOSE_TAB', tabId: 1 });
  chrome.sessions.MAX_SESSION_RESULTS = 2;
  chrome.sessions.getRecentlyClosed = async () => [{ tab: { sessionId: 'new1' } }, { window: { sessionId: 'new2' } }];
  const visiting = await chrome.tabs.create({ windowId: 1, url: originalUrl });
  assert.equal(h.state.tabs[visiting.id].workspaceId, null);
  assert.equal(h.state.tabs[2].parentTabId, null);
});

test('partial dissolve with closure retains the surviving tabs and supports undo', async () => {
  const { h, refuseClosing, live, flush } = setup({ lateClose: true });
  refuseClosing([2]);
  const result = await h.message({ type: 'DELETE_WORKSPACE', workspaceId: 'ws', closeTabs: true });
  assert.equal(result.ok, false);
  assert.deepEqual(Object.keys(h.state.tabs), ['2', '3']);
  assert.equal(h.state.tabs[2].parentTabId, null);
  await flush();
  assert.equal((await h.message({ type: 'UNDO' })).ok, true);
  const parent = Object.values(h.state.tabs).find(tab => tab.url === 'https://example.test/1');
  assert.ok(parent);
  assert.equal(h.state.tabs[2].parentTabId, parent.tabId);
  assert.equal(live.size, 3);
});
