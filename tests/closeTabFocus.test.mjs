import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    initial: createInitialState, message: handleMessage,
    snapshot() { return tabCloseFocus.snapshot(); },
    setState(next, saved) {
      state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); trackedWindowIds.add(2);
      tabCloseFocus.initialize(state.tabs, saved);
    },
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ failRemove = false, failActivate = false, failQuery = false, eventOrder = 'activation-first', saved, beforeActivate, beforeGet } = {}) {
  const listeners = {};
  const event = name => ({ addListener(fn) { listeners[name] = fn; } });
  const inert = new Proxy({}, { get: (_, name) => String(name).startsWith('on') ? { addListener() {} } : async () => {} });
  const calls = [];
  const live = new Map([
    [1, { id: 1, windowId: 1, active: false, lastAccessed: 200 }],
    [2, { id: 2, windowId: 1, active: true, lastAccessed: 300 }],
    [3, { id: 3, windowId: 1, active: false, lastAccessed: 100 }],
    [4, { id: 4, windowId: 2, active: true, lastAccessed: 400 }],
  ]);
  let clock = 500;
  const activate = async id => {
    const tab = live.get(id);
    for (const candidate of live.values()) if (candidate.windowId === tab.windowId) candidate.active = candidate.id === id;
    tab.lastAccessed = clock++;
    await listeners.onActivated({ tabId: id, windowId: tab.windowId });
  };
  const chrome = {
    runtime: inert, windows: inert, alarms: inert, notifications: inert, sidePanel: inert,
    storage: { local: { get: async () => ({}), set: async () => {} } }, tabGroups: inert,
    tabs: {
      ...Object.fromEntries(['onCreated', 'onUpdated', 'onRemoved', 'onActivated', 'onMoved', 'onAttached', 'onDetached']
        .map(name => [name, event(name)])),
      get: async id => {
        await beforeGet?.(id);
        if (!live.has(id)) throw new Error('closed');
        return { ...live.get(id) };
      },
      query: async ({ windowId }) => {
        if (failQuery) throw new Error('query refused');
        return [...live.values()].filter(tab => windowId === undefined || tab.windowId === windowId).map(tab => ({ ...tab }));
      },
      update: async id => {
        calls.push(['activate', id]);
        beforeActivate?.(id, live);
        if (failActivate || !live.has(id)) throw new Error('activation refused');
        await activate(id);
      },
      remove: async ids => {
        calls.push(['remove', ...ids]);
        if (failRemove) throw new Error('closure refused');
        for (const id of ids) {
          const tab = live.get(id);
          live.delete(id);
          // Simulate Chrome picking a neighbor if the removed tab was still active.
          const neighbor = tab.active ? [...live.values()].find(candidate => candidate.windowId === tab.windowId) : undefined;
          if (eventOrder === 'removal-first' && neighbor) neighbor.active = true;
          if (eventOrder === 'activation-first' && neighbor) await activate(neighbor.id);
          await listeners.onRemoved(id, { windowId: tab.windowId, isWindowClosing: false });
          // Chrome has already selected the neighbor before delivering either event.
          if (eventOrder === 'removal-first' && neighbor) {
            await listeners.onActivated({ tabId: neighbor.id, windowId: tab.windowId });
          }
        }
      },
    },
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const h = context.harness;
  const state = h.initial();
  state.tabs = Object.fromEntries([...live.values()].map(tab => [tab.id, {
    tabId: tab.id, windowId: tab.windowId, active: tab.active, parentTabId: null,
    workspaceId: null, order: tab.id, lastAccessed: tab.lastAccessed,
    title: `Page ${tab.id}`, url: 'https://example.test/',
  }]));
  h.setState(state, saved);
  return { h, live, calls, state, activate, listeners, nativeClose: ids => chrome.tabs.remove(ids) };
}

test('closing current tab returns to the last visited tab in its window before removing it', async () => {
  const { h, live, calls } = setup();
  assert.equal((await h.message({ type: 'CLOSE_TAB', tabId: 2 })).ok, true);
  assert.deepEqual(calls, [['activate', 1], ['remove', 2]]);
  assert.equal(live.get(1).active, true);
  assert.equal(live.get(3).lastAccessed, 100, 'native neighbor must not pollute the visit history');
  assert.equal(live.get(4).active, true, 'other window stays untouched');
  await h.message({ type: 'CLOSE_TAB', tabId: 1 });
  assert.equal(live.get(3).active, true);
});

test('selection follows actual visits rather than tab/tree order', async () => {
  const { h, live, activate } = setup();
  await activate(3);
  await activate(2);
  await h.message({ type: 'CLOSE_TAB', tabId: 2 });
  assert.equal(live.get(3).active, true);
});

test('rapid visits are retained even if the next tab is already active when Chrome is queried', async () => {
  const { h, live, activate } = setup();
  await Promise.all([activate(3), activate(2)]);
  await h.message({ type: 'CLOSE_TAB', tabId: 2 });
  assert.equal(live.get(3).active, true, 'return to the page actually visited immediately before the video');
});

test('rapid sidebar closes wait for visits already received but still being recorded', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let blocked = true;
  const { h, live, calls, activate } = setup({ beforeGet: () => blocked ? gate : undefined });
  // Chrome dispatches events without waiting for the async listener to finish.
  const visits = [activate(3), activate(2)];
  const closes = [h.message({ type: 'CLOSE_TAB', tabId: 2 }), h.message({ type: 'CLOSE_TAB', tabId: 3 })];
  await new Promise(resolve => setImmediate(resolve));
  const activeWhileRecording = [...live.values()].find(tab => tab.windowId === 1 && tab.active)?.id;
  blocked = false;
  release();
  await Promise.all([...visits, ...closes]);
  assert.equal(activeWhileRecording, 2, 'do not choose a destination from unfinished visit history');
  assert.deepEqual(calls, [['activate', 3], ['remove', 2], ['activate', 1], ['remove', 3]]);
  assert.equal(live.get(1).active, true);
  assert.deepEqual([...h.snapshot().mru[1]], [1]);
});

