import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    initial: createInitialState, message: handleMessage, deduplicate: tryDeduplicateTab,
    get state() { return state; },
    snapshot() { return externalTabReturn.snapshot(); },
    setState(next, saved) {
      state = next; initPromise = Promise.resolve();
      trackedWindowIds.add(1); trackedWindowIds.add(2);
      externalTabReturn.initialize(state.tabs, saved);
    },
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ cold = false, tabs, session = {}, beforeGet } = {}) {
  const listeners = {};
  const event = name => ({ addListener(fn) { listeners[name] = fn; } });
  const inert = new Proxy({}, { get: (_, name) => String(name).startsWith('on')
    ? { addListener() {} } : async () => {} });
  const live = new Map();
  const calls = [];
  const saved = session;
  const local = {};
  const copy = value => JSON.parse(JSON.stringify(value));
  let failActivate = false;
  let failRemove = false;
  const chrome = {
    runtime: inert, alarms: inert, notifications: inert, sidePanel: inert,
    windows: Object.assign(Object.create(inert), {
      getAll: async () => [1, 2].map(id => ({ id, type: 'normal', incognito: false })),
    }),
    tabGroups: Object.assign(Object.create(inert), { query: async () => [] }),
    storage: {
      local: { get: async () => copy(local), set: async data => Object.assign(local, copy(data)) },
      session: { get: async () => copy(saved), set: async data => Object.assign(saved, copy(data)) },
    },
    tabs: {
      sendMessage: async () => ({}),
      query: async (query = {}) => [...live.values()]
        .filter(tab => query.windowId === undefined || tab.windowId === query.windowId).map(copy),
      ...Object.fromEntries(['onCreated', 'onUpdated', 'onRemoved', 'onActivated', 'onMoved', 'onAttached', 'onDetached']
        .map(name => [name, event(name)])),
      get: async id => {
        await beforeGet?.(id, h.state, live);
        if (!live.has(id)) throw new Error('closed');
        return { ...live.get(id) };
      },
      update: async (id, patch) => {
        calls.push(['activate', id]);
        if (failActivate) throw new Error('activation refused');
        Object.assign(live.get(id), patch);
        await activate(id);
        return live.get(id);
      },
      remove: async id => {
        calls.push(['remove', id]);
        if (failRemove) throw new Error('close refused');
        const tab = live.get(id);
        live.delete(id);
        if (tab.active) {
          const neighbor = [...live.values()].find(t => t.windowId === tab.windowId);
          if (neighbor) await activate(neighbor.id);
        }
        await listeners.onRemoved(id, { windowId: tab.windowId, isWindowClosing: false });
      },
    },
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const h = context.harness;
  const state = h.initial();
  function tab(id, patch = {}) {
    return { id, windowId: 1, index: id, active: true, groupId: -1, title: `Page ${id}`,
      url: `https://example.test/${id}`, ...patch };
  }
  for (const current of tabs ?? [tab(1), tab(2, { active: false }), tab(20, { windowId: 2 })]) {
    live.set(current.id, current);
    state.tabs[current.id] = { tabId: current.id, ...current, parentTabId: null, workspaceId: null,
      order: current.index, autoTag: null, manualTag: null };
  }
  if (!cold) h.setState(state);
  async function activate(id) {
    const tab = live.get(id);
    for (const t of live.values()) if (t.windowId === tab.windowId) t.active = t.id === id;
    await listeners.onActivated({ tabId: id, windowId: tab.windowId });
  }
  async function create(id, patch = {}, timing = 'after') {
    const current = tab(id, patch);
    live.set(id, current);
    if (timing === 'before' && current.active) await activate(id);
    if (timing === 'concurrent' && current.active) {
      await Promise.all([listeners.onCreated(current), activate(id)]);
    } else {
      await listeners.onCreated(current);
      if (timing === 'after' && current.active && live.has(id)) await activate(id);
    }
  }
  async function update(id, patch) {
    Object.assign(live.get(id), patch);
    await listeners.onUpdated(id, patch, { ...live.get(id) });
  }
  const recent = (windowId = 1) => {
    const list = h.state.recentReturnTabs?.[windowId];
    return list ? [...list] : undefined;
  };
  const topTarget = (windowId = 1) => recent(windowId)?.[0];
  const back = (windowId = 1, tabId) => h.message({ type: 'RETURN_TO_RECENT_TAB', windowId, tabId });
  return { h, live, calls, saved, listeners, create, activate, update, recent, topTarget, back,
    failActivation(value) { failActivate = value; }, failClose(value) { failRemove = value; } };
}

for (const timing of ['before', 'after', 'concurrent']) {
  test(`A → B → C records MRU stack, supports A↔B ping-pong and direct jump (${timing})`, async () => {
    const s = setup();
    await s.create(3, {}, timing);
    await s.create(4, {}, timing);
    assert.deepEqual(s.recent(), [3, 1]);

    // Default back returns to top MRU (3) and pushes 4 to top of MRU for ping-pong.
    assert.equal((await s.back()).ok, true);
    assert.equal(s.live.get(3).active, true);
    assert.ok(s.live.has(4));
    assert.deepEqual(s.recent(), [4, 1]);

    // Clicking back again toggles back to 4 (A ↔ B ping-pong).
    assert.equal((await s.back()).ok, true);
    assert.equal(s.live.get(4).active, true);
    assert.deepEqual(s.recent(), [3, 1]);

    // Picking an older tab directly from recent list (1) activates it and keeps 4, 3 in MRU.
    assert.equal((await s.back(1, 1)).ok, true);
    assert.equal(s.live.get(1).active, true);
    assert.deepEqual(s.recent(), [4, 3]);
  });
}

test('manual new tab, opener links, and switching to existing tabs are all recorded; background tabs are not', async () => {
  for (const patch of [
    { url: 'chrome://newtab/' }, { url: 'edge://newtab/' }, { openerTabId: 1 },
  ]) {
    const s = setup();
    await s.create(3, patch);
    assert.deepEqual(s.recent(), [1], JSON.stringify(patch));
  }

  // Background tab creation does not steal focus or pollute MRU.
  const bg = setup();
  await bg.create(3, { active: false });
  assert.equal(bg.recent(), undefined);

  // Switching to an existing tab records the previous active tab.
  await bg.activate(2);
  assert.deepEqual(bg.recent(), [1]);
});

test('recent list caps at 8 items and keeps older entries available when top items close', async () => {
  const s = setup();
  for (let id = 3; id <= 12; id++) {
    await s.create(id);
  }
  // Active is 12; MRU has 11..3, 1 -> exposed list capped at 8: [11, 10, 9, 8, 7, 6, 5, 4]
  assert.deepEqual(s.recent(), [11, 10, 9, 8, 7, 6, 5, 4]);

  // Closing 11 and 10 reveals 3 and 1 from the deeper stored MRU.
  await s.listeners.onRemoved(11, { windowId: 1, isWindowClosing: false });
  await s.listeners.onRemoved(10, { windowId: 1, isWindowClosing: false });
  assert.deepEqual(s.recent(), [9, 8, 7, 6, 5, 4, 3, 1]);
});

test('destinations and activations stay within their own windows', async () => {
  const s = setup();
  await s.create(3);
  await s.create(21, { windowId: 2 });
  assert.deepEqual(s.recent(1), [1]);
  assert.deepEqual(s.recent(2), [20]);
  await s.back(1);
  assert.deepEqual(s.recent(2), [20]);
  assert.equal(s.live.get(21).active, true);
  s.live.get(20).windowId = 1; // Move before the extension receives its event.
  assert.equal((await s.back(2)).ok, false);
  assert.equal(s.recent(2), undefined);
});

test('closing a target prunes only that tab from MRU, including close before event arrives', async () => {
  const s = setup();
  await s.activate(2);
  await s.create(3);
  assert.deepEqual(s.recent(), [2, 1]);
  s.live.delete(2);
  assert.equal((await s.back(1, 2)).ok, false);
  assert.deepEqual(s.recent(), [1]);
  assert.equal((await s.back()).ok, true);
  assert.equal(s.live.get(1).active, true);
});

test('a transient activation failure leaves the destination available for retry', async () => {
  const s = setup();
  await s.create(3);
  s.failActivation(true);
  assert.equal((await s.back()).ok, false);
  assert.equal(s.topTarget(), 1);
  s.failActivation(false);
  assert.equal((await s.back()).ok, true);
  assert.equal(s.live.get(1).active, true);
});

test('duplicate links preserve the previous tab through native neighbor activation', async () => {
  const s = setup();
  s.h.state.settings.dedupEnabled = true;
  await s.create(3, { url: s.live.get(2).url });
  assert.equal(s.live.has(3), false);
  assert.equal(s.live.get(2).active, true);
  assert.equal(s.topTarget(), 1);
  await s.back();
  assert.equal(s.live.get(1).active, true);
});

test('native Duplicate creation retains its copied URL/title and opener even with dedup enabled', async () => {
  const s = setup();
  s.h.state.settings.dedupEnabled = true;
  const source = s.live.get(1);
  await s.create(3, { url: source.url, title: source.title, openerTabId: 1 });
  assert.ok(s.live.has(1) && s.live.has(3));
  assert.equal(s.calls.some(([action]) => action === 'remove'), false);
});

test('native duplicate is preserved when Chrome reports the active API caller as its opener', async () => {
  const s = setup();
  s.h.state.settings.dedupEnabled = true;
  const source = s.live.get(2);
  await s.create(3, { url: source.url, title: source.title, openerTabId: 1 });
  assert.ok(s.live.has(2) && s.live.has(3));
});

test('a normal same-URL link with an empty creation snapshot still deduplicates after loading', async () => {
  const s = setup();
  s.h.state.settings.dedupEnabled = true;
  await s.create(3, { url: '', title: '', openerTabId: 1 });
  await s.update(3, { url: s.live.get(1).url, title: s.live.get(1).title, status: 'complete' });
  assert.ok(s.live.has(1));
  assert.equal(s.live.has(3), false);
});

test('worker suspension keeps MRU and waking on a new activation preserves prior active tab', async () => {
  const s = setup();
  await s.create(3);
  const saved = JSON.parse(JSON.stringify(s.h.snapshot()));
  // Worker wakes up after browser already activated tab 2.
  for (const tab of Object.values(s.h.state.tabs)) if (tab.windowId === 1) tab.active = tab.tabId === 2;
  s.h.setState(s.h.state, saved);
  await s.activate(2);
  assert.deepEqual(s.recent(), [3, 1]);

  // With neither a session snapshot nor activation timestamps, don't invent history.
  for (const tab of Object.values(s.h.state.tabs)) delete tab.lastAccessed;
  s.h.setState(s.h.state);
  await s.h.message({ type: 'GET_STATE' });
  assert.equal(s.recent(), undefined);
});

const reloadTabs = () => [
  { id: 1, windowId: 1, index: 0, groupId: -1, active: false, url: 'https://work.test/', lastAccessed: 300 },
  { id: 2, windowId: 1, index: 1, groupId: -1, active: false, url: 'https://docs.test/', lastAccessed: 100 },
  { id: 3, windowId: 1, index: 2, groupId: -1, active: true, url: 'chrome://extensions/', lastAccessed: 500 },
  { id: 20, windowId: 2, index: 0, groupId: -1, active: true, url: 'https://other.test/', lastAccessed: 900 },
  { id: 21, windowId: 2, index: 1, groupId: -1, active: false, url: 'https://older.test/', lastAccessed: 800 },
];

test('extension reload with cleared session restores the previous browsing tab from native activation times', async () => {
  const s = setup({ cold: true, tabs: reloadTabs() });
  await s.h.message({ type: 'GET_STATE' });
  assert.deepEqual(s.recent(), [1, 2]);
  assert.deepEqual(s.recent(2), [21]);
  assert.equal((await s.back()).ok, true);
  assert.equal(s.live.get(1).active, true);
  assert.equal(s.live.get(20).active, true);
  assert.deepEqual(s.recent(), [3, 2]);
  assert.equal((await s.back()).ok, true);
  assert.equal(s.live.get(3).active, true);
});

test('worker wake keeps saved MRU order and rebuilds only windows missing valid history', async () => {
  const s = setup({ cold: true, tabs: reloadTabs(), session: {
    tabspace_recent_tabs_v2: { mru: { 1: [3, 2, 1, 1, 21, 999], 2: [999, 1] } },
  } });
  await s.h.message({ type: 'GET_STATE' });
  assert.deepEqual(s.recent(), [2, 1]);
  assert.deepEqual(s.recent(2), [21]);
});

test('native close wakes a suspended worker without promoting its temporary neighbor', async () => {
  const tabs = reloadTabs().filter(tab => tab.id !== 3);
  // Tab 3 was current when the worker slept; Chrome picked 2 after closing it.
  tabs.find(tab => tab.id === 2).active = true;
  tabs.find(tab => tab.id === 2).lastAccessed = 1000;
  const s = setup({ cold: true, tabs, session: {
    tabspace_close_focus_v1: { mru: { 1: [3, 1, 2], 2: [20, 21] }, active: { 1: 3, 2: 20 } },
  } });
  await s.listeners.onActivated({ tabId: 2, windowId: 1 });
  await s.listeners.onRemoved(3, { windowId: 1, isWindowClosing: false });
  assert.equal(s.live.get(1).active, true);
  assert.equal(s.live.get(20).active, true);
  assert.equal(s.saved.tabspace_close_focus_v1.active[1], 1);
  assert.deepEqual([...s.saved.tabspace_close_focus_v1.mru[1]], [1, 2]);
});

test('reload recovery excludes unknown activation times and caps the recent menu', async () => {
  const tabs = reloadTabs();
  tabs[0].lastAccessed = 0;
  delete tabs[1].lastAccessed;
  for (let id = 30; id < 60; id++) tabs.push({
    id, windowId: 1, index: id, groupId: -1, active: false,
    url: `https://example.test/${id}`, lastAccessed: id,
  });
  const s = setup({ cold: true, tabs });
  await s.h.message({ type: 'GET_STATE' });
  assert.deepEqual(s.recent(), [59, 58, 57, 56, 55, 54, 53, 52]);
  assert.equal(Object.values(s.h.snapshot().mru)[0].length, 24);
  assert.equal(s.h.snapshot().mru[1].includes(1), false);
  assert.equal(s.h.snapshot().mru[1].includes(2), false);
});

test('moving a tab to another window removes it from the source window MRU', async () => {
  const s = setup();
  await s.create(3);
  await s.create(21, { windowId: 2 });
  s.live.get(1).windowId = 2;
  await s.listeners.onAttached(1, { newWindowId: 2, newPosition: 0 });
  assert.equal(s.recent(1), undefined);
  await s.activate(1);
  assert.deepEqual(s.recent(2), [21, 20]);
});

test('automatic duplicate handling leaves an established tab open after navigation', async () => {
  const s = setup();
  s.h.state.settings.dedupEnabled = true;
  await s.update(1, { url: s.live.get(2).url });
  assert.equal(s.h.state.tabs[1].url, s.live.get(2).url);
  assert.ok(s.live.has(1));
  assert.equal(s.calls.some(([action]) => action === 'remove'), false);
});

test('a rejected duplicate close keeps the new page in the sidebar and browser', async () => {
  const s = setup();
  s.h.state.settings.dedupEnabled = true;
  s.failClose(true);
  await s.create(3, { url: s.live.get(2).url });
  assert.ok(s.live.has(3));
  assert.ok(s.h.state.tabs[3]);
});

test('a title/loading refresh during native lookup does not skip duplicate handling', async () => {
  const s = setup({ beforeGet(id, state) {
    state.tabs[id] = { ...state.tabs[id], title: 'Updated during lookup', status: 'complete' };
  } });
  s.h.state.settings.dedupEnabled = true;
  const url = s.live.get(1).url;
  s.live.get(2).url = url;
  s.h.state.tabs[2].url = url;
  assert.equal(await s.h.deduplicate(2, url), true);
  assert.ok(s.live.has(1));
  assert.equal(s.live.has(2), false);
  assert.equal(s.h.state.tabs[2], undefined);
});

for (const change of ['workspace', 'parent', 'pin', 'setting']) {
  test(`a ${change} change during duplicate lookup prevents closing the page`, async () => {
    const s = setup({ beforeGet(id, state) {
      if (id !== 2) return;
      if (change === 'workspace') state.tabs[2] = { ...state.tabs[2], workspaceId: 'moved' };
      if (change === 'parent') state.tabs[2] = { ...state.tabs[2], parentTabId: 1 };
      if (change === 'pin') state.tabs[2] = { ...state.tabs[2], positionPinned: true };
      if (change === 'setting') state.settings.dedupEnabled = false;
    } });
    s.h.state.settings.dedupEnabled = true;
    const url = s.live.get(1).url;
    s.live.get(2).url = url;
    s.h.state.tabs[2].url = url;
    assert.equal(await s.h.deduplicate(2, url), false);
    assert.ok(s.live.has(1) && s.live.has(2));
  });
}
