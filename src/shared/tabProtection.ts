import type { AppState, RuntimeMessage, TabNode } from './types';

export const TAB_PINNED_ERROR = '此操作会影响固定标签页，请先在“更多”中解除固定。';

/** Moving or removing an ancestor would also move a fixed tab. Children remain independent. */
export function positionLockedTabIds(tabs: Record<number, TabNode>): Set<number> {
  const locked = new Set<number>();
  for (const tab of Object.values(tabs)) {
    if (!tab.positionPinned) continue;
    let current: TabNode | undefined = tab;
    while (current && !locked.has(current.tabId)) {
      locked.add(current.tabId);
      current = current.parentTabId === null ? undefined : tabs[current.parentTabId];
    }
  }
  return locked;
}

/** Shared by the background and preview; check before any browser/state side effects. */
export function tabProtectionError(state: AppState, msg: RuntimeMessage): string | null {
  const locked = positionLockedTabIds(state.tabs);
  let blocked = false;
  switch (msg.type) {
    case 'CLOSE_TAB':
    case 'MOVE_TAB':
    case 'MOVE_TAB_TO_NEW_WINDOW':
    case 'CREATE_WORKSPACE_WITH_TAB':
      blocked = locked.has(msg.tabId);
      break;
    case 'REORDER_WORKSPACE_ITEM':
      blocked = msg.item.kind === 'tab' && locked.has(msg.item.tabId);
      break;
    case 'DELETE_WORKSPACE':
    case 'ARCHIVE_WORKSPACE':
    case 'MOVE_WORKSPACE_TO_WINDOW':
    case 'QUICK_ORGANIZE_WORKSPACE':
    case 'APPLY_AI_ORGANIZE_WORKSPACE':
      blocked = Object.values(state.tabs).some(tab => tab.workspaceId === msg.workspaceId && tab.positionPinned) ||
        Boolean(state.workspaces.find(ws => ws.id === msg.workspaceId)?.recoveryTabs?.some(tab => tab.positionPinned));
      break;
    case 'EXECUTE_WORKSPACE_CLEANUP':
      blocked = msg.tabIds.some(id => state.tabs[id]?.workspaceId === msg.workspaceId && locked.has(id));
      break;
  }
  return blocked ? TAB_PINNED_ERROR : null;
}

/** History predating the pin must not silently close or relocate it (or its ancestors). */
export function pinnedLayoutChanged(before: AppState, after: AppState): boolean {
  for (const id of positionLockedTabIds(before.tabs)) {
    const prev = before.tabs[id];
    const next = after.tabs[id];
    if (!next || prev.workspaceId !== next.workspaceId || prev.parentTabId !== next.parentTabId ||
      prev.windowId !== next.windowId || prev.order !== next.order ||
      (prev.positionPinned && !next.positionPinned)) return true;
    if (prev.workspaceId && prev.parentTabId === null) {
      const oldOrder = before.workspaces.find(ws => ws.id === prev.workspaceId)?.rootOrder ?? [];
      const newOrder = after.workspaces.find(ws => ws.id === prev.workspaceId)?.rootOrder ?? [];
      const key = (entry: typeof oldOrder[number]) => entry.kind === 'tab' ? `tab:${entry.tabId}` : `divider:${entry.id}`;
      const ownKey = `tab:${id}`;
      const oldKeys = oldOrder.map(key);
      const newKeys = newOrder.map(key);
      const oldIndex = oldKeys.indexOf(ownKey);
      const newIndex = newKeys.indexOf(ownKey);
      if (oldIndex >= 0 && newIndex < 0) return true;
      if (oldIndex >= 0 && newIndex >= 0 && oldKeys.some((entry, index) => {
        const nextIndex = newKeys.indexOf(entry);
        return nextIndex >= 0 && (index < oldIndex) !== (nextIndex < newIndex);
      })) return true;
    }
  }
  return false;
}