test('a delayed creation snapshot cannot promote an old page over a more recent visit', async () => {
  const { h, live, activate, listeners } = setup();
  await activate(3);
  await activate(2);
  await listeners.onCreated({ ...live.get(1), active: true });
  await h.message({ type: 'CLOSE_TAB', tabId: 2 });
  assert.equal(live.get(3).active, true);
});

test('closing a background tab does not switch pages', async () => {
  const { h, live, calls } = setup();
  await h.message({ type: 'CLOSE_TAB', tabId: 1 });
  assert.deepEqual(calls, [['remove', 1]]);
  assert.equal(live.get(2).active, true);
});

test('subtree closure excludes every closing tab, including the active child', async () => {
  const { h, live, state, calls } = setup();
  state.tabs[2].parentTabId = 1;
  await h.message({ type: 'CLOSE_TAB', tabId: 1, includeSubtree: true });
  assert.deepEqual(calls, [['activate', 3], ['remove', 1, 2]]);
  assert.equal(live.get(3).active, true);
});

test('already closed tabs are not selected from stale extension state', async () => {
  const { h, live } = setup();
  live.delete(1);
  await h.message({ type: 'CLOSE_TAB', tabId: 2 });
  assert.equal(live.get(3).active, true);
});

test('closing the last tab does not activate a different window', async () => {
  const { h, live, calls } = setup();
  live.delete(1); live.delete(3);
  await h.message({ type: 'CLOSE_TAB', tabId: 2 });
  assert.deepEqual(calls, [['remove', 2]]);
});

test('failed closure restores the original active page and preserves its tree entry', async () => {
  const { h, live, state, calls } = setup({ failRemove: true });
  assert.equal((await h.message({ type: 'CLOSE_TAB', tabId: 2 })).ok, false);
  assert.equal(live.get(2).active, true);
  assert.ok(state.tabs[2]);
  assert.deepEqual(calls, [['activate', 1], ['remove', 2], ['activate', 2]]);
});

for (const options of [{ failQuery: true }, { failActivate: true }]) {
  test(`browser lookup/activation failure still allows closing (${JSON.stringify(options)})`, async () => {
    const { h, live } = setup(options);
    assert.equal((await h.message({ type: 'CLOSE_TAB', tabId: 2 })).ok, true);
    assert.equal(live.has(2), false);
  });
}

for (const eventOrder of ['activation-first', 'removal-first']) {
  test(`native close (Cmd+W / toolbar / context menu) returns by visits (${eventOrder})`, async () => {
    const { live, activate, nativeClose, h } = setup({ eventOrder });
    // Native neighbor is 1, but the last actual visit was 3.
    await activate(3);
    await activate(2);
    await nativeClose([2]);
    assert.equal(live.get(3).active, true);
    assert.deepEqual([...h.snapshot().mru[1]], [3, 1]);
    await nativeClose([3]);
    assert.equal(live.get(1).active, true);
    assert.equal(live.get(4).active, true);
  });
}

test('native background closure does not switch the current page', async () => {
  const { live, calls, nativeClose } = setup();
  await nativeClose([1]);
  assert.equal(live.get(2).active, true);
  assert.deepEqual(calls, [['remove', 1]]);
});

test('closing a whole window does not activate any surviving tab or another window', async () => {
  const { calls, listeners } = setup();
  await listeners.onRemoved(2, { windowId: 1, isWindowClosing: true });
  assert.deepEqual(calls, []);
});

test('a worker resumed after native closure retains the previous active ID from session', async () => {
  const { h, live, state, listeners, calls } = setup();
  const saved = h.snapshot();
  live.delete(2);
  live.get(3).active = true;
  delete state.tabs[2];
  state.tabs[3].active = true;
  h.setState(state, saved);
  await listeners.onActivated({ tabId: 3, windowId: 1 });
  await listeners.onRemoved(2, { windowId: 1, isWindowClosing: false });
  assert.equal(live.get(1).active, true);
  assert.deepEqual(calls, [['activate', 1]]);
});

test('bulk native closure skips every tab already removed by the browser', async () => {
  const { live, nativeClose } = setup();
  live.delete(1);
  await nativeClose([2]);
  assert.equal(live.get(3).active, true);
});

test('destination closing during activation retries the next surviving visit', async () => {
  const { live, nativeClose } = setup({ beforeActivate(id, live) { if (id === 1) live.delete(1); } });
  await nativeClose([2]);
  assert.equal(live.get(3).active, true);
});

test('continuous native closes retain more than 24 visits and keep sidebar focus in sync', async () => {
  const { live, state, h, nativeClose } = setup();
  live.delete(1); live.delete(2); live.delete(3);
  delete state.tabs[1]; delete state.tabs[2]; delete state.tabs[3];
  for (let id = 30; id < 60; id++) {
    live.set(id, { id, windowId: 1, active: id === 59, lastAccessed: id });
    state.tabs[id] = { tabId: id, windowId: 1, active: id === 59, lastAccessed: id,
      parentTabId: null, workspaceId: null, order: id, title: `Page ${id}`, url: `https://example.test/${id}` };
  }
  h.setState(state);
  for (let id = 59; id > 30; id--) {
    await nativeClose([id]);
    assert.equal(live.get(id - 1).active, true);
    assert.equal(state.tabs[id - 1].active, true);
  }
});
