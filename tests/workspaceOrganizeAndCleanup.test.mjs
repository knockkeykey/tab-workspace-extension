import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `
      import { organizeWorkspaceRoots, applyAiSectionsToWorkspace, getSiteContextLabel } from './workspaceOrganize.ts';
      import { planWorkspaceCleanup } from './workspaceCleanup.ts';
      import { sanitizeUrlForAi, buildSanitizedAiPayload, reconcileAiSections } from './deepseekOrganize.ts';
      globalThis.exports = {
        organizeWorkspaceRoots,
        applyAiSectionsToWorkspace,
        getSiteContextLabel,
        planWorkspaceCleanup,
        sanitizeUrlForAi,
        buildSanitizedAiPayload,
        reconcileAiSections,
      };
    `,
    resolveDir: fileURLToPath(new URL('../src/shared/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'iife',
});

const ctx = vm.createContext({ URL, Date, Math, JSON, Set, Map, console });
vm.runInContext(outputFiles[0].text, ctx);
const plain = (v) => JSON.parse(JSON.stringify(v));
const {
  organizeWorkspaceRoots,
  applyAiSectionsToWorkspace,
  getSiteContextLabel,
  planWorkspaceCleanup,
  sanitizeUrlForAi,
  buildSanitizedAiPayload,
  reconcileAiSections,
} = ctx.exports;

