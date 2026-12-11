// Build first with npm run build. Run with node tests/tabIntegrity.browser.mjs <Chrome for Testing executable>.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchExtension, until } from './helpers/chromeExtension.mjs';

const executable = process.argv[2];
assert.ok(executable, 'Provide a Chrome for Testing or Chromium executable');
const profile = await mkdtemp(join(tmpdir(), 'tabspace-integrity-'));
let browser;
try {
  browser = await launchExtension(executable, profile);
  const { run } = await browser.page('sidepanel.html');
  const command = (type, data = {}) => run(message => chrome.runtime.sendMessage(message), { type, ...data });
  const seed = await run(async () => {
    const panel = await chrome.tabs.getCurrent();
    const right = await chrome.windows.create({ type: 'normal', focused: false });
    const ids = {};
    const groups = {};
    for (const [name, windowId, pages] of [
      ['Left', panel.windowId, ['parent', 'child', 'grandchild', 'left-root']],
      ['Right', right.id, ['right-root']],
    ]) {
      for (const page of pages) {
        const tab = await chrome.tabs.create({ windowId, url: `chrome://version/?integrity=${page}`, active: true });
        ids[page] = tab.id;
      }
      groups[name] = await chrome.tabs.group({ tabIds: pages.map(page => ids[page]), createProperties: { windowId } });
      await chrome.tabGroups.update(groups[name], { title: name });
    }
    return { ids, leftWindow: panel.windowId, rightWindow: right.id };
  });
  const snapshot = () => run(async () => {
    const { state } = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    const { tabspace_state_v1: stored } = await chrome.storage.local.get('tabspace_state_v1');
    const pageName = url => { try { return new URL(url).searchParams.get('integrity'); } catch { return null; } };
    const names = new Map();
    const browserTabs = (await chrome.tabs.query({})).filter(tab => {
      const name = pageName(tab.url || tab.pendingUrl);
      if (name) names.set(tab.id, name);
      return Boolean(name);
    });
    const project = model => Object.values(model?.tabs ?? {}).filter(tab => pageName(tab.url)).map(tab => ({
      tabId: tab.tabId, name: pageName(tab.url), windowId: tab.windowId, workspaceId: tab.workspaceId,
      parent: tab.parentTabId === null ? null : names.get(tab.parentTabId), tag: tab.manualTag?.label ?? null,
    })).sort((a, b) => a.name.localeCompare(b.name));
    return { state, native: browserTabs, model: project(state), stored: project(stored) };
  });
  const baseline = await until(async () => {
    const data = await snapshot();
    return data.model.length === 5 && data.model.every(tab => tab.workspaceId) && data;
  }, 'all fixture tabs get native workspace ownership');
  const left = baseline.state.workspaces.find(item => item.name === 'Left');
  const right = baseline.state.workspaces.find(item => item.name === 'Right');
  assert.ok(left && right);
  const move = (name, owner, parent) => command('MOVE_TAB', {
    tabId: seed.ids[name], targetWorkspaceId: owner, targetParentTabId: parent ? seed.ids[parent] : null,
  });
  const ok = async promise => {
    const result = await promise;
    assert.equal(result?.ok, true, result?.error);
    return result;
  };
  await ok(move('child', left.id, 'parent'));
  await ok(move('grandchild', left.id, 'child'));
  await ok(command('SET_TAB_TAG', { tabId: seed.ids.child, tag: { label: 'Keep child tag', tone: 'soft' } }));

  async function verify(expected, parents) {
    const data = await until(async () => {
      const current = await snapshot();
      return JSON.stringify(current.model) === JSON.stringify(current.stored) && current;
    }, 'durable storage matches sidebar state');
    assert.equal(data.native.length, Object.keys(expected).length, 'exact number of browser tabs');
    assert.deepEqual(data.model.map(tab => tab.name).sort(), Object.keys(expected).sort());
    for (const tab of data.model) {
      const owner = expected[tab.name];
      const workspace = data.state.workspaces.find(ws => ws.id === owner);
      const native = data.native.find(item => item.id === tab.tabId);
      assert.ok(native, `actual native tab exists for ${tab.name}`);
      assert.equal(tab.workspaceId, owner);
      if (workspace) assert.equal(tab.windowId, workspace.windowId);
      else assert.equal(owner, null, 'only genuinely ungrouped tabs have no workspace');
      assert.equal(native.windowId, tab.windowId);
      assert.equal(native.groupId, workspace?.chromeGroupId ?? -1);
      assert.equal(tab.parent, parents[tab.name] ?? null);
      if (tab.name === 'child') assert.equal(tab.tag, 'Keep child tag');
    }
    return data;
  }

  const split = { parent: left.id, child: left.id, grandchild: left.id, 'left-root': left.id, 'right-root': right.id };
  const splitParents = { child: 'parent', grandchild: 'child' };
  await verify(split, splitParents);

  const detach = tabId => command('MOVE_TAB_TO_NEW_WINDOW', { tabId, bounds: { left: 610, top: 322 } });
  await ok(command('SET_TAB_POSITION_PINNED', { tabId: seed.ids.child, pinned: true }));
  assert.equal((await detach(seed.ids.parent)).ok, false);
  await ok(command('SET_TAB_POSITION_PINNED', { tabId: seed.ids.child, pinned: false }));
  await ok(detach(seed.ids.parent));
  const detachedOwners = { ...split, parent: null };
  const detachedParents = { grandchild: 'child' };
  const detached = await verify(detachedOwners, detachedParents);
  const detachedTab = detached.native.find(tab => tab.id === seed.ids.parent);
  assert.notEqual(detachedTab.windowId, seed.leftWindow);
  assert.equal(detachedTab.active, true);
  assert.equal(await run(async id => (await chrome.tabs.query({ windowId: id })).length, detachedTab.windowId), 1);
  await ok(command('UNDO'));
  await verify(split, splitParents);
  await ok(command('REDO'));
  const detachedAgain = await verify(detachedOwners, detachedParents);
  assert.ok(detachedAgain.native.some(tab => tab.id === seed.ids.parent && tab.windowId !== seed.leftWindow));
  await ok(command('UNDO'));
  await verify(split, splitParents);
  console.log('PASS detach moves the original tab, promotes its children and supports undo/redo');

  const moved = { ...split, parent: right.id, child: right.id, grandchild: right.id };
  const movedParents = { ...splitParents, parent: 'right-root' };
  await ok(move('parent', right.id, 'right-root'));
  await verify(moved, movedParents);
  for (let cycle = 0; cycle < 2; cycle++) {
    await ok(command('UNDO'));
    await verify(split, splitParents);
    await ok(command('REDO'));
    await verify(moved, movedParents);
  }
  console.log('PASS cross-window subtree move and two undo/redo cycles');

  const archived = await ok(command('ARCHIVE_WORKSPACE', { workspaceId: right.id }));
  await verify({ 'left-root': left.id }, {});
  assert.equal(archived.archive.tabs.length, 4);
  await ok(command('UNDO'));
  await verify(moved, movedParents);
  await ok(command('REDO'));
  await verify({ 'left-root': left.id }, {});
  const data = await snapshot();
  assert.equal(data.state.archives.length, 1);
  const source = data.state.archives[0];
  const restored = await ok(command('RESTORE_ARCHIVE', { archiveId: source.id, windowId: seed.rightWindow }));
  const restoredOwners = { parent: restored.workspace.id, child: restored.workspace.id, grandchild: restored.workspace.id,
    'left-root': left.id, 'right-root': restored.workspace.id };
  const restoredState = await verify(restoredOwners, movedParents);
  assert.equal(restoredState.state.archives.length, 1);
  assert.notEqual(restoredState.model.find(tab => tab.name === 'child').tabId, seed.ids.child);
  console.log('PASS archive, undo/redo and restore retain the tree and tag on new tab IDs');

  const parent = restoredState.model.find(tab => tab.name === 'parent');
  await ok(command('CLOSE_TAB', { tabId: parent.tabId, includeSubtree: true }));
  await verify({ 'left-root': left.id, 'right-root': restored.workspace.id }, {});
  await ok(command('UNDO'));
  await verify(restoredOwners, movedParents);
  console.log('PASS subtree close and undo preserve companion pages and restore descendants');

  const exported = await ok(command('EXPORT_STATE'));
  const payload = { ...exported.data, archives: [{ ...source, id: 'backup-archive' }] };
  for (let index = 0; index < 2; index++) {
    await ok(command('IMPORT_STATE', { payload }));
    const verified = await verify(restoredOwners, movedParents);
    assert.deepEqual(verified.state.archives.map(arc => arc.id).sort(), [source.id, 'backup-archive'].sort());
  }
  console.log('PASS repeated backup import preserves local archives and live tabs');

  const beforeNativeUngroup = await verify(restoredOwners, movedParents);
  const nativeParentId = beforeNativeUngroup.model.find(tab => tab.name === 'parent').tabId;
  const childId = beforeNativeUngroup.model.find(tab => tab.name === 'child').tabId;
  const rightRootId = beforeNativeUngroup.model.find(tab => tab.name === 'right-root').tabId;
  await run(id => chrome.tabs.reload(id), childId);
  await verify(restoredOwners, movedParents);
  await run(id => chrome.tabs.ungroup(id), nativeParentId);
  await until(async () => (await snapshot()).model.find(tab => tab.name === 'parent')?.workspaceId === null,
    'native ungroup reaches the sidebar');
  await verify({ ...restoredOwners, parent: null }, { child: 'right-root', grandchild: 'child' });
  await ok(command('MOVE_TAB', { tabId: nativeParentId, targetWorkspaceId: restored.workspace.id, targetParentTabId: rightRootId }));
  await ok(command('MOVE_TAB', { tabId: childId, targetWorkspaceId: restored.workspace.id, targetParentTabId: nativeParentId }));
  await verify(restoredOwners, movedParents);
  console.log('PASS reload and native ungroup follow browser membership without dangling child links');

  await ok(command('MOVE_WORKSPACE_TO_WINDOW', { workspaceId: restored.workspace.id, targetWindowId: seed.leftWindow }));
  const inLeft = await verify(restoredOwners, movedParents);
  assert.ok(inLeft.model.every(tab => tab.windowId === seed.leftWindow));
  await ok(command('UNDO'));
  const windowMoveUndone = await verify(restoredOwners, movedParents);
  assert.equal(windowMoveUndone.model.find(tab => tab.name === 'right-root').windowId, seed.rightWindow);
  await run(id => chrome.windows.remove(id), seed.rightWindow);
  const autoArchive = await until(async () => {
    const current = await snapshot();
    if (current.model.length !== 1) return false;
    return current.state.archives.find(arc => ![source.id, 'backup-archive'].includes(arc.id));
  }, 'native window closure archives the workspace');
  assert.equal(autoArchive.tabs.length, 4);
  const archivedChild = autoArchive.tabs.find(tab => tab.tag?.label === 'Keep child tag');
  assert.ok(archivedChild && autoArchive.tabs.some(tab => tab.id === archivedChild.parentId));
  await verify({ 'left-root': left.id }, {});
  console.log('PASS whole-workspace window move, undo and native window closure');


  const single = await run(async () => {
    const window = await chrome.windows.create({
      url: 'chrome://version/?integrity=last-page', type: 'normal', focused: false,
    });
    const [tab] = await chrome.tabs.query({ windowId: window.id });
    const groupId = await chrome.tabs.group({ tabIds: tab.id, createProperties: { windowId: window.id } });
    await chrome.tabGroups.update(groupId, { title: 'Last Tab' });
    return { windowId: window.id, tabId: tab.id };
  });
  const lastWorkspace = await until(async () => {
    const { state } = await snapshot();
    return state.workspaces.find(ws => ws.name === 'Last Tab' && state.tabs[single.tabId]?.workspaceId === ws.id);
  }, 'single-tab source workspace');
  await ok(command('MOVE_WORKSPACE_TO_WINDOW', { workspaceId: lastWorkspace.id, targetWindowId: seed.leftWindow }));
  const lastMoved = await verify({ 'left-root': left.id, 'last-page': lastWorkspace.id }, {});
  assert.equal(lastMoved.state.archives.length, 3);
  assert.ok(!lastMoved.state.windows.some(window => window.windowId === single.windowId));
  console.log('PASS implicit closure after moving the last tab does not create a second archive');

  const solo = await run(async () => {
    const window = await chrome.windows.create({
      url: 'chrome://version/?integrity=solo-detach', type: 'normal', focused: false,
    });
    const [tab] = await chrome.tabs.query({ windowId: window.id });
    const groupId = await chrome.tabs.group({ tabIds: tab.id, createProperties: { windowId: window.id } });
    await chrome.tabGroups.update(groupId, { title: 'Solo Detach' });
    return { windowId: window.id, tabId: tab.id };
  });
  const soloWorkspaceId = await until(async () => (await snapshot()).state.tabs[solo.tabId]?.workspaceId,
    'solo tab gets its workspace');
  await ok(detach(solo.tabId));
  const soloDetached = await verify({ 'left-root': left.id, 'last-page': lastWorkspace.id, 'solo-detach': null }, {});
  assert.equal(soloDetached.state.workspaces.find(ws => ws.id === soloWorkspaceId).windowId, null);
  assert.equal(soloDetached.state.archives.length, 3);
  assert.ok(!soloDetached.state.windows.some(window => window.windowId === solo.windowId));
  await ok(command('CLOSE_TAB', { tabId: solo.tabId }));
  console.log('PASS detaching the only tab closes its old window and keeps its workspace');

  const root = lastMoved.model.find(tab => tab.name === 'left-root').tabId;
  const child = await ok(command('CREATE_CHILD_TAB', { parentTabId: root }));
  const sibling = await ok(command('CREATE_SIBLING_TAB', { sourceTabId: child.tabId }));
  const duplicate = await ok(command('DUPLICATE_TAB', { tabId: child.tabId }));
  const created = await snapshot();
  const children = [child.tabId, sibling.tabId, duplicate.tabId];
  assert.equal(new Set(children).size, 3);
  assert.equal(created.state.tabs[sibling.tabId].createdFrom.tabId, child.tabId);
  assert.equal(created.state.tabs[duplicate.tabId].url, created.state.tabs[child.tabId].url);
  assert.ok(children.every(id => created.state.tabs[id].parentTabId === root && created.state.tabs[id].workspaceId === left.id));
  const nativeChildren = await run(ids => Promise.all(ids.map(id => chrome.tabs.get(id))), children);
  assert.ok(nativeChildren.every(tab => tab.windowId === seed.leftWindow &&
    tab.groupId === created.state.workspaces.find(ws => ws.id === left.id).chromeGroupId));
  await run(id => chrome.tabs.update(id, { active: true }), root);
  await until(async () => (await snapshot()).state.tabs[root].active, 'original root is active');
  const preview = await ok(command('PREVIEW_WORKSPACE_CLEANUP', { workspaceId: left.id }));
  const reviewed = preview.plan.candidates.find(tab => tab.tabId === sibling.tabId);
  assert.ok(reviewed, 'new blank sibling is eligible for cleanup');
  const changedUrl = 'chrome://version/?cleanup=navigated';
  await run((id, url) => chrome.tabs.update(id, { url }), sibling.tabId, changedUrl);
  await until(() => run(async (id, url) => (await chrome.tabs.get(id)).url === url, sibling.tabId, changedUrl),
    'reviewed page navigated');
  const rejected = await command('EXECUTE_WORKSPACE_CLEANUP', {
    workspaceId: left.id, tabIds: [sibling.tabId], expectedUrls: { [sibling.tabId]: reviewed.url },
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.closedCount, 0);
  assert.equal(await run(async id => (await chrome.tabs.get(id)).url, sibling.tabId), changedUrl);
  console.log('PASS stale cleanup confirmation leaves the navigated browser tab open');

  await ok(command('SET_TAB_POSITION_PINNED', { tabId: duplicate.tabId, pinned: true }));
  assert.equal((await command('CLOSE_TAB', { tabId: root, includeSubtree: true })).ok, false);
  assert.deepEqual((await run(ids => Promise.all(ids.map(id => chrome.tabs.get(id))), children)).map(tab => tab.id), children);
  console.log('PASS child/sibling creation, duplicate placement and pinned subtree close protection');

} finally {
  await browser?.close({ graceful: false });
  await rm(profile, { recursive: true, force: true });
}
