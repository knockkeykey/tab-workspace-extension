import {
  chromeColorToWorkspaceColor,
  getColorSpec,
  pickNextWorkspaceColor,
} from '../shared/colors';
import { pinnedLayoutChanged, positionLockedTabIds, tabProtectionError, TAB_PINNED_ERROR } from '../shared/tabProtection';
import { planSmartOrganize } from '../shared/smartOrganize';
import { applyAiSectionsToWorkspace, organizeWorkspaceRoots } from '../shared/workspaceOrganize';
import { planWorkspaceCleanup } from '../shared/workspaceCleanup';
import {
  buildSanitizedAiPayload,
  requestDeepSeekOrganize,
  testDeepSeekConnection,
} from '../shared/deepseekOrganize';
import { restoreWorkspaceTabs } from '../shared/tabRestore';
import { isOwnExtensionPage, remapUngroupedReferences, restoreUngroupedTabs } from '../shared/ungroupedRestore';
import { SnapshotStore, SNAPSHOT_ALARM, SNAPSHOT_STORAGE_KEY, snapshotTabs, type Snapshot } from '../shared/snapshots';
import { collectStashedImages, commitImageBlobs, pruneImageBlobs, updateImageStash } from '../shared/imageStash';
import { ExternalTabReturn, EXTERNAL_RETURN_STORAGE_KEY, type ExternalReturnSnapshot } from '../shared/externalTabReturn';
import { TabCloseFocus, CLOSE_FOCUS_STORAGE_KEY, type CloseFocusSnapshot } from '../shared/tabCloseFocus';
import {
  applyHistoryEntry, clone, createHistoryEntry, HISTORY_LABELS, HISTORY_LIMIT,
  HISTORY_STORAGE_KEY, historyStatus, recordHistory, remapHistoryTab, remapStateTab, sanitizeCloseHistory,
  type HistoryData, type HistoryEntry,
} from '../shared/history';
import { createInitialState, loadAppState, migrateSettings, saveAppState } from '../shared/storage';
import { isStateBackup } from '../shared/stateBackup';
import { getDomainTag, refreshDomainTags, sanitizeDomainTagging, setDomainTag } from '../shared/domainTagging';
import {
  evaluateTagRules,
  getCandidateDomRules,
  getEffectiveTag,
} from '../shared/tagEngine';
import {
  isValidTagEmojiId,
  MAX_RECENT_TAG_EMOJIS,
  normalizeTagEmojiId,
  pushRecentTagEmoji,
} from '../shared/tagEmojis';
import {
  buildWorkspaceRootRows,
  collectSubtreeIds,
  flattenTreeTabIds,
  isDescendant,
  removeTabFromTree,
} from '../shared/tree';
import type {
  AppState,
  ArchivedDividerSnapshot,
  ArchivedRootEntry,
  ArchivedTabSnapshot,
  ArchivedWorkspace,
  BroadcastEvent,
  PanelItemRef,
  PanelWidget,
  QuickLinkItem,
  QuickLinksConfig,
  RuntimeMessage,
  SedentaryConfig,
  SedentaryWidget,
  Settings,
  TabNode,
  TagBadge,
  WidgetType,
  WindowInfo,
  Workspace,
  WorkspaceColorId,
  WorkspaceDivider,
  WorkspaceRootEntry,
} from '../shared/types';
import { getCanonicalUrlKey, getDomainLabel, isTrackableUrl } from '../shared/url';
import {
  createDefaultQuickLinksConfig,
  createDefaultSedentaryConfig,
  createDefaultSedentaryRuntime,
  deriveQuickLinkTitle,
  getLocalDateKey,
  getSedentaryIntervalMs,
  getTodaySedentaryStat,
  getWidgetCatalogEntry,
  isSamePanelItem,
  isSedentarySessionStale,
  normalizePanelOrder,
  normalizeQuickLinkUrl,
  recordSedentaryStandUp,
  sanitizeQuickLinksConfig,
  sanitizeSedentaryConfig,
  sanitizeSedentaryDailyStats,
  sanitizeWidget,
  SEDENTARY_FOLLOWUP_INTERVAL_MS,
  SEDENTARY_MAX_OVERDUE_ALERTS,
} from '../shared/widgets';

const TAB_GROUP_NONE = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
const ALARM_TODO_CHECK = 'tabspace_todo_check';
const ALARM_RECOVER_WORKSPACES = 'tabspace_recover_workspaces';
const ALARM_TODO_PREFIX = 'tabspace_todo_';
const ALARM_SEDENTARY_PREFIX = 'tabspace_sedentary_';
const NOTIF_SEDENTARY_PREFIX = 'sedentary:';
const TAB_SESSION_KEY = 'tabspace_layout_session';
const STARTUP_RECOVERY_KEY = 'tabspace_startup_recovery_v1';
type StartupRecovery = { workspaceIds: string[]; signature: string; failures: number };
let startupRecovery: StartupRecovery | null = null;
const uncertainWorkspaceRecovery = new Set<string>();
const ambiguousWorkspaceGroups = new Set<string>();
const snapshotStore = new SnapshotStore();

async function ensureSnapshotAlarm(): Promise<void> {
  const { intervalMinutes } = await snapshotStore.list();
  const alarm = await chrome.alarms.get(SNAPSHOT_ALARM);
  if (intervalMinutes === 0) {
    if (alarm) await chrome.alarms.clear(SNAPSHOT_ALARM);
  } else if (alarm?.periodInMinutes !== intervalMinutes) {
    await chrome.alarms.create(SNAPSHOT_ALARM, { periodInMinutes: intervalMinutes });
  }
}

function todoAlarmName(todoId: string): string {
  return `${ALARM_TODO_PREFIX}${todoId}`;
}

function sedentaryAlarmName(widgetId: string): string {
  return `${ALARM_SEDENTARY_PREFIX}${widgetId}`;
}

function sedentaryNotificationId(widgetId: string): string {
  return `${NOTIF_SEDENTARY_PREFIX}${widgetId}`;
}

let state: AppState = createInitialState();
let initPromise: Promise<void> | null = null;
let sameBrowserSession = false;
let recoveringWorkspaceTabs = false;
const internalGroupOps = new Set<number>();
let internalGroupCreateDepth = 0;
const internalGroupingTabs = new Map<number, { workspaceId: string | null; token: symbol; active: boolean }>();
const pendingChildParentMap = new Map<number, { workspaceId: string | null; parentTabId: number | null; createdFrom?: TabNode['createdFrom'] }>();
const archivingWorkspaces = new Set<string>();
const explicitlyClosingTabs = new Set<number>();
const dedupClosingTabs = new Set<number>();
const dedupReturnWindows = new Set<number>();
const externalTabReturn = new ExternalTabReturn();
const tabCloseFocus = new TabCloseFocus(chrome.tabs);
let lastCloseFocusSnapshot = '';
let externalReturnSave: Promise<unknown> = Promise.resolve();
let lastExternalReturnSnapshot = '';
const skipDedupTabs = new Set<number>();
const historyRestoredTabs = new Set<number>();
const lastActiveWorkspaceByWindow = new Map<number, string | null>();
const duplicatedInheritedTags = new Map<number, { url: string; tag: TagBadge }>();
const trackedWindowIds = new Set<number>();
const windowOrderMap = new Map<number, number>();
const windowFocusedMap = new Map<number, boolean>();
let nextWindowOrder = 1;
const internalMovingTabs = new Map<number, symbol>();
const internalActiveTabMoves = new Map<number, symbol>();
const internalMovingSourceWindows = new Map<number, Map<symbol, number[]>>();

function beginInternalTabMove(ids: number[], canCloseSourceWindow = false): () => void {
  const token = Symbol('tabMove');
  const sourceWindows = new Set<number>();
  for (const id of ids) {
    internalMovingTabs.set(id, token);
    internalActiveTabMoves.set(id, token);
    if (canCloseSourceWindow && state.tabs[id]) sourceWindows.add(state.tabs[id].windowId);
  }
  for (const windowId of sourceWindows) {
    const operations = internalMovingSourceWindows.get(windowId) ?? new Map<symbol, number[]>();
    operations.set(token, ids.filter(id => state.tabs[id]?.windowId === windowId));
    internalMovingSourceWindows.set(windowId, operations);
  }
  return () => {
    for (const id of ids) if (internalActiveTabMoves.get(id) === token) internalActiveTabMoves.delete(id);
    setTimeout(() => {
      for (const id of ids) if (internalMovingTabs.get(id) === token) internalMovingTabs.delete(id);
      for (const windowId of sourceWindows) {
        const operations = internalMovingSourceWindows.get(windowId);
        operations?.delete(token);
        if (!operations?.size) internalMovingSourceWindows.delete(windowId);
      }
    }, 300);
  };
}
let history: HistoryData = { undo: [], redo: [] };
let historyReplaying = false;
let historyBusy = false;
let messageQueue: Promise<unknown> = Promise.resolve();
const inFlightRestores = new Map<string, Promise<unknown>>();
const CLOSED_LAYOUT_STORAGE_KEY = 'tabspace_closed_layout_v1';
let closedLayouts: { tabId: number; entry: HistoryEntry; sessionId?: string }[] = [];

function updateHistoryStatus(): void {
  state.history = historyStatus(history, historyBusy);
}

async function saveHistory(): Promise<void> {
  if (!chrome.storage.session) return;
  // Keep the newest steps if a large batch reaches Chrome's session quota.
  while (true) {
    try {
      await chrome.storage.session.set({ [HISTORY_STORAGE_KEY]: history, [CLOSED_LAYOUT_STORAGE_KEY]: closedLayouts });
      return;
    } catch (error) {
      if (history.undo.length > 1) history.undo.shift();
      else if (history.redo.length > 1) history.redo.shift();
      else if (closedLayouts.length > 1) closedLayouts.shift();
      else {
        console.warn('TabSpace: unable to persist undo history', error);
        return;
      }
    }
  }
}

async function recentlyClosedTabs(): Promise<chrome.tabs.Tab[]> {
  if (!chrome.sessions) return [];
  const sessions = await chrome.sessions.getRecentlyClosed().catch(() => []);
  // Whole-window sessions fall back to reopening URLs rather than restoring unrelated tabs.
  return sessions.flatMap((session) => session.tab ? [session.tab] : []);
}

async function captureClosedSessions(entry: HistoryEntry, before: chrome.tabs.Tab[]): Promise<void> {
  const previousIds = new Set(before.map((tab) => tab.sessionId));
  const recent = (await recentlyClosedTabs()).filter((tab) => !previousIds.has(tab.sessionId));
  entry.closedSessions = {};
  for (const change of entry.tabs) {
    if (!change.before || change.after) continue;
    const index = recent.findIndex((tab) => tab.url === change.before!.url && tab.sessionId);
    if (index < 0) continue;
    entry.closedSessions[Number(change.id)] = recent.splice(index, 1)[0].sessionId!;
  }
}

function remapTabEverywhere(oldId: number, newId: number, baseline: AppState): void {
  remapStateTab(state, oldId, newId);
  remapStateTab(baseline, oldId, newId);
  for (const entry of [...history.undo, ...history.redo]) remapHistoryTab(entry, oldId, newId);
  for (const layout of closedLayouts) {
    remapHistoryTab(layout.entry, oldId, newId);
    if (layout.tabId === oldId) layout.tabId = newId;
  }
}

async function rememberClosedLayout(before: AppState, tabId: number): Promise<void> {
  const after = clone(before);
  const node = after.tabs[tabId];
  if (!node) return;
  removeTabFromTree(after.tabs, tabId, after.workspaces.find(ws => ws.id === node.workspaceId));
  const entry = createHistoryEntry(before, after, HISTORY_LABELS.CLOSE_TAB!)!;
  const layout = { tabId, entry, sessionId: undefined as string | undefined };
  // Install the snapshot before awaiting Chrome, so an immediate reopen can find it.
  closedLayouts.push(layout);
  closedLayouts = closedLayouts.slice(-HISTORY_LIMIT);
  const recent = await recentlyClosedTabs();
  const claimed = new Set(closedLayouts.map(item => item.sessionId).filter(Boolean));
  // Session records do not retain the live window ID (Chromium reports 0).
  layout.sessionId = recent.find(tab => tab.url === node.url &&
    tab.sessionId && !claimed.has(tab.sessionId))?.sessionId;
  await saveHistory();
}

async function tryRestoreClosedLayout(tab: chrome.tabs.Tab): Promise<boolean> {
  const url = tab.url || tab.pendingUrl;
  if (tab.id === undefined || !url || !closedLayouts.length) return false;
  const sessions = await chrome.sessions?.getRecentlyClosed().catch(() => null);
  // A failed or full session list cannot prove that Chrome restored an old ID.
  if (!sessions || sessions.length >= chrome.sessions.MAX_SESSION_RESULTS) return false;
  const recent = sessions.flatMap(session => session.tab ? [session.tab] : []);
  const layout = [...closedLayouts].reverse().find(item => {
    const saved = item.entry.tabs.find(change => Number(change.id) === item.tabId)?.before;
    // A normal visit to the same URL must never consume a closed tab's layout.
    return !state.tabs[item.tabId] && item.sessionId && !recent.some(ct => ct.sessionId === item.sessionId) &&
      saved?.url === url && saved.windowId === tab.windowId;
  });
  if (!layout) return false;
  const oldId = layout.tabId;
  remapTabEverywhere(oldId, tab.id, clone(state));
  const saved = layout.entry.tabs.find(change => Number(change.id) === tab.id)!.before as TabNode;
  const pendingParents = Object.values(state.tabs).filter(node => node.parentTabId !== null &&
    !state.tabs[node.parentTabId] && closedLayouts.some(item => item.tabId === node.parentTabId))
    .map(node => [node.tabId, node.parentTabId] as const);
  // Discard the loading placeholder, if onCreated ran before the URL was available.
  delete state.tabs[tab.id];
  applyHistoryEntry(state, layout.entry, 'undo');
  for (const [id, parentId] of pendingParents) if (state.tabs[id]) state.tabs[id].parentTabId = parentId;
  const ws = saved.workspaceId ? findWorkspaceById(saved.workspaceId) : undefined;
  const node = tabFromChrome(tab, saved, ws?.id ?? null, saved.parentTabId);
  node.order = saved.order;
  if (node.parentTabId !== null && !state.tabs[node.parentTabId] &&
    !closedLayouts.some(item => item.tabId === node.parentTabId)) node.parentTabId = null;
  state.tabs[tab.id] = node;
  if (ws && node.parentTabId === null && !ws.rootOrder.some(ref => ref.kind === 'tab' && ref.tabId === tab.id)) {
    const previous = layout.entry.workspaces.find(change => change.id === ws.id)?.before?.rootOrder ?? [];
    const slot = previous.findIndex(ref => ref.kind === 'tab' && ref.tabId === tab.id);
    const key = (ref: WorkspaceRootEntry) => ref.kind === 'tab' ? `tab:${ref.tabId}` : `divider:${ref.id}`;
    const following = previous.slice(slot + 1).find(ref => ws.rootOrder.some(current => key(current) === key(ref)));
    const preceding = previous.slice(0, slot).reverse().find(ref => ws.rootOrder.some(current => key(current) === key(ref)));
    const index = following ? ws.rootOrder.findIndex(ref => key(ref) === key(following))
      : preceding ? ws.rootOrder.findIndex(ref => key(ref) === key(preceding)) + 1 : ws.rootOrder.length;
    ws.rootOrder.splice(index, 0, { kind: 'tab', tabId: tab.id });
  }
  closedLayouts = closedLayouts.filter(item => item !== layout);
  markTabSkipDedup(tab.id);
  historyRestoredTabs.add(tab.id);
  const restoredId = tab.id;
  setTimeout(() => historyRestoredTabs.delete(restoredId), 5000);
  if (ws) {
    await syncTabsToChromeGroup(ws, [tab.id]);
    await syncWorkspaceChromeTabOrder(ws);
  } else {
    // Native restore may bring back the group from before the tab was moved.
    await ungroupChromeTab(tab.id);
  }
  await saveHistory();
  persistAndBroadcast(true);
  return true;
}

function remapWindowEverywhere(oldId: number, newId: number, baseline: AppState): void {
  for (const current of [state, baseline]) {
    for (const tab of Object.values(current.tabs)) if (tab.windowId === oldId) tab.windowId = newId;
    for (const ws of current.workspaces) if (ws.windowId === oldId) ws.windowId = newId;
  }
  const entries = [...history.undo, ...history.redo];
  for (const entry of entries) if (entry.retry) entries.push(entry.retry);
  for (const entry of entries) {
    for (const change of [...entry.tabs, ...entry.workspaces]) {
      for (const value of [change.before, change.after]) if (value?.windowId === oldId) value.windowId = newId;
    }
  }
}

async function replayHistory(direction: 'undo' | 'redo'): Promise<unknown> {
  const stack = history[direction];
  const entry = stack.at(-1);
  if (!entry) return { ok: false, error: '没有可撤回或重做的操作' };
  sanitizeCloseHistory(entry);
  const operation = entry.retry ?? entry;
  const preview = clone(state);
  applyHistoryEntry(preview, operation, direction);
  if (pinnedLayoutChanged(state, preview)) return { ok: false, error: TAB_PINNED_ERROR };
  const liveTabs = await chrome.tabs.query({});
  const liveById = new Map(liveTabs.map((tab) => [tab.id, tab]));
  const replayWindows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const focusedWindowId = replayWindows.find(win => win.focused)?.id;
  const activeTabs = liveTabs.filter(tab => tab.active && tab.id !== undefined);
  let restoredSession = false;
  const restoreReplayFocus = async () => {
    if (!restoredSession) return;
    // sessions.restore has no background option. Return each surviving selection
    // immediately, then repeat after moves/grouping and on partial failure.
    for (const tab of activeTabs) {
      const current = await chrome.tabs.get(tab.id!).catch(() => null);
      if (current && current.windowId === tab.windowId && !current.active) {
        await chrome.tabs.update(tab.id!, { active: true }).catch(() => {});
      }
    }
    if (focusedWindowId !== undefined) {
      const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
      if (windows.some(win => win.id === focusedWindowId && !win.focused)) {
        await chrome.windows.update(focusedWindowId, { focused: true }).catch(() => {});
      }
    }
  };
  // A close/navigation event may still be queued when the user presses Undo.
  for (const node of Object.values(state.tabs)) {
    const live = liveById.get(node.tabId);
    if (!live) delete state.tabs[node.tabId];
    else state.tabs[node.tabId] = { ...tabFromChrome(live, node, node.workspaceId), order: node.order };
  }
  const baseline = clone(state);
  const closedBefore = await recentlyClosedTabs();
  const skipped = applyHistoryEntry(state, operation, direction);
  let reopened = 0;
  const affectedWorkspaces = new Set(operation.workspaces.map((change) => change.id));
  const affectedWindows = new Set<number>();
  for (const change of operation.tabs) {
    const before = baseline.tabs[Number(change.id)];
    const after = state.tabs[Number(change.id)];
    if (before && after && before.workspaceId === after.workspaceId && before.windowId === after.windowId && before.order === after.order) continue;
    for (const current of [baseline.tabs[Number(change.id)], state.tabs[Number(change.id)]]) {
      if (current?.workspaceId) affectedWorkspaces.add(current.workspaceId);
    }
  }
  historyReplaying = true;
  try {
    const windowIds = new Set(replayWindows
      .filter(isTrackedNormalWindow).map((win) => win.id));
    const neededWindows = new Set<number>();
    for (const tab of Object.values(state.tabs)) {
      const previous = baseline.tabs[tab.tabId];
      if (!previous || previous.windowId !== tab.windowId) neededWindows.add(tab.windowId);
    }
    for (const change of operation.workspaces) {
      const ws = findWorkspaceById(change.id);
      if (ws?.windowId !== null && ws?.windowId !== undefined) neededWindows.add(ws.windowId);
    }
    const placeholderIds: number[] = [];
    for (const windowId of neededWindows) {
      if (windowIds.has(windowId)) continue;
      const win = await chrome.windows.create({ focused: false });
      if (win.id === undefined) throw new Error('无法恢复原窗口');
      registerTrackedWindow(win.id);
      windowIds.add(win.id);
      remapWindowEverywhere(windowId, win.id, baseline);
      for (const tab of win.tabs ?? []) if (tab.id !== undefined) placeholderIds.push(tab.id);
    }

    for (const saved of [...Object.values(state.tabs)]) {
      if (baseline.tabs[saved.tabId]) continue;
      let restored: chrome.tabs.Tab | undefined;
      const sessionId = entry.closedSessions?.[saved.tabId];
      if (sessionId && chrome.sessions) {
        restoredSession = true;
        const result = await chrome.sessions.restore(sessionId).catch(() => null);
        restored = result?.tab;
        await restoreReplayFocus();
      }
      if (!restored) {
        restored = await chrome.tabs.create({ url: saved.url || 'chrome://newtab/', windowId: saved.windowId, active: false });
        reopened++;
      }
      if (restored.id === undefined) throw new Error('无法重新打开标签页');
      const oldId = saved.tabId;
      const targetWindowId = saved.windowId;
      const targetOrder = saved.order;
      markTabSkipDedup(restored.id);
      historyRestoredTabs.add(restored.id);
      const restoredId = restored.id;
      setTimeout(() => historyRestoredTabs.delete(restoredId), 5000);
      remapTabEverywhere(oldId, restored.id, baseline);
      state.tabs[restored.id] = tabFromChrome(restored, state.tabs[restored.id], saved.workspaceId, saved.parentTabId, saved.openedExternally);
      // Session restoration can reopen in a different window.
      state.tabs[restored.id].windowId = targetWindowId;
      state.tabs[restored.id].order = targetOrder;
      liveById.set(restored.id, restored);
    }

    for (const node of Object.values(state.tabs)) {
      const live = liveById.get(node.tabId);
      if (!live) continue;
      if (live.windowId !== node.windowId) {
        await chrome.tabs.move(node.tabId, { windowId: node.windowId, index: -1 });
        affectedWindows.add(node.windowId);
      }
    }

    const removedIds = Object.keys(baseline.tabs).map(Number).filter((id) => !state.tabs[id] && liveById.has(id));
    if (removedIds.length) await chrome.tabs.remove(removedIds);

    for (const node of Object.values(state.tabs)) {
      const previous = baseline.tabs[node.tabId];
      if (node && (!previous || node.workspaceId !== previous.workspaceId || node.windowId !== previous.windowId)) {
        affectedWindows.add(node.windowId);
        if (!node.workspaceId) await chrome.tabs.ungroup(node.tabId);
      }
      if (node && previous?.order !== node.order) affectedWindows.add(node.windowId);
    }
    // Reorder before grouping: moving individual tabs afterwards can split a Chrome group.
    for (const windowId of affectedWindows) {
      const ordered = Object.values(state.tabs).filter((tab) => tab.windowId === windowId).sort((a, b) => a.order - b.order);
      for (const node of ordered) await chrome.tabs.move(node.tabId, { index: Math.max(0, Math.floor(node.order)) });
    }
    for (const ws of state.workspaces) {
      if (!affectedWorkspaces.has(ws.id)) continue;
      const ids = getWorkspaceTabs(ws.id).map((tab) => tab.tabId);
      if (!ids.length) {
        ws.chromeGroupId = null;
        continue;
      }
      const old = baseline.workspaces.find((item) => item.id === ws.id);
      if (old?.windowId !== ws.windowId) ws.chromeGroupId = null;
      if (ids.length && !(await syncTabsToChromeGroup(ws, ids))) throw new Error('无法恢复标签页分组，请重试');
      if (ws.windowId !== null && affectedWindows.has(ws.windowId)) await syncWorkspaceChromeTabOrder(ws);
      if (ws.chromeGroupId !== null) {
        internalGroupOps.add(ws.chromeGroupId);
        const groupId = ws.chromeGroupId;
        try {
          await chrome.tabGroups.update(groupId, { title: ws.name, color: getColorSpec(ws.color).chromeColor });
        } finally {
          setTimeout(() => internalGroupOps.delete(groupId), 400);
        }
      }
    }
    for (const id of placeholderIds) {
      const live = await chrome.tabs.get(id).catch(() => null);
      const hasRestoredTabs = Object.values(state.tabs).some((tab) => tab.windowId === live?.windowId);
      if (live && hasRestoredTabs) await chrome.tabs.remove(id);
    }
    await restoreReplayFocus();
    // Refresh volatile page information without replacing restored tree metadata.
    for (const live of await chrome.tabs.query({})) {
      if (live.id === undefined || !state.tabs[live.id]) continue;
      const node = state.tabs[live.id];
      state.tabs[live.id] = { ...tabFromChrome(live, node, node.workspaceId), order: node.order };
    }
    const remainingWindows = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter(isTrackedNormalWindow);
    const remainingIds = new Set(remainingWindows.map((win) => win.id));
    for (const id of trackedWindowIds) if (!remainingIds.has(id)) trackedWindowIds.delete(id);
    for (const win of remainingWindows) registerTrackedWindow(win.id, Boolean(win.focused));
    const effective = direction === 'undo'
      ? createHistoryEntry(state, baseline, entry.label)
      : createHistoryEntry(baseline, state, entry.label);
    if (effective) {
      await captureClosedSessions(effective, closedBefore);
      // Undoing a creation closes tabs on the "after" side of a forward entry.
      if (direction === 'undo') {
        const closed = createHistoryEntry(baseline, state, entry.label)!;
        await captureClosedSessions(closed, closedBefore);
        effective.closedSessions = closed.closedSessions;
      }
    }
    stack.pop();
    const opposite = entry.retry ? entry : effective;
    if (opposite) {
      delete opposite.retry;
      history[direction === 'undo' ? 'redo' : 'undo'].push(opposite);
    }
    return { ok: true, label: entry.label, reopened, skipped, changed: Boolean(opposite) };
  } catch (error) {
    await restoreReplayFocus().catch(() => {});
    // Browser operations can partially succeed. Reconcile real tabs before allowing a retry.
    const desired = clone(state);
    await syncWithBrowser().catch(() => {});
    const remaining = direction === 'undo'
      ? createHistoryEntry(desired, state, entry.label)
      : createHistoryEntry(state, desired, entry.label);
    if (remaining) {
      remaining.closedSessions = entry.closedSessions;
      entry.retry = remaining;
    }
    return { ok: false, error: `恢复未完成：${error instanceof Error ? error.message : String(error)}。请检查标签后重试` };
  } finally {
    historyReplaying = false;
    rearmAllSedentaryAlarms();
    await saveHistory();
  }
}

