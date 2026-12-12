// Runs in an agent-owned Ego task space, never restarts the user's browser or changes global settings.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const spaceIndex = process.argv.indexOf('--space');
const spaceId = spaceIndex === -1 ? null : Number(process.argv[spaceIndex + 1]);
if (spaceId !== null && (!Number.isInteger(spaceId) || spaceId <= 0)) throw new Error('Invalid --space ID');
const config = { spaceId, reportPath: resolve(process.env.TABSPACE_REPORT || 'outputs/daily-tabs/ego.json'),
  fixtureModule: new URL('./helpers/dailyPages.mjs', import.meta.url).href,
  helperModule: new URL('./helpers/chromeExtension.mjs', import.meta.url).href,
  extensionId: process.env.TABSPACE_EXTENSION_ID || 'oehifmgpcnopgjldpbhjpblmoodgedag' };

async function smoke(config) {
  const { default: assert } = await import('node:assert/strict');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  const { dailyPages } = await import(config.fixtureModule);
  const { until } = await import(config.helperModule);
  const task = await taskSpace(config.spaceId ?? 'TabSpace 日常标签回归');
  const report = { startedAt: new Date().toISOString(), spaceId: task.spaceId, cases: [],
    environment: 'Ego live installed extension; agent-owned task window; no Chrome API mocks',
    activationEvidence: 'Ego page reads activate the observer tab. E05 records the target native onActivated event before reading again.',
    pending: ['full Ego browser restart with isolated profile', 'proof that the running worker has reloaded the current build'] };
  console.log({ taskSpaceId: task.spaceId });
  const panel = task.page('p1');
  const fixture = await dailyPages();
  let running;
  let lastData;
  const send = (type, args = {}) => panel.evaluate(message => chrome.runtime.sendMessage(message), { type, ...args });
  async function data() {
    return panel.evaluate(async origin => {
      const current = await chrome.tabs.getCurrent();
      const model = (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state;
      const stored = (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1;
      const mine = tab => tab.windowId === current.windowId && tab.url?.startsWith(origin);
      return {
        model: Object.values(model.tabs).filter(mine),
        stored: Object.values(stored?.tabs || {}).filter(mine),
        native: (await chrome.tabs.query({ windowId: current.windowId })).filter(mine),
      };
    }, fixture.origin);
  }
  async function check(name, expected = () => {}) {
    let failure;
    try {
      return await until(async () => {
        try {
          const current = lastData = await data();
          assert.deepEqual(current.model, current.stored, 'durable test nodes');
          assert.deepEqual(current.model.map(tab => tab.tabId).sort(), current.native.map(tab => tab.id).sort());
          for (const node of current.model) {
            const tab = current.native.find(tab => tab.id === node.tabId);
            assert.equal(node.url, tab.url);
            assert.equal(node.title, tab.title);
            assert.equal(node.active, tab.active);
            if (node.parentTabId !== null) {
              const parent = current.model.find(tab => tab.tabId === node.parentTabId);
              // Some tabs originate from the extension page, which is outside the fixture URL scope.
              if (parent) assert.equal(parent.workspaceId, node.workspaceId);
            }
          }
          await expected(current);
          return current;
        } catch (error) { failure = error; return false; }
      }, name);
    } catch (error) { throw new Error(`${name}: ${failure?.message || error.message}`); }
  }
  async function scenario(id, name, action) {
    running = { id, name };
    await action();
    await check(name);
    report.cases.push({ ...running, status: 'passed' });
    console.log(`PASS ${id} ${name}`);
    running = null;
  }
  try {
    await panel.goto(`chrome-extension://${config.extensionId}/sidepanel.html`);
    report.version = await panel.evaluate(() => chrome.runtime.getManifest().version);
    const page = await task.newPage();
    await page.goto(fixture.url('ego-home'));
    console.log(await page.snapshot());
    let root;
    let popup;
    let duplicate;
    const marker = { label: 'Ego regression marker', tone: 'soft' };
    await scenario('E01', 'real Ego page creation reaches extension state and storage', async () => {
      const current = await check('own page', current => assert.equal(current.model.length, 1));
      root = current.model[0].tabId;
      const tagged = await send('SET_TAB_TAG', { tabId: root, tag: marker });
      assert.equal(tagged.ok, true);
    });
    await scenario('E02', 'real page link navigation updates title and URL', async () => {
      await page.click('#same');
      await check('same-page link', current => assert.equal(current.model.find(tab => tab.tabId === root)?.url, fixture.url('next')));
    });
    await scenario('E03', 'target=_blank link creates one child in the same workspace', async () => {
      const waiting = page.waitForEvent('popup');
      await page.click('#popup');
      const opened = await waiting;
      await opened.waitForLoadState();
      await check('popup source', current => {
        popup = current.model.find(tab => tab.url === fixture.url('popup'))?.tabId;
        assert.ok(popup);
        assert.equal(current.model.find(tab => tab.tabId === popup).parentTabId, root);
        assert.equal(current.model.length, 2);
      });
    });
    await scenario('E04', 'title, SPA, hash and reload retain the manual tag', async () => {
      await page.click('#title');
      await check('title', current => assert.equal(current.model.find(tab => tab.tabId === root)?.title, 'Daily updated'));
      await page.click('#spa');
      await check('SPA', current => assert.equal(current.model.find(tab => tab.tabId === root)?.url, fixture.url('spa')));
      await page.click('#hash');
      await check('hash', current => assert.equal(current.model.find(tab => tab.tabId === root)?.url, `${fixture.url('spa')}#section`));
      await page.reload();
      await check('reload', current => assert.deepEqual(current.model.find(tab => tab.tabId === root)?.manualTag, marker));
    });
    await scenario('E05', 'real extension row click activates the intended browser tab', async () => {
      await panel.evaluate(id => {
        window.__dailyActivated = false;
        window.__dailyActivationListener = info => { if (info.tabId === id) window.__dailyActivated = true; };
        chrome.tabs.onActivated.addListener(window.__dailyActivationListener);
      }, root);
      await panel.hover(`#tab-row-${root}`);
      await panel.click(`#tab-row-${root} .tab-title`);
      // The observer SDK reactivates the panel on each read. Capture the real
      // native activation event so observation cannot undo our assertion.
      await until(() => panel.evaluate(() => window.__dailyActivated), 'target native activation event');
      await panel.evaluate(() => chrome.tabs.onActivated.removeListener(window.__dailyActivationListener));
    });
    await scenario('E06', 'real sidebar duplicate menu preserves URL and workspace', async () => {
      await panel.hover(`#tab-row-${root}`);
      await panel.click(`#tab-row-${root} [aria-label="更多操作"]`);
      await panel.click('[role="menuitem"][aria-keyshortcuts="D"]');
      await check('duplicate sidebar', current => {
        const node = current.model.find(tab => ![root, popup].includes(tab.tabId));
        assert.ok(node);
        duplicate = node.tabId;
        assert.equal(node.url, current.model.find(tab => tab.tabId === root).url);
        assert.equal(node.workspaceId, current.model.find(tab => tab.tabId === root).workspaceId);
        assert.equal(current.model.length, 3);
      });
    });
    await scenario('E07', 'real sidebar close removes only the selected duplicate', async () => {
      await panel.hover(`#tab-row-${duplicate}`);
      await panel.click(`#tab-row-${duplicate} [aria-label="关闭标签"]`);
      await check('close one', current => {
        assert.equal(current.model.length, 2);
        assert.ok(!current.model.some(tab => tab.tabId === duplicate));
      });
    });
    await scenario('E08', 'extension page reload retains source relationship and tag', async () => {
      await panel.reload();
      await check('panel reloaded', current => {
        assert.deepEqual(current.model.find(tab => tab.tabId === root)?.manualTag, marker);
        assert.equal(current.model.find(tab => tab.tabId === popup)?.parentTabId, root);
      });
    });
    report.status = 'passed';
  } catch (error) {
    report.status = 'failed';
    report.cases.push({ ...running, status: 'failed', error: error.stack });
    report.diagnostics = lastData;
    throw error;
  } finally {
    await fixture.close();
    report.finishedAt = new Date().toISOString();
    report.notRun = Array.from({ length: 8 }, (_, index) => `E${String(index + 1).padStart(2, '0')}`)
      .filter(id => !report.cases.some(item => item.id === id));
    await mkdir(dirname(config.reportPath), { recursive: true });
    await writeFile(config.reportPath, JSON.stringify(report, null, 2) + '\n');
    console.log(`Report: ${config.reportPath}`);
  }
}

function ego(script) {
  return new Promise((resolve, reject) => {
    const child = spawn('ego-browser', ['nodejs'], { stdio: ['pipe', 'inherit', 'inherit'] });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Ego exited ${code}; inspect the saved task space before retrying`)));
    child.stdin.end(script);
  });
}
await ego(`const runSmoke = ${smoke.toString()}; await runSmoke(${JSON.stringify(config)});`);
const report = JSON.parse(await readFile(config.reportPath, 'utf8'));
// A separate final script closes only the agent's verified test space after success.
await ego(`const task = await taskSpace(${report.spaceId}); await task.finish({ keep: [] });`);
