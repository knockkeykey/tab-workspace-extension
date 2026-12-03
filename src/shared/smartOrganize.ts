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
  for (const rule of rules) {
    if (!rule.enabled || !rule.name.trim()) continue;
    for (const id of rule.tagRuleIds) {
      if (!byId.has(id)) byId.set(id, rule.name.trim());
      const label = state.settings.tagRules.find((tag) => tag.id === id)?.name;
      if (label && !byLabel.has(label)) byLabel.set(label, rule.name.trim());
    }
  }
  const buckets = new Map<string, SmartOrganizeGroup>();
  for (const tab of Object.values(state.tabs)) {
    if (tab.workspaceId !== null || (windowId !== undefined && tab.windowId !== windowId)) continue;
    const tag = getEffectiveTag(tab);
    const ruleName = tag && ((tag.ruleId ? byId.get(tag.ruleId) : undefined) ?? byLabel.get(tag.label));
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
