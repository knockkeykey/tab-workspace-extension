import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['src/shared/storage.ts'], bundle: true,
  write: false, platform: 'node', format: 'iife', globalName: 'storage' });

test('state writes are captured immediately and serialized so older layouts cannot overwrite newer moves', async () => {
  const writes = [], releases = [];
  const context = vm.createContext({ URL, chrome: { storage: { local: {
    set(value) { writes.push(JSON.parse(JSON.stringify(value.tabspace_state_v1)));
      return new Promise(resolve => releases.push(resolve)); },
  } } } });
  vm.runInContext(outputFiles[0].text, context);
  const state = context.storage.createInitialState();
  state.tabs = { 1: { tabId: 1, workspaceId: 'video' } };
  const first = context.storage.saveAppState(state);
  state.tabs[1].workspaceId = 'work';
  const second = context.storage.saveAppState(state);
  delete state.tabs[1];
  const third = context.storage.saveAppState(state);
  await Promise.resolve();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].tabs[1].workspaceId, 'video');
  releases.shift()(); await first; await Promise.resolve();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].tabs[1].workspaceId, 'work');
  releases.shift()(); await second; await Promise.resolve();
  assert.equal(writes.length, 3);
  assert.deepEqual(writes[2].tabs, {});
  releases.shift()(); await third;
});

test('a failed save does not block the next valid state from being written', async () => {
  let count = 0;
  const context = vm.createContext({ URL, chrome: { storage: { local: {
    async set() { if (++count === 1) throw new Error('quota'); },
  } } } });
  vm.runInContext(outputFiles[0].text, context);
  const state = context.storage.createInitialState();
  await assert.rejects(context.storage.saveAppState(state), /quota/);
  await context.storage.saveAppState(state);
  assert.equal(count, 2);
});


test('old panel layouts keep ungrouped last; empty ungrouped retains a saved middle position', async () => {
  const saved = { workspaces: [{ id: 'a' }, { id: 'b' }], widgets: [], tabs: {},
    panelOrder: [{ kind: 'workspace', id: 'a' }, { kind: 'workspace', id: 'b' }] };
  const context = vm.createContext({ URL, chrome: { storage: { local: {
    get: async () => ({ tabspace_state_v1: saved }),
    set: async value => Object.assign(saved, value.tabspace_state_v1),
  } } } });
  vm.runInContext(outputFiles[0].text, context);
  const copy = value => JSON.parse(JSON.stringify(value));
  const migrated = await context.storage.loadAppState();
  const ungrouped = { kind: 'ungrouped', id: 'ungrouped' };
  assert.deepEqual(copy(migrated.panelOrder), [...saved.panelOrder, ungrouped]);
  migrated.panelOrder = [saved.panelOrder[0], ungrouped, saved.panelOrder[1], ungrouped,
    { kind: 'workspace', id: 'deleted' }, { kind: 'ungrouped', id: 'invalid' }];
  await context.storage.saveAppState(migrated);
  const reloaded = await context.storage.loadAppState();
  assert.deepEqual(copy(reloaded.panelOrder), [
    { kind: 'workspace', id: 'a' }, ungrouped, { kind: 'workspace', id: 'b' },
  ]);
});