function isTrackedNormalWindow(
  win: chrome.windows.Window | undefined
): win is chrome.windows.Window & { id: number } {
  return Boolean(win && win.id !== undefined && win.type === 'normal' && !win.incognito);
}

function registerTrackedWindow(windowId: number, focused = false): void {
  trackedWindowIds.add(windowId);
  if (!windowOrderMap.has(windowId)) {
    windowOrderMap.set(windowId, nextWindowOrder++);
  }
  if (focused) {
    for (const id of trackedWindowIds) {
      windowFocusedMap.set(id, id === windowId);
    }
  } else if (!windowFocusedMap.has(windowId)) {
    windowFocusedMap.set(windowId, false);
  }
}

function rebuildStateWindows(): void {
  const stats = new Map<number, { count: number; activeTitle?: string }>();
  for (const node of Object.values(state.tabs)) {
    if (!trackedWindowIds.has(node.windowId)) continue;
    const entry = stats.get(node.windowId) ?? { count: 0 };
    entry.count += 1;
    if (node.active) {
      entry.activeTitle = node.title || node.url;
    }
    stats.set(node.windowId, entry);
  }

  const list: WindowInfo[] = [];
  for (const windowId of trackedWindowIds) {
    const stat = stats.get(windowId);
    list.push({
      windowId,
      focused: windowFocusedMap.get(windowId) ?? false,
      order: windowOrderMap.get(windowId) ?? 0,
      activeTabTitle: stat?.activeTitle,
      tabCount: stat?.count ?? 0,
    });
  }
  list.sort((a, b) => a.order - b.order);
  state.windows = list;
}

async function ensureWindowTracked(windowId: number | undefined): Promise<boolean> {
  if (windowId === undefined || windowId < 0) return false;
  if (trackedWindowIds.has(windowId)) return true;
  try {
    const win = await chrome.windows.get(windowId);
    if (isTrackedNormalWindow(win)) {
      registerTrackedWindow(win.id, Boolean(win.focused));
      return true;
    }
  } catch {
    // Window may already be closed
  }
  return false;
}

async function getDefaultTargetWindowId(preferredWindowId?: number): Promise<number | undefined> {
  if (preferredWindowId !== undefined && (await ensureWindowTracked(preferredWindowId))) {
    return preferredWindowId;
  }
  for (const [id, focused] of windowFocusedMap) {
    if (focused && trackedWindowIds.has(id)) return id;
  }
  const ordered = Array.from(trackedWindowIds).sort(
    (a, b) => (windowOrderMap.get(a) ?? 0) - (windowOrderMap.get(b) ?? 0)
  );
  if (ordered.length > 0) return ordered[0];

  const allWins = await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => [] as chrome.windows.Window[]);
  const normalWins = allWins.filter(isTrackedNormalWindow);
  for (const w of normalWins) registerTrackedWindow(w.id, Boolean(w.focused));
  const focused = normalWins.find((w) => w.focused);
  return focused?.id ?? normalWins[0]?.id;
}

async function moveTabsToWindow(tabIds: number[], targetWindowId: number): Promise<boolean> {
  const originals = tabIds.map(id => state.tabs[id]).filter((node): node is TabNode =>
    Boolean(node && node.windowId !== targetWindowId));
  if (!originals.length) return true;

  const ids = originals.map(tab => tab.tabId);
  const finishMove = beginInternalTabMove(ids, true);
  try {
    await chrome.tabs.move(ids, { windowId: targetWindowId, index: -1 }).catch(() => {});
    const live = new Map((await chrome.tabs.query({})).map(tab => [tab.id, tab]));
    if (ids.every(id => live.get(id)?.windowId === targetWindowId && state.tabs[id])) {
      for (const id of ids) {
        state.tabs[id].windowId = targetWindowId;
        state.tabs[id].active = Boolean(live.get(id)?.active);
      }
      return true;
    }

    // Roll back any tabs Chrome moved before refusing another tab in the batch.
    const displaced = originals.filter(tab => live.get(tab.tabId)?.windowId === targetWindowId);
    for (const tab of displaced) {
      await chrome.tabs.move(tab.tabId, { windowId: tab.windowId, index: -1 }).catch(() => {});
    }
    for (const id of new Set(displaced.map(tab => tab.workspaceId))) {
      const ws = findWorkspaceById(id);
      if (!ws) continue;
      const returned = displaced.filter(tab => tab.workspaceId === id).map(tab => tab.tabId);
      await syncTabsToChromeGroup(ws, returned);
    }
    // If a source window disappeared during rollback, show the actual surviving
    // tabs in their browser windows instead of leaving stale window ownership.
    await syncWithBrowser(true);
    return false;
  } finally {
    finishMove();
  }
}

async function closeBrowserTabs(ids: number[]): Promise<number[]> {
  if (!ids.length) return ids;
  for (const id of ids) explicitlyClosingTabs.add(id);
  try {
    await chrome.tabs.remove(ids);
    return ids;
  } catch {
    // A batch can close its first tabs before Chrome rejects the remainder.
    const liveIds = new Set((await chrome.tabs.query({})).map(tab => tab.id));
    return ids.filter(id => !liveIds.has(id));
  } finally {
    for (const id of ids) explicitlyClosingTabs.delete(id);
  }
}

function buildArchiveFromWorkspace(ws: Workspace, rawWsTabs: TabNode[]): ArchivedWorkspace {
  const sortedTabs = [...new Map([...(ws.recoveryTabs ?? []), ...rawWsTabs]
    .map(tab => [tab.tabId, tab])).values()].sort((a, b) => a.order - b.order);
  const rows = buildWorkspaceRootRows(sortedTabs, ws.dividers, ws.rootOrder);
  const orderedTabIds = flattenTreeTabIds(
    rows
      .filter((r): r is Extract<typeof rows[number], { kind: 'tab' }> => r.kind === 'tab')
      .map((r) => r.item)
  );
  const tabById = new Map(sortedTabs.map((t) => [t.tabId, t]));
  const wsTabs: TabNode[] = orderedTabIds
    .map((id) => tabById.get(id))
    .filter((t): t is TabNode => Boolean(t));
  for (const t of sortedTabs) {
    if (!orderedTabIds.includes(t.tabId)) wsTabs.push(t);
  }

  const idMap = new Map<number, string>();
  for (const t of wsTabs) idMap.set(t.tabId, uid('snap'));

  const snapshots: ArchivedTabSnapshot[] = wsTabs.map((t) => ({
    id: idMap.get(t.tabId)!,
    parentId: t.parentTabId !== null ? idMap.get(t.parentTabId) ?? null : null,
    url: t.url,
    title: t.title,
    favIconUrl: t.favIconUrl,
    tag: getEffectiveTag(t),
    ...(t.tagEmoji ? { tagEmoji: t.tagEmoji } : {}),
    ...(t.positionPinned ? { positionPinned: true } : {}),
    collapsed: t.collapsed,
  }));

  const archivedDividers: ArchivedDividerSnapshot[] = ws.dividers.map((d) => ({
    id: d.id,
    ...(d.label ? { label: d.label } : {}),
  }));

  const archivedRootOrder: ArchivedRootEntry[] = [];
  for (const r of rows) {
    if (r.kind === 'tab') {
      const snapId = idMap.get(r.item.node.tabId);
      if (snapId) archivedRootOrder.push({ kind: 'tab', id: snapId });
    } else {
      archivedRootOrder.push({ kind: 'divider', id: r.divider.id });
    }
  }

  return {
    id: uid('arc'),
    name: ws.name,
    color: ws.color,
    archivedAt: Date.now(),
    createdAt: ws.createdAt,
    tabs: snapshots,
    todos: ws.todos.map((td) => ({ ...td })),
    stashedImages: ws.stashedImages?.map(image => ({ ...image })),
    ...(archivedDividers.length > 0
      ? { dividers: archivedDividers, rootOrder: archivedRootOrder }
      : {}),
  };
}
// Creation events may arrive before tabs.create/duplicate resolves. Hold new
// IDs until the caller assigns the ID returned by Chrome; never apply one
// global "next tab belongs to workspace X" context to unrelated browser tabs.
let tabCreationDepth = 0;
const deferredCreatedTabs = new Set<number>();
const deferredNavigationSources = new Map<number, number>();

async function flushDeferredCreatedTabs(): Promise<void> {
  if (tabCreationDepth) return;
  const ids = [...deferredCreatedTabs];
  deferredCreatedTabs.clear();
  for (const id of ids) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab || tab.id !== id) { deferredNavigationSources.delete(id); continue; }
    await onTabCreated(tab);
    const source = deferredNavigationSources.get(id);
    deferredNavigationSources.delete(id);
    if (source !== undefined && !pendingChildParentMap.has(id) && !skipDedupTabs.has(id) &&
      !historyRestoredTabs.has(id) && !state.tabs[id]?.createdFrom) await registerNewTab(tab, source);
  }
}

function applyDuplicatedTagInheritance(
  tabId: number,
  node: TabNode,
  sourceUrl: string,
  manualTag: TagBadge | null,
  autoTag: TagBadge | null,
  tagEmoji: string | null = null
): void {
  if (!node.url && sourceUrl) {
    node.url = sourceUrl;
  }
  if (tagEmoji) {
    node.tagEmoji = normalizeTagEmojiId(tagEmoji);
  }
  if (manualTag) {
    node.manualTag = { ...manualTag };
    duplicatedInheritedTags.delete(tabId);
  } else if (autoTag && (!node.url || node.url === sourceUrl)) {
    node.autoTag = { ...autoTag };
    if (sourceUrl) {
      duplicatedInheritedTags.set(tabId, { url: sourceUrl, tag: { ...autoTag } });
    }
  }
}

function markTabSkipDedup(tabId: number): void {
  skipDedupTabs.add(tabId);
  setTimeout(() => skipDedupTabs.delete(tabId), 5000);
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function broadcast(event: BroadcastEvent): void {
  chrome.runtime.sendMessage(event).catch(() => {
    // Side panel / archive / options may not be open
  });
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
async function persistState(): Promise<void> {
  try {
    await saveAppState(state);
    if (state.persistenceError) {
      delete state.persistenceError;
      broadcast({ type: 'STATE_UPDATED', state });
    }
  } catch (error) {
    state.persistenceError = '本地保存失败，最近的修改尚未保存。请重试保存或导出备份。';
    broadcast({ type: 'STATE_UPDATED', state });
    console.error('TabSpace: state save failed', error);
    throw new Error(state.persistenceError);
  }
}
function persistAndBroadcast(immediate = false): void {
  refreshDomainTags(state);
  updateHistoryStatus();
  state.recentReturnTabs = externalTabReturn.recentTargets(state.tabs);
  const returnSnapshot = externalTabReturn.snapshot();
  const serializedReturn = JSON.stringify(returnSnapshot);
  const closeFocusSnapshot = tabCloseFocus.snapshot();
  const serializedFocus = JSON.stringify(closeFocusSnapshot) ?? '';
  if (chrome.storage.session && (serializedReturn !== lastExternalReturnSnapshot || serializedFocus !== lastCloseFocusSnapshot)) {
    lastExternalReturnSnapshot = serializedReturn;
    lastCloseFocusSnapshot = serializedFocus;
    externalReturnSave = externalReturnSave.then(() =>
      chrome.storage.session.set({ [EXTERNAL_RETURN_STORAGE_KEY]: returnSnapshot,
        ...(closeFocusSnapshot ? { [CLOSE_FOCUS_STORAGE_KEY]: closeFocusSnapshot } : {}),
      })
    ).catch(() => { lastExternalReturnSnapshot = ''; lastCloseFocusSnapshot = ''; });
  }
  state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
  rebuildStateWindows();
  broadcast({ type: 'STATE_UPDATED', state });
  if (immediate) {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    void persistState().catch(() => {});
    return;
  }
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistState().catch(() => {});
  }, 150);
}

function findWidgetById(id: string | null): PanelWidget | undefined {
  if (!id) return undefined;
  return state.widgets.find((w) => w.id === id);
}

function createWidgetObject(
  widgetType: WidgetType,
  name?: string,
  color?: WorkspaceColorId
): PanelWidget {
  const now = Date.now();
  const entry = getWidgetCatalogEntry(widgetType);
  const existingCount = state.widgets.filter((w) => w.type === widgetType).length;
  const defaultName = existingCount === 0 ? entry.defaultName : `${entry.defaultName} ${existingCount + 1}`;
  if (widgetType === 'quickLinks') {
    return {
      id: uid('wgt'),
      type: 'quickLinks',
      name: name?.trim() || defaultName,
      color: color ?? entry.defaultColor,
      config: createDefaultQuickLinksConfig(),
      links: [],
      createdAt: now,
      updatedAt: now,
    };
  }
  const config = createDefaultSedentaryConfig();
  return {
    id: uid('wgt'),
    type: 'sedentary',
    name: name?.trim() || defaultName,
    color: color ?? entry.defaultColor,
    config,
    runtime: createDefaultSedentaryRuntime(),
    createdAt: now,
    updatedAt: now,
  };
}

function syncWorkspaceArrayOrderFromPanelOrder(): void {
  const wsById = new Map(state.workspaces.map((w) => [w.id, w]));
  const ordered: Workspace[] = [];
  for (const ref of state.panelOrder) {
    if (ref.kind === 'workspace') {
      const ws = wsById.get(ref.id);
      if (ws) {
        ordered.push(ws);
        wsById.delete(ref.id);
      }
    }
  }
  for (const ws of wsById.values()) ordered.push(ws);
  state.workspaces = ordered;
}

function scheduleSedentaryAlarm(widget: SedentaryWidget): void {
  const name = sedentaryAlarmName(widget.id);
  const targetAt =
    widget.runtime.status === 'running'
      ? widget.runtime.dueAt
      : widget.runtime.status === 'overdue'
        ? widget.runtime.nextReminderAt
        : null;
  if (targetAt) {
    chrome.alarms.create(name, { when: Math.max(Date.now() + 200, targetAt) }).catch(() => {});
  } else {
    chrome.alarms.clear(name).catch(() => {});
  }
}

function rearmAllSedentaryAlarms(): void {
  for (const widget of state.widgets) {
    if (widget.type === 'sedentary') {
      scheduleSedentaryAlarm(widget);
    }
  }
}

function applySedentaryAction(
  widget: SedentaryWidget,
  action: 'start' | 'standUp' | 'stop',
  now = Date.now()
): { counted: boolean } {
  const intervalMs = getSedentaryIntervalMs(widget.config);
  const today = getLocalDateKey(now);
  let counted = false;

  widget.runtime.dailyStats = sanitizeSedentaryDailyStats(widget.runtime.dailyStats, now);

  if (action === 'start') {
    const dueAt = now + intervalMs;
    widget.runtime = {
      ...widget.runtime,
      status: 'running',
      startedAt: now,
      dueAt,
      startedDate: today,
      overdueAlertCount: 0,
      nextReminderAt: dueAt,
    };
  } else if (action === 'standUp') {
    const stale = isSedentarySessionStale(widget.runtime, now);
    if (!stale && widget.runtime.startedAt) {
      const satMs = Math.max(0, now - widget.runtime.startedAt);
      const recorded = recordSedentaryStandUp(widget.runtime.dailyStats, satMs, now);
      widget.runtime.dailyStats = recorded.dailyStats;
      counted = recorded.counted;
    }
    const dueAt = now + intervalMs;
    widget.runtime = {
      ...widget.runtime,
      status: 'running',
      startedAt: now,
      dueAt,
      startedDate: today,
      overdueAlertCount: 0,
      nextReminderAt: dueAt,
    };
    chrome.notifications.clear(sedentaryNotificationId(widget.id));
  } else if (action === 'stop') {
    widget.runtime = {
      ...widget.runtime,
      status: 'idle',
      startedAt: null,
      dueAt: null,
      startedDate: null,
      overdueAlertCount: 0,
      nextReminderAt: null,
    };
    chrome.notifications.clear(sedentaryNotificationId(widget.id));
  }

  widget.updatedAt = now;
  scheduleSedentaryAlarm(widget);
  return { counted };
}

function findWorkspaceByChromeGroup(groupId: number): Workspace | undefined {
  if (groupId === TAB_GROUP_NONE) return undefined;
  return state.workspaces.find((w) => w.chromeGroupId === groupId);
}

function findWorkspaceById(id: string | null): Workspace | undefined {
  if (!id) return undefined;
  return state.workspaces.find((w) => w.id === id);
}

function createWorkspaceObject(
  name: string,
  color?: WorkspaceColorId,
  chromeGroupId: number | null = null,
  windowId: number | null = null
): Workspace {
  const now = Date.now();
  const chosenColor = color ?? pickNextWorkspaceColor(state.workspaces.map((w) => w.color));
  return {
    id: uid('ws'),
    name: name.trim() || '未命名工作区',
    color: chosenColor,
    windowId,
    chromeGroupId,
    collapsed: false,
    activeTab: 'tree',
    todos: [],
    dividers: [],
    rootOrder: [],
    createdAt: now,
    updatedAt: now,
  };
}

function getWorkspaceTabs(workspaceId: string): TabNode[] {
  return Object.values(state.tabs).filter((t) => t.workspaceId === workspaceId);
}

function getNormalizedRootOrder(ws: Workspace): WorkspaceRootEntry[] {
  const rows = buildWorkspaceRootRows(getWorkspaceTabs(ws.id), ws.dividers, ws.rootOrder);
  return rows.map((r) =>
    r.kind === 'tab' ? { kind: 'tab', tabId: r.item.node.tabId } : { kind: 'divider', id: r.divider.id }
  );
}

function findRootAncestorId(tabId: number): number {
  let curr = state.tabs[tabId];
  const seen = new Set<number>();
  while (curr && curr.parentTabId !== null) {
    if (seen.has(curr.parentTabId)) break;
    seen.add(curr.parentTabId);
    const parent = state.tabs[curr.parentTabId];
    if (!parent || parent.workspaceId !== curr.workspaceId) break;
    curr = parent;
  }
  return curr ? curr.tabId : tabId;
}

function removeTabFromRootOrder(ws: Workspace | undefined, tabId: number): void {
  if (!ws || !ws.rootOrder.length) return;
  ws.rootOrder = ws.rootOrder.filter((e) => !(e.kind === 'tab' && e.tabId === tabId));
}

function appendTabToRootOrder(ws: Workspace | undefined, tabId: number): void {
  if (!ws) return;
  if (!ws.rootOrder.some((e) => e.kind === 'tab' && e.tabId === tabId)) {
    // Preserve visible legacy/unindexed rows before appending the new root.
    ws.rootOrder = getNormalizedRootOrder(ws).filter(
      (e) => !(e.kind === 'tab' && e.tabId === tabId)
    );
    ws.rootOrder.push({ kind: 'tab', tabId });
  }
}

function insertTabInRootOrder(
  ws: Workspace,
  tabId: number,
  referenceTabId: number,
  position: 'before' | 'after'
): void {
  const order = getNormalizedRootOrder(ws).filter(
    (e) => !(e.kind === 'tab' && e.tabId === tabId)
  );
  const targetIdx = order.findIndex((e) => e.kind === 'tab' && e.tabId === referenceTabId);
  const insertIdx =
    targetIdx === -1 ? order.length : position === 'before' ? targetIdx : targetIdx + 1;
  order.splice(insertIdx, 0, { kind: 'tab', tabId });
  ws.rootOrder = order;
}

function positionSiblingOrder(
  workspaceId: string | null,
  parentTabId: number | null,
  tabId: number,
  referenceTabId: number,
  position: 'before' | 'after'
): void {
  const moved = state.tabs[tabId];
  if (!moved) return;

  const siblings = Object.values(state.tabs)
    .filter(
      (t) =>
        t.workspaceId === workspaceId &&
        t.parentTabId === parentTabId &&
        t.tabId !== tabId
    )
    .sort((a, b) => a.order - b.order || a.tabId - b.tabId);

  const refIdx = siblings.findIndex((t) => t.tabId === referenceTabId);
  const insertIdx =
    refIdx === -1 ? siblings.length : position === 'before' ? refIdx : refIdx + 1;
  siblings.splice(insertIdx, 0, moved);

  const baseOrder = siblings.reduce((min, t) => Math.min(min, t.order), siblings[0].order);
  siblings.forEach((t, idx) => {
    t.order = baseOrder + idx * 0.001;
  });
}

async function syncWorkspaceChromeTabOrder(ws: Workspace): Promise<void> {
  const rows = buildWorkspaceRootRows(getWorkspaceTabs(ws.id), ws.dividers, ws.rootOrder);
  const rootTrees = rows
    .filter((r): r is { kind: 'tab'; item: ReturnType<typeof buildWorkspaceRootRows>[number] & { kind: 'tab' } extends { item: infer T } ? T : never } => r.kind === 'tab')
    .map((r) => r.item);
  const orderedTabIds = flattenTreeTabIds(rootTrees);
  if (orderedTabIds.length <= 1) return;

  const byWindow = new Map<number, number[]>();
  for (const id of orderedTabIds) {
    const node = state.tabs[id];
    if (!node) continue;
    const arr = byWindow.get(node.windowId) ?? [];
    arr.push(id);
    byWindow.set(node.windowId, arr);
  }

  const finishMove = beginInternalTabMove(orderedTabIds);
  try {
    for (const [windowId, winTabIds] of byWindow) {
      if (winTabIds.length <= 1) continue;
      const liveTabs = await chrome.tabs.query({ windowId }).catch(() => [] as chrome.tabs.Tab[]);
      const liveIndex = new Map<number, number>();
      for (const t of liveTabs) {
        if (t.id !== undefined) liveIndex.set(t.id, t.index);
      }
      const validIds = winTabIds.filter((id) => liveIndex.has(id));
      if (validIds.length <= 1) continue;

      const startIndex = Math.min(...validIds.map((id) => liveIndex.get(id)!));
      try {
        await chrome.tabs.move(validIds, { index: startIndex });
      } catch {
        // Fallback: move tabs one by one
        for (let i = 0; i < validIds.length; i++) {
          await chrome.tabs.move(validIds[i], { index: startIndex + i }).catch(() => {});
        }
      }

      if (ws.chromeGroupId !== null) {
        await syncTabsToChromeGroup(ws, validIds);
      }

      const refreshed = await chrome.tabs.query({ windowId }).catch(() => [] as chrome.tabs.Tab[]);
      for (const t of refreshed) {
        if (t.id !== undefined && state.tabs[t.id]) {
          state.tabs[t.id].order = t.index;
        }
      }
    }
  } finally {
    finishMove();
  }
}

