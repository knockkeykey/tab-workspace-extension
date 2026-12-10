import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    initial: createInitialState, initialize: ensureInitialized, message: handleMessage, sync: syncWithBrowser,
    get state() { return state; }, rows: buildWorkspaceRootRows,
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});
const copy = value => JSON.parse(JSON.stringify(value));
function setup({ saved, tabs = [], groups = [], windows = [{ id: 10, type: 'normal' }], session = {}, eventTiming = 'before' } = {}) {
  const listeners = {};
  const event = name => ({ addListener(fn) { listeners[name] = fn; } });
  const inert = new Proxy({}, { get: (_, name) => String(name).startsWith('on')
    ? event(String(name)) : async () => {} });
  const browser = { tabs, groups, windows };
  const storage = { tabspace_state_v1: saved };
  const timers = new Map();
  let timerId = 0;
  let nextTabId = 100;
  let nextGroupId = 200;
  const createdTabs = [];
  const lateEvents = [];
  const alarms = new Map();
  const chrome = {
    runtime: inert, sidePanel: inert, alarms: { onAlarm: event('onAlarm'),
      get: async name => alarms.get(name), create: async (name, info) => alarms.set(name, copy(info)),
      clear: async name => alarms.delete(name) }, notifications: inert,
    storage: {
      local: { get: async () => copy(storage), set: async values => Object.assign(storage, copy(values)) },
      session: { get: async () => copy(session), set: async values => Object.assign(session, copy(values)) },
    },
    tabs: { ...inert, sendMessage: async () => undefined, ...Object.fromEntries(['Created', 'Updated', 'Removed', 'Activated', 'Moved', 'Attached']
      .map(name => [`on${name}`, event(`tab${name}`)])), query: async () => copy(browser.tabs),
      get: async id => {
        const tab = browser.tabs.find(tab => tab.id === id);
        if (!tab) throw new Error('closed');
        return copy(tab);
      },
      create: async props => {
        if (browser.failCreateAt === createdTabs.length) throw new Error('creation refused');
        const tab = { id: nextTabId++, windowId: props.windowId, index: browser.tabs.length,
          groupId: -1, url: props.url, active: false };
        browser.tabs.push(tab); createdTabs.push(copy(tab));
        if (eventTiming === 'before') await listeners.tabCreated(copy(tab));
        else lateEvents.push(() => listeners.tabCreated(copy(tab)));
        return copy(tab);
      },
      group: async ({ tabIds, groupId, createProperties }) => {
        if (browser.failGroup) throw new Error('group refused');
        const id = groupId ?? nextGroupId++;
        if (!browser.groups.some(g => g.id === id)) {
          const group = { id, windowId: createProperties.windowId, title: '', color: 'grey' };
          browser.groups.push(group); await listeners.groupCreated(copy(group));
        }
        for (const tab of browser.tabs) if (tabIds.includes(tab.id)) tab.groupId = id;
        return id;
      },
    },
    tabGroups: { ...inert, ...Object.fromEntries(['Created', 'Updated', 'Removed']
      .map(name => [`on${name}`, event(`group${name}`)])), query: async () => copy(browser.groups),
      get: async id => { const group = browser.groups.find(g => g.id === id); if (!group) throw new Error('no group'); return copy(group); },
      update: async (id, patch) => { const group = browser.groups.find(g => g.id === id); Object.assign(group, patch); await listeners.groupUpdated(copy(group)); },
    },
    windows: { ...inert, ...Object.fromEntries(['Created', 'Removed', 'FocusChanged']
      .map(name => [`on${name}`, event(`window${name}`)])), getAll: async () => copy(browser.windows) },
  };
  const context = vm.createContext({ chrome, console, URL,
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id) });
  vm.runInContext(outputFiles[0].text, context);
  return { h: context.harness, browser, storage, listeners, createdTabs, alarms,
    lateEvents: async () => { for (const event of lateEvents.splice(0)) await event(); },
    flush: async () => { const pending = [...timers.values()]; timers.clear(); for (const fn of pending) await fn(); } };
}
function fixture() {
  const state = setup().h.initial();
  const tab = (tabId, url, order, parentTabId = null) => ({ tabId, url, order, parentTabId,
    windowId: 1, workspaceId: 'ws', title: url, collapsed: true, manualTag: { label: `tag${tabId}`, tone: 'soft' } });
  state.tabs = { 1: tab(1, 'https://a.test/', 0), 2: tab(2, 'https://b.test/', 2),
    3: tab(3, 'https://child.test/', 1, 1) };
  state.workspaces = [{ id: 'ws', name: '分类', color: 'red', windowId: 1, chromeGroupId: 7,
    todos: [], dividers: [{ id: 'line', label: '第二类' }], createdAt: 1,
    rootOrder: [{ kind: 'tab', tabId: 1 }, { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: 2 }] }];
  return state;
}
const live = (id, url, index, groupId = 70, windowId = 10) => ({ id, url, index, groupId, windowId });
const group = { id: 70, title: '分类', color: 'red', windowId: 10 };

