import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    initial: createInitialState, message: handleMessage, refresh: tabFromChrome, historyEntry: createHistoryEntry,
    get state() { return state; },
    setState(next) { state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); trackedWindowIds.add(2); },
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});
const copy = value => JSON.parse(JSON.stringify(value));

function setup() {
  const calls = [];
  const failures = new Set();
  const inert = new Proxy({}, { get: (_, key) => String(key).startsWith('on')
    ? { addListener() {} } : async () => {} });
  const live = new Map([1, 2, 3, 4].map(id => [id, {
    id, windowId: id === 2 ? 2 : 1, index: id, active: id === 4, audible: id !== 4,
    url: `https://example.test/${id}`, title: `Page ${id}`, groupId: -1,
    mutedInfo: id === 3 ? { muted: true, reason: 'user' } : { muted: false },
  }]));
  const chrome = {
    runtime: Object.assign(Object.create(inert), { id: 'tabspace-test' }),
    windows: inert, tabGroups: inert, sidePanel: inert, alarms: inert, notifications: inert,
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: Object.assign(Object.create(inert), {
      get: async id => { if (!live.has(id)) throw new Error('closed'); return copy(live.get(id)); },
      update: async (id, patch) => {
        if (failures.has(id) || !live.has(id)) throw new Error('update refused');
        calls.push([id, copy(patch)]);
        live.get(id).mutedInfo = { muted: patch.muted, reason: 'extension', extensionId: chrome.runtime.id };
        return copy(live.get(id));
      },
    }),
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const h = context.harness;
  const state = h.initial();
  for (const tab of live.values()) state.tabs[tab.id] = h.refresh(tab);
  h.setState(state);
  const mute = (ids, muted = true) => h.message({ type: 'SET_TABS_MUTED', tabIds: ids, muted });
  return { h, live, calls, failures, mute };
}

test('mute/restore across windows changes audio only and preserves manual mute', async () => {
  const s = setup();
  assert.deepEqual(copy(await s.mute([1, 2, 3, 4, 1])), { ok: true, updatedCount: 2, failedCount: 0 });
  assert.deepEqual(s.calls, [[1, { muted: true }], [2, { muted: true }]]);
  assert.equal(s.h.state.tabs[1].mutedByExtension, true);
  assert.equal(s.h.state.tabs[2].mutedByExtension, true);
  assert.equal(s.h.state.tabs[3].mutedByExtension, false);
  assert.equal(s.h.state.tabs[4].active, true);

  // The browser's ownership survives both a quiet media source and rehydration.
  s.live.get(1).audible = false;
  s.h.state.tabs[1] = s.h.refresh(s.live.get(1), s.h.state.tabs[1]);
  assert.equal(s.h.state.tabs[1].mutedByExtension, true);
  assert.deepEqual(copy(await s.mute([1, 2, 3], false)), { ok: true, updatedCount: 2, failedCount: 0 });
  assert.equal(s.h.state.tabs[1].muted, false);
  assert.equal(s.h.state.tabs[2].muted, false);
  assert.equal(s.h.state.tabs[3].muted, true);
  assert.equal(s.h.state.tabs[4].active, true);
});

test('a closed or failing tab does not prevent other tabs from muting', async () => {
  const s = setup();
  s.live.delete(2);
  s.failures.add(4);
  s.live.get(4).audible = true;
  assert.deepEqual(copy(await s.mute([1, 2, 4, 999])), { ok: false, updatedCount: 1, failedCount: 3 });
  assert.equal(s.h.state.tabs[1].muted, true);
  assert.equal(s.h.state.tabs[4].muted, false);
  s.failures.clear();
  assert.deepEqual(copy(await s.mute([4])), { ok: true, updatedCount: 1, failedCount: 0 });
});

test('live user or other-extension muting overrides stale UI ownership', async () => {
  const s = setup();
  s.live.get(1).mutedInfo = { muted: true, reason: 'user' };
  await s.mute([1]);
  assert.deepEqual(s.calls, []);
  assert.equal(s.h.state.tabs[1].mutedByExtension, false);

  await s.mute([2]);
  s.live.get(2).mutedInfo = { muted: true, reason: 'extension', extensionId: 'another-extension' };
  const result = await s.mute([1, 2], false);
  assert.equal(result.updatedCount, 0);
  assert.equal(s.h.state.tabs[2].mutedByExtension, false);
  assert.equal(s.h.state.tabs[2].muted, true);
  assert.equal(s.calls.length, 1);
});

test('failed restore retains ownership so the user can retry', async () => {
  const s = setup();
  await s.mute([1, 2]);
  s.failures.add(2);
  assert.deepEqual(copy(await s.mute([1, 2], false)), { ok: false, updatedCount: 1, failedCount: 1 });
  assert.equal(s.h.state.tabs[1].muted, false);
  assert.equal(s.h.state.tabs[2].mutedByExtension, true);
  s.failures.clear();
  assert.equal((await s.mute([2], false)).ok, true);
  assert.equal(s.h.state.tabs[2].muted, false);
});

test('browser audio ownership is live status, excluded from undo entries', () => {
  const s = setup();
  const before = copy(s.h.state);
  s.h.state.tabs[1].muted = true;
  s.h.state.tabs[1].mutedByExtension = true;
  assert.equal(s.h.historyEntry(before, s.h.state, '修改标签'), null);
});
