import {
  DEFAULT_SMART_GROUP_RULES,
  DEFAULT_TAG_RULES,
  deriveSmartGroupRulesFromTagRules,
  LEGACY_ONES_ISSUE_URL_PATTERN,
  ONES_ISSUE_TYPE_DOM_SELECTOR,
  ONES_ISSUE_URL_PATTERN,
} from './tagEngine';
import type { AppState, PanelWidget, Settings, SmartGroupRule, TagRule } from './types';
import { normalizePanelOrder, sanitizeWidget } from './widgets';

function migrateTagRules(rules: TagRule[]): { rules: TagRule[]; insertedSubtask: boolean } {
  const migrated = rules.map((rule) => {
    if (
      rule.id === 'rule-ones-bug' ||
      rule.id === 'rule-ones-subtask' ||
      rule.id === 'rule-ones-req'
    ) {
      const nextUrlPattern =
        rule.urlPattern === LEGACY_ONES_ISSUE_URL_PATTERN
          ? ONES_ISSUE_URL_PATTERN
          : rule.urlPattern;
      const nextDomSelector =
        !rule.domSelector || !rule.domSelector.trim()
          ? ONES_ISSUE_TYPE_DOM_SELECTOR
          : rule.domSelector;
      if (nextUrlPattern !== rule.urlPattern || nextDomSelector !== rule.domSelector) {
        return { ...rule, urlPattern: nextUrlPattern, domSelector: nextDomSelector };
      }
    }
    return rule;
  });

  // Insert default subtask rule before rule-ones-req for existing installations
  let insertedSubtask = false;
  if (!migrated.some((r) => r.id === 'rule-ones-subtask')) {
    const defaultSubtask = DEFAULT_TAG_RULES.find((r) => r.id === 'rule-ones-subtask');
    const reqIdx = migrated.findIndex((r) => r.id === 'rule-ones-req');
    if (defaultSubtask && reqIdx !== -1) {
      migrated.splice(reqIdx, 0, {
        ...defaultSubtask,
        enableSmartGroup: true,
        smartGroupName: 'ONES',
      });
      insertedSubtask = true;
    }
  }

  return { rules: migrated, insertedSubtask };
}

function migrateSmartGroupRules(
  savedRules: SmartGroupRule[] | undefined,
  migratedTagRules: TagRule[],
  insertedSubtask: boolean
): SmartGroupRule[] {
  if (Array.isArray(savedRules)) {
    if (insertedSubtask) {
      return savedRules.map((sg) => {
        if (
          (sg.name === 'ONES' || sg.tagRuleIds.includes('rule-ones-bug')) &&
          !sg.tagRuleIds.includes('rule-ones-subtask')
        ) {
          return { ...sg, tagRuleIds: [...sg.tagRuleIds, 'rule-ones-subtask'] };
        }
        return sg;
      });
    }
    return savedRules;
  }
  return deriveSmartGroupRulesFromTagRules(migratedTagRules);
}

export const STORAGE_KEY = 'tabspace_state_v1';

export function createDefaultSettings(): Settings {
  return {
    theme: 'system',
    autoHideSidePanelOnFullscreen: true,
    smartGroupEnabled: false,
    smartGroupThreshold: 2,
    dedupEnabled: true,
    dedupNormalizeUrl: true,
    todoReminderEnabled: true,
    todoReminderLeadMinutes: 15,
    tagRules: DEFAULT_TAG_RULES,
    smartGroupRules: DEFAULT_SMART_GROUP_RULES,
  };
}

export function createInitialState(): AppState {
  return {
    version: 1,
    workspaces: [],
    widgets: [],
    panelOrder: [],
    tabs: {},
    windows: [],
    archives: [],
    settings: createDefaultSettings(),
  };
}

export async function loadAppState(): Promise<AppState> {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const saved = res[STORAGE_KEY] as Partial<AppState> | undefined;
  if (!saved) return createInitialState();

  const defaults = createInitialState();
  const hasSavedTagRules = Array.isArray(saved.settings?.tagRules);
  const { rules: tagRules, insertedSubtask } = hasSavedTagRules
    ? migrateTagRules(saved.settings!.tagRules)
    : { rules: defaults.settings.tagRules, insertedSubtask: false };

  const smartGroupRules = hasSavedTagRules
    ? migrateSmartGroupRules(saved.settings?.smartGroupRules, tagRules, insertedSubtask)
    : Array.isArray(saved.settings?.smartGroupRules)
      ? saved.settings!.smartGroupRules
      : defaults.settings.smartGroupRules;

  const workspaces = Array.isArray(saved.workspaces)
    ? saved.workspaces.map((w) => ({
        ...w,
        windowId: typeof w.windowId === 'number' ? w.windowId : null,
        dividers: Array.isArray(w.dividers) ? w.dividers : [],
        rootOrder: Array.isArray(w.rootOrder) ? w.rootOrder : [],
      }))
    : [];

  const widgets: PanelWidget[] = Array.isArray(saved.widgets)
    ? saved.widgets
        .map((w) => sanitizeWidget(w))
        .filter((w): w is PanelWidget => Boolean(w))
    : [];

  const panelOrder = normalizePanelOrder(saved.panelOrder, workspaces, widgets);

  return {
    version: 1,
    workspaces,
    widgets,
    panelOrder,
    tabs: saved.tabs && typeof saved.tabs === 'object' ? saved.tabs : {},
    windows: [],
    archives: Array.isArray(saved.archives) ? saved.archives : [],
    settings: {
      ...defaults.settings,
      ...(saved.settings ?? {}),
      tagRules,
      smartGroupRules,
    },
  };
}

export async function saveAppState(state: AppState): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}
