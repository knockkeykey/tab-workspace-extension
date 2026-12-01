import {
  chromeColorToWorkspaceColor,
  getColorSpec,
  pickNextWorkspaceColor,
} from '../shared/colors';
import { createInitialState, loadAppState, saveAppState } from '../shared/storage';
import {
  deriveSmartGroupRulesFromTagRules,
  evaluateTagRules,
  getCandidateDomRules,
  getEffectiveTag,
} from '../shared/tagEngine';
import {
  buildWorkspaceRootRows,
  collectSubtreeIds,
  flattenTreeTabIds,
  isDescendant,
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
  PomodoroConfig,
  PomodoroPhase,
  PomodoroWidget,
  QuickLinkItem,
  QuickLinksConfig,
  RuntimeMessage,
  Settings,
  TabNode,
  TagBadge,
  WidgetType,
  Workspace,
  WorkspaceColorId,
  WorkspaceDivider,
  WorkspaceRootEntry,
} from '../shared/types';
import { getCanonicalUrlKey, getDomainLabel, isTrackableUrl } from '../shared/url';
import {
  createDefaultPomodoroConfig,
  createDefaultPomodoroRuntime,
  createDefaultQuickLinksConfig,
  deriveQuickLinkTitle,
  getPhaseDurationMs,
  getWidgetCatalogEntry,
  isSamePanelItem,
  normalizePanelOrder,
  normalizeQuickLinkUrl,
  normalizeTodayCount,
  POMODORO_PHASE_LABELS,
  sanitizePomodoroConfig,
  sanitizeQuickLinksConfig,
  sanitizeWidget,
} from '../shared/widgets';

const TAB_GROUP_NONE = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
const ALARM_TODO_CHECK = 'tabspace_todo_check';
const ALARM_TODO_PREFIX = 'tabspace_todo_';
const ALARM_POMODORO_PREFIX = 'tabspace_pomodoro_';

function todoAlarmName(todoId: string): string {
  return `${ALARM_TODO_PREFIX}${todoId}`;
}

function pomodoroAlarmName(widgetId: string): string {
  return `${ALARM_POMODORO_PREFIX}${widgetId}`;
}

let state: AppState = createInitialState();
let initPromise: Promise<void> | null = null;
const internalGroupOps = new Set<number>();
let internalGroupCreateDepth = 0;
const internalGroupingTabs = new Map<number, { workspaceId: string; token: symbol }>();
const pendingChildParentMap = new Map<number, { workspaceId: string | null; parentTabId: number }>();
const subtreeClosingTabs = new Set<number>();
const dedupClosingTabs = new Set<number>();
const skipDedupTabs = new Set<number>();
const lastActiveWorkspaceByWindow = new Map<number, string | null>();
const duplicatedInheritedTags = new Map<number, { url: string; tag: TagBadge }>();
let internalTabMoveDepth = 0;
let pendingDuplicateContext: {
  sourceTabId: number;
  sourceUrl: string;
  workspaceId: string | null;
  parentTabId: number | null;
  manualTag: TagBadge | null;
  autoTag: TagBadge | null;
} | null = null;
let pendingWorkspaceTabContext: {
  workspaceId: string | null;
} | null = null;