test('a same-name browser group with unrelated pages never claims or merges a saved workspace', async () => {
  const env = setup({ saved: fixture(), groups: [group], tabs: [live(11, 'https://unrelated.test/', 0)] });
  await env.h.initialize();
  const original = env.h.state.workspaces.find(ws => ws.id === 'ws');
  assert.equal(original.chromeGroupId, null);
  assert.notEqual(env.h.state.tabs[11].workspaceId, 'ws');
  await env.h.sync();
  assert.equal(env.h.state.workspaces.length, 2, 'ordinary sync never merges same-name workspaces');
  assert.equal(original.recoveryTabs.length, 3);
});

test('same-session sync never resurrects a closed tab as a pending recovery record', async () => {
  const saved = fixture();
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [live(1, saved.tabs[1].url, 0, 7, 1)] });
  await env.h.initialize();
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(env.createdTabs.length, 0);
});
const rows = h => copy(h.rows(Object.values(h.state.tabs).filter(tab => tab.workspaceId === h.state.workspaces[0].id), h.state.workspaces[0].dividers,
  h.state.workspaces[0].rootOrder).map(row => row.kind === 'tab' ? row.item.node.tabId : row.divider.id));

const visibleTabs = h => {
  const ws = h.state.workspaces[0];
  const flatten = item => [item.node.tabId, ...item.children.flatMap(flatten)];
  return copy(h.rows(Object.values(h.state.tabs).filter(tab => tab.workspaceId === ws.id),
    ws.dividers, ws.rootOrder).flatMap(row => row.kind === 'tab' ? flatten(row.item) : []));
};

for (const sameSession of [true, false]) {
  test(`initialization preserves sibling order when browser positions differ (same session=${sameSession})`, async () => {
    const saved = fixture();
    saved.tabs[2].parentTabId = 1;
    saved.tabs[2].order = 0.001;
    saved.tabs[3].order = 0.002;
    const ids = sameSession ? [1, 2, 3] : [11, 12, 13];
    const [parent, first, last] = ids;
    const windowId = sameSession ? 1 : 10;
    const groupId = sameSession ? 7 : 70;
    const env = setup({ saved, windows: [{ id: windowId, type: 'normal' }],
      groups: [{ ...group, id: groupId, windowId }],
      session: sameSession ? { tabspace_layout_session: true } : {},
      tabs: [live(parent, saved.tabs[1].url, 0, groupId, windowId),
        live(last, saved.tabs[3].url, 1, groupId, windowId), live(first, saved.tabs[2].url, 2, groupId, windowId)] });
    await env.h.initialize();
    assert.deepEqual(visibleTabs(env.h), ids);
    assert.equal(env.h.state.tabs[first].order, 0.001);
    assert.equal(env.storage.tabspace_state_v1.tabs[last].order, 0.002);

    await env.h.sync();
    await env.h.sync(true);
    for (const tab of env.browser.tabs) tab.active = tab.id === last;
    await env.listeners.tabActivated({ tabId: last, windowId });
    await env.listeners.tabUpdated(last, { title: 'loaded', status: 'complete' },
      { ...env.browser.tabs[1], title: 'loaded', status: 'complete' });
    assert.deepEqual(visibleTabs(env.h), ids);

    // Explicit browser moves still change the tree, and survive a later sync.
    await env.listeners.tabMoved(last, { toIndex: 0 });
    await env.h.sync();
    assert.deepEqual(visibleTabs(env.h), [parent, last, first]);
  });
}

