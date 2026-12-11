import type { AppState, TabNode } from './types';

export const SNAPSHOT_STORAGE_KEY = 'tabspace_snapshots_v1';
export const SNAPSHOT_ALARM = 'tabspace_snapshot';
export const SNAPSHOT_LIMIT = 50;
const MAX_AGE = 14 * 86400000;
const MAX_BYTES = 3 * 1024 * 1024;
const LIVE_RESERVE = 1024 * 1024;
export type SnapshotReason = 'manual' | 'scheduled' | 'startup' | 'before-change';
export type SnapshotData = Pick<AppState,
  'workspaces' | 'tabs' | 'ungroupedRecoveryTabs' | 'widgets' | 'archives' | 'panelOrder' | 'domainTagging' | 'recentTagEmojis'>;
export interface Snapshot {
  id: string;
  createdAt: number;
  reason: SnapshotReason;
  label: string;
  data: SnapshotData;
}
export type SnapshotSummary = Omit<Snapshot, 'data'> & {
  workspaceCount: number; tabCount: number; todoCount: number; dividerCount: number;
};
interface SnapshotStoreData { version: 1; intervalMinutes: number; snapshots: Snapshot[] }
export interface SnapshotList {
  snapshots: SnapshotSummary[];
  intervalMinutes: number;
  error: string | null;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
// A conservative upper bound for UTF-8 JSON, including non-ASCII titles.
const bytes = (value: unknown) => JSON.stringify(value).length * 3;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const snapshotInterval = (value: unknown) => [0, 5, 15, 30, 60].includes(Number(value)) ? Number(value) : 15;

function savedTab(tab: TabNode): TabNode {
  const { lastAccessed, active, audible, muted, mutedByExtension, discarded, status, ...saved } = tab;
  return { ...saved, active: false, audible: false, muted: false, mutedByExtension: false, discarded: false, status: 'complete' };
}
export function snapshotData(state: AppState): SnapshotData {
  // Explicit allowlist: settings/API keys, undo stacks and live browser status are excluded.
  return clone({
    workspaces: state.workspaces.map(ws => ({ ...ws,
      recoveryTabs: ws.recoveryTabs?.map(savedTab) })),
    tabs: Object.fromEntries(Object.entries(state.tabs).map(([id, tab]) => [id, savedTab(tab)])),
    ungroupedRecoveryTabs: state.ungroupedRecoveryTabs?.map(savedTab),
    widgets: state.widgets, archives: state.archives, panelOrder: state.panelOrder,
    domainTagging: state.domainTagging, recentTagEmojis: state.recentTagEmojis,
  });
}
export function snapshotTabs(data: SnapshotData, workspaceId: string | null): TabNode[] {
  const pending = (workspaceId === null ? data.ungroupedRecoveryTabs
    : data.workspaces.find(ws => ws.id === workspaceId)?.recoveryTabs) ?? [];
  return [...new Map([...pending, ...Object.values(data.tabs).filter(t => t.workspaceId === workspaceId)]
    .map(tab => [tab.tabId, tab])).values()];
}
export function snapshotSummary(snapshot: Snapshot): SnapshotSummary {
  const { data, ...summary } = snapshot;
  return { ...summary, workspaceCount: data.workspaces.length,
    tabCount: Object.keys(data.tabs).length + (data.ungroupedRecoveryTabs?.length ?? 0) + data.workspaces.reduce((n, ws) => n +
      (ws.recoveryTabs ?? []).filter(tab => !data.tabs[tab.tabId]).length, 0),
    todoCount: data.workspaces.reduce((n, ws) => n + ws.todos.length, 0),
    dividerCount: data.workspaces.reduce((n, ws) => n + ws.dividers.length, 0) };
}

export class SnapshotStore {
  private queue: Promise<unknown> = Promise.resolve();
  private lastError: string | null = null;
  constructor(private storage: Pick<chrome.storage.LocalStorageArea, 'get' | 'set'> &
    Partial<Pick<chrome.storage.LocalStorageArea, 'getBytesInUse' | 'QUOTA_BYTES'>> = chrome.storage.local) {}

