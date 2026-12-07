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

function setup() {
  const listeners = {};
  const event = name => ({ addListener(fn) { listeners[name] = fn; } });
  const inert = new Proxy({}, { get: (_, name) => String(name).startsWith('on')
    ? { addListener() {} } : async () => {} });
  const live = new Map();
  const calls = [];
  const saved = {};
  let failActivate = false;
  const chrome = {
    runtime: inert, windows: inert, alarms: inert, notifications: inert, sidePanel: inert, tabGroups: inert,
    storage: { local: { set: async () => {} }, session: { set: async data => Object.assign(saved, data) } },
    tabs: {
      sendMessage: async () => ({}),
      ...Object.fromEntries(['onCreated', 'onUpdated', 'onRemoved', 'onActivated', 'onMoved', 'onAttached', 'onDetached']
        .map(name => [name, event(name)])),
      get: async id => { if (!live.has(id)) throw new Error('closed'); return { ...live.get(id) }; },
      update: async (id, patch) => {
        calls.push(['activate', id]);
        if (failActivate) throw new Error('activation refused');
        Object.assign(live.get(id), patch);
        await activate(id);
        return live.get(id);
      },
      remove: async id => {
        calls.push(['remove', id]);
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
  for (const current of [tab(1), tab(2, { active: false }), tab(20, { windowId: 2 })]) {
    live.set(current.id, current);
    state.tabs[current.id] = { tabId: current.id, ...current, parentTabId: null, workspaceId: null,
      order: current.index, autoTag: null, manualTag: null };
  }
  h.setState(state);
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
  const target = (windowId = 1) => h.state.externalReturnTargets?.[windowId];
  const back = (windowId = 1) => h.message({ type: 'RETURN_FROM_EXTERNAL_TAB', windowId });
  return { h, live, calls, saved, listeners, create, activate, update, target, back,
    failActivation(value) { failActivate = value; } };
}

for (const timing of ['before', 'after', 'concurrent']) {
  test(`A → external B → external C returns to A and keeps B/C (${timing})`, async () => {
    const s = setup();
    await s.create(3, {}, timing);
    await s.create(4, {}, timing);
    assert.equal(s.target(), 1);
    assert.equal((await s.back()).ok, true);
    assert.equal(s.live.get(1).active, true);
    assert.ok(s.live.has(3) && s.live.has(4));
    assert.equal(s.target(), undefined);
    assert.equal((await s.back()).ok, false, 'no two-page toggle');
    assert.deepEqual(s.calls, [['activate', 1]]);
  });
}

test('an external URL arriving after creation retains its original destination', async () => {
  const s = setup();
  await s.create(3, { url: '' }, 'before');
  assert.equal(s.target(), undefined);
  await s.update(3, { url: 'https://external.test/' });
  assert.equal(s.target(), 1);
  await s.update(3, { url: 'https://external.test/next', title: 'Navigation' });
  assert.equal(s.target(), 1);
});

test('blank new tabs, opener links, and background pages do not start excursions', async () => {
  for (const patch of [
    { url: 'chrome://newtab/' }, { url: 'edge://newtab/' }, { openerTabId: 1 }, { active: false },
  ]) {
    const s = setup();
    await s.create(3, patch);
    await s.update(3, { url: 'https://later.test/' });
    assert.equal(s.target(), undefined, JSON.stringify(patch));
  }
});

test('opener links from external pages remain in the same excursion', async () => {
  const s = setup();
  await s.create(3);
  await s.create(4, { openerTabId: 3 });
  assert.equal(s.target(), 1);
});

test('manual switching ends the visit; the next external page records the new work page', async () => {
  const s = setup();
  await s.create(3);
  await s.activate(2);
  assert.equal(s.target(), undefined);
  await s.create(4);
  assert.equal(s.target(), 2);
  await s.activate(2);
  assert.equal(s.target(), undefined);
});

test('destinations and activations stay within their own windows', async () => {
  const s = setup();
  await s.create(3);
  await s.create(21, { windowId: 2 });
  assert.equal(s.target(1), 1);
  assert.equal(s.target(2), 20);
  await s.back(1);
  assert.equal(s.target(2), 20);
  assert.equal(s.live.get(21).active, true);
  s.live.get(20).windowId = 1; // Move before the extension receives its event.
  assert.equal((await s.back(2)).ok, false);
  assert.equal(s.target(2), undefined);
});

test('closing the origin disables return, including a close before its event arrives', async () => {
  const s = setup();
  await s.create(3);
  s.live.delete(1);
  assert.equal((await s.back()).ok, false);
  assert.equal(s.target(), undefined);
  const t = setup();
  await t.create(3);
  await t.listeners.onRemoved(1, { windowId: 1, isWindowClosing: false });
  assert.equal(t.target(), undefined);
});

test('a transient activation failure leaves the destination available for retry', async () => {
  const s = setup();
  await s.create(3);
  s.failActivation(true);
  assert.equal((await s.back()).ok, false);
  assert.equal(s.target(), 1);
  s.failActivation(false);
  assert.equal((await s.back()).ok, true);
});

test('duplicate external links preserve the return entry through native neighbor activation', async () => {
  const s = setup();
  s.h.state.settings.dedupEnabled = true;
  await s.create(3, { url: s.live.get(2).url });
  assert.equal(s.live.has(3), false);
  assert.equal(s.live.get(2).active, true);
  assert.equal(s.target(), 1);
  await s.back();
  assert.equal(s.live.get(1).active, true);
});

test('worker suspension keeps a visit and a new external link still returns to its origin', async () => {
  const s = setup();
  await s.create(3);
  const saved = JSON.parse(JSON.stringify(s.h.snapshot()));
  s.h.setState(s.h.state, saved);
  await s.create(4, {}, 'before');
  assert.equal(s.target(), 1);
  // No browser-session snapshot means a browser restart, with no stale return.
  s.h.setState(s.h.state);
  await s.h.message({ type: 'GET_STATE' });
  assert.equal(s.target(), undefined);
});

test('a manual switch waking the worker ends the previous excursion', async () => {
  const s = setup();
  await s.create(3);
  const saved = JSON.parse(JSON.stringify(s.h.snapshot()));
  // tabs.query during initialization already reflects the newly active page.
  for (const tab of Object.values(s.h.state.tabs)) if (tab.windowId === 1) tab.active = tab.tabId === 2;
  s.h.setState(s.h.state, saved);
  await s.activate(2);
  assert.equal(s.target(), undefined);
});

test('a new external page discovered by startup query still remembers the prior active page', async () => {
  const s = setup();
  const saved = JSON.parse(JSON.stringify(s.h.snapshot()));
  s.h.state.tabs[3] = { ...s.h.state.tabs[1], tabId: 3, active: true };
  s.h.state.tabs[1].active = false;
  s.h.setState(s.h.state, saved);
  await s.create(3, {}, 'before');
  assert.equal(s.target(), 1);
});

test('moving the origin disables return and selecting the moved tab ends the destination window visit', async () => {
  const s = setup();
  await s.create(3);
  await s.create(21, { windowId: 2 });
  s.live.get(1).windowId = 2;
  await s.listeners.onAttached(1, { newWindowId: 2, newPosition: 0 });
  assert.equal(s.target(1), undefined);
  await s.activate(1);
  assert.equal(s.target(2), undefined);
});