test('recovering a missing sibling keeps its saved slot instead of its new browser index', async () => {
  const saved = fixture();
  saved.tabs[2].parentTabId = 1;
  saved.tabs[2].order = 20;
  saved.tabs[3].order = 10;
  const env = setup({ saved, groups: [group], tabs: [
    live(11, saved.tabs[1].url, 0), live(13, saved.tabs[3].url, 1)] });
  await env.h.initialize();
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' })).ok, true);
  assert.deepEqual(visibleTabs(env.h), [11, 13, 100]);
  assert.equal(env.h.state.tabs[100].order, 20);
  await env.h.sync();
  assert.deepEqual(visibleTabs(env.h), [11, 13, 100]);
});

test('new tabs and invalid saved positions use the browser index', async () => {
  const saved = fixture();
  saved.tabs[3].order = -1;
  const env = setup({ saved, groups: [group], tabs: [
    live(11, saved.tabs[1].url, 0), live(13, saved.tabs[3].url, 1),
    live(14, 'https://new.test/', 2)] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[13].order, 1);
  assert.equal(env.h.state.tabs[14].order, 2);
});

test('restart remaps dividers, hierarchy and manual tags to new browser IDs', async () => {
  const { h, storage } = setup({ saved: fixture(), groups: [group], tabs: [
    live(11, 'https://a.test/', 0), live(13, 'https://child.test/', 1), live(12, 'https://b.test/', 2)] });
  await h.initialize();
  assert.deepEqual(rows(h), [11, 'line', 12]);
  assert.equal(h.state.tabs[13].parentTabId, 11);
  assert.equal(h.state.tabs[12].manualTag.label, 'tag2');
  assert.equal(h.state.workspaces[0].recoveryTabs, undefined);
  assert.equal(storage.tabspace_state_v1.workspaces[0].dividers[0].label, '第二类');
});

test('reused/swapped IDs do not overwrite another category slot', async () => {
  const { h } = setup({ saved: fixture(), groups: [group], tabs: [
    live(2, 'https://a.test/', 0), live(1, 'https://b.test/', 1)] });
  await h.initialize();
  assert.deepEqual(rows(h), [2, 'line', 1]);
  assert.equal(h.state.tabs[2].manualTag.label, 'tag1');
  assert.equal(h.state.tabs[1].manualTag.label, 'tag2');
});

test('duplicate URLs match one-to-one by browser order, preserving divider membership', async () => {
  const saved = fixture(); delete saved.tabs[3]; saved.tabs[2].url = saved.tabs[1].url;
  const { h } = setup({ saved, groups: [group], tabs: [
    live(11, 'https://a.test/', 0), live(12, 'https://a.test/', 1)] });
  await h.initialize();
  assert.deepEqual(rows(h), [11, 'line', 12]);
  assert.equal(h.state.tabs[12].manualTag.label, 'tag2');
});

test('last-window shutdown persists recovery metadata and restart loads it from storage', async () => {
  const saved = fixture();
  const first = setup({ saved, windows: [{ id: 1, type: 'normal' }],
    groups: [{ ...group, id: 7, windowId: 1 }], tabs: Object.values(saved.tabs)
      .map(tab => live(tab.tabId, tab.url, tab.order, 7, 1)) });
  await first.h.initialize();
  for (const id of [1, 2, 3]) await first.listeners.tabRemoved(id, { windowId: 1, isWindowClosing: true });
  // Delayed window events must not let a cleanup timeout erase the snapshots.
  await first.flush();
  first.browser.tabs = []; first.browser.groups = []; first.browser.windows = [];
  await first.listeners.windowRemoved(1);
  assert.equal(Object.keys(first.h.state.tabs).length, 0);
  assert.equal(first.storage.tabspace_state_v1.workspaces[0].recoveryTabs.length, 3);
  const second = setup({ saved: first.storage.tabspace_state_v1, groups: [group], tabs: [
    live(11, 'https://a.test/', 0), live(12, 'https://b.test/', 2), live(13, 'https://child.test/', 1)] });
  await second.h.initialize();
  assert.deepEqual(rows(second.h), [11, 'line', 12]);
  assert.equal(second.h.state.tabs[13].parentTabId, 11);
});

test('tabs restored after startup, including a late parent and loading URL, recover their slots', async () => {
  const env = setup({ saved: fixture(), tabs: [], groups: [] });
  await env.h.initialize();
  env.browser.groups = [group];
  await env.listeners.groupCreated(group);
  const child = live(13, 'https://child.test/', 1);
  env.browser.tabs.push(child);
  await env.listeners.tabCreated(child);
  const parent = live(11, 'https://a.test/', 0);
  const second = live(12, 'https://b.test/', 2);
  env.browser.tabs.push(parent, { ...second, url: '' });
  await env.listeners.tabCreated(parent);
  await env.listeners.tabCreated({ ...second, url: '' });
  env.browser.tabs[2] = second;
  await env.listeners.tabUpdated(12, { url: second.url }, second);
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
  assert.equal(env.h.state.tabs[13].parentTabId, 11);
  assert.equal(env.h.state.tabs[12].manualTag.label, 'tag2');
});

test('queued onCreated after startup query does not reset recovered metadata', async () => {
  const tab = live(11, 'https://a.test/', 0);
  const env = setup({ saved: fixture(), tabs: [tab], groups: [group] });
  await env.h.initialize();
  await env.listeners.tabCreated(tab);
  assert.equal(env.h.state.tabs[11].manualTag.label, 'tag1');
  assert.equal(env.h.state.tabs[11].collapsed, true);
});

test('worker wakeup preserves classification when a tab navigated while the worker slept', async () => {
  const env = setup({ saved: fixture(), session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [live(1, 'https://new.test/', 0, 7, 1), live(2, 'https://b.test/', 1, 7, 1)] });
  await env.h.initialize();
  assert.deepEqual(rows(env.h), [1, 'line', 2]);
  assert.equal(env.h.state.tabs[1].manualTag.label, 'tag1');
});

test('updates to a recovered duplicate URL do not consume a different pending tab', async () => {
  const saved = fixture(); delete saved.tabs[3]; saved.tabs[2].url = saved.tabs[1].url;
  const tab = live(11, 'https://a.test/', 0);
  const env = setup({ saved, tabs: [tab], groups: [group] });
  await env.h.initialize();
  await env.listeners.tabUpdated(11, { status: 'loading' }, tab);
  assert.equal(env.h.state.tabs[11].manualTag.label, 'tag1');
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 1);
  const second = live(12, 'https://a.test/', 1);
  env.browser.tabs.push(second);
  await env.listeners.tabCreated(second);
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
  assert.equal(env.h.state.tabs[12].manualTag.label, 'tag2');
});