function tabFromChrome(
  tab: chrome.tabs.Tab,
  prev?: TabNode,
  workspaceIdOverride?: string | null,
  parentTabIdOverride?: number | null,
  openedExternallyOverride?: boolean
): TabNode {
  const url = tab.url || tab.pendingUrl || prev?.url || '';
  // Restored discarded tabs often expose only a hostname until activated.
  // Keep the last known page title while the URL is unchanged.
  const title = (tab.discarded && prev?.url === url ? prev.title : undefined) ||
    tab.title || prev?.title || url || '新标签页';
  const wsFromGroup =
    tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE
      ? findWorkspaceByChromeGroup(tab.groupId)?.id ?? null
      : null;

  const workspaceId =
    workspaceIdOverride !== undefined ? workspaceIdOverride : wsFromGroup ?? prev?.workspaceId ?? null;

  const autoTag = isTrackableUrl(url)
    ? evaluateTagRules(url, title, state.settings.tagRules)
    : null;

  const preservePrevDomTag =
    Boolean(prev?.autoTag) &&
    prev!.url === url &&
    (prev!.autoTag!.ruleId
      ? getCandidateDomRules(url, title, state.settings.tagRules).some(
          (r) => r.id === prev!.autoTag!.ruleId
        )
      : !autoTag);

  return {
    tabId: tab.id!,
    windowId: tab.windowId,
    workspaceId,
    workspaceRecoveryUnmatched: prev?.workspaceId === workspaceId ? prev?.workspaceRecoveryUnmatched : undefined,
    pendingChromeGrouping: prev?.workspaceId === workspaceId ? prev?.pendingChromeGrouping : undefined,
    parentTabId: parentTabIdOverride !== undefined ? parentTabIdOverride : prev?.parentTabId ?? null,
    createdFrom: prev?.createdFrom,
    // Browser snapshots refresh tab metadata, not the saved tree position.
    // Explicit moves update order separately; recovery may remap tab/window IDs.
    order: prev && Number.isFinite(prev.order) && prev.order >= 0 ? prev.order : tab.index,
    url,
    title,
    favIconUrl: tab.favIconUrl || prev?.favIconUrl,
    discarded: Boolean(tab.discarded),
    active: Boolean(tab.active),
    audible: Boolean(tab.audible),
    muted: Boolean(tab.mutedInfo?.muted),
    mutedByExtension: Boolean(tab.mutedInfo?.muted && tab.mutedInfo.extensionId === chrome.runtime.id),
    status: tab.status === 'loading' ? 'loading' : 'complete',
    collapsed: prev?.collapsed ?? false,
    positionPinned: prev?.positionPinned === true,
    autoTag: preservePrevDomTag ? prev!.autoTag : autoTag,
    manualTag: prev?.manualTag ?? null,
    domainTag: getDomainTag(state, url),
    tagEmoji: prev?.tagEmoji ?? null,
    openedExternally:
      openedExternallyOverride !== undefined
        ? openedExternallyOverride
        : prev?.openedExternally ?? false,
    lastAccessed:
      typeof tab.lastAccessed === 'number' && tab.lastAccessed > 0
        ? tab.lastAccessed
        : prev?.lastAccessed,
  };
}

function updateNativeTabPlacement(next: TabNode): void {
  const previous = state.tabs[next.tabId];
  if (previous && (previous.workspaceId !== next.workspaceId ||
    (previous.workspaceId === null && previous.windowId !== next.windowId))) {
    const ws = findWorkspaceById(previous.workspaceId);
    removeTabFromTree(state.tabs, next.tabId, ws);
    for (const pending of ws?.recoveryTabs ?? []) {
      if (pending.parentTabId === next.tabId) pending.parentTabId = previous.parentTabId;
    }
  }
  state.tabs[next.tabId] = next;
}

function markInternalGroupingTabs(tabIds: number[], workspaceId: string | null): symbol {
  const token = Symbol('groupOp');
  for (const tid of tabIds) {
    internalGroupingTabs.set(tid, { workspaceId, token, active: true });
  }
  return token;
}

function clearInternalGroupingTabs(tabIds: number[], token: symbol, delayMs = 400): void {
  for (const tid of tabIds) {
    const grouping = internalGroupingTabs.get(tid);
    if (grouping?.token === token) grouping.active = false;
  }
  const cleanup = () => {
    for (const tid of tabIds) {
      if (internalGroupingTabs.get(tid)?.token === token) {
        internalGroupingTabs.delete(tid);
      }
    }
  };
  if (delayMs <= 0) {
    cleanup();
  } else {
    setTimeout(cleanup, delayMs);
  }
}

async function syncTabsToChromeGroup(workspace: Workspace, tabIds: number[]): Promise<boolean> {
  const ownedIds = () => [...new Set(tabIds)].filter(id => state.tabs[id]?.workspaceId === workspace.id &&
    (workspace.windowId === null || state.tabs[id]?.windowId === workspace.windowId));
  let validTabIds = ownedIds();
  if (validTabIds.length === 0) return false;
  let groupedSuccessfully = false;

  try {
    let targetGroupId = workspace.chromeGroupId;
    if (targetGroupId !== null) {
      try {
        const group = await chrome.tabGroups.get(targetGroupId);
        if (group && (group.windowId !== state.tabs[validTabIds[0]]?.windowId ||
          state.workspaces.some(ws => ws.id !== workspace.id && ws.chromeGroupId === targetGroupId))) {
          targetGroupId = null;
          workspace.chromeGroupId = null;
        }
      } catch {
        targetGroupId = null;
        workspace.chromeGroupId = null;
      }
    }

    // The await above can deliver an external move. Resolve current ownership
    // again before issuing a browser operation with captured IDs.
    validTabIds = ownedIds();
    if (!validTabIds.length) return false;

    if (targetGroupId !== null) {
      const token = markInternalGroupingTabs(validTabIds, workspace.id);
      internalGroupOps.add(targetGroupId);
      try {
        await chrome.tabs.group({ groupId: targetGroupId, tabIds: validTabIds });
        groupedSuccessfully = true;
      } finally {
        setTimeout(() => internalGroupOps.delete(targetGroupId!), 400);
        clearInternalGroupingTabs(validTabIds, token, 400);
      }
    } else {
      // Group tabs in the window of the first tab
      const firstTab = state.tabs[validTabIds[0]];
      const sameWindowTabs = validTabIds.filter((id) => state.tabs[id]?.windowId === firstTab.windowId);
      const token = markInternalGroupingTabs(sameWindowTabs, workspace.id);
      internalGroupCreateDepth += 1;
      let newGroupId: number;
      try {
        newGroupId = await chrome.tabs.group({
          tabIds: sameWindowTabs,
          createProperties: { windowId: firstTab.windowId },
        });
        internalGroupOps.add(newGroupId);
        workspace.chromeGroupId = newGroupId;
        groupedSuccessfully = true;
      } catch (err) {
        clearInternalGroupingTabs(sameWindowTabs, token, 0);
        throw err;
      } finally {
        internalGroupCreateDepth = Math.max(0, internalGroupCreateDepth - 1);
      }
      try {
        await chrome.tabGroups.update(newGroupId, {
          title: workspace.name,
          color: getColorSpec(workspace.color).chromeColor,
        });
      } finally {
        setTimeout(() => internalGroupOps.delete(newGroupId), 400);
        clearInternalGroupingTabs(sameWindowTabs, token, 400);
      }
    }
  } catch {
    // Ignore transient Chrome group errors (e.g. tab dragging or closing)
  }
  for (const id of ownedIds()) {
    state.tabs[id].pendingChromeGrouping = groupedSuccessfully ? undefined : true;
  }
  return groupedSuccessfully;
}

async function ungroupChromeTab(tabId: number): Promise<void> {
  const token = markInternalGroupingTabs([tabId], null);
  try {
    await chrome.tabs.ungroup(tabId);
  } catch {
    // Already ungrouped or closed
  } finally {
    clearInternalGroupingTabs([tabId], token);
  }
}

const domTagRetryTimers = new Map<number, ReturnType<typeof setTimeout>>();

function clearDomTagRetry(tabId: number): void {
  const timer = domTagRetryTimers.get(tabId);
  if (timer) {
    clearTimeout(timer);
    domTagRetryTimers.delete(tabId);
  }
}

const DOM_TAG_RETRY_DELAYS = [800, 1500, 2500, 4000];

function applySettings(settings: Settings): void {
  state.settings = settings;
  for (const node of Object.values(state.tabs)) {
    if (node.manualTag || !isTrackableUrl(node.url)) continue;
    node.autoTag = evaluateTagRules(node.url, node.title, settings.tagRules);
    if (!node.discarded) void runDomTagging(node.tabId).catch(() => {});
  }
}

async function runDomTagging(tabId: number, retryAttempt = 0): Promise<void> {
  clearDomTagRetry(tabId);
  const node = state.tabs[tabId];
  if (!node || !isTrackableUrl(node.url) || node.discarded) return;
  if (node.manualTag) return;

  const candidates = getCandidateDomRules(node.url, node.title, state.settings.tagRules);
  if (candidates.length === 0) {
    // Stop an existing DOM watch when navigating away or disabling its rules.
    chrome.tabs.sendMessage(tabId, { type: 'EVAL_DOM_RULES', rules: [] }).catch(() => {});
    duplicatedInheritedTags.delete(tabId);
    const fallback = evaluateTagRules(node.url, node.title, state.settings.tagRules);
    if (
      node.autoTag?.label !== fallback?.label ||
      node.autoTag?.tone !== fallback?.tone ||
      node.autoTag?.ruleId !== fallback?.ruleId
    ) {
      node.autoTag = fallback;
      persistAndBroadcast();
    }
    return;
  }

  const expectedUrl = node.url;
  const scheduleRetry = () => {
    if (retryAttempt >= DOM_TAG_RETRY_DELAYS.length) return;
    const delay = DOM_TAG_RETRY_DELAYS[retryAttempt];
    const timer = setTimeout(() => {
      domTagRetryTimers.delete(tabId);
      if (state.tabs[tabId]?.url === expectedUrl) {
        runDomTagging(tabId, retryAttempt + 1).catch(() => {});
      }
    }, delay);
    domTagRetryTimers.set(tabId, timer);
  };

  try {
    let resp: { matchedIds?: string[]; url?: string } | undefined;
    try {
      resp = (await chrome.tabs.sendMessage(tabId, {
        type: 'EVAL_DOM_RULES',
        rules: candidates,
      })) as { matchedIds?: string[]; url?: string } | undefined;
    } catch {
      // Content script may not be injected into tabs that were already open before reload
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      resp = (await chrome.tabs.sendMessage(tabId, {
        type: 'EVAL_DOM_RULES',
        rules: candidates,
      })) as { matchedIds?: string[]; url?: string } | undefined;
    }

    if (!resp || !Array.isArray(resp.matchedIds)) return;
    if (resp.url !== undefined && resp.url !== expectedUrl) {
      scheduleRetry();
      return;
    }
    const latest = state.tabs[tabId];
    if (!latest || latest.manualTag || latest.url !== expectedUrl) return;

    const matchedSet = new Set(resp.matchedIds);
    const evaluated = evaluateTagRules(latest.url, latest.title, state.settings.tagRules, matchedSet);

    if (resp.matchedIds.length > 0) {
      duplicatedInheritedTags.delete(tabId);
      if (
        latest.autoTag?.label !== evaluated?.label ||
        latest.autoTag?.tone !== evaluated?.tone ||
        latest.autoTag?.ruleId !== evaluated?.ruleId
      ) {
        latest.autoTag = evaluated;
        persistAndBroadcast();
      }
      return;
    }

    const hasCandidateDomTag = Boolean(
      latest.autoTag?.ruleId && candidates.some((c) => c.id === latest.autoTag!.ruleId)
    );
    const inherited = duplicatedInheritedTags.get(tabId);
    const keepInheritedDomTag = Boolean(
      inherited &&
        inherited.url === latest.url &&
        inherited.tag.ruleId &&
        candidates.some((c) => c.id === inherited.tag.ruleId)
    );

    // SPA pages (e.g. ONES detail dialog) may still be fetching/mounting DOM fields.
    // Do not downgrade an existing/inherited candidate DOM tag while retries remain,
    // and preserve a duplicated tab's inherited DOM tag if the same URL hasn't mounted the dialog.
    if (retryAttempt < DOM_TAG_RETRY_DELAYS.length) {
      if (!hasCandidateDomTag && !keepInheritedDomTag) {
        if (
          latest.autoTag?.label !== evaluated?.label ||
          latest.autoTag?.tone !== evaluated?.tone ||
          latest.autoTag?.ruleId !== evaluated?.ruleId
        ) {
          latest.autoTag = evaluated;
          persistAndBroadcast();
        }
      }
      scheduleRetry();
      return;
    }

    if (keepInheritedDomTag && inherited) {
      if (
        latest.autoTag?.label !== inherited.tag.label ||
        latest.autoTag?.tone !== inherited.tag.tone ||
        latest.autoTag?.ruleId !== inherited.tag.ruleId
      ) {
        latest.autoTag = { ...inherited.tag };
        persistAndBroadcast();
      }
      return;
    }

    if (
      latest.autoTag?.label !== evaluated?.label ||
      latest.autoTag?.tone !== evaluated?.tone ||
      latest.autoTag?.ruleId !== evaluated?.ruleId
    ) {
      latest.autoTag = evaluated;
      persistAndBroadcast();
    }
  } catch {
    // Content script may not be injected on restricted pages or still loading
    scheduleRetry();
  }
}

async function tryDeduplicateTab(newTabId: number, url: string): Promise<boolean> {
  if (!state.settings.dedupEnabled || !isTrackableUrl(url)) return false;
  if (skipDedupTabs.has(newTabId) || historyRestoredTabs.has(newTabId) || dedupClosingTabs.has(newTabId)) return false;

  const newNode = state.tabs[newTabId];
  if (!newNode || positionLockedTabIds(state.tabs).has(newTabId)) return false;

  const key = getCanonicalUrlKey(url, state.settings.dedupNormalizeUrl);
  if (!key) return false;

  // Per-window deduplication: only match existing tabs in the same window
  const existing = Object.values(state.tabs).find(
    (t) =>
      t.tabId !== newTabId &&
      t.windowId === newNode.windowId && t.workspaceId === newNode.workspaceId &&
      isTrackableUrl(t.url) &&
      getCanonicalUrlKey(t.url, state.settings.dedupNormalizeUrl) === key
  );

  if (!existing) return false;

  // URL/title/loading events can replace a node while the live tabs are read.
  // Recheck identity and placement, rather than object identity, so an ordinary
  // metadata refresh does not randomly skip duplicate handling.
  const incomingPlacement = { ...newNode };
  const targetPlacement = { ...existing };
  const unchanged = (before: TabNode, latest?: TabNode) => latest &&
    latest.windowId === before.windowId && latest.workspaceId === before.workspaceId &&
    latest.parentTabId === before.parentTabId && latest.order === before.order &&
    getCanonicalUrlKey(latest.url, state.settings.dedupNormalizeUrl) === key;

  const [incoming, target] = await Promise.all([
    chrome.tabs.get(newTabId).catch(() => null),
    chrome.tabs.get(existing.tabId).catch(() => null),
  ]);
  if (!incoming || !target || incoming.windowId !== target.windowId ||
    (incoming.groupId ?? TAB_GROUP_NONE) !== (target.groupId ?? TAB_GROUP_NONE) ||
    getCanonicalUrlKey(incoming.url || incoming.pendingUrl || '', state.settings.dedupNormalizeUrl) !== key ||
    getCanonicalUrlKey(target.url || target.pendingUrl || '', state.settings.dedupNormalizeUrl) !== key ||
    !state.settings.dedupEnabled || skipDedupTabs.has(newTabId) || historyRestoredTabs.has(newTabId) ||
    positionLockedTabIds(state.tabs).has(newTabId) ||
    !unchanged(incomingPlacement, state.tabs[newTabId]) || !unchanged(targetPlacement, state.tabs[existing.tabId]) ||
    dedupClosingTabs.has(newTabId) || dedupClosingTabs.has(existing.tabId)) return false;

  // Chrome may activate a neighbor between remove() and update(). This is an
  // automatic transition, so it must not pollute the MRU history.
  dedupReturnWindows.add(newNode.windowId);
  dedupClosingTabs.add(newTabId);
  try {
    await chrome.tabs.remove(newTabId);
  } catch {
    dedupClosingTabs.delete(newTabId);
    dedupReturnWindows.delete(newNode.windowId);
    return false;
  }
  setTimeout(() => dedupClosingTabs.delete(newTabId), 500);
  externalTabReturn.removed(newTabId);
  const remaining = state.tabs[newTabId];
  if (remaining) removeTabFromTree(state.tabs, newTabId, findWorkspaceById(remaining.workspaceId), true);

  // Focus existing tab and its window
  try {
    await chrome.windows.update(existing.windowId, { focused: true });
    await chrome.tabs.update(existing.tabId, { active: true });
  } catch {
    // Ignore
  } finally {
    dedupReturnWindows.delete(newNode.windowId);
  }
  externalTabReturn.activated(existing.tabId, existing.windowId);

  if (existing.workspaceId) {
    const ws = findWorkspaceById(existing.workspaceId);
    if (ws && ws.collapsed) {
      ws.collapsed = false;
    }
  }

  persistAndBroadcast();
  broadcast({
    type: 'LOCATE_TAB_EFFECT',
    tabId: existing.tabId,
    workspaceId: existing.workspaceId,
    windowId: existing.windowId,
    toast: `已定位到已有标签「${existing.title.slice(0, 24)}」`,
  });
  return true;
}

/**
 * Smart grouping for ungrouped (external) tabs ONLY, strictly scoped per window.
 * Never auto-inserts into an existing workspace; creates a NEW workspace when
 * ungrouped tabs sharing a smart-group-enabled tag reach `threshold`.
 * When `allowDomainFallback` is true (manual "智能整理" button), ungrouped tabs
 * not matching any rule are also grouped by domain if >= 2 share the same domain.
 */
async function trySmartGroupUngrouped(
  forceThreshold?: number,
  allowDomainFallback = false,
  targetWindowId?: number
): Promise<number> {
  const groups = planSmartOrganize(state, targetWindowId,
    forceThreshold ?? state.settings.smartGroupThreshold, allowDomainFallback);
  let createdCount = 0;
  for (const group of groups) {
    // Browser events replace state.tabs entries while a preceding group is awaited.
    // Resolve IDs against live state, never mutate captured TabNode references.
    const ids = group.tabs.map((tab) => tab.tabId).filter((id) =>
      state.tabs[id]?.workspaceId === null && state.tabs[id]?.windowId === group.windowId);
    if (ids.length < (group.reason === 'rule' ? Math.max(1, forceThreshold ?? state.settings.smartGroupThreshold) : 2)) continue;
    const ws = createWorkspaceObject(group.name, undefined, null, group.windowId);
    state.workspaces.push(ws);
    const assignTabs = () => {
      for (const id of ids) {
        const tab = state.tabs[id];
        if (!tab || tab.windowId !== group.windowId || (tab.workspaceId !== null && tab.workspaceId !== ws.id)) continue;
        tab.workspaceId = ws.id;
        tab.parentTabId = null;
        tab.openedExternally = false;
      }
      ws.rootOrder = ids.filter((id) => state.tabs[id]?.workspaceId === ws.id)
        .map((tabId) => ({ kind: 'tab' as const, tabId }));
    };
    assignTabs();
    const grouped = await syncTabsToChromeGroup(ws, ids);
    if (!grouped) {
      // Do not leave an empty workspace when Chrome refuses the move.
      state.workspaces = state.workspaces.filter((workspace) => workspace.id !== ws.id);
      for (const id of ids) {
        if (state.tabs[id]?.workspaceId === ws.id) {
          state.tabs[id].workspaceId = null;
          state.tabs[id].openedExternally = true;
        }
      }
      persistAndBroadcast(true);
      throw new Error('浏览器未能移动标签，请重新预览后重试');
    }
    assignTabs();
    createdCount += 1;
  }
  if (createdCount > 0) persistAndBroadcast(true);
  return createdCount;
}

