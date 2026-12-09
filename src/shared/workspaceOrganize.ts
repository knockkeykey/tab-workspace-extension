import type {
  AiOrganizeSection,
  Settings,
  SmartGroupRule,
  TabNode,
  TagRule,
  Workspace,
  WorkspaceDivider,
  WorkspaceOrganizeMode,
  WorkspaceRootEntry,
} from './types';
import { deriveSmartGroupRulesFromTagRules, getEffectiveTag } from './tagEngine';
import { buildWorkspaceRootRows } from './tree';
import { getDomainLabel, isTrackableUrl } from './url';

type TabTreeItem = Extract<ReturnType<typeof buildWorkspaceRootRows>[number], { kind: 'tab' }>['item'];

const GITHUB_RESERVED_SEGMENTS = new Set([
  'settings',
  'notifications',
  'pulls',
  'issues',
  'explore',
  'marketplace',
  'new',
  'login',
  'logout',
  'orgs',
  'topics',
  'search',
  'sponsors',
  'features',
  'pricing',
  'enterprise',
  'collections',
  'trending',
]);

export interface OrganizeWorkspaceResult {
  dividers: WorkspaceDivider[];
  rootOrder: WorkspaceRootEntry[];
  groupCount: number;
  changed: boolean;
  reason?: 'too_few' | 'no_groups' | 'unchanged';
}

function makeDividerId(prefix = 'div'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatOrganizeSectionLabel(title: string): string {
  return title.trim() || '其他';
}

function collectSubtreeTagLabels(items: TabTreeItem[], maxLabels = 3): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  const walk = (item: TabTreeItem) => {
    const label = getEffectiveTag(item.node)?.label?.trim();
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
    for (const child of item.children) {
      walk(child);
    }
  };
  for (const item of items) walk(item);
  return labels.slice(0, maxLabels);
}

export function getSiteContextLabel(rawUrl: string): string {
  if (!isTrackableUrl(rawUrl)) return '';
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const segments = u.pathname
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);

    if (host === 'github.com' && segments.length >= 2 && !GITHUB_RESERVED_SEGMENTS.has(segments[0].toLowerCase())) {
      return `GitHub / ${segments[1]}`;
    }

    if (host.includes('gitlab') && segments.length >= 2) {
      const dashIdx = segments.indexOf('-');
      const projectSegments = dashIdx >= 2 ? segments.slice(0, dashIdx) : segments.slice(0, 2);
      const repo = projectSegments[projectSegments.length - 1];
      if (repo && !GITHUB_RESERVED_SEGMENTS.has(segments[0].toLowerCase())) {
        return `GitLab / ${repo}`;
      }
    }

    return host;
  } catch {
    return getDomainLabel(rawUrl);
  }
}

interface RuleLookup {
  byTagId: Map<string, string>;
  byTagLabel: Map<string, string>;
  domainMatchers: Array<{ name: string; keywords: string[] }>;
}

function buildRuleLookup(settings: Pick<Settings, 'smartGroupRules' | 'tagRules'>): RuleLookup {
  const rules: SmartGroupRule[] = Array.isArray(settings.smartGroupRules)
    ? settings.smartGroupRules
    : deriveSmartGroupRulesFromTagRules(settings.tagRules);

  const byTagId = new Map<string, string>();
  const byTagLabel = new Map<string, string>();
  const domainMatchers: Array<{ name: string; keywords: string[] }> = [];

  for (const rule of rules) {
    if (!rule.enabled || !rule.name.trim()) continue;
    const ruleName = rule.name.trim();
    for (const id of rule.tagRuleIds) {
      if (!byTagId.has(id)) byTagId.set(id, ruleName);
      const tagRule: TagRule | undefined = settings.tagRules.find((t) => t.id === id);
      if (tagRule?.name && !byTagLabel.has(tagRule.name)) {
        byTagLabel.set(tagRule.name, ruleName);
      }
    }
    const keywords = (rule.domainKeywords ?? [])
      .map((kw) => kw.trim().toLowerCase())
      .filter(Boolean);
    if (keywords.length > 0) {
      domainMatchers.push({ name: ruleName, keywords });
    }
  }

  return { byTagId, byTagLabel, domainMatchers };
}