test('same-name workspaces in different windows reconnect using their saved tabs', async () => {
  const saved = fixture();
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', chromeGroupId: 8, windowId: 2,
    dividers: [{ id: 'other-line' }], rootOrder: [{ kind: 'divider', id: 'other-line' }, { kind: 'tab', tabId: 4 }] });
  saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, url: 'https://other.test/', workspaceId: 'other', windowId: 2 };
  const env = setup({ saved, windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal' }],
    groups: [{ ...group, id: 80, windowId: 20 }, group], tabs: [
      live(14, 'https://other.test/', 0, 80, 20), live(11, 'https://a.test/', 0)] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[11].workspaceId, 'ws');
  assert.equal(env.h.state.tabs[14].workspaceId, 'other');
  assert.deepEqual(rows(env.h), [11, 'line']);
});

test('closing one of multiple windows still archives its workspace and divider order', async () => {
  const saved = fixture();
  const env = setup({ saved, windows: [{ id: 1, type: 'normal' }, { id: 2, type: 'normal' }],
    groups: [{ ...group, id: 7, windowId: 1 }], tabs: Object.values(saved.tabs)
      .map(tab => live(tab.tabId, tab.url, tab.order, 7, 1)) });
  await env.h.initialize();
  for (const id of [1, 2, 3]) await env.listeners.tabRemoved(id, { windowId: 1, isWindowClosing: true });
  env.browser.windows = [{ id: 2, type: 'normal' }];
  await env.listeners.windowRemoved(1);
  assert.equal(env.h.state.workspaces.length, 0);
  assert.equal(env.h.state.archives.length, 1);
  assert.deepEqual(copy(env.h.state.archives[0].rootOrder.map(entry => entry.kind)), ['tab', 'divider', 'tab']);
});