function applyDuplicatedTagInheritance(
  tabId: number,
  node: TabNode,
  sourceUrl: string,
  manualTag: TagBadge | null,
  autoTag: TagBadge | null
): void {
  if (!node.url && sourceUrl) {
    node.url = sourceUrl;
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
function persistAndBroadcast(immediate = false): void {
  state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
  broadcast({ type: 'STATE_UPDATED', state });
  if (immediate) {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    saveAppState(state).catch(() => {});
    return;
  }
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    saveAppState(state).catch(() => {});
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
  const config = createDefaultPomodoroConfig();
  return {
    id: uid('wgt'),
    type: 'pomodoro',
    name: name?.trim() || defaultName,
    color: color ?? entry.defaultColor,
    config,
    runtime: createDefaultPomodoroRuntime(config, now),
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

function schedulePomodoroAlarm(widget: PomodoroWidget): void {
  const name = pomodoroAlarmName(widget.id);
  if (widget.runtime.status === 'running' && widget.runtime.endAt) {
    chrome.alarms.create(name, { when: Math.max(Date.now() + 200, widget.runtime.endAt) }).catch(() => {});
  } else {
    chrome.alarms.clear(name).catch(() => {});
  }
}

function rearmAllPomodoroAlarms(): void {
  for (const widget of state.widgets) {
    if (widget.type === 'pomodoro') {
      schedulePomodoroAlarm(widget);
    }
  }
}

function findWorkspaceByChromeGroup(groupId: number): Workspace | undefined {
  if (groupId === TAB_GROUP_NONE) return undefined;
  return state.workspaces.find((w) => w.chromeGroupId === groupId);
}

function findWorkspaceById(id: string | null): Workspace | undefined {
  if (!id) return undefined;
  return state.workspaces.find((w) => w.id === id);
}

function createWorkspaceObject(name: string, color?: WorkspaceColorId, chromeGroupId: number | null = null): Workspace {
  const now = Date.now();
  const chosenColor = color ?? pickNextWorkspaceColor(state.workspaces.map((w) => w.color));
  return {
    id: uid('ws'),
    name: name.trim() || '未命名工作区',
    color: chosenColor,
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
  if (!ws || !ws.rootOrder.length) return;
  if (!ws.rootOrder.some((e) => e.kind === 'tab' && e.tabId === tabId)) {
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

  internalTabMoveDepth += 1;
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
    setTimeout(() => {
      internalTabMoveDepth = Math.max(0, internalTabMoveDepth - 1);
    }, 300);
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
  const title = tab.title || prev?.title || url || '新标签页';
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
    parentTabId: parentTabIdOverride !== undefined ? parentTabIdOverride : prev?.parentTabId ?? null,
    order: tab.index,
    url,
    title,
    favIconUrl: tab.favIconUrl || prev?.favIconUrl,
    discarded: Boolean(tab.discarded),
    active: Boolean(tab.active),
    audible: Boolean(tab.audible),
    muted: Boolean(tab.mutedInfo?.muted),
    status: tab.status === 'loading' ? 'loading' : 'complete',
    collapsed: prev?.collapsed ?? false,
    autoTag: preservePrevDomTag ? prev!.autoTag : autoTag,
    manualTag: prev?.manualTag ?? null,
    openedExternally:
      openedExternallyOverride !== undefined
        ? openedExternallyOverride
        : prev?.openedExternally ?? false,
  };
}

function markInternalGroupingTabs(tabIds: number[], workspaceId: string): symbol {
  const token = Symbol('groupOp');
  for (const tid of tabIds) {
    internalGroupingTabs.set(tid, { workspaceId, token });
  }
  return token;
}

function clearInternalGroupingTabs(tabIds: number[], token: symbol, delayMs = 400): void {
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

async function syncTabsToChromeGroup(workspace: Workspace, tabIds: number[]): Promise<void> {
  const validTabIds = tabIds.filter((id) => Boolean(state.tabs[id]));
  if (validTabIds.length === 0) return;

  try {
    let targetGroupId = workspace.chromeGroupId;
    if (targetGroupId !== null) {
      try {
        await chrome.tabGroups.get(targetGroupId);
      } catch {
        targetGroupId = null;
        workspace.chromeGroupId = null;
      }
    }

    if (targetGroupId !== null) {
      const token = markInternalGroupingTabs(validTabIds, workspace.id);
      internalGroupOps.add(targetGroupId);
      try {
        await chrome.tabs.group({ groupId: targetGroupId, tabIds: validTabIds });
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
}

async function ungroupChromeTab(tabId: number): Promise<void> {
  internalGroupingTabs.delete(tabId);
  try {
    await chrome.tabs.ungroup(tabId);
  } catch {
    // Already ungrouped or closed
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

async function runDomTagging(tabId: number, retryAttempt = 0): Promise<void> {
  clearDomTagRetry(tabId);
  const node = state.tabs[tabId];
  if (!node || !isTrackableUrl(node.url) || node.discarded) return;
  if (node.manualTag) return;

  const candidates = getCandidateDomRules(node.url, node.title, state.settings.tagRules);
  if (candidates.length === 0) {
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
    let resp: { matchedIds?: string[] } | undefined;
    try {
      resp = (await chrome.tabs.sendMessage(tabId, {
        type: 'EVAL_DOM_RULES',
        rules: candidates,
      })) as { matchedIds?: string[] } | undefined;
    } catch {
      // Content script may not be injected into tabs that were already open before reload
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      resp = (await chrome.tabs.sendMessage(tabId, {
        type: 'EVAL_DOM_RULES',
        rules: candidates,
      })) as { matchedIds?: string[] } | undefined;
    }

    if (!resp || !Array.isArray(resp.matchedIds)) return;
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
  if (pendingDuplicateContext !== null || skipDedupTabs.has(newTabId)) return false;

  const key = getCanonicalUrlKey(url, state.settings.dedupNormalizeUrl);
  if (!key) return false;

  const existing = Object.values(state.tabs).find(
    (t) =>
      t.tabId !== newTabId &&
      isTrackableUrl(t.url) &&
      getCanonicalUrlKey(t.url, state.settings.dedupNormalizeUrl) === key
  );

  if (!existing) return false;

  dedupClosingTabs.add(newTabId);
  try {
    await chrome.tabs.remove(newTabId);
  } catch {
    // Already removed
  } finally {
    setTimeout(() => dedupClosingTabs.delete(newTabId), 500);
  }

  delete state.tabs[newTabId];

  // Focus existing tab and its window
  try {
    await chrome.windows.update(existing.windowId, { focused: true });
    await chrome.tabs.update(existing.tabId, { active: true });
  } catch {
    // Ignore
  }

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
    toast: `已定位到已有标签「${existing.title.slice(0, 24)}」`,
  });
  return true;
}

/**
 * Smart grouping for ungrouped (external) tabs ONLY.
 * Never auto-inserts into an existing workspace; creates a NEW workspace when
 * ungrouped tabs sharing a smart-group-enabled tag reach `threshold`.
 * When `allowDomainFallback` is true (manual "智能整理" button), ungrouped tabs
 * not matching any rule are also grouped by domain if >= 2 share the same domain.
 */
async function trySmartGroupUngrouped(
  forceThreshold?: number,
  allowDomainFallback = false
): Promise<number> {
  const threshold = Math.max(1, forceThreshold ?? state.settings.smartGroupThreshold);
  const ungrouped = Object.values(state.tabs).filter((t) => t.workspaceId === null);
  if (ungrouped.length === 0) return 0;

  const smartGroups = Array.isArray(state.settings.smartGroupRules)
    ? state.settings.smartGroupRules
    : deriveSmartGroupRulesFromTagRules(state.settings.tagRules);

  const tagRuleIdToGroup = new Map<string, string>();
  const tagLabelToGroup = new Map<string, string>();
  const tagRuleById = new Map(state.settings.tagRules.map((r) => [r.id, r]));

  for (const sg of smartGroups) {
    if (!sg.enabled) continue;
    const groupName = sg.name.trim();
    if (!groupName) continue;
    for (const ruleId of sg.tagRuleIds) {
      if (!tagRuleIdToGroup.has(ruleId)) {
        tagRuleIdToGroup.set(ruleId, groupName);
      }
      const tr = tagRuleById.get(ruleId);
      if (tr?.name && !tagLabelToGroup.has(tr.name)) {
        tagLabelToGroup.set(tr.name, groupName);
      }
    }
  }

  const ruleBuckets = new Map<string, { groupName: string; tabs: TabNode[] }>();
  const unmatchedTabs: TabNode[] = [];

  for (const tab of ungrouped) {
    const tag = getEffectiveTag(tab);
    const groupName = tag
      ? (tag.ruleId ? tagRuleIdToGroup.get(tag.ruleId) : undefined) ??
        tagLabelToGroup.get(tag.label)
      : undefined;

    if (groupName) {
      const existingBucket = ruleBuckets.get(groupName) ?? { groupName, tabs: [] };
      existingBucket.tabs.push(tab);
      ruleBuckets.set(groupName, existingBucket);
      continue;
    }
    unmatchedTabs.push(tab);
  }

  let createdCount = 0;
  for (const [, bucket] of ruleBuckets) {
    if (bucket.tabs.length < threshold) continue;

    const ws = createWorkspaceObject(bucket.groupName);
    state.workspaces.push(ws);
    for (const tab of bucket.tabs) {
      tab.workspaceId = ws.id;
      tab.parentTabId = null;
      tab.openedExternally = false;
    }
    await syncTabsToChromeGroup(
      ws,
      bucket.tabs.map((t) => t.tabId)
    );
    createdCount += 1;
  }

  if (allowDomainFallback && unmatchedTabs.length >= 2) {
    const domainBuckets = new Map<string, TabNode[]>();
    for (const tab of unmatchedTabs) {
      if (!isTrackableUrl(tab.url)) continue;
      const domain = getDomainLabel(tab.url);
      if (!domain) continue;
      const arr = domainBuckets.get(domain) ?? [];
      arr.push(tab);
      domainBuckets.set(domain, arr);
    }
    for (const [domain, domainTabs] of domainBuckets) {
      if (domainTabs.length < 2) continue;
      const ws = createWorkspaceObject(domain);
      state.workspaces.push(ws);
      for (const tab of domainTabs) {
        tab.workspaceId = ws.id;
        tab.parentTabId = null;
        tab.openedExternally = false;
      }
      await syncTabsToChromeGroup(
        ws,
        domainTabs.map((t) => t.tabId)
      );
      createdCount += 1;
    }
  }

  if (createdCount > 0) {
    persistAndBroadcast(true);
  }
  return createdCount;
}

async function syncWithBrowser(): Promise<void> {
  const [chromeTabs, chromeGroups] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabGroups.query({}),
  ]);

  const activeGroupIds = new Set(chromeGroups.map((g) => g.id));

  // Detach stale chromeGroupIds without deleting workspaces
  for (const ws of state.workspaces) {
    if (ws.chromeGroupId !== null && !activeGroupIds.has(ws.chromeGroupId)) {
      ws.chromeGroupId = null;
    }
  }

  // Ensure every existing Chrome TabGroup has a matching workspace.
  // When Chrome / browser restarts and assigns new groupIds, re-bind existing
  // detached workspaces by name (and color) instead of creating duplicates.
  for (const g of chromeGroups) {
    const existing = findWorkspaceByChromeGroup(g.id);
    if (existing) {
      if (g.title && g.title !== existing.name) {
        existing.name = g.title;
      }
      continue;
    }

    const groupTitle = (g.title || '').trim() || '未命名工作区';
    const groupColor = chromeColorToWorkspaceColor(g.color);
    const hasExplicitTitle = Boolean((g.title || '').trim());

    const detachedMatch =
      state.workspaces.find(
        (w) => w.chromeGroupId === null && w.name === groupTitle && w.color === groupColor
      ) ??
      (hasExplicitTitle
        ? state.workspaces.find((w) => w.chromeGroupId === null && w.name === groupTitle)
        : undefined);

    if (detachedMatch) {
      detachedMatch.chromeGroupId = g.id;
      detachedMatch.color = groupColor;
    } else {
      const ws = createWorkspaceObject(groupTitle, groupColor, g.id);
      state.workspaces.push(ws);
    }
  }

  // Auto-heal split duplicate workspaces (e.g. an older detached workspace with
  // todos/metadata and a newer auto-created workspace holding the live Chrome group).
  const mergedDuplicateIds = new Set<string>();
  for (const live of state.workspaces) {
    if (live.chromeGroupId === null || mergedDuplicateIds.has(live.id)) continue;
    const isUnnamed = live.name === '未命名工作区';
    const detached = state.workspaces.find(
      (w) =>
        w.id !== live.id &&
        !mergedDuplicateIds.has(w.id) &&
        w.chromeGroupId === null &&
        w.name === live.name &&
        (!isUnnamed || w.color === live.color) &&
        w.createdAt <= live.createdAt
    );
    if (!detached) continue;

    detached.chromeGroupId = live.chromeGroupId;
    detached.color = live.color;
    if (live.todos.length > 0) {
      const existingTodoIds = new Set(detached.todos.map((t) => t.id));
      for (const td of live.todos) {
        if (!existingTodoIds.has(td.id)) detached.todos.push(td);
      }
    }
    if (live.dividers.length > 0) {
      const existingDivIds = new Set(detached.dividers.map((d) => d.id));
      for (const div of live.dividers) {
        if (!existingDivIds.has(div.id)) detached.dividers.push(div);
      }
    }
    if (detached.rootOrder.length === 0 && live.rootOrder.length > 0) {
      detached.rootOrder = live.rootOrder;
    }
    mergedDuplicateIds.add(live.id);
  }
  if (mergedDuplicateIds.size > 0) {
    state.workspaces = state.workspaces.filter((w) => !mergedDuplicateIds.has(w.id));
  }

  const nextTabs: Record<number, TabNode> = {};
  for (const ct of chromeTabs) {
    if (ct.id === undefined) continue;
    const prev = state.tabs[ct.id];
    const wsFromGroup =
      ct.groupId !== undefined && ct.groupId !== TAB_GROUP_NONE
        ? findWorkspaceByChromeGroup(ct.groupId)?.id ?? null
        : null;
    nextTabs[ct.id] = tabFromChrome(ct, prev, wsFromGroup);
  }

  // Clean up dangling parentTabIds
  for (const node of Object.values(nextTabs)) {
    if (node.parentTabId !== null) {
      const parent = nextTabs[node.parentTabId];
      if (!parent || parent.workspaceId !== node.workspaceId) {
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
      await syncWithBrowser();
      await chrome.alarms.create(ALARM_TODO_CHECK, { periodInMinutes: 1 });
      rearmAllPomodoroAlarms();
      await checkPomodoroTimers();
    })();
  }
  await initPromise;
}

async function checkPomodoroTimers(): Promise<void> {
  const now = Date.now();
  let changed = false;

  for (const widget of state.widgets) {
    if (widget.type !== 'pomodoro') continue;
    const normalizedRuntime = normalizeTodayCount(widget.runtime, now);
    if (normalizedRuntime !== widget.runtime) {
      widget.runtime = normalizedRuntime;
      changed = true;
    }

    if (widget.runtime.status !== 'running' || !widget.runtime.endAt) continue;
    if (widget.runtime.endAt > now + 400) continue;

    const finishedPhase = widget.runtime.phase;
    let completedToday = widget.runtime.completedToday;
    let cycleCount = widget.runtime.cycleCount;
    let nextPhase: PomodoroPhase;

    if (finishedPhase === 'focus') {
      completedToday += 1;
      cycleCount += 1;
      if (cycleCount >= widget.config.longBreakInterval) {
        nextPhase = 'longBreak';
        cycleCount = 0;
      } else {
        nextPhase = 'shortBreak';
      }
    } else {
      nextPhase = 'focus';
    }

    const nextDurationMs = getPhaseDurationMs(widget.config, nextPhase);
    const shouldAutoStart = widget.config.autoStartNext;
    widget.runtime = {
      ...widget.runtime,
      phase: nextPhase,
      status: shouldAutoStart ? 'running' : 'idle',
      remainingMs: nextDurationMs,
      endAt: shouldAutoStart ? now + nextDurationMs : null,
      completedToday,
      cycleCount,
    };
    widget.updatedAt = now;
    schedulePomodoroAlarm(widget);
    changed = true;

    const nextLabel = POMODORO_PHASE_LABELS[nextPhase];
    const nextMins = Math.round(nextDurationMs / 60_000);
    const message =
      finishedPhase === 'focus'
        ? `专注完成（今日第 ${completedToday} 个），准备进入${nextLabel}（${nextMins} 分钟）`
        : `${POMODORO_PHASE_LABELS[finishedPhase]}结束，准备开始下一轮专注（${nextMins} 分钟）`;

    chrome.notifications.create(`pomodoro_${widget.id}_${now}`, {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title: `番茄时钟 · ${widget.name}`,
      message,
      priority: 1,
    });

    broadcast({
      type: 'POMODORO_FINISHED',
      widgetId: widget.id,
      widgetName: widget.name,
      finishedPhase,
      nextPhase,
      soundEnabled: widget.config.soundEnabled,
    });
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
  if (alarm.name === ALARM_TODO_CHECK || alarm.name.startsWith(ALARM_TODO_PREFIX)) {
    checkTodoReminders().catch(() => {});
  }
  if (alarm.name === ALARM_TODO_CHECK || alarm.name.startsWith(ALARM_POMODORO_PREFIX)) {
    ensureInitialized()
      .then(() => checkPomodoroTimers())
      .catch(() => {});
  }
});

// ==================== Chrome Tabs Listeners ====================

chrome.tabs.onCreated.addListener(async (tab) => {
  await ensureInitialized();
  if (tab.id === undefined) return;

  const pending = pendingChildParentMap.get(tab.id);
  if (pending) {
    pendingChildParentMap.delete(tab.id);
    const node = tabFromChrome(tab, undefined, pending.workspaceId, pending.parentTabId, false);
    state.tabs[tab.id] = node;
    if (pending.workspaceId) {
      const ws = findWorkspaceById(pending.workspaceId);
      if (ws) await syncTabsToChromeGroup(ws, [tab.id]);
    }
    persistAndBroadcast();
    return;
  }

  if (pendingDuplicateContext) {
    markTabSkipDedup(tab.id);
    const { workspaceId, parentTabId, sourceUrl, manualTag, autoTag } = pendingDuplicateContext;
    const node = tabFromChrome(tab, undefined, workspaceId, parentTabId, false);
    applyDuplicatedTagInheritance(tab.id, node, sourceUrl, manualTag, autoTag);
    state.tabs[tab.id] = node;
    persistAndBroadcast();
    return;
  }

  if (pendingWorkspaceTabContext) {
    const { workspaceId } = pendingWorkspaceTabContext;
    const node = tabFromChrome(tab, undefined, workspaceId, null, workspaceId === null);
    state.tabs[tab.id] = node;
    persistAndBroadcast();
    return;
  }

  let workspaceId: string | null = null;
  let parentTabId: number | null = null;
  let openedExternally = true;

  const opener = tab.openerTabId !== undefined ? state.tabs[tab.openerTabId] : undefined;
  const rawInitialUrl = tab.pendingUrl || tab.url || '';
  const isBlankNewTab =
    rawInitialUrl.startsWith('chrome://newtab') ||
    rawInitialUrl.startsWith('edge://newtab');

  if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE) {
    workspaceId = findWorkspaceByChromeGroup(tab.groupId)?.id ?? null;
    openedExternally = workspaceId === null;
  } else if (opener && opener.workspaceId) {
    workspaceId = opener.workspaceId;
    openedExternally = false;
  } else if (isBlankNewTab) {
    // Pressing Cmd+T while focused in a workspace places the new tab into that workspace as a root node
    const activeWsId = lastActiveWorkspaceByWindow.get(tab.windowId) ?? null;
    if (activeWsId && findWorkspaceById(activeWsId)) {
      workspaceId = activeWsId;
      openedExternally = false;
    }
  }

  // Always check openerTabId independently of Chrome's auto-inherited groupId
  // so clicking a link inside a workspace tab attaches as a child node in the tree.
  // Plain Cmd+T blank new tabs stay as root nodes.
  if (opener && !isBlankNewTab && opener.workspaceId === workspaceId) {
    parentTabId = opener.tabId;
    openedExternally = false;
  }

  const node = tabFromChrome(tab, undefined, workspaceId, parentTabId, openedExternally);
  state.tabs[tab.id] = node;

  // Keep child tabs opened from inside a workspace synced into its Chrome TabGroup
  if (workspaceId && (tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE)) {
    const ws = findWorkspaceById(workspaceId);
    if (ws) await syncTabsToChromeGroup(ws, [tab.id]);
  }

  if (node.url && isTrackableUrl(node.url)) {
    const deduped = await tryDeduplicateTab(tab.id, node.url);
    if (deduped) return;
  }

  persistAndBroadcast();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await ensureInitialized();
  if (dedupClosingTabs.has(tabId)) return;

  const prev = state.tabs[tabId];
  const urlChanged = Boolean(changeInfo.url && changeInfo.url !== prev?.url);

  let workspaceId = prev?.workspaceId ?? null;
  let parentTabId = prev?.parentTabId ?? null;

  if ('groupId' in changeInfo) {
    const pendingGrouping = internalGroupingTabs.get(tabId);
    if (pendingGrouping) {
      workspaceId = pendingGrouping.workspaceId;
    } else {
      const wsFromGroup =
        tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE
          ? findWorkspaceByChromeGroup(tab.groupId)?.id ?? null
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
  state.tabs[tabId] = next;

  if (urlChanged && isTrackableUrl(next.url)) {
    const deduped = await tryDeduplicateTab(tabId, next.url);
    if (deduped) return;
  }

  persistAndBroadcast();

  if (changeInfo.status === 'complete' || urlChanged) {
    await runDomTagging(tabId);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureInitialized();
  clearDomTagRetry(tabId);
  duplicatedInheritedTags.delete(tabId);
  const removed = state.tabs[tabId];
  if (!removed) return;

  const promotedRootIds: number[] = [];
  if (!subtreeClosingTabs.has(tabId)) {
    // Promote direct children up one level
    for (const node of Object.values(state.tabs)) {
      if (node.parentTabId === tabId) {
        node.parentTabId = removed.parentTabId;
        if (removed.parentTabId === null && node.workspaceId === removed.workspaceId) {
          promotedRootIds.push(node.tabId);
        }
      }
    }
  } else {
    subtreeClosingTabs.delete(tabId);
  }

  if (removed.workspaceId) {
    const ws = findWorkspaceById(removed.workspaceId);
    if (ws && ws.rootOrder.length > 0) {
      const nextOrder: WorkspaceRootEntry[] = [];
      for (const entry of ws.rootOrder) {
        if (entry.kind === 'tab' && entry.tabId === tabId) {
          for (const pid of promotedRootIds) {
            nextOrder.push({ kind: 'tab', tabId: pid });
          }
        } else {
          nextOrder.push(entry);
        }
      }
      ws.rootOrder = nextOrder;
    }
  }

  delete state.tabs[tabId];
  persistAndBroadcast();
});

chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  await ensureInitialized();
  for (const node of Object.values(state.tabs)) {
    if (node.windowId === windowId) {
      node.active = node.tabId === tabId;
    }
  }
  if (state.tabs[tabId]) {
    lastActiveWorkspaceByWindow.set(windowId, state.tabs[tabId].workspaceId);
  }
  persistAndBroadcast();
});

chrome.tabs.onMoved.addListener(async (tabId, { toIndex }) => {
  await ensureInitialized();
  if (internalTabMoveDepth > 0) return;
  if (state.tabs[tabId]) {
    state.tabs[tabId].order = toIndex;
    persistAndBroadcast();
  }
});

// ==================== Chrome TabGroups Listeners ====================

chrome.tabGroups.onCreated.addListener(async (group) => {
  await ensureInitialized();
  if (internalGroupCreateDepth > 0 || internalGroupOps.has(group.id)) return;
  if (findWorkspaceByChromeGroup(group.id)) return;

  const ws = createWorkspaceObject(
    group.title || '未命名工作区',
    chromeColorToWorkspaceColor(group.color),
    group.id
  );
  state.workspaces.push(ws);
  persistAndBroadcast();
});

chrome.tabGroups.onUpdated.addListener(async (group) => {
  await ensureInitialized();
  if (internalGroupOps.has(group.id)) return;
  const ws = findWorkspaceByChromeGroup(group.id);
  if (!ws) return;

  if (group.title && group.title !== ws.name) {
    ws.name = group.title;
    ws.updatedAt = Date.now();
  }
  persistAndBroadcast();
});

chrome.tabGroups.onRemoved.addListener(async (group) => {
  await ensureInitialized();
  const ws = findWorkspaceByChromeGroup(group.id);
  if (!ws) return;
  // Keep workspace alive even when its Chrome group disappears
  ws.chromeGroupId = null;
  persistAndBroadcast();
});

// ==================== Runtime Message Handler ====================

async function handleMessage(msg: RuntimeMessage): Promise<unknown> {
  await ensureInitialized();

  switch (msg.type) {
    case 'GET_STATE':
      await checkPomodoroTimers();
      return { ok: true, state };

    case 'CREATE_WORKSPACE': {
      const ws = createWorkspaceObject(msg.name || `工作区 ${state.workspaces.length + 1}`, msg.color);
      state.workspaces.unshift(ws);
      state.panelOrder.unshift({ kind: 'workspace', id: ws.id });
      persistAndBroadcast(true);
      return { ok: true, workspace: ws };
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
      if (msg.patch.config && widget.type === 'pomodoro') {
        widget.config = sanitizePomodoroConfig({
          ...widget.config,
          ...(msg.patch.config as Partial<PomodoroConfig>),
        });
        if (widget.runtime.status === 'idle') {
          widget.runtime.remainingMs = getPhaseDurationMs(widget.config, widget.runtime.phase);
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
      chrome.alarms.clear(pomodoroAlarmName(msg.widgetId)).catch(() => {});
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

    case 'POMODORO_ACTION': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'pomodoro') return { ok: false };
      const now = Date.now();
      widget.runtime = normalizeTodayCount(widget.runtime, now);

      if (msg.action === 'start') {
        if (widget.runtime.status !== 'running') {
          const baseRemaining =
            widget.runtime.remainingMs > 0
              ? widget.runtime.remainingMs
              : getPhaseDurationMs(widget.config, widget.runtime.phase);
          widget.runtime.status = 'running';
          widget.runtime.remainingMs = baseRemaining;
          widget.runtime.endAt = now + baseRemaining;
          schedulePomodoroAlarm(widget);
        }
      } else if (msg.action === 'pause') {
        if (widget.runtime.status === 'running') {
          const left = widget.runtime.endAt ? Math.max(0, widget.runtime.endAt - now) : widget.runtime.remainingMs;
          widget.runtime.status = 'paused';
          widget.runtime.remainingMs = left;
          widget.runtime.endAt = null;
          schedulePomodoroAlarm(widget);
        }
      } else if (msg.action === 'reset') {
        widget.runtime.status = 'idle';
        widget.runtime.endAt = null;
        widget.runtime.remainingMs = getPhaseDurationMs(widget.config, widget.runtime.phase);
        schedulePomodoroAlarm(widget);
      } else if (msg.action === 'switchPhase' && msg.phase) {
        widget.runtime.phase = msg.phase;
        widget.runtime.status = 'idle';
        widget.runtime.endAt = null;
        widget.runtime.remainingMs = getPhaseDurationMs(widget.config, msg.phase);
        schedulePomodoroAlarm(widget);
      }

      widget.updatedAt = now;
      persistAndBroadcast(true);
      return { ok: true, widget };
    }

    case 'SET_ALL_WORKSPACES_COLLAPSED': {
      const now = Date.now();
      for (const ws of state.workspaces) {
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
      const wsTabs = Object.values(state.tabs).filter((t) => t.workspaceId === msg.workspaceId);
      if (msg.closeTabs) {
        const ids = wsTabs.map((t) => t.tabId);
        for (const id of ids) subtreeClosingTabs.add(id);
        if (ids.length > 0) {
          await chrome.tabs.remove(ids).catch(() => {});
        }
      } else {
        for (const t of wsTabs) {
          t.workspaceId = null;
          t.parentTabId = null;
          await ungroupChromeTab(t.tabId);
        }
      }
      state.workspaces.splice(idx, 1);
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'ARCHIVE_WORKSPACE': {
      const idx = state.workspaces.findIndex((w) => w.id === msg.workspaceId);
      if (idx === -1) return { ok: false };
      const ws = state.workspaces[idx];
      const rawWsTabs = Object.values(state.tabs)
        .filter((t) => t.workspaceId === ws.id)
        .sort((a, b) => a.order - b.order);

      const rows = buildWorkspaceRootRows(rawWsTabs, ws.dividers, ws.rootOrder);
      const orderedTabIds = flattenTreeTabIds(
        rows
          .filter((r): r is Extract<typeof rows[number], { kind: 'tab' }> => r.kind === 'tab')
          .map((r) => r.item)
      );
      const tabById = new Map(rawWsTabs.map((t) => [t.tabId, t]));
      const wsTabs: TabNode[] = orderedTabIds
        .map((id) => tabById.get(id))
        .filter((t): t is TabNode => Boolean(t));
      for (const t of rawWsTabs) {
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

      const archive: ArchivedWorkspace = {
        id: uid('arc'),
        name: ws.name,
        color: ws.color,
        archivedAt: Date.now(),
        createdAt: ws.createdAt,
        tabs: snapshots,
        todos: ws.todos.map((td) => ({ ...td })),
        ...(archivedDividers.length > 0
          ? { dividers: archivedDividers, rootOrder: archivedRootOrder }
          : {}),
      };

      state.archives.unshift(archive);
      state.workspaces.splice(idx, 1);

      const tabIdsToClose = wsTabs.map((t) => t.tabId);
      for (const id of tabIdsToClose) {
        subtreeClosingTabs.add(id);
        delete state.tabs[id];
      }
      if (tabIdsToClose.length > 0) {
        await chrome.tabs.remove(tabIdsToClose).catch(() => {});
      }

      persistAndBroadcast(true);
      return { ok: true, archive };
    }

    case 'RESTORE_ARCHIVE': {
      const idx = state.archives.findIndex((a) => a.id === msg.archiveId);
      if (idx === -1) return { ok: false };
      const arc = state.archives[idx];

      const selectedSet = msg.tabIds ? new Set(msg.tabIds) : null;
      const toRestore = selectedSet
        ? arc.tabs.filter((t) => selectedSet.has(t.id))
        : arc.tabs;

      const ws = createWorkspaceObject(arc.name, arc.color);
      ws.todos = arc.todos.map((td) => ({ ...td }));
      state.workspaces.unshift(ws);
      state.panelOrder.unshift({ kind: 'workspace', id: ws.id });

      const snapToTabId = new Map<string, number>();
      const createdTabIds: number[] = [];

      for (const snap of toRestore) {
        if (!snap.url) continue;
        const created = await chrome.tabs.create({ url: snap.url, active: false });
        if (created.id === undefined) continue;
        snapToTabId.set(snap.id, created.id);
        createdTabIds.push(created.id);
        state.tabs[created.id] = tabFromChrome(created, undefined, ws.id, null, false);
        if (snap.tag) {
          state.tabs[created.id].manualTag = snap.tag;
        }
      }

      // Restore tree parent relationships
      for (const snap of toRestore) {
        const tid = snapToTabId.get(snap.id);
        if (tid === undefined) continue;
        const parentTid = snap.parentId ? snapToTabId.get(snap.parentId) ?? null : null;
        if (state.tabs[tid]) {
          state.tabs[tid].parentTabId = parentTid;
        }
      }

      // Restore dividers & root order
      if (arc.dividers && arc.dividers.length > 0 && arc.rootOrder && arc.rootOrder.length > 0) {
        const dividerById = new Map(arc.dividers.map((d) => [d.id, d]));
        let mappedOrder: WorkspaceRootEntry[] = [];
        for (const entry of arc.rootOrder) {
          if (entry.kind === 'tab') {
            const tid = snapToTabId.get(entry.id);
            if (tid !== undefined && state.tabs[tid]?.parentTabId === null) {
              mappedOrder.push({ kind: 'tab', tabId: tid });
            }
          } else if (dividerById.has(entry.id)) {
            mappedOrder.push({ kind: 'divider', id: entry.id });
          }
        }

        // For partial restore, trim orphan leading/trailing/consecutive dividers
        if (selectedSet) {
          const cleaned: WorkspaceRootEntry[] = [];
          for (const entry of mappedOrder) {
            if (entry.kind === 'divider') {
              if (cleaned.length === 0 || cleaned[cleaned.length - 1].kind === 'divider') {
                continue;
              }
            }
            cleaned.push(entry);
          }
          while (cleaned.length > 0 && cleaned[cleaned.length - 1].kind === 'divider') {
            cleaned.pop();
          }
          mappedOrder = cleaned;
        }

        const usedDividerIds = new Set(
          mappedOrder
            .filter((e): e is Extract<WorkspaceRootEntry, { kind: 'divider' }> => e.kind === 'divider')
            .map((e) => e.id)
        );
        ws.dividers = arc.dividers
          .filter((d) => usedDividerIds.has(d.id))
          .map((d) => ({ ...d }));
        ws.rootOrder = mappedOrder;
      }

      if (createdTabIds.length > 0) {
        await syncTabsToChromeGroup(ws, createdTabIds);
      }

      if (msg.deleteAfter) {
        state.archives.splice(idx, 1);
      }

      persistAndBroadcast(true);
      return { ok: true, workspace: ws };
    }

    case 'DELETE_ARCHIVE': {
      state.archives = state.archives.filter((a) => a.id !== msg.archiveId);
      persistAndBroadcast(true);
      return { ok: true };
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
      if (msg.patch.dueAt !== undefined && msg.patch.dueAt !== todo.dueAt) {
        todo.notified = false;
      }
      Object.assign(todo, msg.patch);
      if (todo.completed) {
        chrome.alarms.clear(todoAlarmName(todo.id)).catch(() => {});
      } else if (todo.isCountdown && todo.dueAt && todo.dueAt > Date.now()) {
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

    case 'CREATE_WORKSPACE_TAB': {
      const ws = msg.workspaceId ? findWorkspaceById(msg.workspaceId) : undefined;
      if (msg.workspaceId && !ws) return { ok: false };

      let targetWindowId: number | undefined;
      let targetIndex: number | undefined;

      if (ws) {
        const wsTabs = getWorkspaceTabs(ws.id);
        if (wsTabs.length > 0) {
          const focusedWin = await chrome.windows
            .getLastFocused({ windowTypes: ['normal'] })
            .catch(() => undefined);
          const tabsInFocused =
            focusedWin?.id !== undefined
              ? wsTabs.filter((t) => t.windowId === focusedWin.id)
              : [];
          const chosenTabs = tabsInFocused.length > 0 ? tabsInFocused : wsTabs;
          targetWindowId = chosenTabs[0].windowId;
          const sameWinTabs = wsTabs.filter((t) => t.windowId === targetWindowId);
          targetIndex = Math.max(...sameWinTabs.map((t) => t.order)) + 1;
        }
      }

      if (targetWindowId === undefined) {
        const focusedWin = await chrome.windows
          .getLastFocused({ windowTypes: ['normal'] })
          .catch(() => chrome.windows.getLastFocused().catch(() => undefined));
        targetWindowId = focusedWin?.id;
      }

      pendingWorkspaceTabContext = { workspaceId: msg.workspaceId };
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
        } else if (created.groupId !== undefined && created.groupId !== TAB_GROUP_NONE) {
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
      } finally {
        pendingWorkspaceTabContext = null;
      }
    }

    case 'CREATE_CHILD_TAB': {
      const parent = state.tabs[msg.parentTabId];
      if (!parent) return { ok: false };
      const created = await chrome.tabs.create({
        windowId: parent.windowId,
        index: parent.order + 1,
        active: true,
      });
      if (created.id !== undefined) {
        pendingChildParentMap.set(created.id, {
          workspaceId: parent.workspaceId,
          parentTabId: parent.tabId,
        });
        const node = tabFromChrome(created, state.tabs[created.id], parent.workspaceId, parent.tabId, false);
        state.tabs[created.id] = node;
        if (parent.workspaceId) {
          const ws = findWorkspaceById(parent.workspaceId);
          if (ws) await syncTabsToChromeGroup(ws, [created.id]);
        }
        persistAndBroadcast();
      }
      return { ok: true };
    }

    case 'DUPLICATE_TAB': {
      const source = state.tabs[msg.tabId];
      if (!source) return { ok: false };

      pendingDuplicateContext = {
        sourceTabId: source.tabId,
        sourceUrl: source.url,
        workspaceId: source.workspaceId,
        parentTabId: source.parentTabId,
        manualTag: source.manualTag ? { ...source.manualTag } : null,
        autoTag: source.autoTag ? { ...source.autoTag } : null,
      };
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
          source.autoTag
        );
        state.tabs[duplicated.id] = node;

        if (source.parentTabId !== null) {
          positionSiblingOrder(
            source.workspaceId,
            source.parentTabId,
            duplicated.id,
            source.tabId,
            'after'
          );
        }

        if (source.workspaceId) {
          const ws = findWorkspaceById(source.workspaceId);
          if (ws) {
            if (source.parentTabId === null && ws.rootOrder.length > 0) {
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
      } finally {
        pendingDuplicateContext = null;
      }
    }

    case 'CLOSE_TAB': {
      const ids = msg.includeSubtree ? collectSubtreeIds(state.tabs, msg.tabId) : [msg.tabId];
      if (msg.includeSubtree) {
        for (const id of ids) subtreeClosingTabs.add(id);
      }
      await chrome.tabs.remove(ids).catch(() => {});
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

    case 'MOVE_TAB': {
      const node = state.tabs[msg.tabId];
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

      if (prevWorkspaceId !== msg.targetWorkspaceId) {
        if (prevWorkspaceId) {
          removeTabFromRootOrder(findWorkspaceById(prevWorkspaceId), msg.tabId);
        }
        // Also move subtree into target workspace so tree stays intact
        const subtreeIds = collectSubtreeIds(state.tabs, msg.tabId);
        for (const id of subtreeIds) {
          if (state.tabs[id]) state.tabs[id].workspaceId = msg.targetWorkspaceId;
        }
        if (msg.targetWorkspaceId) {
          const ws = findWorkspaceById(msg.targetWorkspaceId);
          if (ws) {
            if (msg.targetParentTabId === null) {
              if (msg.referenceTabId !== undefined && msg.position) {
                insertTabInRootOrder(ws, msg.tabId, msg.referenceTabId, msg.position);
              } else {
                appendTabToRootOrder(ws, msg.tabId);
              }
            }
            await syncTabsToChromeGroup(ws, subtreeIds);
            await syncWorkspaceChromeTabOrder(ws);
          }
        } else {
          for (const id of subtreeIds) await ungroupChromeTab(id);
        }
      } else if (msg.targetWorkspaceId) {
        const ws = findWorkspaceById(msg.targetWorkspaceId);
        if (ws) {
          if (msg.targetParentTabId !== null) {
            removeTabFromRootOrder(ws, msg.tabId);
          } else if (msg.referenceTabId !== undefined && msg.position) {
            insertTabInRootOrder(ws, msg.tabId, msg.referenceTabId, msg.position);
          } else {
            appendTabToRootOrder(ws, msg.tabId);
          }
          await syncWorkspaceChromeTabOrder(ws);
        }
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
      } else {
        delete divider.label;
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
        draggedTab.workspaceId = ws.id;
        draggedTab.parentTabId = null;
        if (draggedTab.active) {
          lastActiveWorkspaceByWindow.set(draggedTab.windowId, ws.id);
        }

        if (prevWorkspaceId !== ws.id) {
          if (prevWorkspaceId) {
            removeTabFromRootOrder(findWorkspaceById(prevWorkspaceId), draggedTab.tabId);
          }
          const subtreeIds = collectSubtreeIds(state.tabs, draggedTab.tabId);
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

      const rows = buildWorkspaceRootRows(getWorkspaceTabs(ws.id), ws.dividers, ws.rootOrder);
      const rootTabItems = rows
        .filter((r): r is Extract<typeof rows[number], { kind: 'tab' }> => r.kind === 'tab')
        .map((r) => r.item);

      if (rootTabItems.length < 2) {
        return { ok: true, groupCount: 0, changed: false, reason: 'too_few' };
      }

      const domainMap = new Map<
        string,
        { domain: string; firstIndex: number; tabIds: number[] }
      >();
      const noDomainTabIds: number[] = [];

      rootTabItems.forEach((item, index) => {
        const rawUrl = item.node.url;
        const domain = isTrackableUrl(rawUrl) ? getDomainLabel(rawUrl).toLowerCase() : '';
        if (!domain) {
          noDomainTabIds.push(item.node.tabId);
          return;
        }
        const bucket = domainMap.get(domain);
        if (bucket) {
          bucket.tabIds.push(item.node.tabId);
        } else {
          domainMap.set(domain, { domain, firstIndex: index, tabIds: [item.node.tabId] });
        }
      });

      const multiGroups: Array<{ domain: string; firstIndex: number; tabIds: number[] }> = [];
      const singleTabIds: number[] = [];

      for (const bucket of domainMap.values()) {
        if (bucket.tabIds.length >= 2) {
          multiGroups.push(bucket);
        } else {
          singleTabIds.push(...bucket.tabIds);
        }
      }

      if (multiGroups.length === 0) {
        return { ok: true, groupCount: 0, changed: false, reason: 'no_same_domain' };
      }

      // Sort multi-tab groups by count desc, then by original first appearance asc
      multiGroups.sort(
        (a, b) => b.tabIds.length - a.tabIds.length || a.firstIndex - b.firstIndex
      );

      // Preserve original relative order for single-tab items + non-domain items
      const singleSet = new Set([...singleTabIds, ...noDomainTabIds]);
      const orderedSingles = rootTabItems
        .map((item) => item.node.tabId)
        .filter((id) => singleSet.has(id));

      const sections: number[][] = multiGroups.map((g) => g.tabIds);
      if (orderedSingles.length > 0) {
        sections.push(orderedSingles);
      }

      const nextDividers: WorkspaceDivider[] = [];
      const nextRootOrder: WorkspaceRootEntry[] = [];

      sections.forEach((tabIds, sectionIdx) => {
        if (sectionIdx > 0) {
          const div: WorkspaceDivider = { id: uid('div') };
          nextDividers.push(div);
          nextRootOrder.push({ kind: 'divider', id: div.id });
        }
        for (const tabId of tabIds) {
          nextRootOrder.push({ kind: 'tab', tabId });
        }
      });

      ws.dividers = nextDividers;
      ws.rootOrder = nextRootOrder;
      ws.activeTab = 'tree';
      ws.collapsed = false;
      ws.updatedAt = Date.now();

      await syncWorkspaceChromeTabOrder(ws);
      persistAndBroadcast(true);
      return { ok: true, groupCount: sections.length, changed: true };
    }

    case 'SMART_ORGANIZE_UNGROUPED': {
      const created = await trySmartGroupUngrouped(1, true);
      return { ok: true, created };
    }

    case 'LOCATE_ACTIVE_TAB': {
      const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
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
      });
      return { ok: true, tabId: node.tabId, workspaceId: node.workspaceId };
    }

    case 'UPDATE_SETTINGS': {
      state.settings = msg.settings as Settings;
      // Re-evaluate auto-tags for all open tabs
      for (const node of Object.values(state.tabs)) {
        if (!node.manualTag && isTrackableUrl(node.url)) {
          node.autoTag = evaluateTagRules(node.url, node.title, state.settings.tagRules);
        }
      }
      persistAndBroadcast(true);
      for (const node of Object.values(state.tabs)) {
        if (!node.manualTag && !node.discarded) {
          runDomTagging(node.tabId).catch(() => {});
        }
      }
      return { ok: true };
    }

    case 'EXPORT_STATE':
      return { ok: true, data: state };

    case 'IMPORT_STATE': {
      const incoming = msg.payload as Partial<AppState> | null;
      if (!incoming || typeof incoming !== 'object') return { ok: false, error: '无效的备份文件' };
      if (Array.isArray(incoming.archives)) state.archives = incoming.archives;
      if (incoming.settings) {
        const merged = { ...state.settings, ...incoming.settings };
        if (!Array.isArray(incoming.settings.smartGroupRules)) {
          merged.smartGroupRules = deriveSmartGroupRulesFromTagRules(merged.tagRules);
        }
        state.settings = merged;
      }
      if (Array.isArray(incoming.workspaces)) {
        // Merge workspaces' todos & metadata without breaking active Chrome groups
        const existingIds = new Set(state.workspaces.map((w) => w.id));
        for (const ws of incoming.workspaces) {
          if (!existingIds.has(ws.id)) {
            state.workspaces.push({
              ...ws,
              chromeGroupId: null,
              dividers: Array.isArray(ws.dividers) ? ws.dividers : [],
              rootOrder: Array.isArray(ws.rootOrder) ? ws.rootOrder : [],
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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
