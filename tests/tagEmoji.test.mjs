import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

const { outputFiles } = await build({
  stdin: {
    contents: `
      import * as tagEmojis from './tagEmojis.ts';
      import { planWorkspaceCleanup } from './workspaceCleanup.ts';
      import { organizeWorkspaceRoots } from './workspaceOrganize.ts';
      import { HISTORY_LABELS, createHistoryEntry, applyHistoryEntry } from './history.ts';
      globalThis.exports = {
        ...tagEmojis,
        planWorkspaceCleanup,
        organizeWorkspaceRoots,
        HISTORY_LABELS,
        createHistoryEntry,
        applyHistoryEntry,
      };
    `,
    resolveDir: path.join(rootDir, 'src/shared'),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
});

const sandbox = { globalThis: {} };
sandbox.globalThis = sandbox;
vm.runInNewContext(outputFiles[0].text, sandbox);
const {
  ALL_TAG_EMOJIS,
  TAG_EMOJI_CATEGORIES,
  DEFAULT_RECENT_TAG_EMOJIS,
  MAX_RECENT_TAG_EMOJIS,
  isValidTagEmojiId,
  normalizeTagEmojiId,
  pushRecentTagEmoji,
  planWorkspaceCleanup,
  organizeWorkspaceRoots,
  HISTORY_LABELS,
  createHistoryEntry,
  applyHistoryEntry,
} = sandbox.exports;

function makeTab(overrides = {}) {
  return {
    tabId: 1,
    windowId: 1,
    workspaceId: 'ws-1',
    parentTabId: null,
    order: 0,
    url: 'https://example.com/page',
    title: 'Example Page',
    discarded: false,
    active: false,
    audible: false,
    muted: false,
    collapsed: false,
    autoTag: null,
    manualTag: null,
    domainTag: null,
    tagEmoji: null,
    openedExternally: false,
    lastAccessed: Date.now() - 20 * 86_400_000,
    ...overrides,
  };
}

test('curated Fluent Emoji catalog has 3 categories and every icon has a generated SVG file', () => {
  assert.equal(TAG_EMOJI_CATEGORIES.length, 3);
  assert.ok(ALL_TAG_EMOJIS.length >= 50);
  for (const item of ALL_TAG_EMOJIS) {
    assert.equal(isValidTagEmojiId(item.id), true);
    const publicPath = path.join(rootDir, 'public/emojis', `${item.id}.svg`);
    const distPath = path.join(rootDir, 'dist/emojis', `${item.id}.svg`);
    assert.equal(fs.existsSync(publicPath), true, `missing public SVG for ${item.id}`);
    assert.equal(fs.existsSync(distPath), true, `missing dist SVG for ${item.id}`);
    const content = fs.readFileSync(publicPath, 'utf8');
    assert.ok(content.startsWith('<svg '), `invalid SVG header for ${item.id}`);
  }
  for (const id of DEFAULT_RECENT_TAG_EMOJIS) {
    assert.equal(isValidTagEmojiId(id), true);
  }
});

test('normalizeTagEmojiId and pushRecentTagEmoji enforce valid IDs, deduplication, and cap', () => {
  assert.equal(normalizeTagEmojiId('fire'), 'fire');
  assert.equal(normalizeTagEmojiId('non-existent-emoji'), null);
  assert.equal(normalizeTagEmojiId(null), null);

  let recent = [];
  for (const id of ['fire', 'star', 'eyes', 'rocket', 'bug', 'memo', 'trophy']) {
    recent = pushRecentTagEmoji(recent, id);
  }
  assert.equal(recent.length, MAX_RECENT_TAG_EMOJIS);
  assert.deepEqual([...recent], ['trophy', 'memo', 'bug', 'rocket', 'eyes', 'star']);

  recent = pushRecentTagEmoji(recent, 'eyes');
  assert.deepEqual([...recent], ['eyes', 'trophy', 'memo', 'bug', 'rocket', 'star']);

  recent = pushRecentTagEmoji(recent, 'invalid-id');
  assert.deepEqual([...recent], ['eyes', 'trophy', 'memo', 'bug', 'rocket', 'star']);
});

test('a tab with only tagEmoji is protected from workspace cleanup', () => {
  const now = Date.now();
  const staleProtected = makeTab({
    tabId: 10,
    url: 'https://stale.example.com/a',
    tagEmoji: 'fire',
    lastAccessed: now - 30 * 86_400_000,
  });
  const staleUnmarked = makeTab({
    tabId: 11,
    url: 'https://stale.example.com/b',
    tagEmoji: null,
    lastAccessed: now - 30 * 86_400_000,
  });

  const plan = planWorkspaceCleanup(
    'ws-1',
    [staleProtected, staleUnmarked],
    { cleanupStaleDays: 7, dedupNormalizeUrl: true },
    now
  );

  assert.equal(plan.protectedCount, 1);
  assert.deepEqual(
    [...plan.candidates].map((c) => c.tabId),
    [11]
  );
});

test('organize by tag keeps tabs with the same text tag together regardless of tagEmoji', () => {
  const ws = {
    id: 'ws-1',
    name: 'Work',
    color: 'blue',
    windowId: 1,
    chromeGroupId: null,
    collapsed: false,
    activeTab: 'tree',
    todos: [],
    dividers: [],
    rootOrder: [
      { kind: 'tab', tabId: 1 },
      { kind: 'tab', tabId: 2 },
      { kind: 'tab', tabId: 3 },
    ],
    createdAt: 1,
    updatedAt: 1,
  };
  const tabs = [
    makeTab({ tabId: 1, order: 0, autoTag: { label: '设计稿', tone: 'soft' }, tagEmoji: 'fire' }),
    makeTab({ tabId: 2, order: 1, autoTag: { label: '设计稿', tone: 'soft' }, tagEmoji: 'star' }),
    makeTab({ tabId: 3, order: 2, autoTag: null, tagEmoji: 'eyes' }),
  ];

  const organized = organizeWorkspaceRoots(ws, tabs, { tagRules: [], smartGroupRules: [] }, 'tag');
  const sectionLabels = organized.dividers.map((d) => d.label);
  assert.equal(sectionLabels.filter((l) => l === '设计稿').length, 1);
});

test('SET_TAB_EMOJI is registered in history labels and supports undo/redo', () => {
  assert.ok(HISTORY_LABELS.SET_TAB_EMOJI);

  const before = {
    version: 1,
    workspaces: [],
    widgets: [],
    panelOrder: [],
    tabs: { 1: makeTab({ tabId: 1, tagEmoji: null }) },
    archives: [],
    settings: {},
  };
  const after = {
    ...before,
    tabs: { 1: makeTab({ tabId: 1, tagEmoji: 'fire' }) },
  };

  const entry = createHistoryEntry(before, after, HISTORY_LABELS.SET_TAB_EMOJI);
  assert.ok(entry);
  assert.equal(entry.tabs.length, 1);

  const undone = structuredClone(after);
  applyHistoryEntry(undone, entry, 'undo');
  assert.equal(undone.tabs[1].tagEmoji, null);

  applyHistoryEntry(undone, entry, 'redo');
  assert.equal(undone.tabs[1].tagEmoji, 'fire');
});
