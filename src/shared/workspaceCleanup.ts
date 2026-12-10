import type {
  CleanupCandidate,
  Settings,
  TabNode,
  WorkspaceCleanupPlan,
} from './types';
import { getCanonicalUrlKey } from './url';

const EPHEMERAL_URLS = new Set([
  'about:blank',
  'chrome://newtab/',
  'chrome://newtab',
  'edge://newtab/',
  'edge://newtab',
]);

const ERROR_TITLE_PATTERNS = [
  /^404\b/i,
  /\b404\s*(not\s*found|error)?\b/i,
  /page\s+not\s+found/i,
  /无法访问此网站/,
  /找不到网页/,
  /页面不存在/,
  /err_name_not_resolved/i,
  /this site can['’]t be reached/i,
];

function isEphemeralTab(tab: TabNode): string | null {
  const url = (tab.url || '').trim();
  const lowerUrl = url.toLowerCase();
  if (!url || EPHEMERAL_URLS.has(lowerUrl)) {
    return '空白页 / 新标签页';
  }
  if (lowerUrl.startsWith('chrome-error://')) {
    return '加载失败页面';
  }
  try {
    const u = new URL(url);
    const path = u.pathname.toLowerCase();
    if (
      /\/(oauth|auth|sso|login)\d*\/callback/.test(path) ||
      (path.includes('callback') && (u.searchParams.has('code') || u.searchParams.has('state')))
    ) {
      return '登录回调残留页';
    }
  } catch {
    // ignore invalid url
  }
  const title = (tab.title || '').trim();
  if (title && ERROR_TITLE_PATTERNS.some((re) => re.test(title))) {
    return '404 / 无法访问页面';
  }
  return null;
}

function isSearchResultTab(tab: TabNode): string | null {
  try {
    const u = new URL(tab.url);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const path = u.pathname.toLowerCase();

    if (host.startsWith('google.') && path === '/search' && u.searchParams.has('q')) {
      return 'Google 搜索结果页';
    }
    if ((host === 'bing.com' || host.endsWith('.bing.com')) && path === '/search' && u.searchParams.has('q')) {
      return 'Bing 搜索结果页';
    }
    if (host === 'baidu.com' && path === '/s' && (u.searchParams.has('wd') || u.searchParams.has('word'))) {
      return '百度搜索结果页';
    }
    if (host === 'duckduckgo.com' && u.searchParams.has('q')) {
      return 'DuckDuckGo 搜索结果页';
    }
    if (host === 'perplexity.ai' && path.startsWith('/search')) {
      return 'Perplexity 搜索页';
    }
    if (host === 'github.com' && path === '/search' && u.searchParams.has('q')) {
      return 'GitHub 搜索结果页';
    }
    if (host === 'sogou.com' && path === '/web') {
      return '搜狗搜索结果页';
    }
    if (host === 'so.com' && path === '/s') {
      return '360 搜索结果页';
    }
  } catch {
    // ignore
  }
  return null;
}

function tabKeepPriority(tab: TabNode, parentIds: Set<number>): number {
  let score = 0;
  if (tab.active) score += 1000;
  if (tab.audible) score += 500;
  if (tab.manualTag || tab.domainTag || tab.tagEmoji) score += 200;
  if (parentIds.has(tab.tabId)) score += 100;
  return score;
}

/**
 * Pure planner for independent workspace noise cleanup.
 * Protected tabs (active, audible, manualTag, parent with children) are never suggested for closing.
 */
export function planWorkspaceCleanup(
  workspaceId: string,
  workspaceTabs: TabNode[],
  settings: Pick<Settings, 'cleanupStaleDays' | 'dedupNormalizeUrl'>,
  now = Date.now(),
): WorkspaceCleanupPlan {
  const staleDays = Math.max(1, settings.cleanupStaleDays || 7);
  const staleMs = staleDays * 86_400_000;

  const parentIds = new Set<number>();
  for (const tab of workspaceTabs) {
    if (tab.parentTabId !== null) {
      parentIds.add(tab.parentTabId);
    }
  }

  const protectedIds = new Set<number>();
  for (const tab of workspaceTabs) {
    if (tab.positionPinned || tab.active || tab.audible || Boolean(tab.manualTag || tab.domainTag || tab.tagEmoji) || parentIds.has(tab.tabId)) {
      protectedIds.add(tab.tabId);
    }
  }

  const candidates: CleanupCandidate[] = [];
  const claimedIds = new Set<number>();

  // 1. Duplicate URLs (defaultChecked: true)
  const byCanonical = new Map<string, TabNode[]>();
  for (const tab of workspaceTabs) {
    const key = getCanonicalUrlKey(tab.url, settings.dedupNormalizeUrl ?? true);
    if (!key) continue;
    const list = byCanonical.get(key) ?? [];
    list.push(tab);
    byCanonical.set(key, list);
  }

  for (const group of byCanonical.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => {
      const scoreDiff = tabKeepPriority(b, parentIds) - tabKeepPriority(a, parentIds);
      if (scoreDiff !== 0) return scoreDiff;
      const accessDiff = (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
      if (accessDiff !== 0) return accessDiff;
      return a.order - b.order;
    });
    // Keep sorted[0], suggest closing unprotected duplicates
    for (const dup of sorted.slice(1)) {
      if (protectedIds.has(dup.tabId) || claimedIds.has(dup.tabId)) continue;
      claimedIds.add(dup.tabId);
      candidates.push({
        tabId: dup.tabId,
        title: dup.title || dup.url,
        url: dup.url,
        favIconUrl: dup.favIconUrl,
        category: 'duplicate',
        reason: '与工作区内其他标签重复',
        defaultChecked: true,
        lastAccessed: dup.lastAccessed,
      });
    }
  }

  // 2. Ephemeral / blank / error / OAuth callback pages (defaultChecked: true)
  for (const tab of workspaceTabs) {
    if (protectedIds.has(tab.tabId) || claimedIds.has(tab.tabId)) continue;
    const ephemeralReason = isEphemeralTab(tab);
    if (ephemeralReason) {
      claimedIds.add(tab.tabId);
      candidates.push({
        tabId: tab.tabId,
        title: tab.title || tab.url,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
        category: 'ephemeral',
        reason: ephemeralReason,
        defaultChecked: true,
        lastAccessed: tab.lastAccessed,
      });
    }
  }

  // 3. Search result pages (defaultChecked: false)
  for (const tab of workspaceTabs) {
    if (protectedIds.has(tab.tabId) || claimedIds.has(tab.tabId)) continue;
    const searchReason = isSearchResultTab(tab);
    if (searchReason) {
      claimedIds.add(tab.tabId);
      candidates.push({
        tabId: tab.tabId,
        title: tab.title || tab.url,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
        category: 'search',
        reason: searchReason,
        defaultChecked: false,
        lastAccessed: tab.lastAccessed,
      });
    }
  }

  // 4. Stale / long-unvisited tabs (defaultChecked: false)
  for (const tab of workspaceTabs) {
    if (protectedIds.has(tab.tabId) || claimedIds.has(tab.tabId)) continue;
    if (typeof tab.lastAccessed === 'number' && tab.lastAccessed > 0 && now - tab.lastAccessed >= staleMs) {
      const daysAgo = Math.floor((now - tab.lastAccessed) / 86_400_000);
      claimedIds.add(tab.tabId);
      candidates.push({
        tabId: tab.tabId,
        title: tab.title || tab.url,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
        category: 'stale',
        reason: `已 ${daysAgo} 天未访问`,
        defaultChecked: false,
        lastAccessed: tab.lastAccessed,
      });
    }
  }

  return {
    workspaceId,
    candidates,
    protectedCount: protectedIds.size,
    staleDays,
  };
}