for (const eventTiming of ['before', 'after']) {
  test(`startup and legacy alarms never reopen pages; manual recovery preserves categories (${eventTiming})`, async () => {
    const env = setup({ saved: fixture(), tabs: [], groups: [], eventTiming });
    await env.h.initialize();
    assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 3);
    await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
    await env.h.message({ type: 'GET_STATE' });
    assert.equal(env.createdTabs.length, 0);
    assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
    await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' });
    await env.lateEvents();
    assert.equal(env.browser.tabs.length, 3);
    assert.equal(env.browser.groups.length, 1);
    assert.deepEqual(rows(env.h), [100, 'line', 102]);
    assert.equal(env.h.state.tabs[101].parentTabId, 100);
    assert.equal(env.h.state.tabs[102].manualTag.label, 'tag2');
    assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
    const retry = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
    assert.equal(retry.restored, 0);
    assert.equal(env.createdTabs.length, 3);
  });
}

test('unknown ungrouped tabs with matching URLs stay ungrouped during manual recovery', async () => {
  const env = setup({ saved: fixture(), tabs: [live(11, 'https://a.test/', 0, -1),
    live(12, 'https://b.test/', 1, -1)], groups: [] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[11].workspaceId, null);
  assert.equal(env.h.state.tabs[12].workspaceId, null);
  const result = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' });
  assert.equal(result.restored, 3);
  assert.equal(env.h.state.tabs[11].workspaceId, null);
  assert.equal(env.h.state.tabs[12].workspaceId, null);
  assert.equal(env.browser.tabs.find(tab => tab.id === 11).groupId, -1);
  assert.equal(env.browser.tabs.find(tab => tab.id === 12).groupId, -1);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
});

for (const sameSession of [false, true]) {
  test(`recovery does not claim a known ungrouped tab with the same URL (same session=${sameSession})`, async () => {
    const saved = fixture();
    const mailUrl = 'https://mail.qq.com/';
    saved.tabs[2].url = mailUrl;
    saved.tabs[4] = { ...saved.tabs[2], tabId: 4, workspaceId: null,
      parentTabId: null, order: 3, title: 'QQ邮箱', manualTag: null };
    const env = setup({ saved, session: sameSession ? { tabspace_layout_session: true } : {},
      windows: [{ id: 1, type: 'normal' }],
      groups: [{ ...group, id: 7, windowId: 1 }], tabs: [
        live(1, saved.tabs[1].url, 0, 7, 1), live(4, mailUrl, 1, -1, 1)] });
    await env.h.initialize();
    assert.equal(env.h.state.tabs[4].workspaceId, null,
      'the existing ungrouped QQ Mail is not a restored workspace tab');
    assert.equal(env.h.state.tabs[4].title, 'QQ邮箱');

    await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
    assert.equal(env.h.state.tabs[4].workspaceId, null,
      'the recovery pass must not reclassify an explicitly ungrouped tab');
    assert.equal(env.browser.tabs.find(tab => tab.id === 4).groupId, -1,
      'the browser tab must stay outside the workspace group too');
    assert.ok(!env.h.state.workspaces[0].rootOrder.some(row => row.tabId === 4));
  });
}

test('partial creation failure keeps the remaining records and retry does not duplicate opened tabs', async () => {
  const env = setup({ saved: fixture(), tabs: [], groups: [] });
  await env.h.initialize();
  env.browser.failCreateAt = 1;
  const first = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(first.ok, false);
  assert.equal(env.createdTabs.length, 1);
  assert.equal(env.storage.tabspace_state_v1.workspaces[0].recoveryTabs.length, 2);
  env.browser.failCreateAt = undefined;
  const second = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(second.ok, true);
  assert.equal(env.createdTabs.length, 3);
  assert.deepEqual(rows(env.h), [100, 'line', 102]);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
});

test('grouping failure preserves opened tabs, and retry groups them without reopening URLs', async () => {
  const env = setup({ saved: fixture(), tabs: [], groups: [] });
  await env.h.initialize();
  env.browser.failGroup = true;
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' })).ok, false);
  assert.equal(env.createdTabs.length, 3);
  env.browser.failGroup = false;
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' })).ok, true);
  assert.equal(env.createdTabs.length, 3);
  assert.deepEqual(rows(env.h), [100, 'line', 102]);
});

test('late creation events preserve children whose parent was restored after them', async () => {
  const saved = fixture(); saved.tabs[3].order = -1;
  const env = setup({ saved, tabs: [], groups: [], eventTiming: 'after' });
  await env.h.initialize();
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  await env.lateEvents();
  assert.equal(env.h.state.tabs[100].parentTabId, 101);
  assert.deepEqual(rows(env.h), [101, 'line', 102]);
});

test('native restore placeholder keeps its saved group despite an opener in another workspace', async () => {
  const saved = fixture();
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'video', name: 'video',
    chromeGroupId: 8, dividers: [], rootOrder: [{ kind: 'tab', tabId: 9 }] });
  saved.tabs[9] = { ...copy(saved.tabs[1]), tabId: 9, workspaceId: 'video', url: 'https://video.test/' };
  const env = setup({ saved, groups: [group, { ...group, id: 80, title: 'video' }],
    tabs: [live(19, 'https://video.test/', 0, 80), live(12, 'https://b.test/', 2)] });
  await env.h.initialize();
  const placeholder = { ...live(11, '', 1), openerTabId: 19, status: 'loading' };
  env.browser.tabs.push(placeholder);
  await env.listeners.tabCreated(placeholder);
  assert.equal(env.h.state.tabs[11].workspaceId, 'ws');
  assert.equal(env.browser.tabs.find(tab => tab.id === 11).groupId, 70);
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(env.createdTabs.length, 0, 'wait for native placeholders instead of reopening their URLs');
  const loaded = { ...placeholder, url: 'https://a.test/' };
  env.browser.tabs[env.browser.tabs.findIndex(tab => tab.id === 11)] = loaded;
  await env.listeners.tabUpdated(11, { url: loaded.url }, loaded);
  assert.equal(env.h.state.tabs[11].parentTabId, null);
  assert.equal(env.h.state.tabs[11].manualTag.label, 'tag1');
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(env.createdTabs.filter(tab => tab.url === loaded.url).length, 0);
});

