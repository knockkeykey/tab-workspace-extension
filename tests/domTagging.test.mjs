import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const issueUrl = 'https://ones.cn/project/#/team/test/project/ZT/component/board/view/all/issue/ZT-18833';
const backgroundSource = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const [{ outputFiles: background }, { outputFiles: content }] = await Promise.all([
  build({
    stdin: {
      contents: backgroundSource + `\nglobalThis.harness = {
        initial: createInitialState, tag: runDomTagging,
        setState(next) { state = next; initPromise = Promise.resolve(); },
      };`,
      resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts',
    },
    bundle: true, write: false, platform: 'node', format: 'iife',
  }),
  build({ entryPoints: [fileURLToPath(new URL('../src/content/index.ts', import.meta.url))],
    bundle: true, write: false, format: 'iife' }),
]);

function setupBackground() {
  let onMessage;
  let response = { matchedIds: [], url: issueUrl };
  const calls = [];
  const event = { addListener() {} };
  const inert = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? event : async () => {} });
  const chrome = { windows: inert, alarms: inert, notifications: inert, sidePanel: inert, tabGroups: inert,
    storage: { local: { set: async () => {} } },
    runtime: { onInstalled: event, onStartup: event,
      onMessage: { addListener(fn) { onMessage = fn; } }, sendMessage: async () => {} },
    tabs: new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? event :
      key === 'sendMessage' ? async (id, message) => { calls.push(message); return response; } : async () => {} }),
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(background[0].text, context);
  const h = context.harness;
  const state = h.initial();
  for (const rule of state.settings.tagRules) if (rule.id.startsWith('rule-ones-')) rule.enabled = true;
  state.tabs = { 1: { tabId: 1, windowId: 1, title: '中台 | 项目管理', url: issueUrl,
    manualTag: null, autoTag: { label: 'ONES', ruleId: 'rule-ones-general', tone: 'soft' } } };
  h.setState(state);
  return { h, state, calls, respond(next) { response = next; },
    async changed(url = issueUrl) {
      onMessage({ type: 'CONTENT_DOM_RULES_CHANGED', url }, { tab: { id: 1, windowId: 1 } }, () => {});
      await new Promise(setImmediate);
    } };
}

test('late ONES type upgrades the site fallback after all retries have expired', async () => {
  const app = setupBackground();
  await app.h.tag(1, 4);
  assert.equal(app.state.tabs[1].autoTag.label, 'ONES');
  app.respond({ matchedIds: ['rule-ones-bug'], url: issueUrl });
  await app.changed();
  assert.equal(app.state.tabs[1].autoTag.label, 'ones-缺陷');
  app.respond({ matchedIds: ['rule-ones-subtask'], url: issueUrl });
  await app.changed();
  assert.equal(app.state.tabs[1].autoTag.label, 'ones-子任务');
});

test('DOM notifications respect manual labels, disabled rules, and rule order', async () => {
  const app = setupBackground();
  app.respond({ matchedIds: ['rule-ones-bug'], url: issueUrl });
  app.state.tabs[1].manualTag = { label: '我的标签', tone: 'soft' };
  await app.changed();
  assert.equal(app.calls.length, 0);
  app.state.tabs[1].manualTag = null;
  app.state.settings.tagRules.find(rule => rule.id === 'rule-ones-bug').enabled = false;
  await app.changed();
  assert.equal(app.state.tabs[1].autoTag.label, 'ONES');
  app.state.settings.tagRules.find(rule => rule.id === 'rule-ones-bug').enabled = true;
  const general = app.state.settings.tagRules.find(rule => rule.id === 'rule-ones-general');
  app.state.settings.tagRules = [general, ...app.state.settings.tagRules.filter(rule => rule !== general)];
  await app.changed();
  assert.equal(app.state.tabs[1].autoTag.label, 'ONES');
});

test('previous-route notifications and mismatched page responses cannot relabel the tab', async () => {
  const app = setupBackground();
  await app.changed(issueUrl.replace('18833', '18834'));
  assert.equal(app.calls.length, 0);
  app.respond({ matchedIds: ['rule-ones-bug'], url: issueUrl.replace('18833', '18834') });
  await app.h.tag(1);
  assert.equal(app.state.tabs[1].autoTag.label, 'ONES');
});

test('navigating away from DOM candidates stops the page watch', async () => {
  const app = setupBackground();
  app.state.tabs[1].url = 'https://ones.cn/project/#/team/test';
  await app.h.tag(1);
  assert.equal(app.calls.length, 1);
  assert.equal(app.calls[0].rules.length, 0);
});

function setupContent() {
  const messages = [];
  const timers = new Map();
  let timerId = 0;
  let listener;
  let mutation;
  let observing = false;
  let text = '';
  const location = { href: issueUrl };
  const context = vm.createContext({ location, console,
    document: { querySelectorAll: () => text ? [{ textContent: text }] : [], addEventListener() {}, body: { innerText: '' } },
    window: { addEventListener() {}, setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
      clearTimeout(id) { timers.delete(id); } },
    MutationObserver: class {
      constructor(fn) { mutation = fn; }
      observe() { observing = true; }
      disconnect() { observing = false; }
    },
    chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } },
      sendMessage: async message => { messages.push(message); } } },
  });
  vm.runInContext(content[0].text, context);
  return { messages, timers, location, get observing() { return observing; },
    eval(rules) { let response; listener({ type: 'EVAL_DOM_RULES', rules }, {}, value => { response = value; }); return response; },
    mutate(next = text) { text = next; if (observing) mutation([]); },
    flush() { const pending = [...timers.values()]; timers.clear(); for (const fn of pending) fn(); } };
}

const bugRule = { id: 'rule-ones-bug', domSelector: '.base-task-detail-form a[href*="issueTypeUUID="]', domTextPattern: '(缺陷|Bug|BUG)' };

test('content detects late type DOM, coalesces mutations, and ignores unrelated changes', () => {
  const app = setupContent();
  assert.equal(app.observing, false);
  assert.equal(app.eval([bugRule]).matchedIds.length, 0);
  assert.equal(app.observing, true);
  app.mutate('缺陷'); app.mutate('缺陷');
  assert.equal(app.timers.size, 1);
  app.flush();
  assert.equal(app.messages.length, 1);
  assert.equal(app.messages[0].type, 'CONTENT_DOM_RULES_CHANGED');
  assert.equal(app.messages[0].url, issueUrl);
  assert.equal(app.eval([bugRule]).matchedIds[0], 'rule-ones-bug');
  app.mutate('缺陷'); app.flush();
  assert.equal(app.messages.length, 1);
  app.mutate('需求'); app.flush();
  assert.equal(app.messages.length, 2, 'removing a match also refreshes the label');
});

test('clearing candidates cancels pending updates and disconnects the observer', () => {
  const app = setupContent();
  app.eval([bugRule]); app.mutate('缺陷');
  app.eval([]);
  assert.equal(app.timers.size, 0);
  assert.equal(app.observing, false);
  app.mutate('缺陷'); app.flush();
  assert.equal(app.messages.length, 0);
});