async function syncWithBrowser(restoreLayout = false): Promise<void> {
  const [chromeWindows, allChromeTabs, allChromeGroups] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ['normal'] }),
    chrome.tabs.query({}),
    chrome.tabGroups.query({}),
  ]);

  const normalWindows = chromeWindows.filter(isTrackedNormalWindow);
  trackedWindowIds.clear();
  windowFocusedMap.clear();
  for (const win of normalWindows) {
    registerTrackedWindow(win.id, Boolean(win.focused));
  }
  for (const wid of Array.from(windowOrderMap.keys())) {
    if (!trackedWindowIds.has(wid)) {
      windowOrderMap.delete(wid);
    }
  }

  const chromeTabs = allChromeTabs.filter((t) => trackedWindowIds.has(t.windowId));
  const chromeGroups = allChromeGroups.filter((g) => trackedWindowIds.has(g.windowId));

  const primaryWindowId =
    normalWindows.find((w) => w.focused)?.id ?? normalWindows[0]?.id ?? null;

  const groupsById = new Map(chromeGroups.map(group => [group.id, group]));
  const tabsByGroup = new Map<number, chrome.tabs.Tab[]>();
  for (const tab of chromeTabs) {
    if (tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE) continue;
    const members = tabsByGroup.get(tab.groupId) ?? [];
    members.push(tab);
    tabsByGroup.set(tab.groupId, members);
  }

  for (const ws of state.workspaces) {
    const group = ws.chromeGroupId === null ? undefined : groupsById.get(ws.chromeGroupId);
    if (!group || (restoreLayout && !sameBrowserSession)) ws.chromeGroupId = null;
    else ws.windowId = group.windowId;
  }

  // Compare all detached workspaces and native groups before assigning any.
  // A matching URL can identify a slot inside a verified group, but one
  // group must not win a workspace just because Chrome enumerated it first.
  uncertainWorkspaceRecovery.clear();
  ambiguousWorkspaceGroups.clear();
  const detached = restoreLayout ? state.workspaces.filter(ws => ws.chromeGroupId === null &&
    (!sameBrowserSession || ws.recoveryTabs?.length)) : [];
  const savedUrls = new Map(detached.map(ws => [ws.id, new Set([
    ...(ws.recoveryTabs ?? []), ...getWorkspaceTabs(ws.id),
  ].map(tab => tab.url).filter(Boolean))]));
  const groupCandidates = new Map<number, Workspace[]>();
  const candidateCounts = new Map<string, number>();
  for (const group of chromeGroups) {
    if (findWorkspaceByChromeGroup(group.id)) continue;
    const tabs = tabsByGroup.get(group.id) ?? [];
    const title = group.title?.trim();
    const candidates = detached.filter(ws =>
      (title ? ws.name === title : ws.name === '未命名工作区' && ws.color === chromeColorToWorkspaceColor(group.color)) &&
      (!sameBrowserSession || startupRecovery?.workspaceIds.includes(ws.id) || ws.windowId === group.windowId) &&
      tabs.some(tab => savedUrls.get(ws.id)?.has(tab.url || tab.pendingUrl || '')));
    groupCandidates.set(group.id, candidates);
    for (const ws of candidates) candidateCounts.set(ws.id, (candidateCounts.get(ws.id) ?? 0) + 1);
  }

  for (const group of chromeGroups) {
    const existing = findWorkspaceByChromeGroup(group.id);
    if (existing) {
      if (group.title && group.title !== existing.name) existing.name = group.title;
      continue;
    }

    const candidates = groupCandidates.get(group.id) ?? [];
    const match = candidates.length === 1 && candidateCounts.get(candidates[0].id) === 1 ? candidates[0] : undefined;
    if (match) {
      match.chromeGroupId = group.id;
      match.windowId = group.windowId;
      match.color = chromeColorToWorkspaceColor(group.color);
    } else if (candidates.length) {
      // Keep the native group untouched and its saved workspaces retryable.
      for (const ws of candidates) ambiguousWorkspaceGroups.add(ws.id);
    } else {
      const title = group.title?.trim() || '未命名工作区';
      const tabs = tabsByGroup.get(group.id) ?? [];
      const unresolved = detached.filter(ws =>
        (!group.title?.trim() || ws.name === title) &&
        (!tabs.length || tabs.some(tab => !(tab.url || tab.pendingUrl) || tab.status === 'loading' ||
          (!group.title?.trim() && savedUrls.get(ws.id)?.has(tab.url || tab.pendingUrl || '')))));
      if (unresolved.length) {
        for (const ws of unresolved) uncertainWorkspaceRecovery.add(ws.id);
        continue;
      }
      state.workspaces.push(createWorkspaceObject(title, chromeColorToWorkspaceColor(group.color), group.id, group.windowId));
    }
  }

  for (const ws of state.workspaces) {
    if (ws.chromeGroupId === null && (ws.windowId === null || !trackedWindowIds.has(ws.windowId))) {
      ws.windowId = primaryWindowId;
    }
  }
  const restoredUngrouped = restoreLayout ? restoreUngroupedTabs(state, chromeTabs, sameBrowserSession, chrome.runtime.id) : new Map<number, TabNode>();
  const restoredTabs = restoreLayout ? restoreWorkspaceTabs(state, chromeTabs, sameBrowserSession) : new Map<number, TabNode>();
  if (restoreLayout && startupRecovery) {
    for (const ws of state.workspaces) {
      if (!ws.recoveryTabs?.length || !startupRecovery.workspaceIds.includes(ws.id)) continue;
      const pendingUrls = new Set(ws.recoveryTabs.map(tab => tab.url).filter(Boolean));
      const possibleNativeRestore = chromeTabs.some(tab => tab.id !== undefined && !restoredTabs.has(tab.id) &&
        // An unmatched page in a verified group may already be open at a redirected URL.
        ((ws.chromeGroupId !== null && tab.groupId === ws.chromeGroupId &&
          (!sameBrowserSession || state.tabs[tab.id]?.workspaceRecoveryUnmatched || !state.tabs[tab.id])) ||
          ((tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE) &&
            pendingUrls.has(tab.url || tab.pendingUrl || ''))));
      if (possibleNativeRestore) uncertainWorkspaceRecovery.add(ws.id);
    }
  }
  const nextTabs: Record<number, TabNode> = {};
  for (const ct of chromeTabs) {
    if (ct.id === undefined) continue;
    // A recovery sync can overlap a native move or ungroup in this session.
    // Unmatched live IDs still own their metadata even if their old placement
    // no longer qualifies as a recovery slot. IDs may only be reused on restart.
    const prev = restoredTabs.get(ct.id) ?? restoredUngrouped.get(ct.id) ??
      (!restoreLayout || sameBrowserSession ? state.tabs[ct.id] : undefined);
    const wsFromGroup =
      ct.groupId !== undefined && ct.groupId !== TAB_GROUP_NONE
        ? findWorkspaceByChromeGroup(ct.groupId)?.id ?? null
        : null;
    const node = tabFromChrome(ct, prev, wsFromGroup ?? restoredTabs.get(ct.id)?.workspaceId ?? null);
    if (restoreLayout && wsFromGroup && findWorkspaceById(wsFromGroup)?.recoveryTabs?.length &&
      !restoredTabs.has(ct.id) && (startupRecovery?.workspaceIds.includes(wsFromGroup) || isPlaceholderUrl(node.url))) {
      node.workspaceRecoveryUnmatched = true;
    }
    nextTabs[ct.id] = node;
  }

  // Re-bind workspace windowId after startup / restart:
  // workspaces with live tabs bind to their tabs' window; detached/empty workspaces
  // whose previous windowId is gone bind to the primary normal window.
  const tabsByWs = new Map<string, TabNode[]>();
  for (const node of Object.values(nextTabs)) {
    if (!node.workspaceId) continue;
    const arr = tabsByWs.get(node.workspaceId) ?? [];
    arr.push(node);
    tabsByWs.set(node.workspaceId, arr);
  }
  for (const ws of state.workspaces) {
    const wsTabs = tabsByWs.get(ws.id) ?? [];
    if (wsTabs.length > 0) {
      ws.windowId = wsTabs[0].windowId;
    } else if (ws.windowId === null || !trackedWindowIds.has(ws.windowId)) {
      ws.windowId = primaryWindowId;
    }
  }

  // Clean up dangling parentTabIds
  for (const node of Object.values(nextTabs)) {
    if (node.parentTabId !== null) {
      const parent = nextTabs[node.parentTabId];
      const pendingParent = (node.workspaceId === null ? state.ungroupedRecoveryTabs
        : state.workspaces.find(ws => ws.id === node.workspaceId)?.recoveryTabs)
        ?.some(tab => tab.tabId === node.parentTabId);
      if ((!parent && !pendingParent) || (parent &&
        (parent.workspaceId !== node.workspaceId || parent.windowId !== node.windowId))) {
        node.parentTabId = null;
      }
    }
  }

  state.tabs = nextTabs;
  for (const node of Object.values(nextTabs)) {
    if (node.active) {
      lastActiveWorkspaceByWindow.set(node.windowId, node.workspaceId);
    }
  }
  persistAndBroadcast(true);

  // Re-evaluate DOM-based tags for already-open tabs after startup / extension reload
  for (const node of Object.values(nextTabs)) {
    if (!node.manualTag && !node.discarded && isTrackableUrl(node.url)) {
      if (getCandidateDomRules(node.url, node.title, state.settings.tagRules).length > 0) {
        runDomTagging(node.tabId).catch(() => {});
      }
    }
  }
}

async function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      state = await loadAppState();
      // Preserve the last persisted layout before browser reconciliation can modify it.
      await snapshotStore.capture(state, 'startup', '浏览器同步前').catch(error => console.error(error));
      let savedReturn: ExternalReturnSnapshot | undefined;
      let savedFocus: CloseFocusSnapshot | undefined;
      let resetRecoveryAlarm = false;
      if (chrome.storage.session) {
        const [savedHistory, session, returnSession, savedClosedLayouts, focusSession, recoverySession] = await Promise.all([
          chrome.storage.session.get(HISTORY_STORAGE_KEY),
          chrome.storage.session.get(TAB_SESSION_KEY),
          chrome.storage.session.get(EXTERNAL_RETURN_STORAGE_KEY),
          chrome.storage.session.get(CLOSED_LAYOUT_STORAGE_KEY),
          chrome.storage.session.get(CLOSE_FOCUS_STORAGE_KEY),
          chrome.storage.session.get(STARTUP_RECOVERY_KEY),
        ]);
        savedFocus = focusSession[CLOSE_FOCUS_STORAGE_KEY] as CloseFocusSnapshot | undefined;
        savedReturn = returnSession[EXTERNAL_RETURN_STORAGE_KEY] as ExternalReturnSnapshot | undefined;
        sameBrowserSession = session[TAB_SESSION_KEY] === true;
        startupRecovery = sameBrowserSession ? recoverySession[STARTUP_RECOVERY_KEY] ?? null : null;
        // Also migrate pending records left by versions that only offered manual recovery.
        if (!sameBrowserSession || recoverySession[STARTUP_RECOVERY_KEY] === undefined) {
          resetRecoveryAlarm = true;
          startupRecovery = { workspaceIds: state.workspaces.filter(ws => ws.recoveryTabs?.length ||
            (!sameBrowserSession && Object.values(state.tabs).some(tab => tab.workspaceId === ws.id)))
            .map(ws => ws.id), signature: '', failures: 0 };
        }
        const saved = savedHistory[HISTORY_STORAGE_KEY] as HistoryData | undefined;
        if (saved && Array.isArray(saved.undo) && Array.isArray(saved.redo)) {
          history = { undo: saved.undo.slice(-HISTORY_LIMIT), redo: saved.redo.slice(-HISTORY_LIMIT) };
          for (const entry of [...history.undo, ...history.redo]) sanitizeCloseHistory(entry);
        }
        const layouts = savedClosedLayouts[CLOSED_LAYOUT_STORAGE_KEY];
        if (Array.isArray(layouts) && sameBrowserSession) closedLayouts = layouts.slice(-HISTORY_LIMIT);
      }
      await syncWithBrowser(true);
      tabCloseFocus.initialize(state.tabs, savedFocus);
      externalTabReturn.initialize(state.tabs, savedReturn);
      persistAndBroadcast();
      // Leave the session marker unset if reconciliation could not be saved.
      // A later worker then starts from the last durable snapshot.
      if (await persistState().then(() => true, () => false)) {
        await chrome.storage.session?.set({ [TAB_SESSION_KEY]: true });
      }
      sameBrowserSession = true;
      if (startupRecovery && !startupRecovery.signature) startupRecovery.signature = startupRecoverySignature();
      if (resetRecoveryAlarm) await chrome.alarms.clear(ALARM_RECOVER_WORKSPACES);
      await scheduleStartupRecovery();
      await chrome.alarms.create(ALARM_TODO_CHECK, { periodInMinutes: 1 });
      rearmAllSedentaryAlarms();
      await checkSedentaryTimers();
      await ensureSnapshotAlarm().catch(error => console.error('快照定时任务未就绪', error));
    })().catch(error => {
      initPromise = null;
      throw error;
    });
  }
  await initPromise;
}

function isPlaceholderUrl(url: string): boolean {
  return !url || url === 'about:blank' || /^(chrome|edge):\/\/(newtab|new-tab-page)(?:[/?#]|$)/.test(url);
}

function startupRecoverySignature(): string {
  return JSON.stringify(Object.values(state.tabs).sort((a, b) => a.tabId - b.tabId)
    .map(tab => [tab.tabId, tab.windowId, tab.workspaceId, tab.url, tab.status]));
}

async function scheduleStartupRecovery(): Promise<void> {
  if (startupRecovery) {
    startupRecovery.workspaceIds = startupRecovery.workspaceIds.filter(id => {
      const ws = findWorkspaceById(id);
      return ws && (ws.recoveryTabs?.length || getWorkspaceTabs(id).some(tab => ws.chromeGroupId === null || tab.pendingChromeGrouping));
    });
    if (!startupRecovery.workspaceIds.length || startupRecovery.failures >= 3) startupRecovery = null;
  }
  await chrome.storage.session?.set({ [STARTUP_RECOVERY_KEY]: startupRecovery });
  if (startupRecovery) {
    // Alarms survive worker suspension. Wait for a quiet interval before filling
    // gaps in native session restoration, rather than racing its loading tabs.
    if (!(await chrome.alarms.get(ALARM_RECOVER_WORKSPACES))) {
      await chrome.alarms.create(ALARM_RECOVER_WORKSPACES, { delayInMinutes: 0.5 });
    }
  } else await chrome.alarms.clear(ALARM_RECOVER_WORKSPACES);
}

function recoverStartupWorkspaces(): Promise<void> {
  const run = async () => {
    await ensureInitialized();
    await chrome.alarms.clear(ALARM_RECOVER_WORKSPACES);
    if (!startupRecovery) return;
    try {
      await syncWithBrowser(true);
      const signature = startupRecoverySignature();
      const unsettled = Object.values(state.tabs).some(tab => tab.status === 'loading' &&
        isPlaceholderUrl(tab.url));
      if (!trackedWindowIds.size || unsettled || signature !== startupRecovery.signature) {
        startupRecovery.signature = signature;
        return;
      }
      tabCreationDepth++;
      try {
        for (const id of startupRecovery.workspaceIds) {
          if (!findWorkspaceById(id) || uncertainWorkspaceRecovery.has(id)) continue;
          const result = await recoverWorkspaceTabs(id, true);
          if (!result.ok) throw new Error(result.error);
        }
      } finally {
        tabCreationDepth--;
        await flushDeferredCreatedTabs();
      }
      await persistState();
      startupRecovery = null;
    } catch (error) {
      console.warn('TabSpace: startup recovery will retry', error);
      if (startupRecovery) {
        startupRecovery.failures++;
        startupRecovery.signature = startupRecoverySignature();
      }
    } finally {
      await scheduleStartupRecovery();
    }
  };
  const result = messageQueue.then(run, run);
  messageQueue = result.catch(() => {});
  return result;
}

async function tryRestorePendingTab(tab: chrome.tabs.Tab): Promise<boolean> {
  if (recoveringWorkspaceTabs) return false;
  const url = tab.url || tab.pendingUrl;
  const previous = tab.id === undefined ? undefined : state.tabs[tab.id];
  if ((tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE) && tab.id !== undefined && url &&
    state.ungroupedRecoveryTabs?.some(saved => saved.url === url) &&
    (!previous || isPlaceholderUrl(previous.url))) {
    delete state.tabs[tab.id];
    try { await syncWithBrowser(true); }
    catch (error) { if (previous) state.tabs[tab.id] = previous; throw error; }
    return Boolean(state.tabs[tab.id]);
  }
  if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE && !findWorkspaceByChromeGroup(tab.groupId) &&
    state.workspaces.some(ws => ws.recoveryTabs?.length)) {
    await syncWithBrowser(true);
    if (tab.id !== undefined && state.tabs[tab.id]) return true;
  }
  const ws = tab.groupId === undefined ? undefined : findWorkspaceByChromeGroup(tab.groupId);
  if (tab.id === undefined || !url || !ws?.recoveryTabs?.some(saved => saved.url === url)) return false;
  // A restore event may first expose a blank/loading tab before its URL arrives.
  // Use its saved layout rather than treating that placeholder as another tab.
  if (previous?.workspaceId === ws.id && previous.url === url && !previous.workspaceRecoveryUnmatched) return false;
  await syncWithBrowser(true);
  return Boolean(state.tabs[tab.id]);
}

function adoptRecoveryTab(tab: chrome.tabs.Tab, workspaceId: string, savedId: number): void {
  if (tab.id === undefined) return;
  const ws = findWorkspaceById(workspaceId);
  const saved = ws?.recoveryTabs?.find(node => node.tabId === savedId);
  if (!ws || !saved) return;
  state.tabs[tab.id] = tabFromChrome(tab, saved, ws.id, saved.parentTabId, false);
  state.tabs[tab.id].pendingChromeGrouping = true;
  ws.recoveryTabs = ws.recoveryTabs!.filter(node => node.tabId !== savedId);
  remapStateTab(state, savedId, tab.id);
  for (const workspace of state.workspaces) {
    for (const node of workspace.recoveryTabs ?? []) {
      if (node.parentTabId === savedId) node.parentTabId = tab.id;
      if (node.createdFrom?.tabId === savedId) node.createdFrom.tabId = tab.id;
    }
    if (!workspace.recoveryTabs?.length) delete workspace.recoveryTabs;
  }
  markTabSkipDedup(tab.id);
  // Ignore delayed creation events, just as when undo restores a browser tab.
  historyRestoredTabs.add(tab.id);
  const restoredId = tab.id;
  setTimeout(() => historyRestoredTabs.delete(restoredId), 5000);
}

function finishArchiveRestore(ws: Workspace): void {
  const restoring = ws.archiveRestore;
  if (!restoring) return;
  if (restoring.deleteAfter) {
    const source = state.archives.find(archive => archive.id === restoring.archiveId);
    const liveUrls = getWorkspaceTabs(ws.id).map(tab => tab.url);
    const allPresent = source?.tabs.every(tab => {
      const index = liveUrls.indexOf(tab.url || 'chrome://newtab/');
      if (index < 0) return false;
      liveUrls.splice(index, 1);
      return true;
    });
    if (allPresent) state.archives = state.archives.filter(arc => arc.id !== restoring.archiveId);
  }
  delete ws.archiveRestore;
}

async function recoverWorkspaceTabs(workspaceId?: string, automatic = false): Promise<{ ok: boolean; restored: number; error?: string }> {
  let restored = 0;
  if (workspaceId && !findWorkspaceById(workspaceId)) return { ok: false, restored, error: '工作区已不存在' };
  recoveringWorkspaceTabs = true;
  try {
    // Reconcile only verified native membership and already-owned live IDs.
    await syncWithBrowser(true);
    for (const ws of state.workspaces.filter(ws => !workspaceId || ws.id === workspaceId)) {
      if (ambiguousWorkspaceGroups.has(ws.id)) {
        if (automatic) continue;
        return { ok: false, restored, error: '有多个浏览器分组可能对应此工作区，已保留原有标签和恢复记录' };
      }
      if (automatic && uncertainWorkspaceRecovery.has(ws.id)) continue;
      const pending = [...(ws.recoveryTabs ?? [])].sort((a, b) => a.order - b.order);
      const liveTabs = getWorkspaceTabs(ws.id);
      if (!pending.length && (!liveTabs.length ||
        (ws.chromeGroupId !== null && !liveTabs.some(tab => tab.pendingChromeGrouping)))) {
        finishArchiveRestore(ws);
        continue;
      }
      // Native restore has not exposed these URLs yet. Opening missing URLs now
      // creates duplicates of those loading placeholders. Keep manual recovery retryable.
      if (pending.length && liveTabs.some(tab => tab.status === 'loading' &&
        isPlaceholderUrl(tab.url))) {
        return { ok: false, restored, error: '浏览器仍在恢复页面，请加载完成后再点击恢复' };
      }
      const windowId = await getDefaultTargetWindowId(ws.windowId ?? undefined);
      if (windowId === undefined) continue; // Keep snapshots while the browser has no window.
      ws.windowId = windowId;
      if (pending.length) await persistState();
      for (const saved of pending) {
        const created = await chrome.tabs.create({ windowId, url: saved.url || 'chrome://newtab/', active: false });
        if (created.id === undefined) throw new Error('浏览器未能恢复标签页');
        adoptRecoveryTab(created, ws.id, saved.tabId);
        restored++;
        await persistState();
      }
      const ids = getWorkspaceTabs(ws.id).map(tab => tab.tabId);
      if (ids.length && !(await syncTabsToChromeGroup(ws, ids))) {
        throw new Error('标签页已打开，浏览器分组未完成，请重试恢复');
      }
      finishArchiveRestore(ws);
      persistAndBroadcast(true);
    }
    return { ok: true, restored };
  } catch (error) {
    persistAndBroadcast(true);
    return { ok: false, restored, error: error instanceof Error ? error.message : String(error) };
  } finally {
    recoveringWorkspaceTabs = false;
  }
}

async function recoverUngroupedTabs(): Promise<{ ok: boolean; restored: number; error?: string }> {
  let restored = 0;
  recoveringWorkspaceTabs = true;
  try {
    await syncWithBrowser(true);
    const reopened = new Set<number>();
    for (const saved of [...(state.ungroupedRecoveryTabs ?? [])].sort((a, b) => a.order - b.order)) {
      const windowId = await getDefaultTargetWindowId(saved.windowId);
      if (windowId === undefined) continue;
      if (Object.values(state.tabs).some(tab => !reopened.has(tab.tabId) && tab.workspaceId === null &&
        tab.windowId === windowId && tab.status === 'loading' && isPlaceholderUrl(tab.url))) {
        return { ok: false, restored, error: '浏览器仍在恢复页面，请加载完成后再点击恢复' };
      }
      const created = await chrome.tabs.create({ windowId, url: saved.url || 'chrome://newtab/', active: false });
      if (created.id === undefined) throw new Error('浏览器未能恢复标签页');
      reopened.add(created.id);
      state.tabs[created.id] = tabFromChrome(created, saved, null, saved.parentTabId, saved.openedExternally);
      state.ungroupedRecoveryTabs = state.ungroupedRecoveryTabs?.filter(tab => tab.tabId !== saved.tabId);
      remapUngroupedReferences(state, saved.tabId, created.id);
      markTabSkipDedup(created.id);
      historyRestoredTabs.add(created.id);
      const restoredId = created.id;
      setTimeout(() => historyRestoredTabs.delete(restoredId), 5000);
      restored++;
      await persistState();
    }
    if (!state.ungroupedRecoveryTabs?.length) delete state.ungroupedRecoveryTabs;
    persistAndBroadcast(true);
    return { ok: true, restored };
  } catch (error) {
    return { ok: false, restored, error: error instanceof Error ? error.message : String(error) };
  } finally {
    recoveringWorkspaceTabs = false;
  }
}

async function restoreSnapshotCopy(snapshot: Snapshot, msg: Extract<RuntimeMessage, { type: 'RESTORE_SNAPSHOT' }>) {
  const selected = new Set(msg.workspaceIds);
  if ([...selected].some(id => !snapshot.data.workspaces.some(ws => ws.id === id))) {
    throw new Error('所选工作区不在快照中，请重新预览');
  }
  const sources = snapshot.data.workspaces.filter(ws => selected.has(ws.id)).map(ws => ({
    workspace: ws, tabs: snapshotTabs(snapshot.data, ws.id),
  }));
  const ungrouped = snapshotTabs(snapshot.data, null);
  if (msg.includeUngrouped && ungrouped.length) sources.push({
    workspace: { ...createWorkspaceObject('未分组', 'blue', null, null), id: '__ungrouped__' }, tabs: ungrouped,
  });
  if (!sources.length && !msg.includeExtras) throw new Error('请至少选择一个工作区');
  const windowId = await getDefaultTargetWindowId(msg.windowId);
  if (windowId === undefined) throw new Error('请先打开一个普通浏览器窗口');
  let nextId = Math.min(0, ...Object.keys(state.tabs).map(Number), ...(state.ungroupedRecoveryTabs ?? []).map(t => t.tabId),
    ...state.workspaces.flatMap(ws => (ws.recoveryTabs ?? []).map(t => t.tabId))) - 1;
  const copies: Workspace[] = [];
  for (const { workspace: source, tabs } of sources) {
    const base = `${source.name}（恢复副本）`;
    let name = base, suffix = 2;
    while (state.workspaces.some(ws => ws.name === name)) name = `${source.name}（恢复副本 ${suffix++}）`;
    const ws = createWorkspaceObject(name, source.color, null, windowId);
    const ids = new Map(tabs.map(tab => [tab.tabId, nextId--]));
    ws.todos = source.todos.map(todo => ({ ...todo, id: uid('todo'),
      notified: Boolean(todo.notified || (todo.dueAt && todo.dueAt <= Date.now())) }));
    ws.stashedImages = source.stashedImages?.map(image => ({ ...image }));
    ws.dividers = source.dividers.map(divider => ({ ...divider }));
    ws.rootOrder = source.rootOrder.flatMap<WorkspaceRootEntry>(entry => entry.kind === 'divider' ? [{ ...entry }]
      : ids.has(entry.tabId) ? [{ kind: 'tab' as const, tabId: ids.get(entry.tabId)! }] : []);
    ws.recoveryTabs = tabs.map(tab => ({ ...tab, tabId: ids.get(tab.tabId)!, windowId, workspaceId: ws.id,
      parentTabId: tab.parentTabId === null ? null : ids.get(tab.parentTabId) ?? null,
      createdFrom: tab.createdFrom && ids.has(tab.createdFrom.tabId)
        ? { ...tab.createdFrom, tabId: ids.get(tab.createdFrom.tabId)! } : undefined,
      manualTag: tab.manualTag ?? tab.domainTag ?? tab.autoTag,
    }));
    state.workspaces.push(ws);
    state.panelOrder.push({ kind: 'workspace', id: ws.id });
    copies.push(ws);
  }
  if (msg.includeExtras) {
    for (const source of snapshot.data.widgets) {
      const widget = sanitizeWidget({ ...source, id: uid('wgt'), name: `${source.name}（恢复副本）` }, { resetRunning: true });
      if (widget) { state.widgets.push(widget); state.panelOrder.push({ kind: 'widget', id: widget.id }); }
    }
    state.archives.push(...snapshot.data.archives.map(arc => ({ ...arc, id: uid('arc'), name: `${arc.name}（恢复副本）` })));
  }
  // Persist all pending records first; creation/grouping failures keep the remainder retryable.
  await saveAppState(state);
  let restored = 0;
  for (const ws of copies) {
    const result = await recoverWorkspaceTabs(ws.id);
    restored += result.restored;
    if (!result.ok) return { ok: false, workspaceIds: copies.map(w => w.id), restored,
      error: `恢复副本已保留，部分链接尚未恢复，可在侧栏继续恢复：${result.error}` };
  }
  persistAndBroadcast(true);
  return { ok: true, restored, workspaceIds: copies.map(w => w.id) };
}

async function checkSedentaryTimers(): Promise<void> {
  const now = Date.now();
  let changed = false;

  for (const widget of state.widgets) {
    if (widget.type !== 'sedentary') continue;
    if (widget.runtime.status === 'idle') continue;

    // Cross-day or >3h overdue protection: reset cleanly without firing stale notification or polluting stats
    if (isSedentarySessionStale(widget.runtime, now)) {
      widget.runtime = {
        ...widget.runtime,
        status: 'idle',
        startedAt: null,
        dueAt: null,
        startedDate: null,
        overdueAlertCount: 0,
        nextReminderAt: null,
        dailyStats: sanitizeSedentaryDailyStats(widget.runtime.dailyStats, now),
      };
      widget.updatedAt = now;
      scheduleSedentaryAlarm(widget);
      chrome.notifications.clear(sedentaryNotificationId(widget.id));
      changed = true;
      continue;
    }

    const dueAt = widget.runtime.dueAt!;
    let shouldNotify = false;

    if (widget.runtime.status === 'running' && now >= dueAt - 400) {
      widget.runtime.status = 'overdue';
      widget.runtime.overdueAlertCount = 1;
      widget.runtime.nextReminderAt =
        widget.runtime.overdueAlertCount < SEDENTARY_MAX_OVERDUE_ALERTS
          ? now + SEDENTARY_FOLLOWUP_INTERVAL_MS
          : null;
      widget.updatedAt = now;
      scheduleSedentaryAlarm(widget);
      changed = true;
      shouldNotify = true;
    } else if (
      widget.runtime.status === 'overdue' &&
      widget.runtime.overdueAlertCount < SEDENTARY_MAX_OVERDUE_ALERTS &&
      widget.runtime.nextReminderAt !== null &&
      now >= widget.runtime.nextReminderAt - 400
    ) {
      widget.runtime.overdueAlertCount += 1;
      widget.runtime.nextReminderAt =
        widget.runtime.overdueAlertCount < SEDENTARY_MAX_OVERDUE_ALERTS
          ? now + SEDENTARY_FOLLOWUP_INTERVAL_MS
          : null;
      widget.updatedAt = now;
      scheduleSedentaryAlarm(widget);
      changed = true;
      shouldNotify = true;
    }

    if (shouldNotify) {
      const satMinutes = widget.runtime.startedAt
        ? Math.max(1, Math.round((now - widget.runtime.startedAt) / 60_000))
        : widget.config.intervalMinutes;
      const overdueMinutes = Math.max(0, Math.floor((now - dueAt) / 60_000));
      const todayStat = getTodaySedentaryStat(widget.runtime, now);
      const message =
        widget.runtime.overdueAlertCount <= 1
          ? `已经连续坐了 ${satMinutes} 分钟，起来接杯水、活动 1~3 分钟吧（今日已起身 ${todayStat.standUps} 次）`
          : `已超时 ${overdueMinutes} 分钟（累计坐了 ${satMinutes} 分钟），记得起来活动一下`;

      chrome.notifications.create(sedentaryNotificationId(widget.id), {
        type: 'basic',
        iconUrl: 'icons/icon-128.png',
        title: `该起身活动了 · ${widget.name}`,
        message,
        priority: 2,
        buttons: [{ title: '我站起来过了' }, { title: '停止提醒' }],
      });

      broadcast({
        type: 'SEDENTARY_REMINDER',
        widgetId: widget.id,
        widgetName: widget.name,
        overdueMinutes,
        alertCount: widget.runtime.overdueAlertCount,
        soundEnabled: widget.config.soundEnabled,
      });
    }
  }

  if (changed) persistAndBroadcast(true);
}

async function checkTodoReminders(): Promise<void> {
  await ensureInitialized();
  if (!state.settings.todoReminderEnabled) return;

  const now = Date.now();
  const leadMs = state.settings.todoReminderLeadMinutes * 60_000;
  let changed = false;

  for (const ws of state.workspaces) {
    for (const todo of ws.todos) {
      if (todo.completed || !todo.dueAt || todo.notified) continue;
      const effectiveLeadMs =
        todo.isCountdown || todo.dueAt - todo.createdAt <= leadMs ? 0 : leadMs;
      if (todo.dueAt - now <= effectiveLeadMs) {
        todo.notified = true;
        changed = true;
        chrome.notifications.create(`todo_${ws.id}_${todo.id}`, {
          type: 'basic',
          iconUrl: 'icons/icon-128.png',
          title: `${todo.isCountdown ? '倒计时结束' : '待办提醒'} · ${ws.name}`,
          message: todo.title,
          priority: 1,
        });
      }
    }
  }

  if (changed) persistAndBroadcast(true);
}

// Configure Side Panel to open on extension icon click
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

async function closeSidePanelForFullscreen(tabId: number, windowId?: number): Promise<void> {
  if (!state.settings.autoHideSidePanelOnFullscreen) return;
  const targetWindowId = windowId ?? state.tabs[tabId]?.windowId;

  // Broadcast to sidepanel.html so the panel in that specific window calls window.close()
  broadcast({ type: 'CLOSE_SIDE_PANEL', windowId: targetWindowId });

  // Also invoke chrome.sidePanel.close() on Chrome 141+ if available
  const sidePanelApi = chrome.sidePanel as unknown as {
    close?: (options: { windowId?: number; tabId?: number }) => Promise<void>;
  };
  if (sidePanelApi?.close) {
    await sidePanelApi
      .close(targetWindowId !== undefined ? { windowId: targetWindowId } : { tabId })
      .catch(() => {});
  }
}

async function injectContentScriptIntoOpenTabs(): Promise<void> {
  if (!chrome.scripting?.executeScript) return;
  const openTabs = await chrome.tabs.query({}).catch(() => [] as chrome.tabs.Tab[]);
  await Promise.all(
    openTabs.map(async (tab) => {
      if (tab.id === undefined || tab.discarded || !isTrackableUrl(tab.url || '')) return;
      await chrome.scripting
        .executeScript({
          target: { tabId: tab.id },
          files: ['content.js'],
        })
        .catch(() => {});
    })
  );
}

chrome.runtime.onInstalled.addListener(() => {
  ensureInitialized()
    .then(() => injectContentScriptIntoOpenTabs())
    .catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  ensureInitialized().catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SNAPSHOT_ALARM) {
    handleMessage({ type: 'CREATE_SNAPSHOT', scheduled: true }).catch(error => console.error(error));
    return;
  }
  if (alarm.name === ALARM_RECOVER_WORKSPACES) {
    return recoverStartupWorkspaces().catch(error => console.error(error));
  }
  if (alarm.name === ALARM_TODO_CHECK || alarm.name.startsWith(ALARM_TODO_PREFIX)) {
    checkTodoReminders().catch(() => {});
  }
  if (alarm.name === ALARM_TODO_CHECK || alarm.name.startsWith(ALARM_SEDENTARY_PREFIX)) {
    ensureInitialized()
      .then(() => checkSedentaryTimers())
      .catch(() => {});
  }
});

chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
  if (!notificationId.startsWith(NOTIF_SEDENTARY_PREFIX)) return;
  const widgetId = notificationId.slice(NOTIF_SEDENTARY_PREFIX.length);
  ensureInitialized()
    .then(() => {
      const widget = findWidgetById(widgetId);
      if (!widget || widget.type !== 'sedentary') return;
      const action = buttonIndex === 0 ? 'standUp' : 'stop';
      applySedentaryAction(widget, action, Date.now());
      persistAndBroadcast(true);
    })
    .catch(() => {});
});

// ==================== Chrome Tabs Listeners ====================

// Tree order is independent of Chrome's insertion index and saved drag order.
function appendChildTabOrder(tabId: number): void {
  const node = state.tabs[tabId];
  if (!node || node.parentTabId === null) return;
  const siblings = Object.values(state.tabs).filter(tab =>
    tab.tabId !== tabId && tab.parentTabId === node.parentTabId &&
    tab.workspaceId === node.workspaceId && tab.windowId === node.windowId);
  node.order = siblings.reduce((max, tab) => Math.max(max, tab.order), 0) + 1;
}

async function registerNewTab(tab: chrome.tabs.Tab, sourceTabId?: number): Promise<void> {
  if (tab.id === undefined) return;
  // A delayed opener/creation event must respect a pin added to a provisional root.
  const existing = state.tabs[tab.id];
  if (existing && positionLockedTabIds(state.tabs).has(tab.id)) {
    state.tabs[tab.id] = tabFromChrome(tab, existing, existing.workspaceId, existing.parentTabId);
    persistAndBroadcast();
    return;
  }
  let workspaceId: string | null = null;
  let parentTabId: number | null = null;
  let openedExternally = true;

  const openerId = sourceTabId ?? tab.openerTabId;
  const candidate = openerId !== undefined ? state.tabs[openerId] : undefined;
  const opener = candidate?.windowId === tab.windowId ? candidate : undefined;
  const rawInitialUrl = tab.pendingUrl || tab.url || '';
  const isBlankNewTab =
    rawInitialUrl.startsWith('chrome://newtab') ||
    rawInitialUrl.startsWith('edge://newtab');
  const nativeWorkspace = tab.groupId !== undefined ? findWorkspaceByChromeGroup(tab.groupId) : undefined;
  if (nativeWorkspace && nativeWorkspace.windowId === tab.windowId) {
    workspaceId = nativeWorkspace.id;
    openedExternally = false;
    if (opener?.workspaceId === workspaceId && !isBlankNewTab) parentTabId = opener.tabId;
  } else if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE) {
    // Unknown native groups are still a boundary; an old opener is no reason
    // to move their tabs into another group.
    workspaceId = null;
  } else if (existing && sourceTabId !== undefined && existing.workspaceId !== opener?.workspaceId) {
    // A delayed navigation-target event must not undo a later manual move.
    workspaceId = existing.workspaceId;
    parentTabId = existing.parentTabId;
    openedExternally = existing.openedExternally;
  } else if (opener && (sourceTabId !== undefined || !isBlankNewTab)) {
    workspaceId = opener.workspaceId;
    parentTabId = opener.tabId;
    openedExternally = false;
  } else if (opener && opener.workspaceId) {
    workspaceId = opener.workspaceId;
    openedExternally = false;
  } else if (isBlankNewTab && tab.active) {
    const activeWsId = lastActiveWorkspaceByWindow.get(tab.windowId) ?? null;
    const activeWorkspace = findWorkspaceById(activeWsId);
    if (activeWorkspace?.windowId === tab.windowId) {
      workspaceId = activeWsId;
      openedExternally = false;
    }
  }

  const previous = state.tabs[tab.id!];
  const node = tabFromChrome(tab, previous, workspaceId, parentTabId, openedExternally);
  if (nativeWorkspace?.id === workspaceId && nativeWorkspace?.recoveryTabs?.length && isPlaceholderUrl(node.url)) {
    node.workspaceRecoveryUnmatched = true;
  }
  state.tabs[tab.id!] = node;
  if (parentTabId !== null) {
    if (previous?.parentTabId !== parentTabId || previous.workspaceId !== workspaceId) {
      appendChildTabOrder(tab.id!);
    }
    state.tabs[parentTabId].collapsed = false;
    // A provisional root may already have been indexed before its source arrived.
    for (const ws of state.workspaces) removeTabFromRootOrder(ws, tab.id!);
  }

  // Keep child tabs opened from inside a workspace synced into its Chrome TabGroup
  if (workspaceId && tab.groupId !== findWorkspaceById(workspaceId)?.chromeGroupId) {
    const ws = findWorkspaceById(workspaceId);
    if (ws) await syncTabsToChromeGroup(ws, [tab.id!]);
  }

  if ((!previous || isPlaceholderUrl(previous.url)) && isTrackableUrl(node.url)) {
    const deduped = await tryDeduplicateTab(tab.id!, node.url);
    if (deduped) return;
  }

  persistAndBroadcast();
}

// Navigation targets supply the actual source even when the tab snapshot has
// no openerTabId yet. This event may arrive before or after tabs.onCreated.
chrome.webNavigation?.onCreatedNavigationTarget?.addListener(async (details) => {
  if (historyReplaying) return;
  await ensureInitialized();
  if (historyReplaying) return;
  const tab = await chrome.tabs.get(details.tabId).catch(() => null);
  const source = state.tabs[details.sourceTabId];
  if (!tab || tab.incognito || !source || source.tabId === tab.id || source.windowId !== tab.windowId ||
    !(await ensureWindowTracked(tab.windowId))) return;
  if (pendingChildParentMap.has(details.tabId) || skipDedupTabs.has(details.tabId) ||
    historyRestoredTabs.has(details.tabId) || state.tabs[details.tabId]?.createdFrom) return;
  if (tabCreationDepth && !state.tabs[details.tabId]) {
    deferredCreatedTabs.add(details.tabId);
    deferredNavigationSources.set(details.tabId, source.tabId);
    return;
  }
  await registerNewTab(tab, source.tabId);
});

async function onTabCreated(tab: chrome.tabs.Tab): Promise<void> {
  if (historyReplaying) return;
  // A native Duplicate command already carries the copied URL/title in the
  // creation snapshot. Its opener may instead be the active API caller.
  // Ordinary link targets start with an empty URL/title. Preserve this signal
  // before tabs.get() makes a newly loaded link look like a copy.
  const preserveNativeCopy = () => {
    if (tab.id !== undefined && tab.title && isTrackableUrl(tab.url || '') &&
      Object.values(state.tabs).some(source => source.tabId !== tab.id &&
        source.windowId === tab.windowId && source.url === tab.url && source.title === tab.title)) {
      markTabSkipDedup(tab.id);
    }
  };
  preserveNativeCopy();
  await ensureInitialized();
  preserveNativeCopy();
  if (historyReplaying) return;
  if (tab.id === undefined) return;
  if (tabCreationDepth && !state.tabs[tab.id]) {
    deferredCreatedTabs.add(tab.id);
    return;
  }
  const current = await chrome.tabs.get(tab.id).catch(() => null);
  if (!current || current.id !== tab.id) return;
  tab = current;
  if (tab.id === undefined) return;
  if (trackedWindowIds.has(tab.windowId)) {
    tabCloseFocus.created(tab);
    externalTabReturn.created(tab);
  }
  if (historyRestoredTabs.has(tab.id) && state.tabs[tab.id]) return;
  if (!(await ensureWindowTracked(tab.windowId))) return;

  const pending = pendingChildParentMap.get(tab.id);
  if (pending) {
    pendingChildParentMap.delete(tab.id);
    if (state.tabs[tab.id]?.createdFrom || state.tabs[tab.id]?.parentTabId === pending.parentTabId) return;
    const node = tabFromChrome(tab, undefined, pending.workspaceId, pending.parentTabId, false);
    node.createdFrom = pending.createdFrom;
    state.tabs[tab.id] = node;
    if (pending.workspaceId) {
      const ws = findWorkspaceById(pending.workspaceId);
      if (ws) await syncTabsToChromeGroup(ws, [tab.id]);
    }
    persistAndBroadcast();
    return;
  }

  if (await tryRestoreClosedLayout(tab)) return;

  // Initialization can already have recovered this tab from tabs.query().
  if (await tryRestorePendingTab(tab)) return;
  if (state.tabs[tab.id]) {
    persistAndBroadcast();
    return;
  }
  await registerNewTab(tab);
}
chrome.tabs.onCreated.addListener(onTabCreated);

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (historyReplaying) return;
  await ensureInitialized();
  if (historyReplaying) return;
  if (dedupClosingTabs.has(tabId)) return;
  if (tabCreationDepth && !state.tabs[tabId]) {
    deferredCreatedTabs.add(tabId);
    return;
  }
  if (!(await ensureWindowTracked(tab.windowId))) return;

  // Group/restore events can arrive after a later regrouping has completed.
  if ('groupId' in changeInfo) {
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (!current) return;
    tab = current;
  }

  // The move owns placement until it can reconcile the destination and source tree.
  if (internalActiveTabMoves.has(tabId) && state.tabs[tabId]?.windowId !== tab.windowId) return;

  if (!historyRestoredTabs.has(tabId) && await tryRestoreClosedLayout(tab)) return;
  if (await tryRestorePendingTab(tab)) return;

  const prev = state.tabs[tabId];
  // An update can finish before the asynchronous creation listener. Apply the
  // same source and placement rules instead of installing an unrelated root.
  if (!prev) {
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (!current) return;
    if (!state.tabs[tabId]) await registerNewTab(current);
    if (state.tabs[tabId] && (changeInfo.status === 'complete' || changeInfo.url)) {
      await runDomTagging(tabId);
    }
    return;
  }
  const urlChanged = Boolean(changeInfo.url && changeInfo.url !== prev?.url);

  // A loading placeholder can arrive before Chrome supplies the link's opener.
  // Resolve it once on navigation; later updates must respect manual tree moves.
  if (urlChanged && (!prev.url || prev.url === 'about:blank') &&
    prev.parentTabId === null && !prev.createdFrom &&
    !historyRestoredTabs.has(tabId) && !pendingChildParentMap.has(tabId) &&
    tab.openerTabId !== undefined && tab.openerTabId !== tabId &&
    state.tabs[tab.openerTabId]?.windowId === tab.windowId) {
    await registerNewTab(tab);
    if (state.tabs[tabId]) await runDomTagging(tabId);
    return;
  }

  let workspaceId = prev?.workspaceId ?? null;
  let parentTabId = prev?.parentTabId ?? null;

  if ('groupId' in changeInfo && !internalActiveTabMoves.has(tabId)) {
    const pendingGrouping = internalGroupingTabs.get(tabId);
    if (pendingGrouping) {
      if (pendingGrouping.workspaceId === null) {
        // Late native inheritance must not undo an explicit ungroup operation.
        workspaceId = null;
        if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE) await ungroupChromeTab(tabId);
      } else {
        const nativeWorkspace = tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE
          ? undefined : findWorkspaceByChromeGroup(tab.groupId);
        const ungrouped = tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE;
        workspaceId = nativeWorkspace?.id ?? (ungrouped && !pendingGrouping.active ? null : pendingGrouping.workspaceId);
      }
      if (parentTabId !== null && state.tabs[parentTabId]?.workspaceId !== workspaceId) parentTabId = null;
    } else {
      const hasNativeGroup = tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE;
      const wsFromGroup = hasNativeGroup
        ? findWorkspaceByChromeGroup(tab.groupId)?.id ?? workspaceId
        : null;
      if (wsFromGroup !== workspaceId) {
        workspaceId = wsFromGroup;
        if (parentTabId !== null && state.tabs[parentTabId]?.workspaceId !== workspaceId) {
          parentTabId = null;
        }
      }
    }
  }

  const next = tabFromChrome(tab, prev, workspaceId, parentTabId);
  if (urlChanged) {
    const inherited = duplicatedInheritedTags.get(tabId);
    if (inherited && next.url === inherited.url) {
      next.autoTag = { ...inherited.tag };
    } else {
      duplicatedInheritedTags.delete(tabId);
      next.autoTag = isTrackableUrl(next.url)
        ? evaluateTagRules(next.url, next.title, state.settings.tagRules)
        : null;
    }
  }
  updateNativeTabPlacement(next);

  if (urlChanged && isPlaceholderUrl(prev.url) && isTrackableUrl(next.url)) {
    const deduped = await tryDeduplicateTab(tabId, next.url);
    if (deduped) return;
  }

  persistAndBroadcast();

  if (changeInfo.status === 'complete' || urlChanged) {
    await runDomTagging(tabId);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId, removeInfo) => {
  if (historyReplaying) {
    await tabCloseFocus.removed(tabId, removeInfo.windowId, true);
    return;
  }
  await ensureInitialized();
  if (historyReplaying) return;
  if (trackedWindowIds.has(removeInfo.windowId)) {
    await tabCloseFocus.removed(tabId, removeInfo.windowId,
      removeInfo.isWindowClosing || dedupReturnWindows.has(removeInfo.windowId));
    const activeTabId = tabCloseFocus.activeTab(removeInfo.windowId);
    if (!removeInfo.isWindowClosing && activeTabId !== undefined && state.tabs[activeTabId]) {
      for (const node of Object.values(state.tabs)) {
        if (node.windowId === removeInfo.windowId) node.active = node.tabId === activeTabId;
      }
    }
  }
  externalTabReturn.removed(tabId);
  clearDomTagRetry(tabId);
  duplicatedInheritedTags.delete(tabId);
  const removed = state.tabs[tabId];
  if (!removed) {
    persistAndBroadcast();
    return;
  }

  if (explicitlyClosingTabs.has(tabId) || (removed.workspaceId && archivingWorkspaces.has(removed.workspaceId))) return;

  // Keep snapshots until windows.onRemoved either archives them or saves them
  // for restart recovery. A timeout here could erase the layout during shutdown.
  if (removeInfo.isWindowClosing && trackedWindowIds.has(removeInfo.windowId)) {
    return;
  }

  const beforeClose = clone(state);
  removeTabFromTree(state.tabs, tabId, findWorkspaceById(removed.workspaceId));
  persistAndBroadcast();
  await rememberClosedLayout(beforeClose, tabId);
});

chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (!trackedWindowIds.has(windowId)) return;
  if (!(await tabCloseFocus.activated(tabId, windowId))) return;
  externalTabReturn.activated(tabId, windowId, dedupReturnWindows.has(windowId));
  for (const node of Object.values(state.tabs)) {
    if (node.windowId === windowId) {
      node.active = node.tabId === tabId;
    }
  }
  if (state.tabs[tabId]) {
    state.tabs[tabId].lastAccessed = Date.now();
    lastActiveWorkspaceByWindow.set(windowId, state.tabs[tabId].workspaceId);
  }
  persistAndBroadcast();
});

chrome.tabs.onMoved.addListener(async (tabId, { toIndex }) => {
  await ensureInitialized();
  if (historyReplaying || internalMovingTabs.has(tabId) || internalGroupingTabs.has(tabId)) return;
  if (state.tabs[tabId]) {
    if (positionLockedTabIds(state.tabs).has(tabId)) return;
    state.tabs[tabId].order = toIndex;
    persistAndBroadcast();
  }
});

chrome.tabs.onAttached.addListener(async (tabId, { newWindowId }) => {
  await ensureInitialized();
  if (historyReplaying || internalActiveTabMoves.has(tabId)) return;
  externalTabReturn.moved(tabId);
  tabCloseFocus.forget(tabId);

  const isTracked = await ensureWindowTracked(newWindowId);
  const live = await chrome.tabs.get(tabId).catch(() => null);
  if (!live || live.windowId !== newWindowId || internalActiveTabMoves.has(tabId)) return;
  const node = state.tabs[tabId];
  if (!isTracked) {
    if (node) {
      removeTabFromTree(state.tabs, tabId, findWorkspaceById(node.workspaceId));
      persistAndBroadcast();
    }
    return;
  }

  const target = live.groupId === undefined ? undefined : findWorkspaceByChromeGroup(live.groupId);
  if (target) target.windowId = newWindowId;
  const parent = node?.parentTabId == null ? undefined : state.tabs[node.parentTabId];
  // A native group move can report children before other tabs in that group.
  const parentId = parent && parent.workspaceId === (target?.id ?? null) && (target || parent.windowId === newWindowId)
    ? parent.tabId : null;
  updateNativeTabPlacement({ ...tabFromChrome(live, node, target?.id ?? null, parentId), order: live.index });
  persistAndBroadcast();
});

