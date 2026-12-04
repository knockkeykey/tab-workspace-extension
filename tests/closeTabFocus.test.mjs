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
    setState(next) { state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); },
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ failRemove = false, failActivate = false, failQuery = false } = {}) {
  const listeners = {};
  const event = name => ({ addListener(fn) { listeners[name] = fn; } });
  const inert = new Proxy({}, { get: (_, name) => String(name).startsWith('on') ? event(name) : async () => {} });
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
    storage: { local: { set: async () => {} } }, tabGroups: inert,
    tabs: {
      ...Object.fromEntries(['onCreated', 'onUpdated', 'onRemoved', 'onActivated', 'onMoved', 'onAttached', 'onDetached']
        .map(name => [name, event(name)])),
      query: async ({ windowId }) => {
        if (failQuery) throw new Error('query refused');
        return [...live.values()].filter(tab => tab.windowId === windowId).map(tab => ({ ...tab }));
      },
      update: async id => {
        calls.push(['activate', id]);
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
          if (tab.active) {
            const neighbor = [...live.values()].find(candidate => candidate.windowId === tab.windowId);
            if (neighbor) await activate(neighbor.id);
          }
          await listeners.onRemoved(id, { windowId: tab.windowId, isWindowClosing: false });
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
    workspaceId: null, order: tab.id, title: `Page ${tab.id}`, url: 'https://example.test/',
  }]));
  h.setState(state);
  return { h, live, calls, state, activate };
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