function matchRuleName(tab: TabNode, lookup: RuleLookup): string | null {
  const tag = getEffectiveTag(tab);
  if (tag) {
    const hit = (tag.ruleId ? lookup.byTagId.get(tag.ruleId) : undefined) ?? lookup.byTagLabel.get(tag.label);
    if (hit) return hit;
  }
  if (lookup.domainMatchers.length > 0 && isTrackableUrl(tab.url)) {
    const host = getDomainLabel(tab.url).toLowerCase();
    const lowerUrl = tab.url.toLowerCase();
    const hit = lookup.domainMatchers.find((matcher) =>
      matcher.keywords.some((kw) => host.includes(kw) || lowerUrl.includes(kw))
    );
    if (hit) return hit.name;
  }
  return null;
}

interface GroupedSection {
  title: string;
  tabIds: number[];
  items: TabTreeItem[];
  priority: number;
  firstIndex: number;
  kind?: 'rule' | 'tag' | 'site' | 'recent' | 'other';
}

function groupSegmentItems(
  items: TabTreeItem[],
  mode: WorkspaceOrganizeMode,
  lookup: RuleLookup,
  now: number,
): GroupedSection[] {
  if (items.length === 0) return [];

  if (mode === 'recent') {
    const withIndex = items.map((item, index) => ({
      item,
      tabId: item.node.tabId,
      lastAccessed: item.node.lastAccessed ?? 0,
      index,
    }));
    withIndex.sort((a, b) => b.lastAccessed - a.lastAccessed || a.index - b.index);

    const dayMs = 86_400_000;
    const today: TabTreeItem[] = [];
    const week: TabTreeItem[] = [];
    const earlier: TabTreeItem[] = [];

    for (const entry of withIndex) {
      if (entry.lastAccessed > 0 && now - entry.lastAccessed <= dayMs) {
        today.push(entry.item);
      } else if (entry.lastAccessed > 0 && now - entry.lastAccessed <= 7 * dayMs) {
        week.push(entry.item);
      } else {
        earlier.push(entry.item);
      }
    }

    const buckets: GroupedSection[] = [];
    if (today.length) buckets.push({ title: '今天活跃', tabIds: today.map((i) => i.node.tabId), items: today, priority: 0, firstIndex: 0, kind: 'recent' });
    if (week.length) buckets.push({ title: '近 7 天', tabIds: week.map((i) => i.node.tabId), items: week, priority: 1, firstIndex: 1, kind: 'recent' });
    if (earlier.length) buckets.push({ title: '更早', tabIds: earlier.map((i) => i.node.tabId), items: earlier, priority: 2, firstIndex: 2, kind: 'recent' });
    return buckets;
  }

  if (mode === 'tag') {
    const map = new Map<string, GroupedSection>();
    const untagged: TabTreeItem[] = [];

    items.forEach((item, index) => {
      const tag = getEffectiveTag(item.node);
      if (!tag || !tag.label.trim()) {
        untagged.push(item);
        return;
      }
      const key = tag.label.trim();
      const existing = map.get(key);
      if (existing) {
        existing.tabIds.push(item.node.tabId);
        existing.items.push(item);
      } else {
        map.set(key, { title: key, tabIds: [item.node.tabId], items: [item], priority: 0, firstIndex: index, kind: 'tag' });
      }
    });

    const groups = [...map.values()].sort(
      (a, b) => b.tabIds.length - a.tabIds.length || a.firstIndex - b.firstIndex
    );
    for (const g of groups) {
      const subtreeTags = collectSubtreeTagLabels(g.items);
      if (subtreeTags.length > 1) {
        g.title = subtreeTags.join(' / ');
      }
    }
    if (untagged.length > 0) {
      groups.push({ title: '未打标签', tabIds: untagged.map((i) => i.node.tabId), items: untagged, priority: 9, firstIndex: items.length, kind: 'other' });
    }
    return groups;
  }

  if (mode === 'domain') {
    const map = new Map<string, GroupedSection>();
    const noDomain: number[] = [];

    items.forEach((item, index) => {
      const domain = isTrackableUrl(item.node.url) ? getDomainLabel(item.node.url).toLowerCase() : '';
      if (!domain) {
        noDomain.push(item.node.tabId);
        return;
      }
      const existing = map.get(domain);
      if (existing) {
        existing.tabIds.push(item.node.tabId);
        existing.items.push(item);
      } else {
        map.set(domain, { title: domain, tabIds: [item.node.tabId], items: [item], priority: 0, firstIndex: index, kind: 'site' });
      }
    });

    const multi: GroupedSection[] = [];
    const singleSet = new Set<number>(noDomain);
    for (const group of map.values()) {
      if (group.tabIds.length >= 2) {
        multi.push(group);
      } else {
        group.tabIds.forEach((id) => singleSet.add(id));
      }
    }

    multi.sort((a, b) => b.tabIds.length - a.tabIds.length || a.firstIndex - b.firstIndex);
    const singleItems = items.filter((i) => singleSet.has(i.node.tabId));
    if (singleItems.length > 0) {
      multi.push({ title: '其他', tabIds: singleItems.map((i) => i.node.tabId), items: singleItems, priority: 9, firstIndex: items.length, kind: 'other' });
    }
    return multi;
  }

  // mode === 'smart'
  const ruleBuckets = new Map<string, GroupedSection>();
  const tagBuckets = new Map<string, GroupedSection>();
  const siteBuckets = new Map<string, GroupedSection>();
  const otherTabIds: number[] = [];

  items.forEach((item, index) => {
    const node = item.node;
    const ruleName = matchRuleName(node, lookup);
    if (ruleName) {
      const existing = ruleBuckets.get(ruleName);
      if (existing) {
        existing.tabIds.push(node.tabId);
        existing.items.push(item);
      } else {
        ruleBuckets.set(ruleName, { title: ruleName, tabIds: [node.tabId], items: [item], priority: 0, firstIndex: index, kind: 'rule' });
      }
      return;
    }

    const tag = getEffectiveTag(node);
    if (tag && tag.label.trim()) {
      const tagLabel = tag.label.trim();
      const existing = tagBuckets.get(tagLabel);
      if (existing) {
        existing.tabIds.push(node.tabId);
        existing.items.push(item);
      } else {
        tagBuckets.set(tagLabel, { title: tagLabel, tabIds: [node.tabId], items: [item], priority: 1, firstIndex: index, kind: 'tag' });
      }
      return;
    }

    const siteLabel = getSiteContextLabel(node.url);
    if (siteLabel) {
      const key = siteLabel.toLowerCase();
      const existing = siteBuckets.get(key);
      if (existing) {
        existing.tabIds.push(node.tabId);
        existing.items.push(item);
      } else {
        siteBuckets.set(key, { title: siteLabel, tabIds: [node.tabId], items: [item], priority: 2, firstIndex: index, kind: 'site' });
      }
      return;
    }

    otherTabIds.push(node.tabId);
  });

  const sortedTagSections = [...tagBuckets.values()].sort(
    (a, b) => b.tabIds.length - a.tabIds.length || a.firstIndex - b.firstIndex
  );
  for (const sec of sortedTagSections) {
    const subtreeTags = collectSubtreeTagLabels(sec.items);
    if (subtreeTags.length > 1) {
      sec.title = subtreeTags.join(' / ');
    }
  }

  const sections: GroupedSection[] = [
    ...[...ruleBuckets.values()].sort((a, b) => b.tabIds.length - a.tabIds.length || a.firstIndex - b.firstIndex),
    ...sortedTagSections,
  ];

  const singleSiteSet = new Set<number>(otherTabIds);
  const multiSites: GroupedSection[] = [];
  for (const bucket of siteBuckets.values()) {
    if (bucket.tabIds.length >= 2) {
      multiSites.push(bucket);
    } else {
      bucket.tabIds.forEach((id) => singleSiteSet.add(id));
    }
  }
  multiSites.sort((a, b) => b.tabIds.length - a.tabIds.length || a.firstIndex - b.firstIndex);
  sections.push(...multiSites);

  const orderedOtherItems = items.filter((i) => singleSiteSet.has(i.node.tabId));
  if (orderedOtherItems.length > 0) {
    sections.push({
      title: '其他',
      tabIds: orderedOtherItems.map((i) => i.node.tabId),
      items: orderedOtherItems,
      priority: 9,
      firstIndex: items.length,
      kind: 'other',
    });
  }

  return sections;
}