// ==================== Chrome Windows Listeners ====================

chrome.windows.onCreated.addListener(async (win) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (!isTrackedNormalWindow(win)) return;
  registerTrackedWindow(win.id, Boolean(win.focused));
  persistAndBroadcast();
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  if (!trackedWindowIds.has(windowId)) return;
  for (const id of trackedWindowIds) {
    windowFocusedMap.set(id, id === windowId);
  }
  rebuildStateWindows();
  broadcast({ type: 'STATE_UPDATED', state });
});

chrome.windows.onRemoved.addListener(async (windowId) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (!trackedWindowIds.has(windowId)) return;
  externalTabReturn.removedWindow(windowId);
  tabCloseFocus.removedWindow(windowId);
  // The source can also be closed by the user immediately after an undo.
  // Suppress archival only when the browser confirms the moved tabs survived.
  const operations = internalMovingSourceWindows.get(windowId);
  if (operations?.size) {
    const movingIds = new Set([...operations.values()].flat());
    const live = await chrome.tabs.query({}).catch(() => []);
    const movedAway = new Set(live.filter(tab => tab.id !== undefined && movingIds.has(tab.id) &&
      tab.windowId !== windowId).map(tab => tab.id));
    if (movedAway.size && Object.values(state.tabs).filter(tab => tab.windowId === windowId)
      .every(tab => movedAway.has(tab.tabId))) {
      trackedWindowIds.delete(windowId);
      windowOrderMap.delete(windowId);
      windowFocusedMap.delete(windowId);
      lastActiveWorkspaceByWindow.delete(windowId);
      persistAndBroadcast();
      return;
    }
  }

  const remainingWins = (await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => []))
    .filter((w) => isTrackedNormalWindow(w) && w.id !== windowId);

  // Only auto-archive workspaces when closing one of multiple windows.
  // When closing the last window (e.g. quitting Chrome), keep workspaces intact for restart recovery.
  if (remainingWins.length > 0) {
    const windowWorkspaces = state.workspaces.filter(ws => ws.windowId === windowId && !archivingWorkspaces.has(ws.id));
    const removeWsIds = new Set<string>();
    for (const ws of windowWorkspaces) {
      const wsTabs = getWorkspaceTabs(ws.id).filter(tab => !explicitlyClosingTabs.has(tab.tabId));
      if (wsTabs.length > 0 || (ws.recoveryTabs?.length ?? 0) > 0 || ws.todos.length > 0 ||
        ws.dividers.length > 0 || (ws.stashedImages?.length ?? 0) > 0) {
        const archive = buildArchiveFromWorkspace(ws, wsTabs);
        state.archives.unshift(archive);
      }
      removeWsIds.add(ws.id);
    }
    if (removeWsIds.size > 0) {
      state.workspaces = state.workspaces.filter((w) => !removeWsIds.has(w.id));
    }
  } else {
    for (const ws of state.workspaces.filter(ws => ws.windowId === windowId && !archivingWorkspaces.has(ws.id))) {
      ws.recoveryTabs = [...(ws.recoveryTabs ?? []),
        ...getWorkspaceTabs(ws.id).filter(tab => !explicitlyClosingTabs.has(tab.tabId))];
    }
  }

  const ungroupedClosingTabs = Object.values(state.tabs).filter(tab =>
    tab.windowId === windowId && tab.workspaceId === null && !explicitlyClosingTabs.has(tab.tabId));
  const ungroupedRecoveryTabs = [...new Map([...(state.ungroupedRecoveryTabs ?? []), ...ungroupedClosingTabs]
    .map(tab => [tab.tabId, tab])).values()].filter(tab => !isOwnExtensionPage(tab.url, chrome.runtime.id));
  state.ungroupedRecoveryTabs = ungroupedRecoveryTabs.length ? ungroupedRecoveryTabs : undefined;

  for (const [tidStr, node] of Object.entries(state.tabs)) {
    if (node.windowId === windowId) {
      delete state.tabs[Number(tidStr)];
    }
  }

  trackedWindowIds.delete(windowId);
  windowOrderMap.delete(windowId);
  windowFocusedMap.delete(windowId);
  lastActiveWorkspaceByWindow.delete(windowId);

  persistAndBroadcast(true);
});

// ==================== Chrome TabGroups Listeners ====================

chrome.tabGroups.onCreated.addListener(async (eventGroup) => {
  await ensureInitialized();
  if (historyReplaying || internalGroupCreateDepth > 0 || internalGroupOps.has(eventGroup.id)) return;
  if (!(await ensureWindowTracked(eventGroup.windowId)) || findWorkspaceByChromeGroup(eventGroup.id)) return;
  if (state.workspaces.some(ws => ws.chromeGroupId === null && ws.recoveryTabs?.length)) {
    if (!recoveringWorkspaceTabs) await syncWithBrowser(true);
    return;
  }

  const members = await chrome.tabs.query({ groupId: eventGroup.id });
  // A title update can arrive while the native members are being queried.
  const group = await chrome.tabGroups.get(eventGroup.id).catch(() => null);
  if (!group || historyReplaying || findWorkspaceByChromeGroup(group.id) || internalGroupOps.has(group.id)) return;
  const ws = createWorkspaceObject(
    group.title || '未命名工作区',
    chromeColorToWorkspaceColor(group.color),
    group.id,
    group.windowId
  );
  state.workspaces.push(ws);
  for (const tab of members) {
    if (tab.id === undefined || tab.groupId !== group.id || tab.windowId !== group.windowId ||
      internalActiveTabMoves.has(tab.id) || internalGroupingTabs.has(tab.id)) continue;
    const previous = state.tabs[tab.id];
    updateNativeTabPlacement(tabFromChrome(tab, previous, ws.id, null, false));
  }
  persistAndBroadcast();
});

chrome.tabGroups.onUpdated.addListener(async (group) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (internalGroupOps.has(group.id)) return;
  if (!trackedWindowIds.has(group.windowId)) return;
  if (!recoveringWorkspaceTabs && state.workspaces.some(ws => ws.chromeGroupId === null && ws.recoveryTabs?.length && ws.name === group.title)) {
    await syncWithBrowser(true);
  }
  const ws = findWorkspaceByChromeGroup(group.id);
  if (!ws) return;

  ws.windowId = group.windowId;
  if (group.title && group.title !== ws.name) {
    ws.name = group.title;
    ws.updatedAt = Date.now();
  }
  // Keep the sidebar in sync with edits made in Chrome's native group menu.
  // Several workspace colors share a Chrome color; preserve the finer choice
  // when Chrome reports the same color during a rename or collapse event.
  if (getColorSpec(ws.color).chromeColor !== group.color) {
    ws.color = chromeColorToWorkspaceColor(group.color);
    ws.updatedAt = Date.now();
  }
  persistAndBroadcast();
});

chrome.tabGroups.onRemoved.addListener(async (group) => {
  await ensureInitialized();
  if (historyReplaying) return;
  // Moving an entire native group emits removed/created for the same group ID.
  // The removal belongs to its old window; keep its workspace and tree when
  // Chrome already exposes that group in the destination window.
  const live = await chrome.tabGroups.get(group.id).catch(() => null);
  if (historyReplaying) return;
  const ws = findWorkspaceByChromeGroup(group.id);
  if (!ws) return;
  if (live) {
    ws.windowId = live.windowId;
    persistAndBroadcast();
    return;
  }
  // Keep workspace alive even when its Chrome group disappears
  ws.chromeGroupId = null;
  persistAndBroadcast();
});

// ==================== Runtime Message Handler ====================

