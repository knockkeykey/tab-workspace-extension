// npm run build && npm run test:browser:daily -- "<Chrome for Testing executable>"
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const executable = process.argv[2] || process.env.CHROME_BIN;
assert.ok(executable, 'Provide a Chrome for Testing executable, or set CHROME_BIN');
const reportPath = resolve(process.env.TABSPACE_REPORT || 'outputs/daily-tabs/latest.json');
await mkdir(dirname(reportPath), { recursive: true });
await rm(`${reportPath}.png`, { force: true });
const profile = await mkdtemp(join(tmpdir(), 'tabspace-daily-'));
const fixture = await dailyPages();
const report = {
  startedAt: new Date().toISOString(), executable, profile: 'temporary, deleted after run',
  environment: { platform: process.platform, node: process.version, headless: true, extension: 'dist (real)' },
  cases: [],
  pendingNativeUI: ['browser toolbar/omnibox', 'browser tab-strip drag and context menu',
    'OS shortcuts: new/switch/close/reopen/reload/back/forward', 'actual docked side panel'],
  note: 'CDP page input is real DOM interaction; chrome.tabs calls validate real native events, not browser chrome UI.',
};
let browser;
let panel;
let lastSnapshot;
let runningCase;
let viewedWindow;
const send = (type, data = {}) => panel.run(message => chrome.runtime.sendMessage(message), { type, ...data });
async function ok(type, data) {
  const result = await send(type, data);
  assert.equal(result?.ok, true, `${type}: ${result?.error}`);
  return result;
}
const state = async () => (await ok('GET_STATE')).state;
const native = (fn, ...args) => panel.run(fn, ...args);
const workspace = (model, id) => model.workspaces.find(ws => ws.id === id);

