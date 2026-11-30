import type { TagBadge, TagRule } from './types';

export const DEFAULT_TAG_RULES: TagRule[] = [
  {
    id: 'rule-ones-bug',
    name: 'ones-缺陷',
    tone: 'deep',
    enabled: true,
    urlPattern: 'ones\\.cn/.*issue/',
    titlePattern: '',
    domSelector: '',
    domTextPattern: '(缺陷|Bug|BUG)',
    enableSmartGroup: true,
    smartGroupName: 'ONES',
  },
  {
    id: 'rule-ones-req',
    name: 'ones-需求',
    tone: 'medium',
    enabled: true,
    urlPattern: 'ones\\.cn/.*issue/',
    titlePattern: '',
    domSelector: '',
    domTextPattern: '(需求|任务|故事|Story|Task)',
    enableSmartGroup: true,
    smartGroupName: 'ONES',
  },
  {
    id: 'rule-ones-general',
    name: 'ONES',
    tone: 'soft',
    enabled: true,
    urlPattern: 'ones\\.cn',
    titlePattern: '',
    domSelector: '',
    domTextPattern: '',
    enableSmartGroup: true,
    smartGroupName: 'ONES',
  },
  {
    id: 'rule-figma',
    name: '设计稿',
    tone: 'soft',
    enabled: true,
    urlPattern: 'figma\\.com/(design|file|proto|board)',
    titlePattern: '',
    domSelector: '',
    domTextPattern: '',
    enableSmartGroup: true,
    smartGroupName: '设计稿',
  },
  {
    id: 'rule-gitlab',
    name: '代码',
    tone: 'medium',
    enabled: true,
    urlPattern: '(gitlab|github\\.com)',
    titlePattern: '',
    domSelector: '',
    domTextPattern: '',
    enableSmartGroup: true,
    smartGroupName: '代码仓库',
  },
  {
    id: 'rule-bilibili',
    name: '哔哩哔哩',
    tone: 'subtle',
    enabled: true,
    urlPattern: 'bilibili\\.com',
    titlePattern: '',
    domSelector: '',
    domTextPattern: '',
    enableSmartGroup: true,
    smartGroupName: '哔哩哔哩',
  },
];

function testPattern(pattern: string | undefined, value: string): boolean {
  if (!pattern || !pattern.trim()) return true;
  try {
    return new RegExp(pattern, 'i').test(value);
  } catch {
    return value.toLowerCase().includes(pattern.toLowerCase());
  }
}

export function ruleNeedsDomCheck(rule: TagRule): boolean {
  return Boolean(rule.enabled && rule.domTextPattern && rule.domTextPattern.trim());
}

/**
 * Evaluate URL + title rules synchronously.
 * Rules that require DOM checks are skipped here unless `domMatches` is provided.
 */
export function evaluateTagRules(
  url: string,
  title: string,
  rules: TagRule[],
  domMatchedRuleIds?: Set<string>
): TagBadge | null {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (!testPattern(rule.urlPattern, url)) continue;
    if (!testPattern(rule.titlePattern, title)) continue;

    if (ruleNeedsDomCheck(rule)) {
      if (!domMatchedRuleIds || !domMatchedRuleIds.has(rule.id)) {
        continue;
      }
    }

    return {
      label: rule.name,
      tone: rule.tone,
      ruleId: rule.id,
    };
  }
  return null;
}

/**
 * Return enabled DOM rules whose URL & title already match, so we only query
 * the content script when needed.
 */
export function getCandidateDomRules(
  url: string,
  title: string,
  rules: TagRule[]
): Array<{ id: string; domSelector?: string; domTextPattern: string }> {
  const candidates: Array<{ id: string; domSelector?: string; domTextPattern: string }> = [];
  for (const rule of rules) {
    if (!ruleNeedsDomCheck(rule)) continue;
    if (!testPattern(rule.urlPattern, url)) continue;
    if (!testPattern(rule.titlePattern, title)) continue;
    candidates.push({
      id: rule.id,
      domSelector: rule.domSelector,
      domTextPattern: rule.domTextPattern!,
    });
  }
  return candidates;
}

export function getEffectiveTag(tab: {
  manualTag: TagBadge | null;
  autoTag: TagBadge | null;
}): TagBadge | null {
  return tab.manualTag ?? tab.autoTag;
}