/**
 * Pure planner for organizing root tabs inside a single workspace.
 * - Preserves parent-child subtrees (only root tabs are reordered).
 * - Preserves manually named divider sections (unnamed dividers are rebuilt with titled labels).
 */
export function organizeWorkspaceRoots(
  workspace: Workspace,
  workspaceTabs: TabNode[],
  settings: Pick<Settings, 'smartGroupRules' | 'tagRules'>,
  mode: WorkspaceOrganizeMode = 'smart',
  now = Date.now(),
  idFactory: () => string = () => makeDividerId(),
): OrganizeWorkspaceResult {
  const rows = buildWorkspaceRootRows(workspaceTabs, workspace.dividers, workspace.rootOrder);
  const totalRoots = rows.filter((r) => r.kind === 'tab').length;
  if (totalRoots < 2) {
    return {
      dividers: workspace.dividers,
      rootOrder: workspace.rootOrder,
      groupCount: 0,
      changed: false,
      reason: 'too_few',
    };
  }

  // Split into segments by manually named dividers; unnamed and auto-generated dividers are rebuilt.
  const segments: Array<{ manualDivider: WorkspaceDivider | null; items: TabTreeItem[] }> = [
    { manualDivider: null, items: [] },
  ];
  for (const row of rows) {
    if (row.kind === 'divider') {
      if (!row.divider.autoGenerated && row.divider.label && row.divider.label.trim().length > 0) {
        segments.push({ manualDivider: { ...row.divider }, items: [] });
      }
    } else {
      segments[segments.length - 1].items.push(row.item);
    }
  }

  const lookup = buildRuleLookup(settings);
  const nextDividers: WorkspaceDivider[] = [];
  const nextRootOrder: WorkspaceRootEntry[] = [];
  let totalGroups = 0;
  let meaningfulGroupingFound = false;

  for (const segment of segments) {
    if (segment.manualDivider) {
      nextDividers.push(segment.manualDivider);
      nextRootOrder.push({ kind: 'divider', id: segment.manualDivider.id });
    }

    if (segment.items.length === 0) continue;

    const groups = groupSegmentItems(segment.items, mode, lookup, now);
    const hasMeaningfulGroups =
      mode === 'recent'
        ? true
        : groups.some((g) => g.title !== '其他' && g.title !== '未打标签');

    if (hasMeaningfulGroups) {
      meaningfulGroupingFound = true;
    }

    if (segment.manualDivider) {
      // Inside a manually named section, preserve the user's manual boundary and just order tabs cleanly.
      totalGroups += 1;
      for (const group of groups) {
        for (const tabId of group.tabIds) {
          nextRootOrder.push({ kind: 'tab', tabId });
        }
      }
    } else if (groups.length >= 2 || (groups.length === 1 && hasMeaningfulGroups && mode !== 'recent')) {
      totalGroups += groups.length;
      for (const group of groups) {
        const div: WorkspaceDivider = {
          id: idFactory(),
          label: formatOrganizeSectionLabel(group.title),
          autoGenerated: true,
        };
        nextDividers.push(div);
        nextRootOrder.push({ kind: 'divider', id: div.id });
        for (const tabId of group.tabIds) {
          nextRootOrder.push({ kind: 'tab', tabId });
        }
      }
    } else {
      // Single bucket (e.g. all recent in same bucket or no distinct groups)
      for (const group of groups) {
        for (const tabId of group.tabIds) {
          nextRootOrder.push({ kind: 'tab', tabId });
        }
      }
    }
  }

  if (!meaningfulGroupingFound && segments.length === 1) {
    return {
      dividers: workspace.dividers,
      rootOrder: workspace.rootOrder,
      groupCount: 0,
      changed: false,
      reason: 'no_groups',
    };
  }

  const prevSignature = JSON.stringify(
    rows.map((r) => (r.kind === 'tab' ? `t:${r.item.node.tabId}` : `d:${r.divider.label ?? ''}`))
  );
  const nextDividerMap = new Map(nextDividers.map((d) => [d.id, d.label ?? '']));
  const nextSignature = JSON.stringify(
    nextRootOrder.map((e) => (e.kind === 'tab' ? `t:${e.tabId}` : `d:${nextDividerMap.get(e.id) ?? ''}`))
  );

  const changed = prevSignature !== nextSignature;
  return {
    dividers: changed ? nextDividers : workspace.dividers,
    rootOrder: changed ? nextRootOrder : workspace.rootOrder,
    groupCount: totalGroups,
    changed,
    reason: changed ? undefined : 'unchanged',
  };
}

