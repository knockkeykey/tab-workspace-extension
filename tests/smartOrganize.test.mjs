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
    setState(next) { state = next; initPromise = Promise.resolve(); },
    initial: createInitialState, plan: planSmartOrganize, message: handleMessage,
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ refuseMove = false, refuseDelete = false } = {}) {
  const removed = [];
  const ungrouped = [];
  const grouped = [];
  const event = { addListener() {} };
  const api = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? event : async () => undefined });
  const chrome = { runtime: api, windows: api, alarms: api, notifications: api, sidePanel: api,
    storage: { local: { set: async () => {} } },
    tabs: { ...api, onCreated: event, onUpdated: event, onRemoved: event,
      onActivated: event, onMoved: event, onAttached: event, onDetached: event,
      remove: async (ids) => {
        if (refuseDelete) throw new Error('Cannot close tabs');
        removed.push(...ids);
      },
      ungroup: async (ids) => {
        if (refuseDelete) throw new Error('Cannot ungroup tabs');
        ungrouped.push(...ids);
        const tabs = context.harness.state.tabs;
        for (const id of Object.keys(tabs)) tabs[id] = { ...tabs[id] };
      },
      group: async ({ tabIds }) => {
        if (refuseMove) throw new Error("Tab is being dragged");
        grouped.push([...tabIds]);
        // Reproduce asynchronous browser refreshes replacing every TabNode.
        const tabs = context.harness.state.tabs;
        for (const id of Object.keys(tabs)) tabs[id] = { ...tabs[id] };
        return grouped.length;
      } },
    tabGroups: { onCreated: event, onUpdated: event, onRemoved: event, onMoved: event,
      update: async () => {}, get: async () => ({}) },
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const state = context.harness.initial();
  state.workspaces = []; state.widgets = []; state.panelOrder = []; state.tabs = {};
  const tab = (tabId, url, ruleId, windowId = 1) => ({ tabId, windowId, workspaceId: null,
    title: `标签 ${tabId}`, url, parentTabId: null, openedExternally: true,
    autoTag: ruleId ? { label: state.settings.tagRules.find((rule) => rule.id === ruleId).name, ruleId, tone: 'soft' } : null });
  for (const t of [tab(1, 'https://github.com/a', 'rule-gitlab'),
    tab(2, 'https://figma.com/design/a', 'rule-figma'),
    tab(3, 'https://example.com/a'), tab(4, 'https://example.com/b'),
    tab(5, 'https://single.test/'), tab(6, 'https://github.com/b', 'rule-gitlab', 2)]) state.tabs[t.tabId] = t;
  context.harness.setState(state);
  return { api: context.harness, grouped, state, removed, ungrouped };
}

test('preview is read-only, respects windows, rules, and domain fallback', async () => {
  const { api, state, grouped } = setup();
  const result = await api.message({ type: 'PREVIEW_SMART_ORGANIZE', windowId: 1 });
  assert.equal(result.plan.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(result.plan.map((g) => g.tabs.map((t) => t.tabId)))), [[1], [2], [3, 4]]);
  assert.equal(state.workspaces.length, 0);
  assert.equal(grouped.length, 0);
  assert.ok(Object.values(state.tabs).every((t) => t.workspaceId === null));
});

test('confirmed organize moves all buckets despite browser replacement of TabNodes', async () => {
  const { api, state, grouped } = setup();
  const { plan } = await api.message({ type: 'PREVIEW_SMART_ORGANIZE', windowId: 1 });
  const result = await api.message({ type: 'SMART_ORGANIZE_UNGROUPED', windowId: 1, plan });
  assert.equal(result.created, 3);
  assert.deepEqual(grouped, [[1], [2], [3, 4]]);
  for (const group of plan) {
    const workspace = state.workspaces.find((ws) => ws.name === group.name);
    assert.ok(workspace);
    for (const tab of group.tabs) assert.equal(state.tabs[tab.tabId].workspaceId, workspace.id);
  }
  assert.equal(state.tabs[5].workspaceId, null);
  assert.equal(state.tabs[6].workspaceId, null);
  const again = await api.message({ type: 'SMART_ORGANIZE_UNGROUPED', windowId: 1, plan });
  assert.equal(again.stale, true);
  assert.equal(state.workspaces.length, 3);
});

test('changed preview or missing confirmation creates no workspaces', async () => {
  const { api, state } = setup();
  const { plan } = await api.message({ type: 'PREVIEW_SMART_ORGANIZE', windowId: 1 });
  state.tabs[1].workspaceId = 'already-moved';
  const result = await api.message({ type: 'SMART_ORGANIZE_UNGROUPED', windowId: 1, plan });
  assert.equal(result.stale, true);
  assert.equal(state.workspaces.length, 0);
  const missing = await api.message({ type: 'SMART_ORGANIZE_UNGROUPED', windowId: 1 });
  assert.equal(missing.ok, false);
});

test('Chrome refusing a move does not leave an empty workspace', async () => {
  const { api, state } = setup({ refuseMove: true });
  const { plan } = await api.message({ type: 'PREVIEW_SMART_ORGANIZE', windowId: 1 });
  await assert.rejects(api.message({ type: 'SMART_ORGANIZE_UNGROUPED', windowId: 1, plan }), /浏览器未能移动标签/);
  assert.equal(state.workspaces.length, 0);
  assert.ok(Object.values(state.tabs).every((tab) => tab.workspaceId === null));
});

for (const closeTabs of [false, true]) {
  test(`dissolve workspace with closeTabs=${closeTabs} only affects its own tabs`, async () => {
    const { api, state, removed, ungrouped } = setup();
    const { plan } = await api.message({ type: 'PREVIEW_SMART_ORGANIZE', windowId: 1 });
    await api.message({ type: 'SMART_ORGANIZE_UNGROUPED', windowId: 1, plan });
    const workspaceId = state.tabs[3].workspaceId;
    const result = await api.message({ type: 'DELETE_WORKSPACE', workspaceId, closeTabs });
    assert.equal(result.ok, true);
    assert.ok(!state.workspaces.some((ws) => ws.id === workspaceId));
    for (const id of [3, 4]) {
      if (closeTabs) assert.equal(state.tabs[id], undefined);
      else {
        assert.equal(state.tabs[id].workspaceId, null);
        assert.equal(state.tabs[id].parentTabId, null);
        assert.equal(state.tabs[id].windowId, 1);
      }
    }
    assert.deepEqual(removed, closeTabs ? [3, 4] : []);
    assert.deepEqual(ungrouped, closeTabs ? [] : [3, 4]);
    assert.ok(state.tabs[1].workspaceId);
    assert.equal(state.tabs[6].windowId, 2);
  });
  test(`failed dissolve with closeTabs=${closeTabs} preserves workspace and tabs`, async () => {
    const { api, state } = setup({ refuseDelete: true });
    const { plan } = await api.message({ type: 'PREVIEW_SMART_ORGANIZE', windowId: 1 });
    await api.message({ type: 'SMART_ORGANIZE_UNGROUPED', windowId: 1, plan });
    const workspaceId = state.tabs[3].workspaceId;
    const result = await api.message({ type: 'DELETE_WORKSPACE', workspaceId, closeTabs });
    assert.equal(result.ok, false);
    assert.ok(state.workspaces.some((ws) => ws.id === workspaceId));
    assert.equal(state.tabs[3].workspaceId, workspaceId);
    assert.equal(state.tabs[4].workspaceId, workspaceId);
  });
}
