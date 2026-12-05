import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './options/settingsEditor'; export { createDefaultSettings } from './shared/storage';",
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { SettingsEditor, createDefaultSettings } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

function setup(write) {
  const initial = createDefaultSettings();
  const published = [];
  const notices = [];
  const writes = [];
  const editor = new SettingsEditor(initial, async (settings) => {
    await write?.(settings);
    writes.push(structuredClone(settings));
  }, (settings) => published.push(structuredClone(settings)), (message) => notices.push(message));
  return { editor, initial, writes, published, notices };
}

test('edits publish immediately, persist without save, and undo/redo restore all settings', async () => {
  const { editor, initial, writes, published } = setup();
  const next = structuredClone(initial);
  next.theme = 'dark';
  next.dedupEnabled = false;
  next.tagRules.find((rule) => rule.id === 'rule-ai-chat').enabled = true;
  next.tagRules.reverse();
  next.smartGroupRules = [];
  editor.update(next);
  assert.deepEqual(published.at(-1), next);
  assert.equal(editor.canUndo, true);
  assert.equal(editor.canRedo, false);
  await editor.flush();
  assert.deepEqual(writes.at(-1), next);
  editor.undo();
  assert.deepEqual(editor.current, initial);
  assert.equal(editor.canRedo, true);
  await editor.flush();
  assert.deepEqual(writes.at(-1), initial);
  editor.redo();
  await editor.flush();
  assert.deepEqual(writes.at(-1), next);
});

test('rapid edits and undo stay ordered with slow persistence', async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const { editor, initial, writes } = setup(async () => { if (++calls === 1) await blocked; });
  editor.update({ ...editor.current, theme: 'dark' });
  editor.update({ ...editor.current, dedupEnabled: false });
  editor.undo();
  assert.equal(editor.current.theme, 'dark');
  assert.equal(editor.current.dedupEnabled, initial.dedupEnabled);
  await Promise.resolve();
  assert.equal(calls, 1);
  release();
  await editor.flush();
  assert.deepEqual(writes.map((settings) => [settings.theme, settings.dedupEnabled]), [['dark', true], ['dark', false], ['dark', true]]);
});

test('continuous typing is one undo step; blur or a different field starts another', async () => {
  const { editor, initial } = setup();
  for (const value of ['a', 'ab', 'abc']) {
    editor.update({ ...editor.current, tagRules: editor.current.tagRules.map((rule, i) => i === 0 ? { ...rule, name: value } : rule) }, 'tag-name');
  }
  editor.breakGroup();
  editor.update({ ...editor.current, todoReminderLeadMinutes: 20 }, 'minutes');
  editor.undo();
  assert.equal(editor.current.tagRules[0].name, 'abc');
  editor.undo();
  assert.deepEqual(editor.current, initial);
  editor.redo();
  assert.equal(editor.current.tagRules[0].name, 'abc');
  await editor.flush();
});

test('no-ops preserve redo, new edits clear redo, and callers cannot mutate snapshots', async () => {
  const { editor, initial } = setup();
  const next = structuredClone(initial);
  next.theme = 'dark';
  editor.update(next);
  next.theme = 'light';
  assert.equal(editor.current.theme, 'dark');
  editor.undo();
  editor.update(structuredClone(editor.current));
  assert.equal(editor.canRedo, true);
  editor.update({ ...editor.current, dedupEnabled: false });
  assert.equal(editor.canRedo, false);
  await editor.flush();
});

test('failed writes restore the last confirmed snapshot without poisoning future edits', async () => {
  let fail = false;
  const { editor, writes, notices } = setup(async () => { if (fail) throw new Error('offline'); });
  editor.update({ ...editor.current, theme: 'dark' });
  await editor.flush();
  fail = true;
  editor.update({ ...editor.current, dedupEnabled: false });
  editor.update({ ...editor.current, todoReminderLeadMinutes: 30 });
  await editor.flush();
  assert.deepEqual(editor.current, writes.at(-1));
  assert.equal(editor.canUndo, false);
  assert.match(notices.at(-1), /未能生效/);
  fail = false;
  editor.update({ ...editor.current, theme: 'light' });
  await editor.flush();
  assert.equal(writes.at(-1).theme, 'light');
});

test('a later successful full snapshot recovers an earlier failed write', async () => {
  let calls = 0;
  const { editor, writes } = setup(async () => { if (++calls === 1) throw new Error('transient'); });
  editor.update({ ...editor.current, theme: 'dark' });
  editor.update({ ...editor.current, dedupEnabled: false });
  await editor.flush();
  assert.equal(editor.current.theme, 'dark');
  assert.equal(editor.current.dedupEnabled, false);
  assert.deepEqual(writes.at(-1), editor.current);
});

test('restoring defaults is undoable; imported settings clear only local settings history', async () => {
  const { editor, initial } = setup();
  editor.update({ ...editor.current, theme: 'dark' });
  editor.update(initial);
  editor.undo();
  assert.equal(editor.current.theme, 'dark');
  await editor.flush();
  const imported = { ...editor.current, theme: 'light' };
  editor.replace(imported);
  assert.deepEqual(editor.current, imported);
  assert.equal(editor.canUndo, false);
  assert.equal(editor.canRedo, false);
});

test('history is bounded to the existing 50-step limit', async () => {
  const { editor } = setup();
  for (let i = 1; i <= 60; i++) editor.update({ ...editor.current, todoReminderLeadMinutes: i });
  let undos = 0;
  while (editor.canUndo) { editor.undo(); undos++; }
  assert.equal(undos, 50);
  assert.equal(editor.current.todoReminderLeadMinutes, 10);
  await editor.flush();
});

test('native text undo returning to the original value leaves no empty settings undo step', async () => {
  const { editor, initial } = setup();
  editor.update({ ...editor.current, todoReminderLeadMinutes: 25 }, 'minutes');
  editor.update({ ...editor.current, todoReminderLeadMinutes: initial.todoReminderLeadMinutes }, 'minutes');
  assert.equal(editor.canUndo, false);
  assert.deepEqual(editor.current, initial);
  await editor.flush();
});