function makeWorkspace(overrides = {}) {
  return {
    id: 'ws_1',
    name: '测试工作区',
    color: 'blue',
    windowId: 1,
    chromeGroupId: null,
    collapsed: false,
    activeTab: 'tree',
    todos: [],
    dividers: [],
    rootOrder: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeTab(tabId, overrides = {}) {
  return {
    tabId,
    windowId: 1,
    workspaceId: 'ws_1',
    parentTabId: null,
    order: tabId,
    url: `https://example.com/${tabId}`,
    title: `Tab ${tabId}`,
    discarded: false,
    active: false,
    audible: false,
    muted: false,
    collapsed: false,
    autoTag: null,
    manualTag: null,
    openedExternally: false,
    lastAccessed: 1_700_000_000_000,
    ...overrides,
  };
}

test('smart organize groups by custom rules (tags + domainKeywords), single tag, and GitHub repo', () => {
  let seq = 0;
  const ws = makeWorkspace();
  const tabs = [
    makeTab(1, { url: 'https://figma.com/design/abc', title: '设计稿 A', autoTag: { label: '设计稿', tone: 'soft', ruleId: 'r-figma' } }),
    makeTab(2, { url: 'https://linear.app/team/issue/1', title: 'Linear Issue' }),
    makeTab(3, { url: 'https://github.com/acme/tabspace/pull/1', title: 'PR 1' }),
    makeTab(4, { url: 'https://github.com/acme/tabspace/issues/2', title: 'Issue 2' }),
    makeTab(5, { url: 'https://news.ycombinator.com/item?id=1', title: 'HN' }),
    makeTab(6, { url: 'https://github.com/acme/tabspace/commit/3', title: 'Child of 3', parentTabId: 3 }),
  ];
  const settings = {
    tagRules: [{ id: 'r-figma', name: '设计稿', tone: 'soft', enabled: true, urlPattern: 'figma\\.com' }],
    smartGroupRules: [
      { id: 'sg-1', name: '需求研发', enabled: true, tagRuleIds: ['r-figma'], domainKeywords: ['linear.app'] },
    ],
  };

  const res = organizeWorkspaceRoots(ws, tabs, settings, 'smart', Date.now(), () => `d_${++seq}`);
  assert.equal(res.changed, true);
  assert.equal(res.groupCount, 3);
  assert.deepEqual(
    plain(res.dividers.map((d) => d.label)),
    ['需求研发', 'GitHub / tabspace', '其他'],
  );
  // Child tab 6 is NOT promoted to rootOrder (subtree stays intact)
  const rootTabIds = plain(res.rootOrder.filter((e) => e.kind === 'tab').map((e) => e.tabId));
  assert.deepEqual(rootTabIds, [1, 2, 3, 4, 5]);
});

test('smart organize preserves manually named divider boundaries while rebuilding unnamed dividers', () => {
  let seq = 0;
  const ws = makeWorkspace({
    dividers: [
      { id: 'd_unnamed' },
      { id: 'd_manual', label: '上线前必看' },
    ],
    rootOrder: [
      { kind: 'tab', tabId: 1 },
      { kind: 'divider', id: 'd_unnamed' },
      { kind: 'tab', tabId: 2 },
      { kind: 'divider', id: 'd_manual' },
      { kind: 'tab', tabId: 3 },
      { kind: 'tab', tabId: 4 },
    ],
  });
  const tabs = [
    makeTab(1, { url: 'https://docs.google.com/doc/1' }),
    makeTab(2, { url: 'https://docs.google.com/doc/2' }),
    makeTab(3, { url: 'https://vercel.com/deploy' }),
    makeTab(4, { url: 'https://sentry.io/issues' }),
  ];

  const res = organizeWorkspaceRoots(ws, tabs, { tagRules: [], smartGroupRules: [] }, 'smart', Date.now(), () => `d_${++seq}`);
  assert.equal(res.changed, true);
  // Unnamed divider replaced by titled divider; manual divider preserved verbatim
  assert.ok(res.dividers.some((d) => d.id === 'd_manual' && d.label === '上线前必看'));
  assert.ok(!res.dividers.some((d) => d.id === 'd_unnamed'));
  const manualIdx = res.rootOrder.findIndex((e) => e.kind === 'divider' && e.id === 'd_manual');
  const afterManual = plain(res.rootOrder.slice(manualIdx + 1).map((e) => e.tabId));
  assert.deepEqual(afterManual, [3, 4]);
});

test('recent organize mode sorts by lastAccessed desc and buckets by recency', () => {
  const now = 1_700_000_000_000;
  const day = 86_400_000;
  const ws = makeWorkspace();
  const tabs = [
    makeTab(1, { lastAccessed: now - 10 * day }),
    makeTab(2, { lastAccessed: now - 2 * 3600_000 }),
    makeTab(3, { lastAccessed: now - 3 * day }),
  ];

  const res = organizeWorkspaceRoots(ws, tabs, { tagRules: [], smartGroupRules: [] }, 'recent', now);
  assert.equal(res.changed, true);
  assert.deepEqual(plain(res.dividers.map((d) => d.label)), ['今天活跃', '近 7 天', '更早']);
  assert.deepEqual(plain(res.rootOrder.filter((e) => e.kind === 'tab').map((e) => e.tabId)), [2, 3, 1]);
});

test('subtree tags are reflected in divider title (e.g. 原型 / 设计稿) without counts, and auto-generated dividers can be re-organized', () => {
  const ws = makeWorkspace();
  const tabs = [
    makeTab(1, { url: 'https://doc.example.com/1', title: '功能调研', autoTag: { label: '原型', tone: 'soft' } }),
    makeTab(2, { url: 'https://figma.com/design/1', title: 'Recents - Figma', parentTabId: 1, autoTag: { label: '设计稿', tone: 'soft' } }),
    makeTab(3, { url: 'https://figma.com/design/2', title: 'UI 需求', parentTabId: 2, autoTag: { label: '设计稿', tone: 'soft' } }),
    makeTab(4, { url: 'http://localhost:5173/a', title: 'Local A' }),
    makeTab(5, { url: 'http://localhost:5173/b', title: 'Local B' }),
  ];

  const first = organizeWorkspaceRoots(ws, tabs, { tagRules: [], smartGroupRules: [] }, 'smart');
  assert.equal(first.changed, true);
  assert.deepEqual(plain(first.dividers.map((d) => d.label)), ['原型 / 设计稿', 'localhost']);
  assert.equal(first.dividers.every((d) => d.autoGenerated === true), true);

  // Switching mode to 'domain' cleanly replaces auto-generated dividers
  const wsAfterFirst = makeWorkspace({ dividers: first.dividers, rootOrder: first.rootOrder });
  const second = organizeWorkspaceRoots(wsAfterFirst, tabs, { tagRules: [], smartGroupRules: [] }, 'domain');
  assert.equal(second.changed, true);
  assert.deepEqual(plain(second.dividers.map((d) => d.label)), ['localhost', '其他']);
});

test('cleanup planner detects duplicates, ephemeral, search, stale and respects all 4 protection rules', () => {
  const now = 1_700_000_000_000;
  const day = 86_400_000;
  const tabs = [
    // Duplicate pair: 1 is active (protected), 2 is duplicate (suggested, defaultChecked: true)
    makeTab(1, { url: 'https://example.com/page?utm_source=x', active: true, lastAccessed: now }),
    makeTab(2, { url: 'https://example.com/page', lastAccessed: now - 1000 }),
    // Ephemeral blank page (defaultChecked: true)
    makeTab(3, { url: 'about:blank', title: 'New Tab' }),
    // Search page (defaultChecked: false)
    makeTab(4, { url: 'https://www.google.com/search?q=tabspace', title: 'tabspace - Google Search' }),
    // Stale > 7 days (defaultChecked: false)
    makeTab(5, { url: 'https://docs.example.com/old', title: 'Old doc', lastAccessed: now - 9 * day }),
    // Protected: audible stale tab
    makeTab(6, { url: 'https://music.example.com/1', audible: true, lastAccessed: now - 15 * day }),
    // Protected: manualTag stale tab
    makeTab(7, { url: 'https://important.example.com', manualTag: { label: '重点', tone: 'deep' }, lastAccessed: now - 20 * day }),
    // Protected: parent with child
    makeTab(8, { url: 'https://parent.example.com', lastAccessed: now - 20 * day }),
    makeTab(9, { url: 'https://child.example.com', parentTabId: 8, lastAccessed: now }),
  ];

  const plan = planWorkspaceCleanup('ws_1', tabs, { cleanupStaleDays: 7, dedupNormalizeUrl: true }, now);
  assert.equal(plan.protectedCount, 4); // tabs 1, 6, 7, 8
  const byId = new Map(plan.candidates.map((c) => [c.tabId, c]));
  assert.equal(byId.get(2)?.category, 'duplicate');
  assert.equal(byId.get(2)?.defaultChecked, true);
  assert.equal(byId.get(3)?.category, 'ephemeral');
  assert.equal(byId.get(3)?.defaultChecked, true);
  assert.equal(byId.get(4)?.category, 'search');
  assert.equal(byId.get(4)?.defaultChecked, false);
  assert.equal(byId.get(5)?.category, 'stale');
  assert.equal(byId.get(5)?.defaultChecked, false);
  // None of protected tabs appear in candidates
  for (const protectedId of [1, 6, 7, 8]) {
    assert.equal(byId.has(protectedId), false);
  }
});

test('DeepSeek payload strips query params/tokens, keeps safe SPA routes, headings, and subtree summaries', () => {
  const sanitized = sanitizeUrlForAi('https://www.github.com/acme/tabspace/pull/42?token=secret_123&code=abc#diff');
  assert.equal(sanitized, 'github.com/acme/tabspace/pull');
  assert.equal(sanitized.includes('secret'), false);

  const spaSanitized = sanitizeUrlForAi('https://ones.cn/project/#/team/T1/issue/ZT-18772?token=leak');
  assert.equal(spaSanitized, 'ones.cn/project#/T1/issue/ZT-18772');
  assert.equal(spaSanitized.includes('leak'), false);

  const payload = buildSanitizedAiPayload([
    {
      node: makeTab(10, {
        url: 'https://app.figma.com/design/xyz/Home?node-id=1&token=aaa',
        title: '首页设计',
        autoTag: { label: '设计稿', tone: 'soft' },
      }),
      heading: '4Fun 挚友模块视觉稿',
      descendants: [
        makeTab(11, { title: '按钮规范', url: 'https://figma.com/design/2', autoTag: { label: '设计稿', tone: 'soft' } }),
      ],
    },
  ]);
  assert.deepEqual(plain(payload), [
    {
      tabId: 10,
      title: '首页设计',
      site: 'app.figma.com/design/xyz/Home',
      tag: '设计稿',
      heading: '4Fun 挚友模块视觉稿',
      children: ['[设计稿] 按钮规范'],
    },
  ]);

  const sections = reconcileAiSections(
    '```json\n{"sections":[{"title":"研发","tabIds":[1, 999, 1]},{"title":"设计","tabIds":[2]}]}\n```',
    [1, 2, 3],
  );
  assert.deepEqual(plain(sections), [
    { title: '研发', tabIds: [1] },
    { title: '设计', tabIds: [2] },
    { title: '其他', tabIds: [3] },
  ]);

  const applied = applyAiSectionsToWorkspace(makeWorkspace(), [makeTab(1), makeTab(2), makeTab(3)], sections);
  assert.equal(applied.changed, true);
  assert.deepEqual(plain(applied.dividers.map((d) => d.label)), ['研发', '设计', '其他']);
});

test('getSiteContextLabel recognizes GitHub & GitLab repos cleanly', () => {
  assert.equal(getSiteContextLabel('https://github.com/vercel/next.js/issues/123'), 'GitHub / next.js');
  assert.equal(getSiteContextLabel('https://github.com/notifications'), 'github.com');
  assert.equal(getSiteContextLabel('https://gitlab.company.com/fe/web-app/-/merge_requests/9'), 'GitLab / web-app');
});