async function snapshot() {
  return panel.run(async () => ({
    model: (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state,
    stored: (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1,
    native: await chrome.tabs.query({}),
    groups: await chrome.tabGroups.query({}),
    panelWindow: (await chrome.tabs.getCurrent()).windowId,
    rows: [...document.querySelectorAll('.tab-row[id^="tab-row-"]')].map(row => ({
      id: Number(row.id.replace('tab-row-', '')), title: row.querySelector('.tab-title')?.textContent,
      active: row.classList.contains('is-active') || row.classList.contains('is-window-active'),
      closeDisabled: row.querySelector('[aria-label="关闭标签"]')?.disabled,
    })),
  }));
}

// Poll only to let asynchronous browser events and the debounced save settle.
// On timeout surface the assertion that failed, not just a generic wait message.
async function check(description, expectation = () => {}) {
  let lastError;
  try {
    return await until(async () => {
      try {
        const data = lastSnapshot = await snapshot();
        const model = data.model;
        const live = data.native.filter(tab => (tab.url || tab.pendingUrl || '').startsWith(fixture.origin));
        const nodes = Object.values(model.tabs).filter(tab => tab.url.startsWith(fixture.origin));
        assert.deepEqual(nodes.map(tab => tab.tabId).sort((a, b) => a - b),
          live.map(tab => tab.id).sort((a, b) => a - b), 'no lost/ghost native test tabs');
        // All live nodes, including blank and extension pages, must agree on identity and active window.
        for (const node of Object.values(model.tabs)) {
          const tab = data.native.find(tab => tab.id === node.tabId);
          assert.ok(tab, `live native tab ${node.tabId}`);
          assert.equal(node.windowId, tab.windowId, `window of ${node.tabId}`);
          assert.equal(node.active, tab.active, `active state of ${node.tabId}`);
          if (node.parentTabId !== null) {
            const parent = model.tabs[node.parentTabId];
            assert.ok(parent, `parent exists for ${node.tabId}`);
            assert.equal(parent.windowId, node.windowId, 'parent in same window');
            assert.equal(parent.workspaceId, node.workspaceId, 'parent in same workspace');
            const seen = new Set([node.tabId]);
            for (let ancestor = parent; ancestor; ancestor = model.tabs[ancestor.parentTabId]) {
              assert.ok(!seen.has(ancestor.tabId), 'acyclic tree');
              seen.add(ancestor.tabId);
            }
          }
          const ws = workspace(model, node.workspaceId);
          assert.equal(tab.groupId, ws?.chromeGroupId ?? -1, `native group of ${node.tabId}`);
          if (ws) assert.equal(ws.windowId, node.windowId, 'workspace window');
        }
        for (const tab of live) {
          const node = model.tabs[tab.id];
          assert.equal(node.url, tab.url || tab.pendingUrl, 'current URL');
          assert.equal(node.title, tab.title, 'current title');
          assert.equal(node.muted, Boolean(tab.mutedInfo?.muted), 'mute state');
        }
        // Compare complete saved layout, not only the operation's target tab.
        assert.deepEqual(data.stored?.tabs, model.tabs, 'durable tabs');
        assert.deepEqual(data.stored?.workspaces, model.workspaces, 'durable workspaces and dividers');
        assert.deepEqual(data.stored?.settings, model.settings, 'durable settings');
        for (const node of nodes) {
          const ws = workspace(model, node.workspaceId);
          const hidden = ws?.collapsed || ws?.activeTab === 'todos' || node.windowId !== (viewedWindow ?? data.panelWindow);
          let collapsedAncestor = false;
          for (let parent = model.tabs[node.parentTabId]; parent; parent = model.tabs[parent.parentTabId]) {
            collapsedAncestor ||= parent.collapsed;
          }
          if (!hidden && !collapsedAncestor) {
            const row = data.rows.find(row => row.id === node.tabId);
            assert.ok(row, `rendered sidebar row ${node.tabId}`);
            assert.equal(row.title, node.title, 'rendered title');
            assert.equal(row.active, node.active, 'rendered active highlight');
          }
        }
        await expectation(data);
        return data;
      } catch (error) { lastError = error; return false; }
    }, description);
  } catch (error) {
    throw new Error(`${description}: ${lastError?.message || error.message}`, { cause: lastError || error });
  }
}

async function scenario(id, name, entry, run) {
  const started = Date.now();
  runningCase = { id, name, entry };
  await run();
  await check(name);
  report.cases.push({ ...runningCase, status: 'passed', durationMs: Date.now() - started });
  console.log(`PASS ${id} ${name} [${entry}]`);
  runningCase = null;
}

async function click(page, selector, { button = 'left', modifiers = 0 } = {}) {
  await page.cdp('Page.bringToFront');
  const locate = hitTest => page.run((sel, hitTest) => {
    const element = document.querySelector(sel);
    if (!element || element.disabled) return null;
    element.scrollIntoView({ block: 'center' });
    const { x, y, width, height } = element.getBoundingClientRect();
    const center = { x: x + width / 2, y: y + height / 2 };
    return width && height && (!hitTest || element.contains(document.elementFromPoint(center.x, center.y))) ? center : null;
  }, selector, hitTest);
  const hover = await until(() => locate(false), `visible ${selector}`);
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hover });
  const point = await until(() => locate(true), `clickable ${selector}`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    try {
      await page.cdp('Input.dispatchMouseEvent', { type, ...point, button,
        buttons: type === 'mousePressed' ? (button === 'middle' ? 4 : 1) : 0, modifiers, clickCount: 1 });
    } catch (error) { throw new Error(`${selector} ${type}: ${error.message}`, { cause: error }); }
  }
}
async function pageFor(id) {
  const targetId = await native(async tabId => {
    const tab = await chrome.tabs.get(tabId);
    return tab.url;
  }, id);
  const target = await until(async () => (await browser.targets()).find(t => t.type === 'page' && t.url === targetId),
    `page target for ${id}`);
  return browser.attach(target.targetId);
}
async function navigate(id, name) {
  await native((tabId, url) => chrome.tabs.update(tabId, { url }), id, fixture.url(name));
  await check(`${name} loaded`, data => {
    assert.equal(data.model.tabs[id]?.url, fixture.url(name));
    assert.equal(data.model.tabs[id]?.status, 'complete');
  });
}
async function findNew(before, address) {
  return until(async () => {
    const model = await state();
    return Object.values(model.tabs).find(tab => !before.includes(tab.tabId) && (!address || tab.url === address));
  }, `new tab ${address || ''}`);
}
async function menu(id, key) {
  await panel.cdp('Page.bringToFront');
  await click(panel, `#tab-row-${id} [aria-label="更多操作"]`);
  await click(panel, `[role="menuitem"][aria-keyshortcuts="${key}"]`);
}
async function viewWindow(windowId) {
  const current = await snapshot();
  const ordered = [...current.model.windows].sort((a, b) => a.order - b.order);
  const windows = [ordered.find(win => win.windowId === current.panelWindow),
    ...ordered.filter(win => win.windowId !== current.panelWindow)].filter(Boolean);
  const index = windows.findIndex(win => win.windowId === windowId);
  assert.ok(index >= 0);
  await click(panel, `.sp-window-pill:nth-child(${index + 1})`);
  viewedWindow = windowId;
}

