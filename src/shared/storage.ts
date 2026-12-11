import {
  ADDITIONAL_TAG_RULES,
  TAG_RULE_CATALOG_VERSION,
  DEFAULT_SMART_GROUP_RULES,
  DEFAULT_TAG_RULES,
  deriveSmartGroupRulesFromTagRules,
  LEGACY_ONES_ISSUE_URL_PATTERN,
  ONES_ISSUE_TYPE_DOM_SELECTOR,
  ONES_ISSUE_URL_PATTERN,
} from './tagEngine';
import type { AppState, PanelWidget, Settings, SmartGroupRule, TagRule } from './types';
import { normalizePanelOrder, sanitizeWidget } from './widgets';
import { sanitizeDomainTagging } from './domainTagging';
import { isValidTagEmojiId, MAX_RECENT_TAG_EMOJIS } from './tagEmojis';

function migrateTagRules(rules: TagRule[], catalogVersion = 0): { rules: TagRule[]; insertedSubtask: boolean } {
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
    return { ...rule };
  });

  // Insert default subtask rule before rule-ones-req for existing installations
  let insertedSubtask = false;
  if (catalogVersion < TAG_RULE_CATALOG_VERSION && !migrated.some((r) => r.id === 'rule-ones-subtask')) {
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

  if (catalogVersion < TAG_RULE_CATALOG_VERSION) {
    for (const rule of migrated) {
      if (['rule-ones-bug', 'rule-ones-subtask', 'rule-ones-req', 'rule-ones-general'].includes(rule.id)) {
        rule.enabled = false;
      }
    }
    const existingIds = new Set(migrated.map((rule) => rule.id));
    const additions = ADDITIONAL_TAG_RULES.filter((rule) => !existingIds.has(rule.id));
    const fallbackIndex = migrated.findIndex((rule) =>
      ['rule-figma', 'rule-gitlab', 'rule-bilibili'].includes(rule.id)
    );
    migrated.splice(fallbackIndex < 0 ? migrated.length : fallbackIndex, 0,
      ...additions.map((rule) => ({ ...rule })));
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
    dedupEnabled: false,
    dedupNormalizeUrl: true,
    todoReminderEnabled: true,
    todoReminderLeadMinutes: 15,
    cleanupStaleDays: 7,
    deepseekApiKey: '',
    aiReadPageHeading: true,
    tagRuleCatalogVersion: TAG_RULE_CATALOG_VERSION,
    tagRules: DEFAULT_TAG_RULES.map((rule) => ({ ...rule })),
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
    domainTagging: sanitizeDomainTagging(undefined),
    recentTagEmojis: [],
  };
}

export function migrateSettings(saved: Partial<Settings>): Settings {
  const defaults = createDefaultSettings();
  const hasSavedTagRules = Array.isArray(saved.tagRules);
  const { rules: tagRules, insertedSubtask } = hasSavedTagRules
    ? migrateTagRules(saved.tagRules!, saved.tagRuleCatalogVersion)
    : { rules: defaults.tagRules, insertedSubtask: false };

  const smartGroupRules = hasSavedTagRules
    ? migrateSmartGroupRules(saved.smartGroupRules, tagRules, insertedSubtask)
    : Array.isArray(saved.smartGroupRules)
      ? saved.smartGroupRules!
      : defaults.smartGroupRules;

  return {
    ...defaults,
    ...saved,
    cleanupStaleDays:
      typeof saved.cleanupStaleDays === 'number' && saved.cleanupStaleDays >= 1
        ? Math.min(90, Math.round(saved.cleanupStaleDays))
        : defaults.cleanupStaleDays,
    deepseekApiKey: typeof saved.deepseekApiKey === 'string' ? saved.deepseekApiKey : '',
    aiReadPageHeading:
      typeof saved.aiReadPageHeading === 'boolean'
        ? saved.aiReadPageHeading
        : defaults.aiReadPageHeading,
    tagRuleCatalogVersion: Math.max(saved.tagRuleCatalogVersion ?? 0, TAG_RULE_CATALOG_VERSION),
    tagRules,
    smartGroupRules,
  };
}

export async function loadAppState(): Promise<AppState> {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  if (res[STORAGE_KEY] === undefined) return createInitialState();
  if (!res[STORAGE_KEY] || typeof res[STORAGE_KEY] !== 'object' || Array.isArray(res[STORAGE_KEY])) {
    throw new Error('无法读取已保存的 TabSpace 数据，原数据未改动。');
  }
  const saved = res[STORAGE_KEY] as Partial<AppState>;

  const workspaces = Array.isArray(saved.workspaces)
    ? saved.workspaces.map((w) => ({
        ...w,
        windowId: typeof w.windowId === 'number' ? w.windowId : null,
        todos: Array.isArray(w.todos) ? w.todos : [],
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
    ungroupedRecoveryTabs: Array.isArray(saved.ungroupedRecoveryTabs) ? saved.ungroupedRecoveryTabs : undefined,
    windows: [],
    archives: Array.isArray(saved.archives) ? saved.archives : [],
    settings: migrateSettings(saved.settings ?? {}),
    domainTagging: sanitizeDomainTagging(saved.domainTagging),
    recentTagEmojis: Array.isArray(saved.recentTagEmojis)
      ? saved.recentTagEmojis.filter(isValidTagEmojiId).slice(0, MAX_RECENT_TAG_EMOJIS)
      : [],
  };
}

let pendingSave: Promise<void> = Promise.resolve();
export function saveAppState(state: AppState): Promise<void> {
  // Capture now, then write in call order. A delayed older browser event must
  // never finish after a newer close/move and put the old layout back on disk.
  const snapshot = JSON.parse(JSON.stringify(state)) as AppState;
  delete snapshot.persistenceError;
  const write = pendingSave.then(() => chrome.storage.local.set({ [STORAGE_KEY]: snapshot }));
  pendingSave = write.catch(() => {});
  return write;
}
