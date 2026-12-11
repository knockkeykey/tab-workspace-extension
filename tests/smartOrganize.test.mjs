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
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { ...api, onCreated: event, onUpdated: event, onRemoved: event,
      onActivated: event, onMoved: event, onAttached: event, onDetached: event,
      query: async () => Object.values(context.harness.state.tabs).filter(tab => !removed.includes(tab.tabId))
        .map(tab => ({ id: tab.tabId, windowId: tab.windowId })),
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

test('saving rule switches updates open tabs while preserving manual labels', async () => {
  const { api, state } = setup();
  state.tabs[3].url = 'https://chatgpt.com/c/abc';
  state.tabs[4].url = 'https://chatgpt.com/c/manual';
  state.tabs[4].manualTag = { label: '手动标签', tone: 'deep' };
  const settings = state.settings;
  const ai = settings.tagRules.find((rule) => rule.id === 'rule-ai-chat');
  await api.message({ type: 'UPDATE_SETTINGS', settings });
  assert.equal(state.tabs[3].autoTag, null);
  ai.enabled = true;
  await api.message({ type: 'UPDATE_SETTINGS', settings });
  assert.equal(state.tabs[3].autoTag.label, 'AI 对话');
  assert.equal(state.tabs[4].manualTag.label, '手动标签');
  ai.enabled = false;
  await api.message({ type: 'UPDATE_SETTINGS', settings });
  assert.equal(state.tabs[3].autoTag, null);
  assert.equal(state.tabs[4].manualTag.label, '手动标签');
});

test('importing legacy settings adds disabled presets and current backups preserve opt-ins', async () => {
  const { api, state } = setup();
  const legacyIds = new Set(['rule-ones-bug', 'rule-ones-subtask', 'rule-ones-req', 'rule-ones-general', 'rule-figma', 'rule-gitlab', 'rule-bilibili']);
  const legacy = JSON.parse(JSON.stringify(state.settings));
  delete legacy.tagRuleCatalogVersion;
  legacy.tagRules = legacy.tagRules.filter((rule) => legacyIds.has(rule.id));
  legacy.tagRules.forEach((rule) => { rule.enabled = true; });
  await api.message({ type: 'IMPORT_STATE', payload: { settings: legacy } });
  assert.equal(state.settings.tagRules.length, 41);
  assert.ok(state.settings.tagRules.filter((rule) => rule.id.startsWith('rule-ones-')).every((rule) => !rule.enabled));
  assert.ok(state.settings.tagRules.filter((rule) => !legacyIds.has(rule.id)).every((rule) => !rule.enabled));
  const current = JSON.parse(JSON.stringify(state.settings));
  current.tagRules.find((rule) => rule.id === 'rule-ai-chat').enabled = true;
  current.tagRules.find((rule) => rule.id === 'rule-ones-general').enabled = true;
  current.tagRules = current.tagRules.filter((rule) => rule.id !== 'rule-news');
  await api.message({ type: 'IMPORT_STATE', payload: { settings: current } });
  assert.deepEqual(JSON.parse(JSON.stringify(state.settings.tagRules)), current.tagRules);
});