test('discarded native tabs keep saved page titles across worker initialization and updates', async () => {
  const saved = fixture();
  saved.tabs[1].title = '工作区接口文档';
  const tab = { ...live(1, 'https://a.test/', 0, 7, 1), discarded: true, title: 'a.test' };
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }], tabs: [tab] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[1].title, '工作区接口文档');
  await env.listeners.tabUpdated(1, { discarded: true }, tab);
  assert.equal(env.h.state.tabs[1].title, '工作区接口文档');
  await env.listeners.tabUpdated(1, { discarded: false }, { ...tab, discarded: false, title: '最新文档标题' });
  assert.equal(env.h.state.tabs[1].title, '最新文档标题');
  const navigated = { ...tab, url: 'https://other.test/', title: '其他页面' };
  await env.listeners.tabUpdated(1, { url: navigated.url }, navigated);
  assert.equal(env.h.state.tabs[1].title, '其他页面');
});

test('snapshot is taken before startup reconciliation, and periodic alarm is recreated after worker restart', async () => {
  const saved = fixture(), env = setup({ saved, tabs: [], groups: [] });
  await env.h.initialize();
  assert.equal(env.alarms.get('tabspace_snapshot').periodInMinutes, 15);
  const list = await env.h.message({ type: 'LIST_SNAPSHOTS' });
  assert.equal(list.snapshots.length, 1);
  const { snapshot } = await env.h.message({ type: 'GET_SNAPSHOT', snapshotId: list.snapshots[0].id });
  assert.deepEqual(copy(snapshot.data.workspaces[0].rootOrder), copy(saved.workspaces[0].rootOrder));
  assert.equal(snapshot.data.tabs[1].title, saved.tabs[1].title);
  await env.h.message({ type: 'CONFIGURE_SNAPSHOTS', intervalMinutes: 30 });
  assert.equal(env.alarms.get('tabspace_snapshot').periodInMinutes, 30);
  await env.h.message({ type: 'CONFIGURE_SNAPSHOTS', intervalMinutes: 0 });
  assert.equal(env.alarms.has('tabspace_snapshot'), false);
  const count = (await env.h.message({ type: 'LIST_SNAPSHOTS' })).snapshots.length;
  await env.listeners.onAlarm({ name: 'tabspace_snapshot' });
  await env.h.message({ type: 'GET_STATE' });
  assert.equal((await env.h.message({ type: 'LIST_SNAPSHOTS' })).snapshots.length, count);
});

