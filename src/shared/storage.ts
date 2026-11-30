import { DEFAULT_TAG_RULES } from './tagEngine';
import type { AppState, Settings } from './types';

export const STORAGE_KEY = 'tabspace_state_v1';

export function createDefaultSettings(): Settings {
  return {
    theme: 'system',
    smartGroupEnabled: true,
    smartGroupThreshold: 2,
    dedupEnabled: true,
    dedupNormalizeUrl: true,
    todoReminderEnabled: true,
    todoReminderLeadMinutes: 15,
    tagRules: DEFAULT_TAG_RULES,
  };
}

export function createInitialState(): AppState {
  return {
    version: 1,
    workspaces: [],
    tabs: {},
    archives: [],
    settings: createDefaultSettings(),
  };
}

export async function loadAppState(): Promise<AppState> {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const saved = res[STORAGE_KEY] as Partial<AppState> | undefined;
  if (!saved) return createInitialState();

  const defaults = createInitialState();
  return {
    version: 1,
    workspaces: Array.isArray(saved.workspaces)
      ? saved.workspaces.map((w) => ({
          ...w,
          dividers: Array.isArray(w.dividers) ? w.dividers : [],
          rootOrder: Array.isArray(w.rootOrder) ? w.rootOrder : [],
        }))
      : [],
    tabs: saved.tabs && typeof saved.tabs === 'object' ? saved.tabs : {},
    archives: Array.isArray(saved.archives) ? saved.archives : [],
    settings: {
      ...defaults.settings,
      ...(saved.settings ?? {}),
      tagRules: Array.isArray(saved.settings?.tagRules)
        ? saved.settings!.tagRules
        : defaults.settings.tagRules,
    },
  };
}

export async function saveAppState(state: AppState): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}
