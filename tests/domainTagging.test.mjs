import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: `export * from './domainTagging'; export * from './storage';
    export { getEffectiveTag } from './tagEngine'; export { planWorkspaceCleanup } from './workspaceCleanup';`,
    resolveDir: fileURLToPath(new URL('../src/shared/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, format: 'iife', globalName: 'api', platform: 'node',
});
const context = vm.createContext({ URL, console });
vm.runInContext(outputFiles[0].text, context);
const api = context.api;
const plain = value => JSON.parse(JSON.stringify(value));
const host = 'hub.ihapilive.com';
const url = `https://${host}/fe-app-feature/ai-customer-service/index.html#/aiChat`;
const now = new Date(2026, 11, 9, 12).getTime();
const day = 86_400_000;
const sample = (tabId = 1, patch = {}) => ({ tabId, windowId: 1, url, title: 'Hapi', workspaceId: 'ws',
  parentTabId: null, manualTag: null, autoTag: null, active: false, audible: false, ...patch });
function sampleState() {
  const state = api.createInitialState();
  state.tabs[1] = sample();
  return state;
}

test('exact hostname unifies business routes, parameters, protocol, port; subdomains stay separate', () => {
  for (const value of [url, `http://${host}:8003/another?x=1#/other`, `https://HUB.IHAPILIVE.COM./`]) {
    assert.equal(api.getTagHost(value), host);
  }
  assert.notEqual(api.getTagHost('https://admin.ihapilive.com'), host);
  for (const value of ['', 'not-a-url', 'chrome://newtab/', 'file:///tmp/page']) assert.equal(api.getTagHost(value), null);
  for (const value of ['example.com/path', 'example.com?x=1', 'example.com#route', 'EXAMPLE.com', '__proto__']) {
    assert.equal(api.isTagHost(value), false);
  }
});

test('user label survives reopening and follows exact host, manual override wins, removal restores rule', () => {
  const state = sampleState();
  state.tabs[2] = sample(2, { url: `https://${host}/other#business`, manualTag: { label: '单页备注', tone: 'soft' } });
  state.tabs[3] = sample(3, { url: 'https://admin.ihapilive.com' });
  assert.equal(api.setDomainTag(state, host, { label: ' Hapi生产客户端 ', tone: 'medium' }), true);
  assert.equal(api.getEffectiveTag(state.tabs[1]).label, 'Hapi生产客户端');
  assert.equal(api.getEffectiveTag(state.tabs[2]).label, '单页备注');
  assert.equal(api.getEffectiveTag(state.tabs[3]), null);
  delete state.tabs[1];
  state.tabs[4] = sample(4);
  api.refreshDomainTags(state);
  assert.equal(api.getEffectiveTag(state.tabs[4]).label, 'Hapi生产客户端');
  state.tabs[4].autoTag = { label: '原来的自动规则', tone: 'soft' };
  api.setDomainTag(state, host, null);
  assert.equal(api.getEffectiveTag(state.tabs[4]).label, '原来的自动规则');
});

test('loading older data retains labels and discards all reminder choices and visit activity', async () => {
  let saved = { settings: {}, domainTagging: { enabled: true, hosts: {
    [host]: { tag: { label: ' Hapi生产客户端 ', tone: 'medium' }, visits: [now], lastVisitedAt: now, snoozedUntil: now + day },
    'ignored.test': { ignored: true, visits: [], lastVisitedAt: 0 },
    'visited.test': { visits: [now], lastVisitedAt: now },
  } } };
  context.chrome = { storage: { local: {
    get: async () => ({ [api.STORAGE_KEY]: saved }),
    set: async value => { saved = plain(value[api.STORAGE_KEY]); },
  } } };
  const state = await api.loadAppState();
  assert.deepEqual(plain(state.domainTagging), { hosts: {
    [host]: { tag: { label: 'Hapi生产客户端', tone: 'medium' } },
  } });
  await api.saveAppState(state);
  assert.deepEqual(saved.domainTagging, plain(state.domainTagging));
  assert.equal(api.setDomainTag(state, host, { label: '  ', tone: 'soft' }), false);
  api.setDomainTag(state, host, null);
  assert.deepEqual(plain(state.domainTagging), { hosts: {} });
  assert.deepEqual(plain(api.sanitizeDomainTagging(undefined)), { hosts: {} });
  delete context.chrome;
});

test('a user-labeled domain protects matching pages from automatic noise cleanup', () => {
  const state = sampleState();
  state.tabs[1].lastAccessed = now - 30 * day;
  api.setDomainTag(state, host, { label: 'Hapi生产客户端', tone: 'medium' });
  const plan = api.planWorkspaceCleanup('ws', [state.tabs[1]], state.settings, now);
  assert.equal(plan.protectedCount, 1);
  assert.equal(plan.candidates.length, 0);
});

const background = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const bundled = await build({
  stdin: { contents: background + `\nglobalThis.harness = { get state() { return state; },
    initial: createInitialState, message: handleMessage, refresh: tabFromChrome,
    setState(next) { state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); } };`,
    resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, format: 'iife', platform: 'node',
});

test('background keeps saved labels and backup support without subscribing to visit tracking', async () => {
  let visitListeners = 0;
  const saved = {};
  const inert = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? { addListener() {} } : async () => undefined });
  const chrome = {
    runtime: inert, windows: inert, alarms: inert, notifications: inert, sidePanel: inert, tabGroups: inert,
    webNavigation: { onCommitted: { addListener() { visitListeners++; } } },
    tabs: inert,
    storage: { local: { get: async () => plain(saved), set: async data => Object.assign(saved, plain(data)) }, session: { set: async () => {} } },
  };
  const ctx = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(bundled.outputFiles[0].text, ctx);
  assert.equal(visitListeners, 0);
  const h = ctx.harness;
  const state = h.initial(); state.tabs[1] = sample(); h.setState(state);
  await h.message({ type: 'SET_DOMAIN_TAG', host, tag: { label: 'Hapi生产客户端', tone: 'medium' } });
  assert.equal(h.refresh({ id: 5, windowId: 1, index: 1, url }).domainTag.label, 'Hapi生产客户端');
  const exported = await h.message({ type: 'EXPORT_STATE' });
  assert.deepEqual(plain(exported.data.domainTagging), { hosts: {
    [host]: { tag: { label: 'Hapi生产客户端', tone: 'medium' } },
  } });
  assert.equal(saved[api.STORAGE_KEY].domainTagging.hosts[host].tag.label, 'Hapi生产客户端');
  await h.message({ type: 'IMPORT_STATE', payload: { domainTagging: { enabled: true, hosts: {
    'example.com': { visits: [], lastVisitedAt: 0, ignored: true },
    [host]: { tag: { label: '导入的标签', tone: 'soft' }, visits: [now], lastVisitedAt: now },
  } } } });
  assert.deepEqual(plain(h.state.domainTagging), { hosts: {
    [host]: { tag: { label: '导入的标签', tone: 'soft' } },
  } });
  assert.equal(h.state.tabs[1].domainTag.label, '导入的标签');
  await h.message({ type: 'SET_DOMAIN_TAG', host, tag: null });
  assert.equal(h.state.tabs[1].domainTag, null);
});
