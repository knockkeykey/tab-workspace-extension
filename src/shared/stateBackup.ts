import type { AppState } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function hasId(value: unknown): value is Record<string, unknown> & { id: string } {
  return isRecord(value) && typeof value.id === 'string' && value.id.length > 0;
}

function optionalArrayOf(value: unknown, check: (entry: unknown) => boolean): boolean {
  return value === undefined || (Array.isArray(value) && value.every(check));
}

function validWorkspaceMetadata(workspace: Record<string, unknown>): boolean {
  return optionalArrayOf(workspace.todos, hasId) &&
    optionalArrayOf(workspace.dividers, hasId) &&
    optionalArrayOf(workspace.rootOrder, isRecord) &&
    optionalArrayOf(workspace.stashedImages, hasId);
}

function validTagRule(rule: unknown): boolean {
  return hasId(rule) && [rule.urlPattern, rule.titlePattern, rule.domSelector, rule.domTextPattern]
    .every(pattern => pattern === undefined || typeof pattern === 'string');
}

export function isStateBackup(value: unknown): value is Partial<AppState> {
  if (!isRecord(value)) return false;
  if (!['workspaces', 'archives', 'widgets', 'panelOrder', 'settings', 'domainTagging', 'recentTagEmojis']
    .some(key => key in value)) return false;
  const { settings } = value;
  if (settings !== undefined && (!isRecord(settings) ||
      !optionalArrayOf(settings.tagRules, validTagRule) ||
      !optionalArrayOf(settings.smartGroupRules, rule => hasId(rule) &&
        Array.isArray(rule.tagRuleIds) && rule.tagRuleIds.every(id => typeof id === 'string') &&
        optionalArrayOf(rule.domainKeywords, keyword => typeof keyword === 'string')))) return false;

  return optionalArrayOf(value.workspaces, workspace => hasId(workspace) &&
    validWorkspaceMetadata(workspace) && optionalArrayOf(workspace.recoveryTabs, tab =>
      isRecord(tab) && Number.isInteger(tab.tabId) && typeof tab.url === 'string')) &&
    optionalArrayOf(value.archives, archive => hasId(archive) && validWorkspaceMetadata(archive) &&
      Array.isArray(archive.tabs) && archive.tabs.every(tab => hasId(tab) && typeof tab.url === 'string')) &&
    optionalArrayOf(value.panelOrder, isRecord) &&
    (value.widgets === undefined || Array.isArray(value.widgets));
}