for (const eventTiming of ['before', 'after']) {
  test(`restoring a selected snapshot workspace creates a separate copy and preserves its tree (${eventTiming})`, async () => {
    const saved = fixture();
    const env = setup({ saved, tabs: Object.values(saved.tabs).map(tab => live(tab.tabId, tab.url, tab.order, 7, 1)),
      windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }], eventTiming });
    await env.h.initialize();
    const point = await env.h.message({ type: 'CREATE_SNAPSHOT' });
    const original = copy(env.h.state.workspaces[0]);
    const result = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.snapshot.id, workspaceIds: ['ws'] });
    assert.equal(result.ok, true);
    await env.lateEvents();
    assert.deepEqual(copy(env.h.state.workspaces.find(ws => ws.id === 'ws')), original);
    assert.equal(env.h.state.tabs[1].workspaceId, 'ws');
    assert.equal(env.browser.tabs.find(tab => tab.id === 1).groupId, 7);
    const ws = env.h.state.workspaces.find(ws => ws.id === result.workspaceIds[0]);
    assert.match(ws.name, /恢复副本/);
    assert.deepEqual(copy(ws.rootOrder), [{ kind: 'tab', tabId: 100 }, { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: 102 }]);
    assert.equal(env.h.state.tabs[101].parentTabId, 100);
    assert.equal(env.h.state.tabs[102].manualTag.label, 'tag2');
    assert.ok(env.browser.tabs.filter(tab => tab.id >= 100).every(tab => tab.groupId === ws.chromeGroupId));
    const second = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.snapshot.id, workspaceIds: ['ws'] });
    assert.equal(second.ok, true);
    assert.notEqual(ws.name, env.h.state.workspaces.find(w => w.id === second.workspaceIds[0]).name);
  });
}