try {
  browser = await launchExtension(executable, profile, [
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ]);
  report.environment.browser = await browser.cdp('Browser.getVersion');
  panel = await browser.page('sidepanel.html');
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 480, height: 1000, deviceScaleFactor: 1, mobile: false });
  const initial = await state();
  assert.equal(initial.settings.dedupEnabled, false);
  assert.equal(initial.settings.smartGroupEnabled, false);
  const { workspace: source } = await ok('CREATE_WORKSPACE', { name: 'Daily source' });
  const { tabId: root } = await ok('CREATE_WORKSPACE_TAB', { workspaceId: source.id });
  await navigate(root, 'home');
  const { divider } = await ok('ADD_DIVIDER', { workspaceId: source.id, label: 'Daily divider' });
  const marker = { label: 'Daily marker', tone: 'soft' };
  await ok('SET_TAB_TAG', { tabId: root, tag: marker });

  await scenario('D01', 'native blank creation and address navigation', 'chrome.tabs API', async () => {
    const created = await native(() => chrome.tabs.create({ url: 'about:blank', active: false }));
    await check('blank appears', data => assert.ok(data.model.tabs[created.id]));
    await navigate(created.id, 'address');
    await native(id => chrome.tabs.remove(id), created.id);
  });
  let popup;
  let background;
  await scenario('D02', 'page target=_blank opens a child in the source workspace', 'page pointer', async () => {
    await native(id => chrome.tabs.update(id, { active: true }), root);
    const page = await pageFor(root);
    const before = Object.keys((await state()).tabs).map(Number);
    await click(page, '#popup');
    popup = (await findNew(before, fixture.url('popup'))).tabId;
    await check('popup ancestry', data => {
      assert.equal(data.model.tabs[popup].parentTabId, root);
      assert.equal(data.model.tabs[popup].workspaceId, source.id);
    });
  });
  await scenario('D03', 'middle-click opens a background child without stealing focus', 'page pointer', async () => {
    await native(id => chrome.tabs.update(id, { active: true }), root);
    const before = Object.keys((await state()).tabs).map(Number);
    await click(await pageFor(root), '#background', { button: 'middle' });
    background = (await findNew(before, fixture.url('background'))).tabId;
    await check('background child', data => {
      assert.equal(data.model.tabs[background].parentTabId, root);
      assert.equal(data.model.tabs[background].workspaceId, source.id);
      assert.equal(data.model.tabs[root].active, true);
      assert.equal(data.model.tabs[background].active, false);
    });
  });
  await scenario('D04', 'noopener links still retain navigation source', 'page pointer', async () => {
    const before = Object.keys((await state()).tabs).map(Number);
    await click(await pageFor(root), '#noopener');
    const tab = await findNew(before, fixture.url('noopener'));
    await check('noopener source', data => {
      assert.equal(data.model.tabs[tab.tabId].parentTabId, root);
      assert.equal(data.model.tabs[tab.tabId].workspaceId, source.id);
    });
  });
  await scenario('D05', 'navigation, back/forward, reload and title updates preserve layout', 'page pointer + CDP history/reload', async () => {
    const page = await pageFor(root);
    await click(page, '#same');
    await check('same-tab navigation', data => assert.equal(data.model.tabs[root].url, fixture.url('next')));
    const { currentIndex, entries } = await page.cdp('Page.getNavigationHistory');
    await page.cdp('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
    await check('back', data => assert.equal(data.model.tabs[root].url, fixture.url('home')));
    await page.cdp('Page.navigateToHistoryEntry', { entryId: entries[currentIndex].id });
    await check('forward', data => assert.equal(data.model.tabs[root].url, fixture.url('next')));
    const requests = fixture.count('next');
    await page.cdp('Page.reload');
    await check('reload', data => {
      assert.ok(fixture.count('next') > requests, 'reload reached the HTTP server');
      assert.equal(data.model.tabs[root].status, 'complete');
    });
    await click(page, '#title');
    await check('title change', data => assert.equal(data.model.tabs[root].title, 'Daily updated'));
    await click(page, '#spa');
    await check('SPA pushState', data => assert.equal(data.model.tabs[root].url, fixture.url('spa')));
    await click(page, '#hash');
    await check('hash change', data => assert.equal(data.model.tabs[root].url, `${fixture.url('spa')}#section`));
    await click(page, '#redirect');
    await check('HTTP redirect', data => {
      assert.equal(data.model.tabs[root].url, fixture.url('redirected'));
      assert.deepEqual(data.model.tabs[root].manualTag, marker);
      assert.ok(workspace(data.model, source.id).dividers.some(item => item.id === divider.id));
      assert.equal(data.model.tabs[popup].parentTabId, root);
    });
  });
  await scenario('D06', 'sidebar click and Enter activate the intended tab', 'sidebar pointer + page key', async () => {
    await panel.cdp('Page.bringToFront');
    await click(panel, `#tab-row-${background} .tab-title`);
    await check('pointer activation', data => assert.equal(data.model.tabs[background].active, true));
    await panel.cdp('Page.bringToFront');
    await panel.run(id => document.getElementById(`tab-row-${id}`).focus(), popup);
    await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await panel.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await check('keyboard activation', data => assert.equal(data.model.tabs[popup].active, true));
  });
  let duplicate;
  await scenario('D07', 'sidebar child, sibling and duplicate menu actions', 'sidebar pointer', async () => {
    for (const key of ['C', 'S', 'D']) {
      const before = Object.keys((await state()).tabs).map(Number);
      await menu(popup, key);
      const tab = await findNew(before);
      if (key === 'D') duplicate = tab.tabId;
      await check(`menu ${key}`, data => {
        const node = data.model.tabs[tab.tabId];
        assert.equal(node.parentTabId, key === 'C' ? popup : root);
        assert.equal(node.workspaceId, source.id);
        if (key === 'D') assert.equal(node.url, fixture.url('popup'));
      });
    }
  });
  await scenario('D08', 'sidebar fixed position protects close and can be released', 'sidebar pointer', async () => {
    await menu(duplicate, 'P');
    await check('fixed', data => {
      assert.equal(data.model.tabs[duplicate].positionPinned, true);
      assert.equal(data.rows.find(row => row.id === duplicate)?.closeDisabled, true);
    });
    await menu(duplicate, 'P');
    await check('unfixed', data => assert.equal(data.model.tabs[duplicate].positionPinned, false));
  });
  await scenario('D09', 'sidebar closes a background tab without closing its companion', 'sidebar pointer', async () => {
    await panel.cdp('Page.bringToFront');
    await click(panel, `#tab-row-${duplicate} [aria-label="关闭标签"]`);
    await check('one closed', data => {
      assert.equal(data.model.tabs[duplicate], undefined);
      assert.ok(data.model.tabs[popup]);
    });
  });
  await scenario('D10', 'native close and session restore retain tree and manual tag', 'chrome.tabs + chrome.sessions API', async () => {
    const url = (await state()).tabs[background].url;
    await ok('SET_TAB_TAG', { tabId: background, tag: marker });
    await native(id => chrome.tabs.remove(id), background);
    await check('native close', data => assert.equal(data.model.tabs[background], undefined));
    const restored = await native(async address => {
      const session = (await chrome.sessions.getRecentlyClosed()).find(item => item.tab?.url === address);
      if (!session) throw new Error('Closed tab missing from native session history');
      return chrome.sessions.restore(session.tab.sessionId);
    }, url);
    background = restored.tab.id;
    await check('native session restore', data => {
      assert.equal(data.model.tabs[background].parentTabId, root);
      assert.equal(data.model.tabs[background].workspaceId, source.id);
      assert.deepEqual(data.model.tabs[background].manualTag, marker);
    });
  });
  await scenario('D11', 'loading tab can close without creating a ghost or recovery duplicate', 'page pointer + chrome.tabs API', async () => {
    const { tabId } = await ok('CREATE_CHILD_TAB', { parentTabId: root });
    await navigate(tabId, 'loading-start');
    await click(await pageFor(tabId), '#slow');
    await until(() => native(async id => (await chrome.tabs.get(id)).status === 'loading', tabId), 'loading tab');
    await native(id => chrome.tabs.remove(id), tabId);
    await check('loading close', data => {
      assert.equal(data.model.tabs[tabId], undefined);
      assert.ok(!data.native.some(tab => tab.url === fixture.url('slow')));
    });
  });
  await scenario('D12', 'native pin/unpin and mute/unmute preserve a manual tag', 'chrome.tabs API', async () => {
    for (const pinned of [true, false]) {
      await native((id, pinned) => chrome.tabs.update(id, { pinned }), background, pinned);
      await check(`native pinned=${pinned}`, data => {
        assert.equal(data.native.find(tab => tab.id === background).pinned, pinned);
        assert.deepEqual(data.model.tabs[background].manualTag, marker);
      });
    }
    for (const muted of [true, false]) {
      await native((id, muted) => chrome.tabs.update(id, { muted }), background, muted);
      await check(`muted=${muted}`, data => assert.equal(data.model.tabs[background].muted, muted));
    }
  });
  await scenario('D13', 'native grouping, rename, color and ungroup follow browser membership', 'chrome.tabGroups + chrome.tabs API', async () => {
    const groupId = await native(id => chrome.tabs.group({ tabIds: [id] }), background);
    await native(id => chrome.tabGroups.update(id, { title: 'Daily native', color: 'red' }), groupId);
    await check('native group metadata', data => {
      const ws = workspace(data.model, data.model.tabs[background].workspaceId);
      assert.equal(ws?.name, 'Daily native');
      assert.equal(ws?.color, 'red');
      assert.equal(data.model.tabs[background].parentTabId, null);
    });
    await native(id => chrome.tabGroups.update(id, { title: 'Daily renamed', color: 'green' }), groupId);
    await check('native group edits', data => {
      const ws = workspace(data.model, data.model.tabs[background].workspaceId);
      assert.equal(ws?.name, 'Daily renamed');
      assert.equal(ws?.color, 'green');
    });
    const groupWorkspaceId = (await state()).tabs[background].workspaceId;
    const transferChild = await ok('CREATE_CHILD_TAB', { parentTabId: background });
    const transferChildId = transferChild.tabId;
    assert.ok(transferChildId, 'native group transfer child created');
    await ok('ADD_DIVIDER', { workspaceId: groupWorkspaceId, label: 'Native transfer divider' });
    const beforeMove = structuredClone(workspace(await state(), groupWorkspaceId));
    const sourceWindowId = beforeMove.windowId;
    const destination = await native(() => chrome.windows.create({ url: 'about:blank', focused: false }));
    for (const windowId of [destination.id, sourceWindowId]) {
      await native((id, windowId) => chrome.tabGroups.move(id, { windowId, index: -1 }), groupId, windowId);
      await check('native whole-group transfer preserves saved layout', data => {
        const ws = workspace(data.model, groupWorkspaceId);
        assert.equal(ws.windowId, windowId);
        assert.equal(ws.chromeGroupId, groupId);
        assert.deepEqual(ws.dividers, beforeMove.dividers);
        assert.deepEqual(ws.rootOrder, beforeMove.rootOrder);
        assert.equal(data.model.tabs[transferChildId].parentTabId, background);
        assert.equal(data.model.tabs[transferChildId].workspaceId, groupWorkspaceId);
        assert.deepEqual(data.model.tabs[background].manualTag, marker);
      });
    }
    await native(id => chrome.tabs.remove(id), transferChildId);
    await check('transfer child cleanup retains parent metadata', data => assert.deepEqual(data.model.tabs[background].manualTag, marker));
    await native(id => chrome.windows.remove(id), destination.id);
    await check('transfer window cleanup retains parent metadata', data => assert.deepEqual(data.model.tabs[background].manualTag, marker));
    await native(id => chrome.tabs.ungroup(id), background);
    await check('ungroup', data => {
      assert.equal(data.model.tabs[background].workspaceId, null);
      assert.deepEqual(data.model.tabs[background].manualTag, marker);
    });
  });
  await scenario('D14', 'native reorder, cross-window move and detach retain identity', 'chrome.tabs + chrome.windows API', async () => {
    const destination = await native(() => chrome.windows.create({ url: 'about:blank', focused: false }));
    await native((id, windowId) => chrome.tabs.move(id, { windowId, index: -1 }), background, destination.id);
    await check('cross-window', data => {
      assert.equal(data.model.tabs[background].windowId, destination.id);
      assert.equal(data.model.tabs[background].parentTabId, null);
      assert.deepEqual(data.model.tabs[background].manualTag, marker);
    });
    await viewWindow(destination.id);
    await check('destination sidebar shows the moved tab', data =>
      assert.ok(data.rows.some(row => row.id === background)));
    await viewWindow((await snapshot()).panelWindow);
    await native(id => chrome.tabs.move(id, { index: 0 }), background);
    await check('native reorder', data => assert.equal(data.model.tabs[background].order, 0));
    const detached = await native(id => chrome.windows.create({ tabId: id, focused: false }), background);
    await check('detached native tab', data => {
      assert.equal(data.model.tabs[background].windowId, detached.id);
      assert.equal(data.model.tabs[background].workspaceId, null);
    });
    await native((id, windowId) => chrome.tabs.move(id, { windowId, index: -1 }), background, source.windowId || (await state()).tabs[root].windowId);
    await native(id => chrome.windows.remove(id), destination.id);
  });
  await scenario('D15', 'rapid create/switch/close keeps the exact survivor set', 'chrome.tabs API bursts', async () => {
    const before = (await native(() => chrome.tabs.query({}))).map(tab => tab.id).sort((a, b) => a - b);
    const created = await native(async origin => Promise.all(Array.from({ length: 12 }, (_, index) =>
      chrome.tabs.create({ url: `${origin}/daily/burst-${index}`, active: false }))), fixture.origin);
    await check('burst creation', data => assert.ok(created.every(tab => data.model.tabs[tab.id])));
    await native(async ids => { for (const id of ids) await chrome.tabs.update(id, { active: true }); }, created.map(tab => tab.id));
    await check('rapid switching', data => assert.equal(data.model.tabs[created.at(-1).id].active, true));
    await native(ids => chrome.tabs.remove(ids), created.map(tab => tab.id));
    await check('exact survivors', data => assert.deepEqual(data.native.map(tab => tab.id).sort((a, b) => a - b), before));
  });
  await scenario('D16', 'dedup off keeps duplicates; on reuses existing page; explicit duplicate stays allowed', 'chrome.tabs API + extension commands', async () => {
    const address = fixture.url('dedup');
    const first = await native(url => chrome.tabs.create({ url, active: false }), address);
    const second = await native(url => chrome.tabs.create({ url, active: false }), address);
    await check('default duplicates allowed', data => assert.equal(data.native.filter(tab => tab.url === address).length, 2));
    await native(id => chrome.tabs.remove(id), second.id);
    const settings = (await state()).settings;
    await ok('UPDATE_SETTINGS', { settings: { ...settings, dedupEnabled: true } });
    const third = await native(url => chrome.tabs.create({ url, active: true }), address);
    await check('new duplicate reused', data => {
      assert.equal(data.model.tabs[third.id], undefined);
      assert.equal(data.native.filter(tab => tab.url === address).length, 1);
      assert.equal(data.model.tabs[first.id].active, true);
    });
    const { tabId } = await ok('DUPLICATE_TAB', { tabId: first.id });
    await check('intentional duplicate preserved', data => {
      assert.ok(data.model.tabs[tabId]);
      assert.equal(data.native.filter(tab => tab.url === address).length, 2);
    });
    const nativeCopy = await native(async id => {
      const observer = await chrome.tabs.getCurrent();
      await chrome.tabs.update(observer.id, { active: true });
      return chrome.tabs.duplicate(id);
    }, first.id);
    await check('native duplicate with observer as opener is preserved', data => {
      assert.ok(data.model.tabs[nativeCopy.id]);
      assert.equal(data.native.filter(tab => tab.url === address).length, 3);
    });
    await ok('UPDATE_SETTINGS', { settings });
  });
  await scenario('D17', 'worker termination and wake-up preserve all metadata', 'CDP worker stop + real extension wake', async () => {
    const before = await state();
    const worker = (await browser.targets()).find(target => target.type === 'service_worker' && target.url === browser.worker.url);
    assert.ok(worker);
    await panel.cdp('ServiceWorker.enable');
    await panel.cdp('ServiceWorker.stopAllWorkers');
    // Stop only the isolated profile's workers and require actual termination.
    await until(async () => !(await browser.targets()).some(target => target.targetId === worker.targetId), 'worker stopped');
    await check('worker wakes from message', data => {
      for (const tab of Object.values(before.tabs).filter(tab => tab.url.startsWith(fixture.origin))) {
        const current = data.model.tabs[tab.tabId];
        assert.equal(current?.workspaceId, tab.workspaceId);
        assert.equal(current?.parentTabId, tab.parentTabId);
        assert.deepEqual(current?.manualTag, tab.manualTag);
      }
      assert.deepEqual(workspace(data.model, source.id).rootOrder, workspace(before, source.id).rootOrder);
    });
  });
  await scenario('D18', 'URL tag rules follow SPA navigation and can be disabled', 'page pointer + settings command', async () => {
    const { tabId } = await ok('CREATE_WORKSPACE_TAB', { workspaceId: source.id });
    await navigate(tabId, 'rule-home');
    const settings = (await state()).settings;
    const rule = { id: 'daily-spa-rule', name: 'Daily SPA rule', tone: 'soft', enabled: true, urlPattern: '/daily/spa' };
    await ok('UPDATE_SETTINGS', { settings: { ...settings, tagRules: [rule, ...settings.tagRules] } });
    await click(await pageFor(tabId), '#spa');
    await check('rule enters on SPA route', data => assert.equal(data.model.tabs[tabId].autoTag?.ruleId, rule.id));
    await click(await pageFor(tabId), '#same');
    await check('rule clears on navigation away', data => assert.equal(data.model.tabs[tabId].autoTag, null));
    await ok('UPDATE_SETTINGS', { settings: { ...settings, tagRules: [{ ...rule, enabled: false }, ...settings.tagRules] } });
    await click(await pageFor(tabId), '#spa');
    await check('disabled rule does not tag', data => assert.equal(data.model.tabs[tabId].autoTag, null));
    await ok('UPDATE_SETTINGS', { settings });
  });
  await scenario('D19', 'sidebar Shift-close removes exactly the subtree; toolbar undo/redo restore its layout', 'sidebar pointer with Shift + toolbar pointer', async () => {
    const { tabId: parent } = await ok('CREATE_WORKSPACE_TAB', { workspaceId: source.id });
    await navigate(parent, 'close-parent');
    const { tabId: child } = await ok('CREATE_CHILD_TAB', { parentTabId: parent });
    await navigate(child, 'close-child');
    await ok('SET_TAB_TAG', { tabId: child, tag: marker });
    const before = await check('close subtree baseline');
    const survivors = before.native.filter(tab => ![parent, child].includes(tab.id)).map(tab => tab.id).sort();
    await click(panel, `#tab-row-${parent} [aria-label="关闭标签"]`, { modifiers: 8 });
    await check('only subtree closed', data => {
      assert.deepEqual(data.native.map(tab => tab.id).sort(), survivors);
      assert.equal(data.model.tabs[child], undefined);
    });
    await click(panel, '[data-toolbar-key="undo"]');
    await check('toolbar undo subtree', data => {
      const restored = Object.values(data.model.tabs).filter(tab => tab.url === fixture.url('close-parent'));
      const children = Object.values(data.model.tabs).filter(tab => tab.url === fixture.url('close-child'));
      assert.equal(restored.length, 1);
      assert.equal(children.length, 1);
      assert.equal(children[0].parentTabId, restored[0].tabId);
      assert.deepEqual(children[0].manualTag, marker);
      assert.deepEqual(workspace(data.model, source.id).dividers, workspace(before.model, source.id).dividers);
    });
    await click(panel, '[data-toolbar-key="redo"]');
    await check('toolbar redo subtree', data => assert.deepEqual(data.native.map(tab => tab.id).sort(), survivors));
  });
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.cases.push({ ...runningCase, status: 'failed', error: error.stack });
  report.diagnostics = lastSnapshot;
  if (panel) {
    const screenshot = await panel.cdp('Page.captureScreenshot').catch(() => null);
    if (screenshot) {
      const path = `${reportPath}.png`;
      await writeFile(path, Buffer.from(screenshot.data, 'base64'));
      report.screenshot = path;
    }
  }
  console.error(error);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); }
  catch (error) { report.cleanupError = error.message; process.exitCode = 1; report.status = 'failed'; }
  await fixture.close();
  await rm(profile, { recursive: true, force: true });
  report.finishedAt = new Date().toISOString();
  report.notRun = Array.from({ length: 19 }, (_, index) => `D${String(index + 1).padStart(2, '0')}`)
    .filter(id => !report.cases.some(item => item.id === id));
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(`Report: ${reportPath}`);
}
