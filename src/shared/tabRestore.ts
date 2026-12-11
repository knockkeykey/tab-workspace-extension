import type { AppState, TabNode } from './types';

/** Reconnect saved layout metadata to this browser session's tab IDs. */
export function restoreWorkspaceTabs(
  state: AppState, liveTabs: chrome.tabs.Tab[], sameBrowserSession = false
): Map<number, TabNode> {
  const restored = new Map<number, TabNode>();
  const claimed = new Set<number>();
  let nextTemporaryId = Math.min(0, ...(state.ungroupedRecoveryTabs ?? []).map(tab => tab.tabId), ...state.workspaces.flatMap(ws =>
    (ws.recoveryTabs ?? []).map(tab => tab.tabId))) - 1;

  for (const ws of state.workspaces) {
    const pendingIds = new Set((ws.recoveryTabs ?? []).map(tab => tab.tabId));
    const saved = [...new Map([...(ws.recoveryTabs ?? []), ...Object.values(state.tabs)
      .filter(tab => tab.workspaceId === ws.id && !(sameBrowserSession && pendingIds.size && tab.workspaceRecoveryUnmatched))]
      .map(tab => [tab.tabId, tab])).values()];
    if (!saved.length) continue;
    const candidates = liveTabs.filter(tab => {
      if (tab.id === undefined || claimed.has(tab.id) || tab.windowId !== ws.windowId) return false;
      const ungrouped = tab.groupId === undefined || tab.groupId === -1;
      const previous = state.tabs[tab.id];
      // URL matching is only a recovery fallback. Never let a workspace claim
      // an existing ungrouped tab, even when a pending record has the same URL.
      // After a browser restart, verify the URL too because tab IDs can be reused.
      const knownUngrouped = previous?.workspaceId === null && previous.windowId === tab.windowId &&
        (sameBrowserSession || previous.url === (tab.url || tab.pendingUrl));
      if (ungrouped && knownUngrouped) return false;
      // A partially restored copy may not have its Chrome group yet. Another
      // workspace with the same URL must not claim it during the retry pass.
      const knownOtherWorkspace = previous?.workspaceId && previous.workspaceId !== ws.id &&
        previous.windowId === tab.windowId && (sameBrowserSession || previous.url === (tab.url || tab.pendingUrl));
      if (ungrouped && knownOtherWorkspace) return false;
      // A native ungroup is authoritative. Keep ownership of an ungrouped
      // ID only when an explicit grouping operation still needs to finish.
      return (ws.chromeGroupId !== null && tab.groupId === ws.chromeGroupId) ||
        (ungrouped && sameBrowserSession && previous?.workspaceId === ws.id && previous.pendingChromeGrouping === true &&
          previous.windowId === tab.windowId);
    })
      .sort((a, b) => a.index - b.index || a.id! - b.id!);

    // Temporary negative IDs prevent reused/swapped browser IDs from rewriting
    // another saved tab's slot, including during incremental session restoration.
    const temporaryIds = new Map(saved.map(tab => [tab.tabId, nextTemporaryId--]));
    const matches = new Map<number, chrome.tabs.Tab>();
    const used = new Set<number>();
    const sameUrl = (tab: chrome.tabs.Tab, previous: TabNode) =>
      Boolean(previous.url) && (tab.url || tab.pendingUrl) === previous.url;
    // Reserve unchanged IDs before matching duplicate URLs by browser order.
    for (const previous of saved) {
      const match = candidates.find(tab => !used.has(tab.id!) && tab.id === previous.tabId &&
        (sameBrowserSession || (tab.windowId === previous.windowId && sameUrl(tab, previous))));
      if (match) { matches.set(previous.tabId, match); used.add(match.id!); }
    }
    for (const previous of [...saved].sort((a, b) => a.order - b.order || a.tabId - b.tabId)) {
      if (matches.has(previous.tabId)) continue;
      if (sameBrowserSession && !pendingIds.has(previous.tabId)) continue;
      const match = candidates.find(tab => !used.has(tab.id!) && sameUrl(tab, previous));
      if (match) { matches.set(previous.tabId, match); used.add(match.id!); }
    }
    const remapId = (id: number) => matches.get(id)?.id ?? temporaryIds.get(id) ?? id;
    const retained = new Set(saved.filter(tab => matches.has(tab.tabId) ||
      !sameBrowserSession || pendingIds.has(tab.tabId)).map(tab => tab.tabId));
    ws.rootOrder = ws.rootOrder.filter(entry => entry.kind !== 'tab' || retained.has(entry.tabId)).map(entry => entry.kind === 'tab'
      ? { kind: 'tab', tabId: remapId(entry.tabId) } : entry);
    ws.recoveryTabs = [];
    for (const previous of saved) {
      // During a worker wake-up, a missing live ID means closed or moved. It
      // must not become a new recovery request and later reopen on a timer.
      if (!retained.has(previous.tabId)) continue;
      const node = { ...previous, tabId: remapId(previous.tabId),
        parentTabId: previous.parentTabId === null ? null : remapId(previous.parentTabId),
        createdFrom: previous.createdFrom
          ? { ...previous.createdFrom, tabId: remapId(previous.createdFrom.tabId) } : undefined };
      const match = matches.get(previous.tabId);
      if (match) { restored.set(match.id!, node); claimed.add(match.id!); }
      else ws.recoveryTabs.push(node);
    }
    if (!ws.recoveryTabs.length) delete ws.recoveryTabs;
  }
  return restored;
}