/**
 * Apply AI-proposed sections to a workspace's root tabs, preserving subtrees.
 * Reconciles all root tabIds so no tab is ever lost or duplicated.
 */
export function applyAiSectionsToWorkspace(
  workspace: Workspace,
  workspaceTabs: TabNode[],
  sections: AiOrganizeSection[],
  idFactory: () => string = () => makeDividerId('aidiv'),
): OrganizeWorkspaceResult {
  const rows = buildWorkspaceRootRows(workspaceTabs, workspace.dividers, workspace.rootOrder);
  const rootTabIds = rows
    .filter((r): r is Extract<typeof rows[number], { kind: 'tab' }> => r.kind === 'tab')
    .map((r) => r.item.node.tabId);
  const rootSet = new Set(rootTabIds);

  const seen = new Set<number>();
  const cleanedSections: AiOrganizeSection[] = [];

  for (const section of sections) {
    const validIds: number[] = [];
    for (const id of section.tabIds) {
      if (rootSet.has(id) && !seen.has(id)) {
        seen.add(id);
        validIds.push(id);
      }
    }
    if (validIds.length > 0) {
      cleanedSections.push({
        title: section.title.trim() || '其他',
        tabIds: validIds,
      });
    }
  }

  const missing = rootTabIds.filter((id) => !seen.has(id));
  if (missing.length > 0) {
    cleanedSections.push({ title: '其他', tabIds: missing });
  }

  if (cleanedSections.length === 0) {
    return {
      dividers: workspace.dividers,
      rootOrder: workspace.rootOrder,
      groupCount: 0,
      changed: false,
      reason: 'no_groups',
    };
  }

  const nextDividers: WorkspaceDivider[] = [];
  const nextRootOrder: WorkspaceRootEntry[] = [];

  for (const section of cleanedSections) {
    const div: WorkspaceDivider = {
      id: idFactory(),
      label: formatOrganizeSectionLabel(section.title),
      autoGenerated: true,
    };
    nextDividers.push(div);
    nextRootOrder.push({ kind: 'divider', id: div.id });
    for (const tabId of section.tabIds) {
      nextRootOrder.push({ kind: 'tab', tabId });
    }
  }

  return {
    dividers: nextDividers,
    rootOrder: nextRootOrder,
    groupCount: cleanedSections.length,
    changed: true,
  };
}
