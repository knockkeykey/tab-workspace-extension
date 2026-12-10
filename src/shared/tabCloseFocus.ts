import type { TabNode } from './types';

export const CLOSE_FOCUS_STORAGE_KEY = 'tabspace_close_focus_v1';

export interface CloseFocusSnapshot {
  mru: Record<number, number[]>;
  active: Record<number, number>;
}

type TabsApi = Pick<typeof chrome.tabs, 'get' | 'query' | 'update'>;

/** Tracks visits independently of Chrome's automatic activation after a close. */
export class TabCloseFocus {
  private history: CloseFocusSnapshot = { mru: {}, active: {} };
  private pending = new Map<number, { target?: number }>();
  private activations = new Map<number, Promise<unknown>>();
  private correctedNeighbors = new Map<number, Set<number>>();
  private initialized = false;

  constructor(private tabs: TabsApi) {}

  initialize(tabs: Record<number, TabNode>, saved?: CloseFocusSnapshot): void {
    this.history = { mru: {}, active: {} };
    this.pending.clear();
    this.activations.clear();
    this.correctedNeighbors.clear();
    const windows = new Set(Object.values(tabs).map(tab => tab.windowId));
    for (const windowId of windows) {
      const live = Object.values(tabs).filter(tab => tab.windowId === windowId);
      const ids = new Set(live.map(tab => tab.tabId));
      const savedList = Array.isArray(saved?.mru?.[windowId]) ? saved!.mru[windowId] : [];
      const recent = [...live].filter(tab => (tab.lastAccessed ?? 0) > 0)
        .sort((a, b) => b.lastAccessed! - a.lastAccessed! || a.tabId - b.tabId);
      this.history.mru[windowId] = [...new Set([
        ...savedList.filter(id => ids.has(id)), ...recent.map(tab => tab.tabId),
      ])];
      const current = live.find(tab => tab.active)?.tabId;
      const previous = saved?.active?.[windowId];
      // Keep the previous active ID even if it has just closed: onRemoved may
      // be the event waking the worker, after tabs.query already lost that tab.
      if (typeof previous === 'number' && !ids.has(previous)) this.history.active[windowId] = previous;
      else if (current !== undefined) this.visit(current, windowId);
    }
    this.initialized = true;
  }

  snapshot(): CloseFocusSnapshot | undefined {
    return this.initialized ? JSON.parse(JSON.stringify(this.history)) : undefined;
  }

  activeTab(windowId: number): number | undefined {
    return this.history.active[windowId];
  }

  private visit(tabId: number, windowId: number): void {
    this.history.active[windowId] = tabId;
    this.history.mru[windowId] = [tabId, ...(this.history.mru[windowId] ?? []).filter(id => id !== tabId)];
  }

  created(tab: chrome.tabs.Tab): void {
    // onCreated snapshots can be delivered long after the user left this tab.
    // Activation events are authoritative once the ID has been observed.
    if (tab.active && tab.id !== undefined && !this.history.mru[tab.windowId]?.includes(tab.id)) {
      this.visit(tab.id, tab.windowId);
    }
  }

  activated(tabId: number, windowId: number): Promise<boolean> {
    const next = (this.activations.get(windowId) ?? Promise.resolve()).then(() => this.recordActivation(tabId, windowId));
    this.activations.set(windowId, next.catch(() => {}));
    return next;
  }

  async settleActivations(windowId: number): Promise<void> {
    let queued: Promise<unknown> | undefined;
    do {
      queued = this.activations.get(windowId);
      await queued;
    } while (queued !== this.activations.get(windowId));
  }

  private async recordActivation(tabId: number, windowId: number): Promise<boolean> {
    const current = await this.tabs.get(tabId).catch(() => null);
    // A delayed native-neighbor event may arrive after our corrective switch.
    if (!current || current.windowId !== windowId) return false;
    if (!current.active && this.correctedNeighbors.get(windowId)?.has(tabId)) return false;
    if (current.active) this.correctedNeighbors.get(windowId)?.delete(tabId);
    const pending = this.pending.get(windowId);
    if (pending) {
      if (pending.target !== tabId) return false;
    } else {
      const previous = this.history.active[windowId];
      if (previous !== undefined && previous !== tabId) {
        const live = await this.tabs.get(previous).catch(() => null);
        // onActivated can arrive before onRemoved. A missing previous tab
        // identifies Chrome's temporary neighbor, not a user visit.
        if (!live || this.history.active[windowId] !== previous || this.pending.has(windowId)) return false;
      }
    }
    this.visit(tabId, windowId);
    return true;
  }

  preferred(windowId: number, live: chrome.tabs.Tab[], excluded: number[]): number | undefined {
    const allowed = new Set(live.filter(tab => tab.windowId === windowId && tab.id !== undefined &&
      !excluded.includes(tab.id)).map(tab => tab.id!));
    return this.history.mru[windowId]?.find(id => allowed.has(id)) ?? live
      .filter(tab => tab.id !== undefined && allowed.has(tab.id) && (tab.lastAccessed ?? 0) > 0)
      .sort((a, b) => b.lastAccessed! - a.lastAccessed!)[0]?.id;
  }

  async removed(tabId: number, windowId: number, skipReturn = false): Promise<void> {
    await this.activations.get(windowId);
    const wasActive = this.history.active[windowId] === tabId;
    this.forget(tabId);
    if (skipReturn && wasActive) delete this.history.active[windowId];
    if (!wasActive || skipReturn) return;
    const operation: { target?: number } = {};
    this.pending.set(windowId, operation);
    try {
      const live = await this.tabs.query({ windowId }).catch(() => []);
      if (this.pending.get(windowId) !== operation) return;
      const excluded = [tabId];
      let target = this.preferred(windowId, live, excluded);
      const neighbor = live.find(tab => tab.active && tab.id !== undefined && tab.id !== target);
      if (neighbor?.id !== undefined) {
        const ignored = this.correctedNeighbors.get(windowId) ?? new Set<number>();
        ignored.add(neighbor.id);
        this.correctedNeighbors.set(windowId, ignored);
      }
      while (target !== undefined) {
        operation.target = target;
        this.history.active[windowId] = target;
        const activated = await this.tabs.update(target, { active: true }).then(() => true, () => false);
        if (this.pending.get(windowId) !== operation) return;
        if (activated) {
          this.visit(target, windowId);
          return;
        }
        // A rapid/bulk close can remove our destination while update is in flight.
        excluded.push(target);
        target = this.preferred(windowId, live, excluded);
      }
      const current = live.find(tab => tab.active && tab.id !== undefined && !excluded.includes(tab.id));
      if (current?.id !== undefined) this.visit(current.id, windowId);
      else delete this.history.active[windowId];
    } finally {
      if (this.pending.get(windowId) === operation) this.pending.delete(windowId);
    }
  }

  forget(tabId: number): void {
    for (const list of Object.values(this.history.mru)) {
      const index = list.indexOf(tabId);
      if (index >= 0) list.splice(index, 1);
    }
  }

  removedWindow(windowId: number): void {
    delete this.history.mru[windowId];
    delete this.history.active[windowId];
    this.pending.delete(windowId);
    this.activations.delete(windowId);
    this.correctedNeighbors.delete(windowId);
  }
}