test('partial snapshot restore can continue without reopening successful tabs or modifying its source', async () => {
  const saved = fixture(), env = setup({ saved, tabs: [], groups: [] });
  await env.h.initialize();
  const point = await env.h.message({ type: 'CREATE_SNAPSHOT' });
  const before = copy((await env.h.message({ type: 'GET_SNAPSHOT', snapshotId: point.snapshot.id })).snapshot);
  env.browser.failCreateAt = 1;
  const result = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.snapshot.id, workspaceIds: ['ws'] });
  assert.equal(result.ok, false);
  assert.equal(result.workspaceIds.length, 1);
  assert.equal(env.createdTabs.length, 1);
  env.browser.failCreateAt = undefined;
  const retry = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: result.workspaceIds[0] });
  assert.equal(retry.ok, true);
  assert.equal(env.createdTabs.length, 3);
  assert.deepEqual(copy((await env.h.message({ type: 'GET_SNAPSHOT', snapshotId: point.snapshot.id })).snapshot), before);
  assert.equal(env.h.state.workspaces.find(ws => ws.id === 'ws').recoveryTabs.length, 3);
});

test('an important operation is stopped before mutation if its safety snapshot cannot be saved', async () => {
  const saved = fixture(), env = setup({ saved, tabs: [], groups: [] });
  await env.h.initialize();
  // A very large widget exceeds the snapshot space budget; no history is deleted.
  env.h.state.widgets.push({ id: 'large', type: 'quickLinks', links: [], name: 'x'.repeat(1100000) });
  const before = copy(env.storage.tabspace_snapshots_v1);
  await assert.rejects(env.h.message({ type: 'DELETE_WORKSPACE', workspaceId: 'ws', closeTabs: true }), /空间不足/);
  assert.ok(env.h.state.workspaces.some(ws => ws.id === 'ws'));
  assert.deepEqual(copy(env.storage.tabspace_snapshots_v1), before);
});

test('snapshot selection can include ungrouped tabs and reset widget timers without changing live settings', async () => {
  const saved = fixture();
  saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, workspaceId: null, url: 'https://ungrouped.test/' };
  saved.workspaces[0].todos = [{ id: 'todo-source', title: '验收', completed: false, createdAt: 1 }];
  saved.widgets = [{ id: 'quick', type: 'quickLinks', name: '入口', color: 'blue', config: { visibleRows: 2, showLabels: true },
    links: [{ id: 'q1', title: '文档', url: 'https://doc.test/', createdAt: 1 }], createdAt: 1, updatedAt: 1 }];
  const env = setup({ saved, tabs: [live(4, saved.tabs[4].url, 0, -1, 1)], windows: [{ id: 1, type: 'normal' }] });
  await env.h.initialize();
  const point = await env.h.message({ type: 'CREATE_SNAPSHOT' });
  env.h.state.settings.deepseekApiKey = 'current-key';
  const result = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.snapshot.id,
    workspaceIds: ['ws'], includeUngrouped: true, includeExtras: true });
  assert.equal(result.ok, true);
  assert.equal(result.workspaceIds.length, 2);
  assert.equal(env.h.state.tabs[4].workspaceId, null);
  assert.equal(env.h.state.widgets.length, 2);
  assert.notEqual(env.h.state.widgets[0].id, env.h.state.widgets[1].id);
  assert.equal(env.h.state.settings.deepseekApiKey, 'current-key');
  const copyWs = env.h.state.workspaces.find(w => w.id === result.workspaceIds[0]);
  assert.equal(copyWs.todos[0].title, '验收');
  assert.notEqual(copyWs.todos[0].id, 'todo-source');
});
