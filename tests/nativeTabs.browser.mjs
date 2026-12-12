// macOS + Orca computer-use. Only a disposable Chrome for Testing process is controlled.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

assert.equal(process.platform, 'darwin', 'Native shortcut suite currently supports macOS with Orca');
const executable = process.argv[2] || process.env.CHROME_BIN;
assert.ok(executable, 'Provide a Chrome for Testing executable, or set CHROME_BIN');
const orca = process.env.ORCA_CLI_COMMAND || 'orca';
const execute = promisify(execFile);
const reportPath = resolve(process.env.TABSPACE_REPORT || 'outputs/daily-tabs/native-macos.json');
await mkdir(dirname(reportPath), { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'tabspace-native-'));
const fixture = await dailyPages();
let browser;
let panel;
let running;
let lastData;
const report = { startedAt: new Date().toISOString(), environment: 'macOS, headed real extension, isolated Chrome for Testing',
  cases: [], receipts: [], notCoveredByThisSuite: ['native tab-strip drag/context menus', 'tab-strip mouse close', 'docked side panel'] };

const send = (type, data = {}) => panel.run(message => chrome.runtime.sendMessage(message), { type, ...data });
const data = () => panel.run(async () => ({
  model: (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state,
  stored: (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1,
  tabs: await chrome.tabs.query({}),
}));
async function check(name, expectation) {
  let failure;
  try {
    return await until(async () => {
      try {
        const result = lastData = await data();
        assert.deepEqual(result.model.tabs, result.stored?.tabs, 'saved tabs');
        assert.deepEqual(result.model.workspaces, result.stored?.workspaces, 'saved layout');
        for (const node of Object.values(result.model.tabs)) {
          const tab = result.tabs.find(tab => tab.id === node.tabId);
          assert.ok(tab, 'no ghost tab');
          assert.equal(node.windowId, tab.windowId);
          assert.equal(node.active, tab.active);
        }
        await expectation(result);
        return result;
      } catch (error) { failure = error; return false; }
    }, name);
  } catch (error) { throw new Error(`${name}: ${failure?.message || error.message}`, { cause: failure || error }); }
}
async function gui(command, args = []) {
  const { stdout } = await execute(orca, ['computer', command, '--app', `pid:${browser.pid}`, ...args, '--json'],
    { maxBuffer: 5_000_000, timeout: 30_000 });
  const result = JSON.parse(stdout);
  report.receipts.push({ command, args, ...result });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result.result;
}
const key = chord => gui('hotkey', ['--key', chord]);
async function clickControl(pattern) {
  const current = await gui('get-app-state');
  const match = current.snapshot?.treeText.match(pattern);
  assert.ok(match, `Native control must exist: ${pattern}`);
  return gui('click', ['--element-index', match[1]]);
}
async function scenario(id, name, action) {
  running = { id, name, entry: 'native macOS keyboard via Orca background input' };
  await action();
  report.cases.push({ ...running, status: 'passed' });
  console.log(`PASS ${id} ${name}`);
  running = null;
}
async function address(name) {
  const focused = await key('CmdOrCtrl+L');
  const tree = focused.snapshot?.treeText || '';
  assert.match(tree, /The focused UI element is \d+ text field.*(?:地址和搜索栏|Address and search bar)/i,
    'address field focus must be observable before typing');
  await gui('type-text', ['--text', fixture.url(name)]);
  await gui('press-key', ['--key', 'Return']);
}

try {
  browser = await launchExtension(executable, profile, ['--disable-background-timer-throttling'], { headless: false });
  report.browser = await browser.cdp('Browser.getVersion');
  panel = await browser.page('sidepanel.html');
  await send('GET_STATE');
  await gui('get-app-state');
  let created;
  let reopened;
  await scenario('N01', 'Cmd+T creates exactly one browser tab', async () => {
    const before = (await data()).tabs.map(tab => tab.id);
    await key('CmdOrCtrl+T');
    const current = await check('new native tab', result => {
      assert.equal(result.tabs.length, before.length + 1);
      assert.equal(result.tabs.filter(tab => !before.includes(tab.id)).length, 1);
    });
    created = current.tabs.find(tab => !before.includes(tab.id)).id;
  });
  await scenario('N02', 'Cmd+L and address entry navigate the new tab', async () => {
    await address('native-first');
    await check('omnibox navigation', result => {
      assert.equal(result.model.tabs[created]?.url, fixture.url('native-first'));
      assert.equal(result.model.tabs[created]?.title, 'Daily native-first');
    });
  });
  await scenario('N03', 'native address navigation, back and forward update the extension', async () => {
    await address('native-second');
    await check('second page', result => assert.equal(result.model.tabs[created]?.url, fixture.url('native-second')));
    await key('CmdOrCtrl+[');
    await check('native back', result => assert.equal(result.model.tabs[created]?.url, fixture.url('native-first')));
    await key('CmdOrCtrl+]');
    await check('native forward', result => assert.equal(result.model.tabs[created]?.url, fixture.url('native-second')));
  });
  await scenario('N04', 'Cmd+R reloads while retaining the manual tag', async () => {
    await send('SET_TAB_TAG', { tabId: created, tag: { label: 'Native marker', tone: 'soft' } });
    const before = await data();
    const requests = fixture.count('native-second');
    await key('CmdOrCtrl+R');
    await check('native reload', result => {
      assert.ok(fixture.count('native-second') > requests, 'reload made a new HTTP request');
      assert.equal(result.model.tabs[created]?.status, 'complete');
      assert.equal(result.model.tabs[created]?.url, fixture.url('native-second'));
      assert.deepEqual(result.model.tabs[created]?.manualTag, before.model.tabs[created].manualTag);
    });
  });
  await scenario('N05', 'Cmd+1 and Cmd+9 switch native tabs and active state', async () => {
    await key('CmdOrCtrl+1');
    await check('first tab active', result => assert.equal(result.tabs.find(tab => tab.active).index, 0));
    await key('CmdOrCtrl+9');
    await check('last tab active', result => assert.equal(result.tabs.find(tab => tab.active).id, created));
  });
  await scenario('N06', 'Cmd+W closes only the active tab', async () => {
    const before = (await data()).tabs.map(tab => tab.id);
    await key('CmdOrCtrl+W');
    await check('native close', result => {
      assert.equal(result.model.tabs[created], undefined);
      assert.deepEqual(result.tabs.map(tab => tab.id).sort(), before.filter(id => id !== created).sort());
    });
  });
  await scenario('N07', 'Cmd+Shift+T reopens the closed page with its manual tag', async () => {
    await key('CmdOrCtrl+Shift+T');
    await check('native reopen', result => {
      const matches = Object.values(result.model.tabs).filter(tab => tab.url === fixture.url('native-second'));
      assert.equal(matches.length, 1);
      assert.equal(matches[0].manualTag?.label, 'Native marker');
      assert.notEqual(matches[0].tabId, created);
      reopened = matches[0].tabId;
    });
  });
  await scenario('N08', 'tab-strip plus button creates one tab', async () => {
    const before = (await data()).tabs.map(tab => tab.id);
    await clickControl(/^\s*(\d+) button (?:新标签页|New tab)$/m);
    await check('native plus', result => assert.equal(result.tabs.length, before.length + 1));
  });
  await scenario('N09', 'clicking a browser tab selects its original identity', async () => {
    await clickControl(/^\s*(\d+) tab .*Daily native-second, Value:/m);
    await check('native tab click', result => assert.equal(result.model.tabs[reopened]?.active, true));
  });
  await scenario('N10', 'browser toolbar back and forward update the actual page', async () => {
    await clickControl(/^\s*(\d+) button (?:返回|Back)$/m);
    await check('toolbar back', result => assert.equal(result.model.tabs[reopened]?.url, fixture.url('native-first')));
    await clickControl(/^\s*(\d+) button (?:前进|Forward)$/m);
    await check('toolbar forward', result => assert.equal(result.model.tabs[reopened]?.url, fixture.url('native-second')));
  });
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.cases.push({ ...running, status: 'failed', error: error.stack });
  report.diagnostics = lastData;
  console.error(error);
  process.exitCode = 1;
} finally {
  const screenshot = report.receipts.at(-1)?.result?.screenshot?.path;
  if (screenshot) {
    report.screenshot = `${reportPath}.png`;
    await copyFile(screenshot, report.screenshot).catch(error => { report.screenshotError = error.message; });
  }
  await browser?.close({ graceful: false });
  await fixture.close();
  await rm(profile, { recursive: true, force: true });
  report.finishedAt = new Date().toISOString();
  report.notRun = Array.from({ length: 10 }, (_, index) => `N${String(index + 1).padStart(2, '0')}`)
    .filter(id => !report.cases.some(item => item.id === id));
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(`Report: ${reportPath}`);
}
