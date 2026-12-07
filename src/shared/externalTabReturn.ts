import type { TabNode } from './types';

export const EXTERNAL_RETURN_STORAGE_KEY = 'tabspace_external_return_v1';

interface ReturnVisit {
  originTabId: number;
  tabIds: number[];
}

interface PendingTab {
  windowId: number;
  originTabId: number | undefined;
}

export interface ExternalReturnSnapshot {
  active: Record<number, number>;
  visits: Record<number, ReturnVisit>;
  pending: Record<number, PendingTab>;
  known: number[];
}

/** Temporary, per-window excursions. No URL/title is kept in session storage. */
export class ExternalTabReturn {
  private active: Record<number, number> = {};
  private visits: Record<number, ReturnVisit> = {};
  private pending: Record<number, PendingTab> = {};
  private known = new Set<number>();

  initialize(tabs: Record<number, TabNode>, saved?: ExternalReturnSnapshot): void {
    this.active = {};
    this.visits = {};
    this.pending = {};
    this.known = new Set(saved?.known ?? Object.keys(tabs).map(Number));
    for (const tab of Object.values(tabs)) {
      if (tab.active) this.active[tab.windowId] = tab.tabId;
    }
    // The worker may wake on creation/activation of a new external tab. Keep
    // the last recorded active page until that event has been processed.
    for (const [windowId, tabId] of Object.entries(saved?.active ?? {})) {
      if (tabs[tabId]?.windowId === Number(windowId)) this.active[Number(windowId)] = tabId;
    }
    for (const [windowId, visit] of Object.entries(saved?.visits ?? {})) {
      if (tabs[visit.originTabId]?.windowId !== Number(windowId)) continue;
      const tabIds = visit.tabIds.filter(id => tabs[id]?.windowId === Number(windowId));
      if (tabIds.length) this.visits[Number(windowId)] = { originTabId: visit.originTabId, tabIds };
    }
    for (const [tabId, pending] of Object.entries(saved?.pending ?? {})) {
      if (tabs[Number(tabId)]?.windowId === pending.windowId) this.pending[Number(tabId)] = pending;
    }
  }

  created(tab: chrome.tabs.Tab, internal = false): void {
    if (tab.id === undefined) return;
    this.known.add(tab.id);
    const previous = this.active[tab.windowId];
    const pending = this.pending[tab.id] ?? {
      windowId: tab.windowId,
      originTabId: previous !== tab.id ? previous : undefined,
    };
    this.pending[tab.id] = pending;
    const visit = this.visits[tab.windowId];
    // A link opened from B/C is still part of browsing those external pages.
    if (!internal && tab.openerTabId !== undefined && visit?.tabIds.includes(tab.openerTabId)) {
      if (!visit.tabIds.includes(tab.id)) visit.tabIds.push(tab.id);
      delete this.pending[tab.id];
    } else if (internal || tab.openerTabId !== undefined || tab.active === false) {
      delete this.pending[tab.id];
      if (tab.active || previous === tab.id) delete this.visits[tab.windowId];
    } else {
      this.resolve(tab);
    }
    if (tab.active) this.activated(tab.id, tab.windowId);
  }

  updated(tab: chrome.tabs.Tab): void {
    if (tab.id !== undefined && this.pending[tab.id]) this.resolve(tab);
  }

  private resolve(tab: chrome.tabs.Tab): void {
    const id = tab.id!;
    const pending = this.pending[id];
    const url = tab.pendingUrl || tab.url || '';
    // Chrome can initially omit the URL. Only that creation remains pending;
    // a normal new-tab page must never turn into an external visit later.
    if (!url || url === 'about:blank') return;
    delete this.pending[id];
    if (!/^https?:\/\//i.test(url) || tab.openerTabId !== undefined) {
      if (tab.active || this.active[tab.windowId] === id) delete this.visits[tab.windowId];
      return;
    }
    if (!tab.active && this.active[tab.windowId] !== id) return;
    const origin = pending.originTabId;
    if (origin === undefined || origin === id) return;
    const visit = this.visits[tab.windowId];
    if (visit && visit.tabIds.includes(origin)) {
      if (!visit.tabIds.includes(id)) visit.tabIds.push(id);
    } else {
      this.visits[tab.windowId] = { originTabId: origin, tabIds: [id] };
    }
  }

  activated(tabId: number, windowId: number, preserve = false): void {
    const previous = this.active[windowId];
    this.active[windowId] = tabId;
    if (previous === tabId || preserve) return;
    if (!this.known.has(tabId) && !this.pending[tabId]) {
      // onActivated may run before the asynchronous onCreated handler.
      this.pending[tabId] = { windowId, originTabId: previous };
    }
    if (this.pending[tabId] || this.visits[windowId]?.tabIds.includes(tabId)) return;
    delete this.visits[windowId];
  }

  deduplicated(newTabId: number, existingTabId: number, windowId: number): void {
    const visit = this.visits[windowId];
    if (visit?.tabIds.includes(newTabId) && !visit.tabIds.includes(existingTabId)) {
      visit.tabIds.push(existingTabId);
    }
  }

  removed(tabId: number): void {
    this.known.delete(tabId);
    delete this.pending[tabId];
    for (const [windowId, visit] of Object.entries(this.visits)) {
      if (visit.originTabId === tabId) delete this.visits[Number(windowId)];
      else visit.tabIds = visit.tabIds.filter(id => id !== tabId);
    }
  }

  moved(tabId: number): void {
    const known = this.known.has(tabId);
    this.removed(tabId);
    if (known) this.known.add(tabId);
  }

  clear(windowId: number): void {
    delete this.visits[windowId];
  }

  removedWindow(windowId: number): void {
    this.clear(windowId);
    delete this.active[windowId];
    for (const [id, pending] of Object.entries(this.pending)) {
      if (pending.windowId === windowId) delete this.pending[Number(id)];
    }
  }

  targets(tabs: Record<number, TabNode>): Record<number, number> {
    const targets: Record<number, number> = {};
    for (const [windowId, visit] of Object.entries(this.visits)) {
      if (tabs[visit.originTabId]?.windowId !== Number(windowId)) {
        delete this.visits[Number(windowId)];
      } else if (this.active[Number(windowId)] !== visit.originTabId) {
        targets[Number(windowId)] = visit.originTabId;
      }
    }
    return targets;
  }

  snapshot(): ExternalReturnSnapshot {
    return JSON.parse(JSON.stringify({ active: this.active, visits: this.visits,
      pending: this.pending, known: [...this.known] }));
  }
}
