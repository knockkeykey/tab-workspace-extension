import type { TabNode } from './types';

export const EXTERNAL_RETURN_STORAGE_KEY = 'tabspace_recent_tabs_v2';
export const RECENT_TABS_LIMIT = 8;
const MAX_STORED_PER_WINDOW = 24;

export interface ExternalReturnSnapshot {
  mru: Record<number, number[]>;
}

/** Per-window MRU history of visited tabs. No URL/title is kept in session storage. */
export class ExternalTabReturn {
  private mru: Record<number, number[]> = {};

  initialize(tabs: Record<number, TabNode>, saved?: ExternalReturnSnapshot): void {
    this.mru = {};
    const validByWindow = new Map<number, Set<number>>();
    const activeByWindow = new Map<number, number>();

    for (const tab of Object.values(tabs)) {
      let set = validByWindow.get(tab.windowId);
      if (!set) {
        set = new Set<number>();
        validByWindow.set(tab.windowId, set);
      }
      set.add(tab.tabId);
      if (tab.active) activeByWindow.set(tab.windowId, tab.tabId);
    }

    if (saved?.mru && typeof saved.mru === 'object') {
      for (const [winKey, list] of Object.entries(saved.mru)) {
        const windowId = Number(winKey);
        const valid = validByWindow.get(windowId);
        if (!valid || !Array.isArray(list)) continue;
        const deduped: number[] = [];
        const seen = new Set<number>();
        for (const id of list) {
          if (typeof id === 'number' && valid.has(id) && !seen.has(id)) {
            seen.add(id);
            deduped.push(id);
            if (deduped.length >= MAX_STORED_PER_WINDOW) break;
          }
        }
        if (deduped.length) this.mru[windowId] = deduped;
      }
    }

    // Chrome clears storage.session on extension reload/update. Recover from
    // live tabs' last activation times instead of leaving only the active tab.
    // A valid worker-session snapshot remains authoritative for that window.
    for (const [windowId, ids] of validByWindow) {
      if (this.mru[windowId]?.length) continue;
      const recent = [...ids].map(id => tabs[id])
        .filter(tab => Number.isFinite(tab.lastAccessed) && tab.lastAccessed! > 0)
        .sort((a, b) => b.lastAccessed! - a.lastAccessed! || a.tabId - b.tabId)
        .slice(0, MAX_STORED_PER_WINDOW)
        .map(tab => tab.tabId);
      if (recent.length) this.mru[windowId] = recent;
    }

    // Ensure the currently active tab in each window is at the front of its MRU list.
    // If the service worker woke up on a new activation, the previous front naturally
    // becomes index 1 (the return target).
    for (const [windowId, activeTabId] of activeByWindow.entries()) {
      this.pushFront(windowId, activeTabId);
    }
  }

  private pushFront(windowId: number, tabId: number): void {
    const list = this.mru[windowId] ?? [];
    if (list[0] === tabId) return;
    const next = [tabId, ...list.filter((id) => id !== tabId)].slice(0, MAX_STORED_PER_WINDOW);
    this.mru[windowId] = next;
  }

  created(tab: chrome.tabs.Tab): void {
    if (tab.id === undefined) return;
    if (tab.active && !this.mru[tab.windowId]?.includes(tab.id)) {
      this.activated(tab.id, tab.windowId);
    }
  }

  activated(tabId: number, windowId: number, ignore = false): void {
    if (ignore) return;
    this.pushFront(windowId, tabId);
  }

  removed(tabId: number): void {
    for (const [winKey, list] of Object.entries(this.mru)) {
      const next = list.filter((id) => id !== tabId);
      if (next.length) this.mru[Number(winKey)] = next;
      else delete this.mru[Number(winKey)];
    }
  }

  moved(tabId: number): void {
    this.removed(tabId);
  }

  removedWindow(windowId: number): void {
    delete this.mru[windowId];
  }

  recentTargets(tabs: Record<number, TabNode>, limit = RECENT_TABS_LIMIT): Record<number, number[]> {
    const result: Record<number, number[]> = {};
    for (const [winKey, list] of Object.entries(this.mru)) {
      const windowId = Number(winKey);
      const candidates = list
        .filter((id) => tabs[id]?.windowId === windowId && !tabs[id]?.active)
        .slice(0, limit);
      if (candidates.length) {
        result[windowId] = candidates;
      }
    }
    return result;
  }

  snapshot(): ExternalReturnSnapshot {
    return JSON.parse(JSON.stringify({ mru: this.mru }));
  }
}