  private async read(): Promise<SnapshotStoreData> {
    const raw = (await this.storage.get(SNAPSHOT_STORAGE_KEY))[SNAPSHOT_STORAGE_KEY];
    if (raw !== undefined && (raw?.version !== 1 || !Array.isArray(raw.snapshots))) {
      throw new Error('快照记录无法读取，已保留原记录，请先导出本地数据');
    }
    return { version: 1, intervalMinutes: raw ? snapshotInterval(raw.intervalMinutes) : 15,
      snapshots: raw?.snapshots ?? [] };
  }
  private serialized<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action);
    this.queue = result.catch(() => {});
    return result;
  }
  async list(): Promise<SnapshotList> {
    await this.queue;
    const store = await this.read();
    return { snapshots: store.snapshots.map(snapshotSummary), intervalMinutes: store.intervalMinutes, error: this.lastError };
  }
  async get(id: string): Promise<Snapshot> {
    await this.queue;
    const snapshot = (await this.read()).snapshots.find(s => s.id === id);
    if (!snapshot) throw new Error('快照不存在，可能已过期，请刷新列表');
    return clone(snapshot);
  }
  async configure(intervalMinutes: number): Promise<void> {
    return this.serialized(async () => {
      const store = await this.read();
      await this.storage.set({ [SNAPSHOT_STORAGE_KEY]: { ...store, intervalMinutes: snapshotInterval(intervalMinutes) } });
    });
  }
  capture(state: AppState, reason: SnapshotReason, label: string, now = Date.now()): Promise<SnapshotSummary | null> {
    // Capture before yielding: browser events must not change the pre-operation image.
    const data = snapshotData(state);
    return this.serialized(async () => {
      try {
        const store = await this.read();
        const nonempty = data.workspaces.length || Object.keys(data.tabs).length || data.ungroupedRecoveryTabs?.length || data.archives.length || data.widgets.length;
        if (!nonempty && reason !== 'manual') return null;
        if (reason !== 'manual' && store.snapshots[0] &&
          new Date(store.snapshots[0].createdAt).toDateString() === new Date(now).toDateString() &&
          JSON.stringify(store.snapshots[0].data) === JSON.stringify(data)) {
          this.lastError = null;
          return snapshotSummary(store.snapshots[0]);
        }
        const snapshot: Snapshot = { id: `ss_${now.toString(36)}_${Math.random().toString(36).slice(2, 9)}`,
          createdAt: now, reason, label, data };
        const candidates = [snapshot, ...store.snapshots.filter(s => now - s.createdAt <= MAX_AGE)];
        // Keep daily restore points as well as recent history, within count/space bounds.
        const daily = new Set<string>(), dailyIds = new Set<string>();
        for (const item of [...candidates].reverse()) {
          const day = new Date(item.createdAt).toLocaleDateString();
          if (!daily.has(day)) { daily.add(day); dailyIds.add(item.id); }
        }
        const retained = candidates.filter((s, i) => i < 24 || dailyIds.has(s.id) || s.reason === 'manual' || s.reason === 'before-change');
        const quota = this.storage.QUOTA_BYTES ?? 10 * 1024 * 1024;
        let budget = MAX_BYTES;
        if (this.storage.getBytesInUse) {
          const total = await this.storage.getBytesInUse(null);
          const previous = await this.storage.getBytesInUse(SNAPSHOT_STORAGE_KEY);
          if (Number.isFinite(total) && Number.isFinite(previous)) budget = Math.min(budget, quota - (total - previous) - LIVE_RESERVE);
        }
        let next = { ...store, snapshots: retained };
        while ((retained.length > SNAPSHOT_LIMIT || bytes(next) > budget) && retained.length > 1) {
          // Drop older recent points first; daily points are the last to be evicted.
          let drop = -1;
          for (let i = retained.length - 1; i > 0; i--) { if (!dailyIds.has(retained[i].id)) { drop = i; break; } }
          retained.splice(drop > 0 ? drop : retained.length - 1, 1);
          next = { ...store, snapshots: retained };
        }
        if (bytes(next) > budget) throw new Error('快照空间不足；旧快照已保留，请导出备份后释放空间');
        // One atomic key update: failed writes never remove older usable snapshots.
        await this.storage.set({ [SNAPSHOT_STORAGE_KEY]: next });
        this.lastError = null;
        return snapshotSummary(snapshot);
      } catch (error) {
        this.lastError = `快照保存失败：${message(error)}`;
        throw new Error(this.lastError);
      }
    });
  }
}