async function executeMessage(msg: RuntimeMessage, restoreSource?: Snapshot): Promise<unknown> {
  await ensureInitialized();
  const protectionError = tabProtectionError(state, msg);
  if (protectionError) return { ok: false, error: protectionError };

  switch (msg.type) {
    case 'RECOVER_WORKSPACE_TABS':
      return recoverWorkspaceTabs(msg.workspaceId);
    case 'UNDO':
    case 'REDO':
      return replayHistory(msg.type === 'UNDO' ? 'undo' : 'redo');

    case 'CREATE_WORKSPACE_WITH_TAB': {
      if (!state.tabs[msg.tabId]) return { ok: false };
      const created = await executeMessage({ type: 'CREATE_WORKSPACE', windowId: msg.windowId }) as { ok: boolean; workspace: Workspace };
      const moved = await executeMessage({ type: 'MOVE_TAB', tabId: msg.tabId, targetWorkspaceId: created.workspace.id, targetParentTabId: null }) as { ok: boolean };
      return { ...moved, workspace: created.workspace };
    }

    case 'GET_STATE':
      await checkSedentaryTimers();
      state.recentReturnTabs = externalTabReturn.recentTargets(state.tabs);
      return { ok: true, state };

    case 'RETRY_SAVE':
      return { ok: true };

    case 'RECOVER_UNGROUPED_TABS':
      return recoverUngroupedTabs();

    case 'LIST_SNAPSHOTS':
      return { ok: true, ...await snapshotStore.list() };

    case 'GET_SNAPSHOT':
      return { ok: true, snapshot: await snapshotStore.get(msg.snapshotId) };

    case 'CONFIGURE_SNAPSHOTS':
      await snapshotStore.configure(msg.intervalMinutes);
      await ensureSnapshotAlarm();
      return { ok: true };

    case 'CREATE_SNAPSHOT': {
      if (msg.scheduled && (await snapshotStore.list()).intervalMinutes === 0) return { ok: true, skipped: true };
      const snapshot = await snapshotStore.capture(state, msg.scheduled ? 'scheduled' : 'manual',
        msg.scheduled ? '定时快照' : '手动快照');
      return { ok: true, snapshot };
    }

    case 'RESTORE_SNAPSHOT':
      return restoreSnapshotCopy(restoreSource ?? await snapshotStore.get(msg.snapshotId), msg);

    case 'RETURN_TO_RECENT_TAB': {
      const recent = externalTabReturn.recentTargets(state.tabs)[msg.windowId] ?? [];
      const targetId = msg.tabId !== undefined
        ? (recent.includes(msg.tabId) ? msg.tabId : undefined)
        : recent[0];
      if (targetId === undefined || !trackedWindowIds.has(msg.windowId)) {
        return { ok: false, error: '暂无可返回的标签页' };
      }
      try {
        // Recheck browser state: the target may have closed or moved since the
        // last broadcast. Never activate a tab in another window.
        const target = await chrome.tabs.get(targetId);
        if (target.windowId !== msg.windowId || target.incognito) {
          externalTabReturn.removed(targetId);
          persistAndBroadcast();
          return { ok: false, error: '原标签页已关闭或移到其他窗口' };
        }
        await chrome.tabs.update(targetId, { active: true });
        externalTabReturn.activated(targetId, msg.windowId);
        for (const tab of Object.values(state.tabs)) {
          if (tab.windowId === msg.windowId) tab.active = tab.tabId === targetId;
        }
        const node = state.tabs[targetId];
        const ws = node?.workspaceId ? findWorkspaceById(node.workspaceId) : undefined;
        if (ws) { ws.collapsed = false; ws.activeTab = 'tree'; }
        persistAndBroadcast();
        if (node) broadcast({ type: 'LOCATE_TAB_EFFECT', tabId: targetId,
          workspaceId: node.workspaceId, windowId: msg.windowId });
        return { ok: true };
      } catch {
        // Keep a still-live destination retryable when activation alone fails.
        const target = await chrome.tabs.get(targetId).catch(() => undefined);
        if (!target || target.windowId !== msg.windowId) externalTabReturn.removed(targetId);
        persistAndBroadcast();
        return { ok: false, error: target ? '返回未完成，请重试' : '原标签页已关闭' };
      }
    }

    case 'CREATE_WORKSPACE': {
      const targetWindowId = (await getDefaultTargetWindowId(msg.windowId)) ?? null;
      const ws = createWorkspaceObject(
        msg.name || `工作区 ${state.workspaces.length + 1}`,
        msg.color,
        null,
        targetWindowId
      );
      state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
      state.workspaces.push(ws);
      state.panelOrder.push({ kind: 'workspace', id: ws.id });
      persistAndBroadcast(true);
      return { ok: true, workspace: ws };
    }

    case 'MOVE_WORKSPACE_TO_WINDOW': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      if (!(await ensureWindowTracked(msg.targetWindowId))) return { ok: false };
      if (ws.windowId === msg.targetWindowId) return { ok: true };

      const wsTabs = getWorkspaceTabs(ws.id);
      const wsTabIds = wsTabs.map((t) => t.tabId);
      if (wsTabIds.length > 0) {
        if (!(await moveTabsToWindow(wsTabIds, msg.targetWindowId))) return { ok: false, error: '浏览器未能移动工作区' };
      }
      ws.chromeGroupId = null;
      ws.windowId = msg.targetWindowId;
      ws.updatedAt = Date.now();
      if (wsTabIds.length > 0) {
        await syncTabsToChromeGroup(ws, wsTabIds);
        await syncWorkspaceChromeTabOrder(ws);
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'UPDATE_WORKSPACE': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      Object.assign(ws, msg.patch, { updatedAt: Date.now() });
      if (ws.chromeGroupId !== null && (msg.patch.name !== undefined || msg.patch.color !== undefined)) {
        internalGroupOps.add(ws.chromeGroupId);
        try {
          await chrome.tabGroups.update(ws.chromeGroupId, {
            title: ws.name,
            color: getColorSpec(ws.color).chromeColor,
          });
        } catch {
          ws.chromeGroupId = null;
        } finally {
          const gid = ws.chromeGroupId;
          if (gid !== null) setTimeout(() => internalGroupOps.delete(gid), 400);
        }
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'REORDER_WORKSPACE': {
      if (msg.workspaceId === msg.targetWorkspaceId) return { ok: false };
      const order = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
      const fromIdx = order.findIndex((r) => r.kind === 'workspace' && r.id === msg.workspaceId);
      const targetExists = order.some((r) => r.kind === 'workspace' && r.id === msg.targetWorkspaceId);
      if (fromIdx === -1 || !targetExists) return { ok: false };
      const [moved] = order.splice(fromIdx, 1);
      const targetIdx = order.findIndex((r) => r.kind === 'workspace' && r.id === msg.targetWorkspaceId);
      if (targetIdx === -1) return { ok: false };
      const insertIdx = msg.position === 'before' ? targetIdx : targetIdx + 1;
      order.splice(insertIdx, 0, moved);
      state.panelOrder = order;
      syncWorkspaceArrayOrderFromPanelOrder();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'REORDER_PANEL_ITEM': {
      if (isSamePanelItem(msg.item, msg.target)) return { ok: false };
      const order = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
      const fromIdx = order.findIndex((r) => isSamePanelItem(r, msg.item));
      const targetExists = order.some((r) => isSamePanelItem(r, msg.target));
      if (fromIdx === -1 || !targetExists) return { ok: false };
      const [moved] = order.splice(fromIdx, 1);
      const targetIdx = order.findIndex((r) => isSamePanelItem(r, msg.target));
      if (targetIdx === -1) return { ok: false };
      const insertIdx = msg.position === 'before' ? targetIdx : targetIdx + 1;
      order.splice(insertIdx, 0, moved);
      state.panelOrder = order;
      syncWorkspaceArrayOrderFromPanelOrder();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'CREATE_WIDGET': {
      const widget = createWidgetObject(msg.widgetType, msg.name, msg.color);
      state.widgets.unshift(widget);
      state.panelOrder.unshift({ kind: 'widget', id: widget.id });
      persistAndBroadcast(true);
      return { ok: true, widget };
    }

    case 'UPDATE_WIDGET': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget) return { ok: false };
      if (typeof msg.patch.name === 'string') {
        const trimmed = msg.patch.name.trim();
        if (trimmed) widget.name = trimmed;
      }
      if (msg.patch.color) {
        widget.color = msg.patch.color;
      }
      if (msg.patch.config && widget.type === 'sedentary') {
        const prevMinutes = widget.config.intervalMinutes;
        widget.config = sanitizeSedentaryConfig({
          ...widget.config,
          ...(msg.patch.config as Partial<SedentaryConfig>),
        });
        if (
          widget.config.intervalMinutes !== prevMinutes &&
          widget.runtime.status === 'running' &&
          widget.runtime.startedAt
        ) {
          const now = Date.now();
          const newIntervalMs = getSedentaryIntervalMs(widget.config);
          const candidateDueAt = widget.runtime.startedAt + newIntervalMs;
          const nextDueAt = candidateDueAt > now ? candidateDueAt : now + newIntervalMs;
          widget.runtime.dueAt = nextDueAt;
          widget.runtime.nextReminderAt = nextDueAt;
          scheduleSedentaryAlarm(widget);
        }
      } else if (msg.patch.config && widget.type === 'quickLinks') {
        widget.config = sanitizeQuickLinksConfig({
          ...widget.config,
          ...(msg.patch.config as Partial<QuickLinksConfig>),
        });
      }
      widget.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true, widget };
    }

    case 'DELETE_WIDGET': {
      const idx = state.widgets.findIndex((w) => w.id === msg.widgetId);
      if (idx === -1) return { ok: false };
      chrome.alarms.clear(sedentaryAlarmName(msg.widgetId)).catch(() => {});
      chrome.notifications.clear(sedentaryNotificationId(msg.widgetId));
      state.widgets.splice(idx, 1);
      state.panelOrder = state.panelOrder.filter(
        (ref) => !(ref.kind === 'widget' && ref.id === msg.widgetId)
      );
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'QUICK_LINK_ADD': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return { ok: false };
      const normalizedUrl = normalizeQuickLinkUrl(msg.link.url);
      if (!normalizedUrl) return { ok: false, error: 'invalid_url' };

      const targetKey = getCanonicalUrlKey(normalizedUrl, true);
      const exists = widget.links.some(
        (item) => getCanonicalUrlKey(item.url, true) === targetKey
      );
      if (exists) {
        return { ok: false, duplicate: true };
      }

      const now = Date.now();
      const newItem: QuickLinkItem = {
        id: uid('ql'),
        title: deriveQuickLinkTitle(normalizedUrl, msg.link.title),
        url: normalizedUrl,
        favIconUrl: msg.link.favIconUrl?.trim() || undefined,
        customIcon: msg.link.customIcon?.trim() || undefined,
        createdAt: now,
      };
      widget.links.push(newItem);
      widget.updatedAt = now;
      persistAndBroadcast(true);
      return { ok: true, link: newItem };
    }

    case 'QUICK_LINK_UPDATE': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return { ok: false };
      const item = widget.links.find((l) => l.id === msg.linkId);
      if (!item) return { ok: false };

      let nextUrl = item.url;
      if (typeof msg.patch.url === 'string') {
        const normalizedUrl = normalizeQuickLinkUrl(msg.patch.url);
        if (!normalizedUrl) return { ok: false, error: 'invalid_url' };
        const targetKey = getCanonicalUrlKey(normalizedUrl, true);
        const dup = widget.links.some(
          (other) => other.id !== item.id && getCanonicalUrlKey(other.url, true) === targetKey
        );
        if (dup) return { ok: false, duplicate: true };
        nextUrl = normalizedUrl;
      }

      item.url = nextUrl;
      if (typeof msg.patch.title === 'string') {
        item.title = deriveQuickLinkTitle(nextUrl, msg.patch.title);
      }
      if ('favIconUrl' in msg.patch) {
        item.favIconUrl = msg.patch.favIconUrl?.trim() || undefined;
      }
      if ('customIcon' in msg.patch) {
        item.customIcon = msg.patch.customIcon?.trim() || undefined;
      }
      widget.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true, link: item };
    }

    case 'QUICK_LINK_DELETE': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return { ok: false };
      const idx = widget.links.findIndex((l) => l.id === msg.linkId);
      if (idx === -1) return { ok: false };
      widget.links.splice(idx, 1);
      widget.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'QUICK_LINK_REORDER': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return { ok: false };
      if (msg.linkId === msg.targetLinkId) return { ok: true };
      const srcIdx = widget.links.findIndex((l) => l.id === msg.linkId);
      if (srcIdx === -1) return { ok: false };
      const [moved] = widget.links.splice(srcIdx, 1);
      const targetIdx = widget.links.findIndex((l) => l.id === msg.targetLinkId);
      if (targetIdx === -1) {
        widget.links.splice(srcIdx, 0, moved);
        return { ok: false };
      }
      const insertIdx = msg.position === 'before' ? targetIdx : targetIdx + 1;
      widget.links.splice(insertIdx, 0, moved);
      widget.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'QUICK_LINK_IMPORT': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return { ok: false, added: 0, skipped: 0 };
      const existingKeys = new Set(
        widget.links.map((item) => getCanonicalUrlKey(item.url, true))
      );
      const now = Date.now();
      let added = 0;
      let skipped = 0;

      for (const raw of msg.links) {
        if (!raw || typeof raw.url !== 'string') {
          skipped++;
          continue;
        }
        const normalizedUrl = normalizeQuickLinkUrl(raw.url);
        if (!normalizedUrl) {
          skipped++;
          continue;
        }
        const key = getCanonicalUrlKey(normalizedUrl, true);
        if (existingKeys.has(key)) {
          skipped++;
          continue;
        }
        existingKeys.add(key);
        widget.links.push({
          id: uid('ql'),
          title: deriveQuickLinkTitle(normalizedUrl, raw.title),
          url: normalizedUrl,
          favIconUrl: raw.favIconUrl?.trim() || undefined,
          customIcon: raw.customIcon?.trim() || undefined,
          createdAt: now,
        });
        added++;
      }

      if (added > 0) {
        widget.updatedAt = now;
        persistAndBroadcast(true);
      }
      return { ok: true, added, skipped };
    }

    case 'OPEN_QUICK_LINK': {
      const normalizedUrl = normalizeQuickLinkUrl(msg.url);
      if (!normalizedUrl) return { ok: false };
      await chrome.tabs.create({
        url: normalizedUrl,
        active: msg.active !== false,
      });
      return { ok: true };
    }

    case 'SEDENTARY_ACTION': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'sedentary') return { ok: false };
      const result = applySedentaryAction(widget, msg.action, Date.now());
      persistAndBroadcast(true);
      return { ok: true, widget, counted: result.counted };
    }

    case 'SET_ALL_WORKSPACES_COLLAPSED': {
      const now = Date.now();
      for (const ws of state.workspaces) {
        if (msg.windowId !== undefined && ws.windowId !== msg.windowId) continue;
        if (ws.collapsed !== msg.collapsed) {
          ws.collapsed = msg.collapsed;
          ws.updatedAt = now;
        }
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'DELETE_WORKSPACE': {
      const idx = state.workspaces.findIndex((w) => w.id === msg.workspaceId);
      if (idx === -1) return { ok: false };
      const ws = state.workspaces[idx];
      const wsTabs = getWorkspaceTabs(ws.id);
      const ids = wsTabs.map(tab => tab.tabId);
      if (msg.closeTabs) {
        const closed = await closeBrowserTabs(ids);
        if (closed.length !== ids.length) {
          for (const id of closed) removeTabFromTree(state.tabs, id, ws);
          persistAndBroadcast(true);
          return { ok: false, error: '部分标签页未关闭，工作区仍保留' };
        }
        for (const id of closed) delete state.tabs[id];
      } else {
        for (const id of ids) internalGroupingTabs.delete(id);
        try {
          if (ids.length > 0) await chrome.tabs.ungroup(ids);
        } catch {
          return { ok: false };
        }
        for (const id of ids) {
          const tab = state.tabs[id];
          if (!tab) continue;
          tab.workspaceId = null;
          tab.parentTabId = null;
          tab.openedExternally = true;
        }
        if (ws.recoveryTabs?.length) {
          state.archives.unshift(buildArchiveFromWorkspace(ws, []));
        }
      }
      state.workspaces = state.workspaces.filter((w) => w.id !== msg.workspaceId);
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'ARCHIVE_WORKSPACE': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      const tabs = getWorkspaceTabs(ws.id);
      const archive = buildArchiveFromWorkspace(ws, tabs);
      archivingWorkspaces.add(ws.id);
      try {
        const closed = new Set(await closeBrowserTabs(tabs.map(tab => tab.tabId)));
        for (const id of closed) delete state.tabs[id];
        if (closed.size !== tabs.length) {
          if (closed.size) {
            ws.recoveryTabs = [...(ws.recoveryTabs ?? []), ...tabs.filter(tab => closed.has(tab.tabId))];
          }
          persistAndBroadcast(true);
          await persistState();
          return { ok: false, error: '部分标签页未关闭。已关闭的链接保留在工作区，可继续归档或恢复' };
        }
        state.archives.unshift(archive);
        state.workspaces = state.workspaces.filter(item => item.id !== ws.id);
        persistAndBroadcast(true);
        return { ok: true, archive };
      } finally {
        archivingWorkspaces.delete(ws.id);
      }
    }

    case 'RESTORE_ARCHIVE': {
      const arc = state.archives.find(item => item.id === msg.archiveId);
      if (!arc) return { ok: false };
      const selected = msg.tabIds ? new Set(msg.tabIds) : null;
      const tabs = selected ? arc.tabs.filter(tab => selected.has(tab.id)) : arc.tabs;
      if (selected && !tabs.length) return { ok: false, error: '所选标签页已不存在' };
      const tabIds = tabs.map(tab => tab.id);
      let ws = state.workspaces.find(item => item.archiveRestore?.archiveId === arc.id &&
        item.archiveRestore.tabIds.length === tabIds.length &&
        item.archiveRestore.tabIds.every((id, index) => id === tabIds[index]));

      if (!ws) {
        const windowId = await getDefaultTargetWindowId(msg.windowId);
        if (windowId === undefined) return { ok: false, error: '请先打开一个普通浏览器窗口' };
        ws = createWorkspaceObject(arc.name, arc.color, null, windowId);
        ws.archiveRestore = { archiveId: arc.id, tabIds, deleteAfter: Boolean(msg.deleteAfter && tabs.length === arc.tabs.length) };
        ws.todos = arc.todos.map(todo => ({ ...todo }));
        ws.stashedImages = arc.stashedImages?.map(image => ({ ...image }));

        let nextId = Math.min(0, ...(state.ungroupedRecoveryTabs ?? []).map(tab => tab.tabId),
          ...state.workspaces.flatMap(item => (item.recoveryTabs ?? []).map(tab => tab.tabId))) - 1;
        const ids = new Map(tabIds.map(id => [id, nextId--]));
        const { id: workspaceId } = ws;
        ws.recoveryTabs = tabs.map((tab, order) => ({
          tabId: ids.get(tab.id)!, windowId, workspaceId, order,
          parentTabId: tab.parentId ? ids.get(tab.parentId) ?? null : null,
          url: tab.url, title: tab.title, favIconUrl: tab.favIconUrl,
          manualTag: tab.tag, autoTag: null, tagEmoji: normalizeTagEmojiId(tab.tagEmoji),
          positionPinned: tab.positionPinned === true, collapsed: tab.collapsed === true,
          active: false, audible: false, muted: false, discarded: false, openedExternally: false,
        }));

        const dividerIds = new Set((arc.dividers ?? []).map(divider => divider.id));
        const mapped: WorkspaceRootEntry[] = [];
        for (const entry of arc.rootOrder ?? []) {
          if (entry.kind === 'tab' && ids.has(entry.id)) mapped.push({ kind: 'tab', tabId: ids.get(entry.id)! });
          if (entry.kind === 'divider' && dividerIds.has(entry.id) &&
            (!selected || mapped.at(-1)?.kind === 'tab')) mapped.push({ kind: 'divider', id: entry.id });
        }
        if (selected && mapped.at(-1)?.kind === 'divider') mapped.pop();
        ws.rootOrder = mapped;
        const usedDividers = new Set(mapped.flatMap(entry => entry.kind === 'divider' ? [entry.id] : []));
        ws.dividers = (arc.dividers ?? []).filter(divider => usedDividers.has(divider.id)).map(divider => ({ ...divider }));
        state.workspaces.unshift(ws);
        state.panelOrder.unshift({ kind: 'workspace', id: ws.id });
      }

      const result = await recoverWorkspaceTabs(ws.id);
      return { ...result, workspace: ws };
    }

    case 'DELETE_ARCHIVE': {
      state.archives = state.archives.filter((a) => a.id !== msg.archiveId);
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'ADD_STASH_IMAGES':
    case 'DELETE_STASH_IMAGE': {
      const result = await updateImageStash(state, msg, () => saveAppState(state));
      if (result.ok) persistAndBroadcast(true);
      return result;
    }

    case 'ADD_TODO': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws || !msg.title.trim()) return { ok: false };
      const todoId = uid('todo');
      const now = Date.now();
      ws.todos.push({
        id: todoId,
        title: msg.title.trim(),
        completed: false,
        dueAt: msg.dueAt,
        isCountdown: msg.isCountdown,
        notified: false,
        createdAt: now,
      });
      if (msg.isCountdown && msg.dueAt && msg.dueAt > now) {
        chrome.alarms.create(todoAlarmName(todoId), { when: msg.dueAt }).catch(() => {});
      }
      ws.updatedAt = now;
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'UPDATE_TODO': {
      const ws = findWorkspaceById(msg.workspaceId);
      const todo = ws?.todos.find((t) => t.id === msg.todoId);
      if (!ws || !todo) return { ok: false };
      const { dueAt, ...restPatch } = msg.patch;
      Object.assign(todo, restPatch);
      if (dueAt === null) {
        delete todo.dueAt;
        todo.isCountdown = false;
        todo.notified = false;
      } else if (dueAt !== undefined) {
        if (dueAt !== todo.dueAt) {
          todo.notified = false;
        }
        todo.dueAt = dueAt;
      }
      if (todo.completed || !todo.dueAt || !todo.isCountdown) {
        chrome.alarms.clear(todoAlarmName(todo.id)).catch(() => {});
      } else if (todo.dueAt > Date.now()) {
        chrome.alarms.create(todoAlarmName(todo.id), { when: todo.dueAt }).catch(() => {});
      }
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'DELETE_TODO': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      ws.todos = ws.todos.filter((t) => t.id !== msg.todoId);
      chrome.alarms.clear(todoAlarmName(msg.todoId)).catch(() => {});
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'ACTIVATE_TAB': {
      const node = state.tabs[msg.tabId];
      if (!node) return { ok: false };
      await chrome.windows.update(node.windowId, { focused: true }).catch(() => {});
      await chrome.tabs.update(msg.tabId, { active: true }).catch(() => {});
      return { ok: true };
    }

    case 'SET_TABS_MUTED': {
      if (!Array.isArray(msg.tabIds) || typeof msg.muted !== 'boolean') return { ok: false };
      const results = await Promise.allSettled([...new Set(msg.tabIds)].map(async tabId => {
        if (!state.tabs[tabId]) throw new Error('标签页已关闭');
        // Recheck live status to preserve tabs muted manually since rendering.
        let tab = await chrome.tabs.get(tabId);
        const owned = tab.mutedInfo?.muted && tab.mutedInfo.extensionId === chrome.runtime.id;
        const shouldUpdate = msg.muted ? tab.audible && !tab.mutedInfo?.muted : owned;
        if (shouldUpdate) {
          tab = await chrome.tabs.update(tabId, { muted: msg.muted }) ?? await chrome.tabs.get(tabId);
        }
        const node = state.tabs[tabId];
        if (node) {
          node.audible = Boolean(tab.audible);
          node.muted = Boolean(tab.mutedInfo?.muted);
          node.mutedByExtension = Boolean(tab.mutedInfo?.muted && tab.mutedInfo.extensionId === chrome.runtime.id);
        }
        return Boolean(shouldUpdate);
      }));
      persistAndBroadcast();
      const failedCount = results.filter(result => result.status === 'rejected').length;
      const updatedCount = results.filter(result => result.status === 'fulfilled' && result.value).length;
      return { ok: failedCount === 0, updatedCount, failedCount };
    }

    case 'CREATE_WORKSPACE_TAB': {
      const ws = msg.workspaceId ? findWorkspaceById(msg.workspaceId) : undefined;
      if (msg.workspaceId && !ws) return { ok: false };

      let targetWindowId: number | undefined;
      let targetIndex: number | undefined;

      if (ws) {
        if (ws.windowId !== null && trackedWindowIds.has(ws.windowId)) {
          targetWindowId = ws.windowId;
        }
        const wsTabs = getWorkspaceTabs(ws.id);
        if (wsTabs.length > 0) {
          if (targetWindowId === undefined) {
            targetWindowId = wsTabs[0].windowId;
          }
          const sameWinTabs = wsTabs.filter((t) => t.windowId === targetWindowId);
          if (sameWinTabs.length > 0) {
            targetIndex = Math.max(...sameWinTabs.map((t) => t.order)) + 1;
          }
        }
      }

      if (targetWindowId === undefined) {
        targetWindowId = await getDefaultTargetWindowId(msg.windowId);
      }

      try {
        const createProps: chrome.tabs.CreateProperties = { active: true };
        if (targetWindowId !== undefined) createProps.windowId = targetWindowId;
        if (targetIndex !== undefined) createProps.index = targetIndex;

        const created = await chrome.tabs.create(createProps);
        if (created.id === undefined) return { ok: false };

        const node = tabFromChrome(
          created,
          state.tabs[created.id],
          msg.workspaceId,
          null,
          msg.workspaceId === null
        );
        state.tabs[created.id] = node;

        if (ws) {
          ws.collapsed = false;
          ws.activeTab = 'tree';
          ws.updatedAt = Date.now();
          appendTabToRootOrder(ws, created.id);
          await syncTabsToChromeGroup(ws, [created.id]);
        } else {
          // The create snapshot may precede Chrome's inherited group update.
          // Explicit ungrouped creation must also clear the browser's group.
          await ungroupChromeTab(created.id);
        }

        if (created.windowId !== undefined) {
          lastActiveWorkspaceByWindow.set(created.windowId, msg.workspaceId);
          await chrome.windows.update(created.windowId, { focused: true }).catch(() => {});
        }

        persistAndBroadcast(true);
        return { ok: true, tabId: created.id };
      } catch {
        return { ok: false };
      }
    }

    case 'CREATE_SIBLING_TAB':
    case 'CREATE_CHILD_TAB': {
      const source = state.tabs[msg.type === 'CREATE_SIBLING_TAB' ? msg.sourceTabId : msg.parentTabId];
      if (!source) return { ok: false };
      const sibling = msg.type === 'CREATE_SIBLING_TAB';
      const parentTabId = sibling ? source.parentTabId : source.tabId;
      // Both siblings and new last children follow the source's entire subtree.
      const subtree = new Set([source.tabId]);
      let size = 0;
      while (size !== subtree.size) {
        size = subtree.size;
        for (const tab of Object.values(state.tabs)) {
          if (tab.parentTabId !== null && subtree.has(tab.parentTabId)) subtree.add(tab.tabId);
        }
      }
      try {
        const browserTabs = await chrome.tabs.query({ windowId: source.windowId });
        const indexes = browserTabs.filter(t => t.id !== undefined && subtree.has(t.id)).map(t => t.index);
        const index = indexes.length ? Math.max(...indexes) + 1 : undefined;
        const created = await chrome.tabs.create({ windowId: source.windowId, index, active: true });
        if (created.id === undefined) return { ok: false };
        const context = {
          workspaceId: source.workspaceId,
          parentTabId,
          createdFrom: sibling ? { tabId: source.tabId, title: source.title || source.url || '新标签页' } : undefined,
        };
        pendingChildParentMap.set(created.id, context);
        // onCreated may run before or after the create promise resolves.
        setTimeout(() => pendingChildParentMap.delete(created.id!), 5000);
        const node = tabFromChrome(created, state.tabs[created.id], source.workspaceId, parentTabId, false);
        node.createdFrom = context.createdFrom;
        state.tabs[created.id] = node;
        if (sibling) positionSiblingOrder(source.workspaceId, parentTabId, created.id, source.tabId, 'after');
        else {
          appendChildTabOrder(created.id);
          if (state.tabs[source.tabId]) state.tabs[source.tabId].collapsed = false;
        }
        if (source.workspaceId) {
          const ws = findWorkspaceById(source.workspaceId);
          if (ws) {
            ws.collapsed = false;
            ws.activeTab = 'tree';
            if (sibling && parentTabId === null) insertTabInRootOrder(ws, created.id, source.tabId, 'after');
            await syncTabsToChromeGroup(ws, [created.id]);
          }
        }
        persistAndBroadcast(true);
        return { ok: true, tabId: created.id };
      } catch {
        return { ok: false };
      }
    }

    case 'DUPLICATE_TAB': {
      const source = state.tabs[msg.tabId];
      if (!source) return { ok: false };

      try {
        const duplicated = await chrome.tabs.duplicate(msg.tabId);
        if (!duplicated || duplicated.id === undefined) return { ok: false };

        markTabSkipDedup(duplicated.id);
        const node = tabFromChrome(
          duplicated,
          state.tabs[duplicated.id],
          source.workspaceId,
          source.parentTabId,
          false
        );
        applyDuplicatedTagInheritance(
          duplicated.id,
          node,
          source.url,
          source.manualTag,
          source.autoTag,
          source.tagEmoji ?? null
        );
        state.tabs[duplicated.id] = node;

        // A duplicate is always the next sibling, including ungrouped root tabs.
        positionSiblingOrder(
          source.workspaceId,
          source.parentTabId,
          duplicated.id,
          source.tabId,
          'after'
        );

        if (source.workspaceId) {
          const ws = findWorkspaceById(source.workspaceId);
          if (ws) {
            if (source.parentTabId === null) {
              insertTabInRootOrder(ws, duplicated.id, source.tabId, 'after');
            }
            if (duplicated.groupId === undefined || duplicated.groupId === TAB_GROUP_NONE) {
              await syncTabsToChromeGroup(ws, [duplicated.id]);
            }
          }
        }

        persistAndBroadcast(true);
        return { ok: true, tabId: duplicated.id };
      } catch {
        return { ok: false };
      }
    }

    case 'CLOSE_TAB': {
      if (!state.tabs[msg.tabId]) return { ok: false };
      const ids = msg.includeSubtree ? collectSubtreeIds(state.tabs, msg.tabId) : [msg.tabId];
      const windowId = state.tabs[msg.tabId].windowId;
      // Message serialization does not wait for async onActivated listeners.
      // Finish already-received visits before selecting from the MRU history.
      await tabCloseFocus.settleActivations(windowId);
      const liveTabs = await chrome.tabs.query({ windowId }).catch(() => []);
      const closingActiveTab = liveTabs.find(tab => tab.active && tab.id !== undefined && ids.includes(tab.id));
      const previousTabId = closingActiveTab ? tabCloseFocus.preferred(windowId, liveTabs, ids) : undefined;
      let switched = false;
      if (previousTabId !== undefined) {
        // Activate before closing so Chrome's automatic neighbor never enters the visit history.
        switched = await chrome.tabs.update(previousTabId, { active: true }).then(() => true, () => false);
      }
      const closedIds = await closeBrowserTabs(ids);
      const partial = closedIds.length !== ids.length;
      if (partial && switched && closingActiveTab?.id !== undefined && !closedIds.includes(closingActiveTab.id)) {
        await chrome.tabs.update(closingActiveTab.id, { active: true }).catch(() => {});
      }
      for (const id of closedIds) {
        const removed = state.tabs[id];
        if (!removed) continue;
        const beforeClose = clone(state);
        removeTabFromTree(state.tabs, id, findWorkspaceById(removed.workspaceId), !msg.includeSubtree || partial);
        await rememberClosedLayout(beforeClose, id);
      }
      persistAndBroadcast(true);
      return partial ? { ok: false, error: '部分标签页未关闭，仍保留在原位置' } : { ok: true };
    }

    case 'SET_TAB_POSITION_PINNED': {
      const node = state.tabs[msg.tabId];
      if (!node || typeof msg.pinned !== 'boolean') return { ok: false };
      node.positionPinned = msg.pinned;
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'TOGGLE_TAB_COLLAPSE': {
      const node = state.tabs[msg.tabId];
      if (!node) return { ok: false };
      node.collapsed = !node.collapsed;
      persistAndBroadcast();
      return { ok: true };
    }

    case 'SET_TAB_TAG': {
      const node = state.tabs[msg.tabId];
      if (!node) return { ok: false };
      duplicatedInheritedTags.delete(msg.tabId);
      node.manualTag = msg.tag;
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'SET_TAB_EMOJI': {
      const node = state.tabs[msg.tabId];
      if (!node) return { ok: false };
      const emoji = msg.emoji === null ? null : normalizeTagEmojiId(msg.emoji);
      if (msg.emoji !== null && !emoji) return { ok: false };
      node.tagEmoji = emoji;
      if (emoji) {
        state.recentTagEmojis = pushRecentTagEmoji(state.recentTagEmojis, emoji);
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'MOVE_TAB_TO_NEW_WINDOW': {
      const source = state.tabs[msg.tabId];
      if (!source || !msg.bounds) return { ok: false };
      const { left, top, width, height } = msg.bounds;
      const current = await chrome.tabs.get(msg.tabId).catch(() => null);
      if (!current || current.incognito || current.windowId !== source.windowId) return { ok: false };

      const finishMove = beginInternalTabMove([msg.tabId], true);
      try {
        const opened = await chrome.windows.create({
          tabId: msg.tabId, type: 'normal', focused: true,
        }).catch(() => undefined);
        if (!isTrackedNormalWindow(opened)) return { ok: false };

        const [live, sourceWindow] = await Promise.all([
          chrome.tabs.get(msg.tabId).catch(() => null),
          chrome.windows.get(source.windowId).catch(() => null),
        ]);
        if (!live || live.windowId !== opened.id) return { ok: false };
        registerTrackedWindow(opened.id, Boolean(opened.focused));
        updateNativeTabPlacement({
          ...tabFromChrome(live, state.tabs[msg.tabId] ?? source, null, null),
          order: live.index,
        });
        if (!sourceWindow) {
          // Chrome closes a window when its last tab leaves. Keep its empty workspaces accessible.
          for (const workspace of state.workspaces) {
            if (workspace.windowId === source.windowId) workspace.windowId = null;
          }
        }
        externalTabReturn.moved(msg.tabId);
        tabCloseFocus.forget(msg.tabId);
        tabCloseFocus.created(live);
        if (live.active) lastActiveWorkspaceByWindow.set(opened.id, null);
        persistAndBroadcast(true);
        // Apply placement after moving the tab. Chrome may ignore create bounds
        // for an existing tab or reject a position outside the usable display.
        await chrome.windows.update(opened.id, { left, top, width, height }).catch(() => {});
        return { ok: true };
      } finally {
        finishMove();
      }
    }

    case 'MOVE_TAB': {
      let node = state.tabs[msg.tabId];
      if (!node) return { ok: false };

      if (
        msg.targetParentTabId !== null &&
        (msg.targetParentTabId === msg.tabId ||
          isDescendant(state.tabs, msg.targetParentTabId, msg.tabId))
      ) {
        return { ok: false };
      }

      if (
        msg.referenceTabId !== undefined &&
        (msg.referenceTabId === msg.tabId ||
          isDescendant(state.tabs, msg.referenceTabId, msg.tabId))
      ) {
        return { ok: false };
      }

      const prevWorkspaceId = node.workspaceId;
      const targetWs = msg.targetWorkspaceId ? findWorkspaceById(msg.targetWorkspaceId) : undefined;
      if (msg.targetWorkspaceId && !targetWs) return { ok: false };
      const targetWindowId =
        targetWs?.windowId ?? msg.targetWindowId ?? node.windowId;
      const parent = msg.targetParentTabId === null ? undefined : state.tabs[msg.targetParentTabId];
      if (msg.targetParentTabId !== null && (!parent || parent.workspaceId !== msg.targetWorkspaceId ||
        parent.windowId !== targetWindowId)) return { ok: false };
      const reference = msg.referenceTabId === undefined ? undefined : state.tabs[msg.referenceTabId];
      if (msg.referenceTabId !== undefined && (!reference || reference.workspaceId !== msg.targetWorkspaceId ||
        reference.windowId !== targetWindowId || reference.parentTabId !== msg.targetParentTabId)) return { ok: false };
      const isCrossWindow = targetWindowId !== node.windowId;

      const subtreeIds = collectSubtreeIds(state.tabs, msg.tabId);
      if (isCrossWindow) {
        if (!(await ensureWindowTracked(targetWindowId)) || !(await moveTabsToWindow(subtreeIds, targetWindowId))) {
          return { ok: false, error: '浏览器未能移动标签页' };
        }
        node = state.tabs[msg.tabId];
        if (!node) return { ok: false };
      }

      node.workspaceId = msg.targetWorkspaceId;
      node.parentTabId = msg.targetParentTabId;
      if (node.active) {
        lastActiveWorkspaceByWindow.set(node.windowId, msg.targetWorkspaceId);
      }

      if (msg.referenceTabId !== undefined && msg.position) {
        positionSiblingOrder(
          msg.targetWorkspaceId,
          msg.targetParentTabId,
          msg.tabId,
          msg.referenceTabId,
          msg.position
        );
      }

      if (prevWorkspaceId !== msg.targetWorkspaceId || isCrossWindow) {
        if (prevWorkspaceId && prevWorkspaceId !== msg.targetWorkspaceId) {
          removeTabFromRootOrder(findWorkspaceById(prevWorkspaceId), msg.tabId);
        }
        // Also move subtree into target workspace so tree stays intact
        for (const id of subtreeIds) {
          if (state.tabs[id]) state.tabs[id].workspaceId = msg.targetWorkspaceId;
        }
        if (msg.targetWorkspaceId && targetWs) {
          if (msg.targetParentTabId === null) {
            if (msg.referenceTabId !== undefined && msg.position) {
              insertTabInRootOrder(targetWs, msg.tabId, msg.referenceTabId, msg.position);
            } else {
              appendTabToRootOrder(targetWs, msg.tabId);
            }
          }
          await syncTabsToChromeGroup(targetWs, subtreeIds);
          await syncWorkspaceChromeTabOrder(targetWs);
        } else {
          for (const id of subtreeIds) await ungroupChromeTab(id);
        }
      } else if (msg.targetWorkspaceId && targetWs) {
        if (msg.targetParentTabId !== null) {
          removeTabFromRootOrder(targetWs, msg.tabId);
        } else if (msg.referenceTabId !== undefined && msg.position) {
          insertTabInRootOrder(targetWs, msg.tabId, msg.referenceTabId, msg.position);
        } else {
          appendTabToRootOrder(targetWs, msg.tabId);
        }
        await syncWorkspaceChromeTabOrder(targetWs);
      }

      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'ADD_DIVIDER': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };

      const order = getNormalizedRootOrder(ws);
      const trimmed = msg.label?.trim();
      const divider: WorkspaceDivider = {
        id: uid('div'),
        ...(trimmed ? { label: trimmed } : {}),
      };
      ws.dividers.push(divider);

      const activeTabInWs = Object.values(state.tabs).find(
        (t) => t.workspaceId === ws.id && t.active
      );
      if (activeTabInWs) {
        const rootId = findRootAncestorId(activeTabInWs.tabId);
        const rootIdx = order.findIndex((e) => e.kind === 'tab' && e.tabId === rootId);
        if (rootIdx !== -1) {
          order.splice(rootIdx + 1, 0, { kind: 'divider', id: divider.id });
        } else {
          order.push({ kind: 'divider', id: divider.id });
        }
      } else {
        order.push({ kind: 'divider', id: divider.id });
      }

      ws.rootOrder = order;
      ws.activeTab = 'tree';
      ws.collapsed = false;
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true, divider };
    }

    case 'UPDATE_DIVIDER': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      const divider = ws.dividers.find((d) => d.id === msg.dividerId);
      if (!divider) return { ok: false };
      const trimmed = msg.label.trim();
      if (trimmed) {
        divider.label = trimmed;
        delete divider.autoGenerated;
      } else {
        delete divider.label;
        delete divider.autoGenerated;
      }
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'DELETE_DIVIDER': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      ws.dividers = ws.dividers.filter((d) => d.id !== msg.dividerId);
      ws.rootOrder = ws.rootOrder.filter(
        (e) => !(e.kind === 'divider' && e.id === msg.dividerId)
      );
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'REORDER_WORKSPACE_ITEM': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };

      if (msg.item.kind === 'tab') {
        const draggedTabId = msg.item.tabId;
        const draggedTab = state.tabs[draggedTabId];
        if (!draggedTab) return { ok: false };
        if (msg.target.kind === 'tab' && msg.target.tabId === draggedTabId) {
          return { ok: false };
        }
        if (
          msg.target.kind === 'tab' &&
          isDescendant(state.tabs, msg.target.tabId, draggedTabId)
        ) {
          return { ok: false };
        }

        const prevWorkspaceId = draggedTab.workspaceId;
        const subtreeIds = collectSubtreeIds(state.tabs, draggedTab.tabId);
        const isCrossWindow = ws.windowId !== null && draggedTab.windowId !== ws.windowId;
        if (isCrossWindow) {
          if (!(await ensureWindowTracked(ws.windowId!)) || !(await moveTabsToWindow(subtreeIds, ws.windowId!))) {
            return { ok: false, error: '浏览器未能移动标签页' };
          }
        }

        draggedTab.workspaceId = ws.id;
        draggedTab.parentTabId = null;
        if (draggedTab.active) {
          lastActiveWorkspaceByWindow.set(draggedTab.windowId, ws.id);
        }

        if (prevWorkspaceId !== ws.id || isCrossWindow) {
          if (prevWorkspaceId && prevWorkspaceId !== ws.id) {
            removeTabFromRootOrder(findWorkspaceById(prevWorkspaceId), draggedTab.tabId);
          }
          for (const id of subtreeIds) {
            if (state.tabs[id]) state.tabs[id].workspaceId = ws.id;
          }
          await syncTabsToChromeGroup(ws, subtreeIds);
        }

        const order = getNormalizedRootOrder(ws).filter(
          (e) => !(e.kind === 'tab' && e.tabId === draggedTabId)
        );
        const targetIdx = order.findIndex((e) =>
          msg.target.kind === 'tab'
            ? e.kind === 'tab' && e.tabId === msg.target.tabId
            : e.kind === 'divider' && e.id === msg.target.id
        );
        const insertIdx =
          targetIdx === -1
            ? order.length
            : msg.position === 'before'
              ? targetIdx
              : targetIdx + 1;
        order.splice(insertIdx, 0, { kind: 'tab', tabId: draggedTabId });
        ws.rootOrder = order;
        ws.updatedAt = Date.now();

        await syncWorkspaceChromeTabOrder(ws);
        persistAndBroadcast(true);
        return { ok: true };
      }

      // Reordering a divider within the workspace
      const draggedDividerId = msg.item.id;
      if (!ws.dividers.some((d) => d.id === draggedDividerId)) return { ok: false };
      if (msg.target.kind === 'divider' && msg.target.id === draggedDividerId) {
        return { ok: false };
      }

      const order = getNormalizedRootOrder(ws).filter(
        (e) => !(e.kind === 'divider' && e.id === draggedDividerId)
      );
      const targetIdx = order.findIndex((e) =>
        msg.target.kind === 'tab'
          ? e.kind === 'tab' && e.tabId === msg.target.tabId
          : e.kind === 'divider' && e.id === msg.target.id
      );
      const insertIdx =
        targetIdx === -1
          ? order.length
          : msg.position === 'before'
            ? targetIdx
            : targetIdx + 1;
      order.splice(insertIdx, 0, { kind: 'divider', id: draggedDividerId });
      ws.rootOrder = order;
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'QUICK_ORGANIZE_WORKSPACE': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };

      const mode = msg.mode ?? 'smart';
      const result = organizeWorkspaceRoots(
        ws,
        getWorkspaceTabs(ws.id),
        state.settings,
        mode,
        Date.now(),
        () => uid('div'),
      );

      if (!result.changed) {
        return {
          ok: true,
          groupCount: result.groupCount,
          changed: false,
          reason: result.reason ?? 'unchanged',
        };
      }

      ws.dividers = result.dividers;
      ws.rootOrder = result.rootOrder;
      ws.activeTab = 'tree';
      ws.collapsed = false;
      ws.updatedAt = Date.now();

      await syncWorkspaceChromeTabOrder(ws);
      persistAndBroadcast(true);
      return { ok: true, groupCount: result.groupCount, changed: true };
    }

    case 'PREVIEW_WORKSPACE_CLEANUP': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      const plan = planWorkspaceCleanup(ws.id, getWorkspaceTabs(ws.id), state.settings);
      return { ok: true, plan };
    }

    case 'EXECUTE_WORKSPACE_CLEANUP': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      const validIds = [...new Set(msg.tabIds)];
      if (!validIds.length) return { ok: true, closedCount: 0 };

      const live = new Map((await chrome.tabs.query({})).map(tab => [tab.id, tab]));
      const workspaceTabs = getWorkspaceTabs(ws.id).flatMap(node => {
        const tab = live.get(node.tabId);
        if (!tab || tab.windowId !== ws.windowId || (tab.groupId ?? TAB_GROUP_NONE) !== (ws.chromeGroupId ?? TAB_GROUP_NONE)) return [];
        return [tabFromChrome(tab, node, ws.id)];
      });
      const candidates = new Map(planWorkspaceCleanup(ws.id, workspaceTabs, state.settings).candidates
        .map(tab => [tab.tabId, tab.url]));
      if (validIds.some(id => !candidates.has(id) || (msg.expectedUrls && candidates.get(id) !== msg.expectedUrls[id]))) {
        return { ok: false, closedCount: 0, error: '标签页状态已变化，请重新预览后再清理' };
      }

      const closedIds = await closeBrowserTabs(validIds);

      for (const id of closedIds) {
        const removed = state.tabs[id];
        if (!removed) continue;
        const beforeClose = clone(state);
        removeTabFromTree(state.tabs, id, ws, true);
        await rememberClosedLayout(beforeClose, id);
      }
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      if (closedIds.length !== validIds.length) {
        return { ok: false, closedCount: closedIds.length, error: '部分标签页未关闭，仍保留在工作区' };
      }
      return { ok: true, closedCount: closedIds.length };
    }

    case 'PREVIEW_AI_ORGANIZE_WORKSPACE': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false, error: '未找到工作区' };
      const apiKey = (state.settings.deepseekApiKey ?? '').trim();
      if (!apiKey) {
        return { ok: false, needsApiKey: true, error: '尚未配置 DeepSeek API Key' };
      }
      const rows = buildWorkspaceRootRows(getWorkspaceTabs(ws.id), ws.dividers, ws.rootOrder);
      const rootItems = rows
        .filter((r): r is Extract<typeof rows[number], { kind: 'tab' }> => r.kind === 'tab')
        .map((r) => r.item);
      if (rootItems.length < 2) {
        return { ok: false, error: '当前工作区至少需要 2 个根级标签才能进行 AI 整理' };
      }

      const flattenDescendants = (item: typeof rootItems[number]): TabNode[] => {
        const list: TabNode[] = [];
        const walk = (children: typeof item.children) => {
          for (const child of children) {
            list.push(child.node);
            if (child.children.length > 0) walk(child.children);
          }
        };
        walk(item.children);
        return list;
      };

      const readPageHeading = async (tab: TabNode): Promise<string | undefined> => {
        if (tab.discarded || !isTrackableUrl(tab.url)) return undefined;
        try {
          const results = await Promise.race([
            chrome.scripting.executeScript({
              target: { tabId: tab.tabId },
              func: () => {
                const h1s = Array.from(document.querySelectorAll('h1'));
                for (const el of h1s) {
                  const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
                  if (text.length >= 2) return text.slice(0, 80);
                }
                const meta =
                  document.querySelector('meta[name="description"]')?.getAttribute('content') ||
                  document.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
                  '';
                const cleanMeta = meta.replace(/\s+/g, ' ').trim();
                return cleanMeta ? cleanMeta.slice(0, 80) : '';
              },
            }),
            new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1200)),
          ]);
          const val = results?.[0]?.result;
          return typeof val === 'string' && val.trim() ? val.trim() : undefined;
        } catch {
          return undefined;
        }
      };

      const shouldReadHeading = state.settings.aiReadPageHeading !== false;
      const headings = shouldReadHeading
        ? await Promise.all(rootItems.map((item) => readPageHeading(item.node)))
        : rootItems.map(() => undefined);

      const sources = rootItems.map((item, idx) => ({
        node: item.node,
        descendants: flattenDescendants(item),
        heading: headings[idx],
      }));

      const todos = ws.todos
        .filter((t) => !t.completed && t.title.trim())
        .map((t) => t.title.trim().slice(0, 48));
      const customGroups = state.settings.smartGroupRules
        .filter((r) => r.enabled && r.name.trim())
        .map((r) => r.name.trim());
      const manualDividers = ws.dividers
        .filter((d) => !d.autoGenerated && d.label && d.label.trim())
        .map((d) => d.label!.trim());

      try {
        const payload = buildSanitizedAiPayload(sources);
        const sections = await requestDeepSeekOrganize(
          apiKey,
          {
            workspaceName: ws.name,
            todos,
            customGroups,
            manualDividers,
          },
          payload,
        );
        return { ok: true, sections };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'DeepSeek AI 整理失败',
        };
      }
    }

    case 'APPLY_AI_ORGANIZE_WORKSPACE': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return { ok: false };
      const result = applyAiSectionsToWorkspace(
        ws,
        getWorkspaceTabs(ws.id),
        msg.sections,
        () => uid('aidiv'),
      );
      if (!result.changed) {
        return { ok: true, groupCount: 0, changed: false };
      }
      ws.dividers = result.dividers;
      ws.rootOrder = result.rootOrder;
      ws.activeTab = 'tree';
      ws.collapsed = false;
      ws.updatedAt = Date.now();

      await syncWorkspaceChromeTabOrder(ws);
      persistAndBroadcast(true);
      return { ok: true, groupCount: result.groupCount, changed: true };
    }

    case 'TEST_DEEPSEEK_CONNECTION': {
      return await testDeepSeekConnection(msg.apiKey);
    }

    case 'PREVIEW_SMART_ORGANIZE': {
      const targetWindowId = msg.windowId ?? (await getDefaultTargetWindowId());
      return { ok: true, plan: planSmartOrganize(state, targetWindowId) };
    }

    case 'SMART_ORGANIZE_UNGROUPED': {
      const targetWindowId = msg.windowId ?? (await getDefaultTargetWindowId());
      const currentPlan = planSmartOrganize(state, targetWindowId);
      if (!msg.plan || JSON.stringify(msg.plan) !== JSON.stringify(currentPlan)) {
        return { ok: false, stale: true, plan: currentPlan };
      }
      const created = await trySmartGroupUngrouped(1, true, targetWindowId);
      return { ok: true, created };
    }

    case 'LOCATE_ACTIVE_TAB': {
      const queryInfo: chrome.tabs.QueryInfo =
        msg.windowId !== undefined
          ? { active: true, windowId: msg.windowId }
          : { active: true, lastFocusedWindow: true };
      const [activeTab] = await chrome.tabs.query(queryInfo);
      if (!activeTab?.id) return { ok: false };
      const node = state.tabs[activeTab.id];
      if (!node) return { ok: false };
      if (node.workspaceId) {
        const ws = findWorkspaceById(node.workspaceId);
        if (ws && ws.collapsed) {
          ws.collapsed = false;
          ws.activeTab = 'tree';
          persistAndBroadcast();
        } else if (ws && ws.activeTab !== 'tree') {
          ws.activeTab = 'tree';
          persistAndBroadcast();
        }
      }
      broadcast({
        type: 'LOCATE_TAB_EFFECT',
        tabId: node.tabId,
        workspaceId: node.workspaceId,
        windowId: node.windowId,
      });
      return { ok: true, tabId: node.tabId, workspaceId: node.workspaceId };
    }

    case 'SET_DOMAIN_TAG': {
      if (!setDomainTag(state, msg.host, msg.tag)) return { ok: false, error: '请输入有效域名和 1–80 字的标签名称' };
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'UPDATE_SETTINGS': {
      applySettings(msg.settings);
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'EXPORT_STATE':
      return { ok: true, data: state };

    case 'IMPORT_STATE': {
      const incoming = msg.payload as Partial<AppState>;
      // Verify originals before introducing any references from the imported metadata.
      await commitImageBlobs([...collectStashedImages(incoming).values()]);
      if (incoming.domainTagging) state.domainTagging = sanitizeDomainTagging(incoming.domainTagging);
      if (Array.isArray(incoming.recentTagEmojis)) {
        state.recentTagEmojis = incoming.recentTagEmojis
          .filter(isValidTagEmojiId)
          .slice(0, MAX_RECENT_TAG_EMOJIS);
      }
      if (Array.isArray(incoming.archives)) {
        const existingIds = new Set(state.archives.map(archive => archive.id));
        for (const archive of incoming.archives) {
          if (!archive?.id || existingIds.has(archive.id)) continue;
          state.archives.push({ ...archive, todos: archive.todos ?? [] });
          existingIds.add(archive.id);
        }
      }
      if (incoming.settings) {
        const merged = { ...state.settings, ...incoming.settings };
        if (Array.isArray(incoming.settings.tagRules)) {
          merged.tagRuleCatalogVersion = incoming.settings.tagRuleCatalogVersion;
          merged.smartGroupRules = incoming.settings.smartGroupRules!;
        }
        applySettings(migrateSettings(merged));
      }
      if (Array.isArray(incoming.workspaces)) {
        // Merge workspaces' todos & metadata without breaking active Chrome groups
        const defaultWinId = (await getDefaultTargetWindowId()) ?? null;
        const existingIds = new Set(state.workspaces.map((w) => w.id));
        for (const ws of incoming.workspaces) {
          if (ws?.id && !existingIds.has(ws.id)) {
            existingIds.add(ws.id);
            const recoveryIds = new Set(ws.recoveryTabs?.map(tab => tab.tabId));
            state.workspaces.push({
              ...ws,
              windowId: defaultWinId,
              chromeGroupId: null,
              todos: ws.todos ?? [],
              dividers: ws.dividers ?? [],
              rootOrder: (ws.rootOrder ?? []).filter(row => row.kind === 'divider' ||
                (row.kind === 'tab' && recoveryIds.has(row.tabId))),
              archiveRestore: undefined,
            });
          }
        }
      }
      if (Array.isArray(incoming.widgets)) {
        const existingWidgetIds = new Set(state.widgets.map((w) => w.id));
        for (const rawWidget of incoming.widgets) {
          const sanitized = sanitizeWidget(rawWidget, { resetRunning: true });
          if (sanitized && !existingWidgetIds.has(sanitized.id)) {
            state.widgets.push(sanitized);
            existingWidgetIds.add(sanitized.id);
          }
        }
      }
      if (Array.isArray(incoming.panelOrder)) {
        state.panelOrder = normalizePanelOrder(
          [...incoming.panelOrder, ...state.panelOrder],
          state.workspaces,
          state.widgets
        );
        syncWorkspaceArrayOrderFromPanelOrder();
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    default:
      return { ok: false };
  }
}

function handleMessage(msg: RuntimeMessage): Promise<unknown> {
  const restoreKey = msg.type === 'RESTORE_ARCHIVE'
    ? JSON.stringify([msg.type, msg.archiveId, msg.tabIds ? [...new Set(msg.tabIds)].sort() : null,
      msg.windowId, Boolean(msg.deleteAfter)])
    : msg.type === 'RESTORE_SNAPSHOT'
      ? JSON.stringify([msg.type, msg.snapshotId, [...new Set(msg.workspaceIds)].sort(), msg.windowId,
        Boolean(msg.includeUngrouped), Boolean(msg.includeExtras)])
      : undefined;
  const queued = restoreKey === undefined ? undefined : inFlightRestores.get(restoreKey);
  if (queued) return queued;

  const run = async () => {
    await ensureInitialized();
    if (msg.type === 'IMPORT_STATE' && !isStateBackup(msg.payload)) {
      return { ok: false, error: '无效的备份文件' };
    }
    const protectionError = tabProtectionError(state, msg);
    if (protectionError) return { ok: false, error: protectionError };
    // Keep the selected source in memory even if the safety snapshot prunes old history.
    const restoreSource = msg.type === 'RESTORE_SNAPSHOT' ? await snapshotStore.get(msg.snapshotId) : undefined;
    const protectedActions: Partial<Record<RuntimeMessage['type'], string>> = {
      CLOSE_TAB: '关闭标签前', DELETE_WORKSPACE: '解散工作区前', ARCHIVE_WORKSPACE: '归档工作区前', RESTORE_ARCHIVE: '恢复归档前', DELETE_ARCHIVE: '删除归档前',
      QUICK_ORGANIZE_WORKSPACE: '整理工作区前', APPLY_AI_ORGANIZE_WORKSPACE: 'AI 整理前',
      SMART_ORGANIZE_UNGROUPED: '智能整理前', EXECUTE_WORKSPACE_CLEANUP: '清理标签前',
      MOVE_TAB: '移动标签前', MOVE_WORKSPACE_TO_WINDOW: '移动工作区前', REORDER_WORKSPACE_ITEM: '调整标签顺序前',
      MOVE_TAB_TO_NEW_WINDOW: '移至新窗口前',
      DELETE_DIVIDER: '删除分隔线前', DELETE_TODO: '删除待办前',
      DELETE_WIDGET: '删除小组件前', QUICK_LINK_DELETE: '删除收藏前',
      IMPORT_STATE: '导入备份前', RESTORE_SNAPSHOT: '恢复快照前',
      UNDO: '撤回前', REDO: '重做前',
    };
    const snapshotLabel = protectedActions[msg.type];
    if (snapshotLabel) await snapshotStore.capture(state, 'before-change', snapshotLabel);
    const label = HISTORY_LABELS[msg.type];
    const before = label ? clone(state) : null;
    const willClose = msg.type === 'CLOSE_TAB' || msg.type === 'ARCHIVE_WORKSPACE' || msg.type === 'EXECUTE_WORKSPACE_CLEANUP' || (msg.type === 'DELETE_WORKSPACE' && msg.closeTabs);
    const closedBefore = willClose ? await recentlyClosedTabs() : [];
    historyBusy = Boolean(label || msg.type === 'UNDO' || msg.type === 'REDO');
    if (historyBusy) persistAndBroadcast();
    const createsTabs = ['CREATE_WORKSPACE_TAB', 'CREATE_SIBLING_TAB', 'CREATE_CHILD_TAB',
      'DUPLICATE_TAB', 'RECOVER_WORKSPACE_TABS', 'RECOVER_UNGROUPED_TABS', 'RESTORE_SNAPSHOT', 'RESTORE_ARCHIVE', 'OPEN_QUICK_LINK'].includes(msg.type);
    if (createsTabs) tabCreationDepth++;
    let result: unknown;
    try {
      result = await executeMessage(msg, restoreSource);
    } finally {
      if (createsTabs) {
        tabCreationDepth--;
        await flushDeferredCreatedTabs();
      }
      if (before && label) {
        let entry = createHistoryEntry(before, state, label);
        if (entry) sanitizeCloseHistory(entry);
        if (entry && ['CREATE_WORKSPACE_TAB', 'CREATE_CHILD_TAB', 'CREATE_SIBLING_TAB', 'DUPLICATE_TAB'].includes(msg.type)) {
          const createdId = (result as { tabId?: number } | undefined)?.tabId;
          const owner = createdId === undefined ? undefined : state.tabs[createdId]?.workspaceId;
          // Creation can overlap native events from unrelated tabs. Undo must
          // own only the returned ID and the affected existing workspace tree.
          entry.tabs = entry.tabs.filter(change => Number(change.id) === createdId ||
            (before.tabs[Number(change.id)] && before.tabs[Number(change.id)].workspaceId === owner &&
              state.tabs[Number(change.id)]?.workspaceId === owner));
          entry.workspaces = entry.workspaces.filter(change => change.id === owner);
          entry.archives = [];
          delete entry.workspaceOrder;
          delete entry.panelOrder;
          if (!entry.tabs.length && !entry.workspaces.length) entry = null;
        }
        if (entry && willClose) await captureClosedSessions(entry, closedBefore);
        recordHistory(history, entry);
        await saveHistory();
      } else if (msg.type === 'IMPORT_STATE' && (result as { ok?: boolean })?.ok) {
        history = { undo: [], redo: [] };
        await saveHistory();
      }
      historyBusy = false;
      if (label || msg.type === 'UNDO' || msg.type === 'REDO' || msg.type === 'IMPORT_STATE') persistAndBroadcast(true);
      if (typeof indexedDB !== 'undefined' && (label || msg.type === 'IMPORT_STATE' ||
          msg.type === 'UNDO' || msg.type === 'REDO' || msg.type === 'CREATE_SNAPSHOT')) {
        // Snapshots and undo history retain their originals until those records expire.
        // Upload leases protect image files staged by another side-panel instance.
        try {
          await saveAppState(state);
          const savedSnapshots = await chrome.storage.local.get(SNAPSHOT_STORAGE_KEY);
          await pruneImageBlobs(state, history, savedSnapshots[SNAPSHOT_STORAGE_KEY]);
        } catch (error) { console.warn('TabSpace: image storage cleanup deferred', error); }
      }
    }
    // A success response for a mutation means its latest state is durable.
    // Reads must not silently retry/clear a failed save just by opening a panel.
    if ((result as { ok?: boolean })?.ok && !['GET_STATE', 'EXPORT_STATE', 'LIST_SNAPSHOTS', 'GET_SNAPSHOT'].includes(msg.type)) {
      if (persistTimer) clearTimeout(persistTimer);
      persistTimer = null;
      try { await persistState(); }
      catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
    }
    return result;
  };
  const result = messageQueue.then(run, run);
  messageQueue = result.catch(() => {});
  if (restoreKey !== undefined) {
    inFlightRestores.set(restoreKey, result);
    const clear = () => { inFlightRestores.delete(restoreKey); };
    void result.then(clear, clear);
  }
  return result;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'CONTENT_DOM_RULES_CHANGED' && sender.tab?.id) {
    ensureInitialized()
      .then(async () => {
        const tabId = sender.tab!.id!;
        // A delayed mutation notification from the previous SPA route must not
        // update the current tab's tag (or change the URL tracked by background).
        if (state.tabs[tabId]?.url !== message.url) return;
        await runDomTagging(tabId);
      })
      .catch(() => {});
    return false;
  }

  if (message?.type === 'CONTENT_FULLSCREEN_CHANGED' && sender.tab?.id) {
    if (message.fullscreen) {
      ensureInitialized()
        .then(() => closeSidePanelForFullscreen(sender.tab!.id!, sender.tab!.windowId))
        .catch(() => {});
    }
    return false;
  }

  if (message?.type === 'CONTENT_ROUTE_CHANGED' && sender.tab?.id) {
    ensureInitialized()
      .then(async () => {
        const tabId = sender.tab!.id!;
        const node = state.tabs[tabId];
        if (node && typeof message.url === 'string' && message.url && node.url !== message.url) {
          duplicatedInheritedTags.delete(tabId);
          node.url = message.url;
          if (!node.manualTag) {
            node.autoTag = isTrackableUrl(node.url)
              ? evaluateTagRules(node.url, node.title, state.settings.tagRules)
              : null;
          }
          persistAndBroadcast();
        }
        await runDomTagging(tabId);
      })
      .catch(() => {});
    return false;
  }

  handleMessage(message as RuntimeMessage)
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true;
});
