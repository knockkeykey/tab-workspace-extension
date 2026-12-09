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
const navigation = (patch = {}) => ({ url, frameId: 0, transitionType: 'typed', transitionQualifiers: [], ...patch });
const sample = (tabId = 1, patch = {}) => ({ tabId, windowId: 1, url, title: 'Hapi', workspaceId: 'ws',
  parentTabId: null, manualTag: null, autoTag: null, active: false, audible: false, ...patch });
function visits(times = [now - day, now - day + 1000, now]) {
  const state = api.createInitialState();
  state.tabs[1] = sample();
  for (const time of times) api.recordDomainVisit(state, navigation(), time);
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

test('requires three visits over at least two local dates in rolling seven days', () => {
  assert.equal(api.getDomainReminder(visits(), 1, now), host);
  assert.equal(api.getDomainReminder(visits([now, now + 1, now + 2]), 1, now + 3), null);
  assert.equal(api.getDomainReminder(visits([now - day, now]), 1, now), null);
  assert.equal(api.getDomainReminder(visits([now - 8 * day, now - 7 * day, now]), 1, now), null);
  assert.equal(api.getDomainReminder(visits(), 2, now), null);
  assert.equal(api.getDomainReminder(visits(), null, now), null);
});

test('reloads, restoration, forward/back, redirects, subframes and prerenders never count', () => {
  const state = api.createInitialState();
  for (const patch of [
    { transitionType: 'reload' }, { transitionType: 'auto_toplevel' },
    { transitionQualifiers: ['forward_back'] }, { transitionQualifiers: ['client_redirect'] },
    { frameId: 1 }, { documentLifecycle: 'prerender' },
  ]) assert.equal(api.recordDomainVisit(state, navigation(patch), now), false);
  assert.deepEqual(plain(state.domainTagging.hosts), {});
  assert.equal(api.recordDomainVisit(state, navigation({ transitionType: 'link', transitionQualifiers: ['server_redirect'] }), now), true);
});

test('a busy day retains its latest visits so rolling-window expiry cannot hide a qualifying late visit', () => {
  const state = visits([now - 6 * day, now - 6 * day + 1000, now - 6 * day + 2000, now - 6 * day + 3600000]);
  api.recordDomainVisit(state, navigation(), now);
  api.recordDomainVisit(state, navigation(), now + 1000);
  // The first three early visits have aged out, but the later visit still counts.
  assert.equal(api.getDomainReminder(state, 1, now + day + 3000), host);
});

test('snooze persists seven days, then needs current qualifying visits; ignore persists until restored', () => {
  const state = visits();
  api.respondToDomainReminder(state, host, 'snooze', now);
  api.recordDomainVisit(state, navigation(), now + day);
  assert.equal(api.getDomainReminder(state, 1, now + 6 * day), null);
  assert.equal(api.getDomainReminder(state, 1, now + 8 * day), null);
  api.recordDomainVisit(state, navigation(), now + 8 * day);
  api.recordDomainVisit(state, navigation(), now + 9 * day);
  api.recordDomainVisit(state, navigation(), now + 9 * day + 1000);
  assert.equal(api.getDomainReminder(state, 1, now + 9 * day + 1000), host);
  api.respondToDomainReminder(state, host, 'ignore', now + 9 * day);
  assert.equal(api.recordDomainVisit(state, navigation(), now + 10 * day), false);
  const restored = api.sanitizeDomainTagging(plain(state.domainTagging), now + 100 * day);
  assert.equal(restored.hosts[host].ignored, true);
  state.domainTagging = restored;
  api.respondToDomainReminder(state, host, 'restore', now + 100 * day);
  assert.equal(api.getDomainReminder(state, 1, now + 100 * day), null);
  assert.equal(state.domainTagging.hosts[host].visits.length, 0);
});

test('user label survives reopening and follows exact host, manual override wins, removal restores rule', () => {
  const state = visits();
  state.tabs[2] = sample(2, { url: `https://${host}/other#business`, manualTag: { label: '单页备注', tone: 'soft' } });
  state.tabs[3] = sample(3, { url: 'https://admin.ihapilive.com' });
  assert.equal(api.setDomainTag(state, host, { label: ' Hapi生产客户端 ', tone: 'medium' }, now), true);
  assert.equal(api.getEffectiveTag(state.tabs[1]).label, 'Hapi生产客户端');
  assert.equal(api.getEffectiveTag(state.tabs[2]).label, '单页备注');
  assert.equal(api.getEffectiveTag(state.tabs[3]), null);
  delete state.tabs[1];
  state.tabs[4] = sample(4);
  api.refreshDomainTags(state);
  assert.equal(api.getEffectiveTag(state.tabs[4]).label, 'Hapi生产客户端');
  assert.equal(api.recordDomainVisit(state, navigation(), now + day), false);
  assert.equal(api.getDomainReminder(state, 1, now + day), null);
  state.tabs[4].autoTag = { label: '原来的自动规则', tone: 'soft' };
  api.setDomainTag(state, host, null, now + day);
  assert.equal(api.getEffectiveTag(state.tabs[4]).label, '原来的自动规则');
  assert.equal(api.getDomainReminder(state, 1, now + day), null);
});

test('turning reminders off stops collecting and prompting without losing labels or ignores', () => {
  const state = visits();
  state.domainTagging.enabled = false;
  assert.equal(api.recordDomainVisit(state, navigation(), now + day), false);
  assert.equal(api.getDomainReminder(state, 1, now), null);
  api.setDomainTag(state, host, { label: 'Hapi生产客户端', tone: 'medium' }, now);
  assert.equal(api.getEffectiveTag(state.tabs[1]).label, 'Hapi生产客户端');
});

test('local persistence migrates old installs, keeps domain choices and drops expired activity', async () => {
  let saved = { settings: {} };
  context.chrome = { storage: { local: {
    get: async () => ({ [api.STORAGE_KEY]: saved }),
    set: async value => { saved = plain(value[api.STORAGE_KEY]); },
  } } };
  let state = await api.loadAppState();
  assert.equal(state.domainTagging.enabled, true);
  const timestamp = Date.now();
  api.setDomainTag(state, host, { label: 'Hapi生产客户端', tone: 'medium' }, timestamp);
  api.respondToDomainReminder(state, 'example.com', 'ignore', timestamp);
  state.domainTagging.hosts['expired.test'] = { visits: [timestamp - 10 * day], lastVisitedAt: timestamp - 10 * day };
  await api.saveAppState(state);
  state = await api.loadAppState();
  assert.equal(state.domainTagging.hosts[host].tag.label, 'Hapi生产客户端');
  assert.equal(state.domainTagging.hosts['example.com'].ignored, true);
  assert.equal(state.domainTagging.hosts['expired.test'], undefined);
  assert.equal(api.setDomainTag(state, host, { label: '  ', tone: 'soft' }), false);
  delete context.chrome;
});

test('a user-labeled domain protects matching pages from automatic noise cleanup', () => {
  const state = visits();
  state.tabs[1].lastAccessed = now - 30 * day;
  api.setDomainTag(state, host, { label: 'Hapi生产客户端', tone: 'medium' }, now);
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

test('background wires real navigation and runtime actions, excludes incognito, exports/imports choices', async () => {
  let onCommitted;
  let incognito = false;
  const saved = {};
  const inert = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? { addListener() {} } : async () => undefined });
  const chrome = {
    runtime: inert, windows: inert, alarms: inert, notifications: inert, sidePanel: inert, tabGroups: inert,
    webNavigation: { onCommitted: { addListener(fn) { onCommitted = fn; } } },
    tabs: new Proxy({}, { get: (_, key) => key === 'get' ? async () => ({ id: 1, windowId: 1, incognito })
      : String(key).startsWith('on') ? { addListener() {} } : async () => undefined }),
    storage: { local: { set: async data => Object.assign(saved, plain(data)) }, session: { set: async () => {} } },
  };
  const ctx = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(bundled.outputFiles[0].text, ctx);
  const h = ctx.harness;
  const state = h.initial(); state.tabs[1] = sample(); h.setState(state);
  await onCommitted({ ...navigation(), tabId: 1 });
  assert.equal(h.state.domainTagging.hosts[host].visits.length, 1);
  await onCommitted({ ...navigation({ transitionType: 'reload' }), tabId: 1 });
  incognito = true;
  await onCommitted({ ...navigation(), tabId: 1 });
  assert.equal(h.state.domainTagging.hosts[host].visits.length, 1);
  incognito = false;
  await h.message({ type: 'SET_DOMAIN_TAG', host, tag: { label: 'Hapi生产客户端', tone: 'medium' } });
  assert.equal(h.refresh({ id: 5, windowId: 1, index: 1, url }).domainTag.label, 'Hapi生产客户端');
  await h.message({ type: 'SET_DOMAIN_TAG_REMINDERS_ENABLED', enabled: false });
  const exported = await h.message({ type: 'EXPORT_STATE' });
  assert.equal(exported.data.domainTagging.enabled, false);
  assert.equal(saved[api.STORAGE_KEY].domainTagging.hosts[host].tag.label, 'Hapi生产客户端');
  await h.message({ type: 'IMPORT_STATE', payload: { domainTagging: { enabled: true, hosts: {
    'example.com': { visits: [], lastVisitedAt: 0, ignored: true },
  } } } });
  assert.equal(h.state.domainTagging.hosts['example.com'].ignored, true);
  assert.equal(h.state.tabs[1].domainTag, null);
});
