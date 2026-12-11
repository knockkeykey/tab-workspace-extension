import type { AppState, TabNode } from './types';

const urlOf = (tab: chrome.tabs.Tab) => tab.url || tab.pendingUrl || '';
const ungrouped = (tab: chrome.tabs.Tab) => tab.groupId === undefined || tab.groupId === -1;

export function isOwnExtensionPage(url: string, extensionId: string | undefined): boolean {
  return typeof extensionId === 'string' && url.startsWith(`chrome-extension://${extensionId}/`);
}

/** Preserve unmatched records; URL matches are one-to-one and scoped to a verified window. */
export function restoreUngroupedTabs(
  state: AppState, liveTabs: chrome.tabs.Tab[], sameBrowserSession: boolean, extensionId?: string
): Map<number, TabNode> {
  const pendingIds = new Set((state.ungroupedRecoveryTabs ?? []).map(tab => tab.tabId));
  const saved = [...new Map([...(state.ungroupedRecoveryTabs ?? []),
    ...Object.values(state.tabs).filter(tab => tab.workspaceId === null)]
    .map(tab => [tab.tabId, tab])).values()]
    .filter(tab => !isOwnExtensionPage(tab.url, extensionId));
  const restored = new Map<number, TabNode>();
  if (!saved.length) {
    delete state.ungroupedRecoveryTabs;
    return restored;
  }

  const oldWindows = [...new Set(saved.map(tab => tab.windowId))];
  const newWindows = [...new Set(liveTabs.map(tab => tab.windowId))];
  const windowMap = new Map<number, number>();
  const allSaved = [...Object.values(state.tabs), ...state.workspaces.flatMap(ws => ws.recoveryTabs ?? []), ...saved];
  // A restored workspace supplies stronger ownership evidence than an identical URL.
  const anchors = new Map<number, Set<number>>();
  for (const ws of state.workspaces) {
    if (ws.chromeGroupId === null) continue;
    const target = liveTabs.find(tab => tab.groupId === ws.chromeGroupId)?.windowId;
    if (target === undefined) continue;
    for (const previous of allSaved.filter(tab => tab.workspaceId === ws.id)) {
      const targets = anchors.get(previous.windowId) ?? new Set<number>();
      targets.add(target);
      anchors.set(previous.windowId, targets);
    }
  }
  for (const oldId of oldWindows) {
    if (sameBrowserSession && newWindows.includes(oldId)) windowMap.set(oldId, oldId);
    else if (anchors.get(oldId)?.size === 1) windowMap.set(oldId, [...anchors.get(oldId)!][0]);
  }
  const mergedWindows = new Set(!sameBrowserSession ? [...windowMap.values()].filter(target =>
    [...windowMap.values()].filter(id => id === target).length > 1) : []);
  for (const [oldId, target] of windowMap) if (mergedWindows.has(target)) windowMap.delete(oldId);
  const overlap = (oldId: number, newId: number) => {
    const counts = new Map<string, number>();
    // Only ungrouped membership may identify an otherwise unanchored window.
    for (const tab of saved.filter(tab => tab.windowId === oldId && tab.url)) counts.set(tab.url, (counts.get(tab.url) ?? 0) + 1);
    let score = 0;
    for (const tab of liveTabs.filter(tab => tab.windowId === newId && ungrouped(tab))) {
      const url = urlOf(tab), count = counts.get(url) ?? 0;
      if (count) { score++; counts.set(url, count - 1); }
    }
    return score;
  };
  // Require a unique best match in both directions. Ambiguous windows retain
  // their saved records instead of exchanging pin/tag/hierarchy metadata.
  for (const oldId of oldWindows.filter(id => !windowMap.has(id))) {
    // Current-session placeholders are already in state.tabs; their new window
    // ID must not exclude older pending records from that very same window.
    const reserved = [...windowMap].filter(([id]) => !sameBrowserSession ||
      saved.some(tab => tab.windowId === id && pendingIds.has(tab.tabId))).map(([, id]) => id);
    const available = newWindows.filter(id => !reserved.includes(id) && !mergedWindows.has(id));
    const bestScore = Math.max(0, ...available.map(id => overlap(oldId, id)));
    const best = available.filter(id => overlap(oldId, id) === bestScore);
    if (!bestScore || best.length !== 1) continue;
    const rivals = oldWindows.filter(id => !windowMap.has(id) && overlap(id, best[0]) >= bestScore);
    if (rivals.length === 1) windowMap.set(oldId, best[0]);
  }

  const candidates = liveTabs.filter(tab => tab.id !== undefined && ungrouped(tab));
  const matches = new Map<number, chrome.tabs.Tab>();
  const claimed = new Set<number>();
  for (const previous of saved) {
    const match = candidates.find(tab => !claimed.has(tab.id!) && tab.id === previous.tabId &&
      tab.windowId === windowMap.get(previous.windowId) &&
      (sameBrowserSession || urlOf(tab) === previous.url));
    if (match) { matches.set(previous.tabId, match); claimed.add(match.id!); }
  }
  for (const previous of [...saved].sort((a, b) => a.order - b.order || a.tabId - b.tabId)) {
    if (matches.has(previous.tabId) || (sameBrowserSession && !pendingIds.has(previous.tabId))) continue;
    const match = candidates.filter(tab => !claimed.has(tab.id!) &&
      tab.windowId === windowMap.get(previous.windowId) && previous.url && urlOf(tab) === previous.url)
      .sort((a, b) => a.index - b.index || a.id! - b.id!)[0];
    if (match) { matches.set(previous.tabId, match); claimed.add(match.id!); }
  }
  let temporaryId = Math.min(0, ...Object.keys(state.tabs).map(Number), ...saved.map(tab => tab.tabId),
    ...state.workspaces.flatMap(ws => (ws.recoveryTabs ?? []).map(tab => tab.tabId))) - 1;
  const retained = saved.filter(tab => matches.has(tab.tabId) || !sameBrowserSession || pendingIds.has(tab.tabId));
  const ids = new Map(retained.map(tab => [tab.tabId, matches.get(tab.tabId)?.id ?? temporaryId--]));
  const remap = (id: number) => ids.get(id) ?? id;
  const pending: TabNode[] = [];
  for (const previous of retained) {
    const match = matches.get(previous.tabId);
    const node = { ...previous, tabId: ids.get(previous.tabId)!,
      windowId: match?.windowId ?? windowMap.get(previous.windowId) ?? previous.windowId,
      parentTabId: previous.parentTabId === null ? null : remap(previous.parentTabId),
      createdFrom: previous.createdFrom ? { ...previous.createdFrom, tabId: remap(previous.createdFrom.tabId) } : undefined };
    if (match) restored.set(match.id!, node);
    else pending.push(node);
  }
  state.ungroupedRecoveryTabs = pending.length ? pending : undefined;
  return restored;
}

export function remapUngroupedReferences(state: AppState, oldId: number, newId: number): void {
  for (const tab of [...Object.values(state.tabs).filter(tab => tab.workspaceId === null), ...state.ungroupedRecoveryTabs ?? []]) {
    if (tab.parentTabId === oldId) tab.parentTabId = newId;
    if (tab.createdFrom?.tabId === oldId) tab.createdFrom.tabId = newId;
  }
}
