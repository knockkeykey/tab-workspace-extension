import { positionLockedTabIds } from './tabProtection';
import type { AppState } from './types';
import { deriveSmartGroupRulesFromTagRules, getEffectiveTag } from './tagEngine';
import { getDomainLabel, isTrackableUrl } from './url';

export interface SmartOrganizeGroup {
  name: string;
  windowId: number;
  reason: 'rule' | 'domain';
  tabs: { tabId: number; title: string; url: string }[];
}

/** One planner for the preview, execution and demo; never mutates state. */
export function planSmartOrganize(
  state: AppState,
  windowId?: number,
  threshold = 1,
  allowDomainFallback = true,
): SmartOrganizeGroup[] {
  const rules = Array.isArray(state.settings.smartGroupRules)
    ? state.settings.smartGroupRules
    : deriveSmartGroupRulesFromTagRules(state.settings.tagRules);
  const byId = new Map<string, string>();
  const byLabel = new Map<string, string>();
  const domainMatchers: Array<{ name: string; keywords: string[] }> = [];
  for (const rule of rules) {
    if (!rule.enabled || !rule.name.trim()) continue;
    const ruleName = rule.name.trim();
    for (const id of rule.tagRuleIds) {
      if (!byId.has(id)) byId.set(id, ruleName);
      const label = state.settings.tagRules.find((tag) => tag.id === id)?.name;
      if (label && !byLabel.has(label)) byLabel.set(label, ruleName);
    }
    const keywords = (rule.domainKeywords ?? [])
      .map((kw) => kw.trim().toLowerCase())
      .filter(Boolean);
    if (keywords.length > 0) {
      domainMatchers.push({ name: ruleName, keywords });
    }
  }
  const locked = positionLockedTabIds(state.tabs);
  const buckets = new Map<string, SmartOrganizeGroup>();
  for (const tab of Object.values(state.tabs)) {
    if (locked.has(tab.tabId) || tab.workspaceId !== null || (windowId !== undefined && tab.windowId !== windowId)) continue;
    const tag = getEffectiveTag(tab);
    let ruleName = tag && ((tag.ruleId ? byId.get(tag.ruleId) : undefined) ?? byLabel.get(tag.label));
    if (!ruleName && domainMatchers.length > 0 && isTrackableUrl(tab.url)) {
      const host = getDomainLabel(tab.url).toLowerCase();
      const lowerUrl = tab.url.toLowerCase();
      const hit = domainMatchers.find((matcher) =>
        matcher.keywords.some((kw) => host.includes(kw) || lowerUrl.includes(kw))
      );
      if (hit) ruleName = hit.name;
    }
    const domain = !ruleName && allowDomainFallback && isTrackableUrl(tab.url) ? getDomainLabel(tab.url) : '';
    const name = ruleName || domain;
    if (!name) continue;
    const reason = ruleName ? 'rule' : 'domain';
    const key = JSON.stringify([tab.windowId, reason, name]);
    const bucket = buckets.get(key) ?? { name, windowId: tab.windowId, reason, tabs: [] };
    bucket.tabs.push({ tabId: tab.tabId, title: tab.title, url: tab.url });
    buckets.set(key, bucket);
  }
  return [...buckets.values()].filter((group) => group.tabs.length >= (group.reason === 'rule' ? Math.max(1, threshold) : 2));
}
