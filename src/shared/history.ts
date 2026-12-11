import type { AppState, ArchivedWorkspace, PanelItemRef, RuntimeMessage, TabNode, Workspace } from './types';

export const HISTORY_LIMIT = 50;
export const HISTORY_STORAGE_KEY = 'tabspace_history_v1';

export const HISTORY_LABELS: Partial<Record<RuntimeMessage['type'], string>> = {
  CREATE_WORKSPACE: '新建工作区', CREATE_WORKSPACE_WITH_TAB: '新建工作区并移入标签',
  UPDATE_WORKSPACE: '修改工作区', MOVE_WORKSPACE_TO_WINDOW: '移动工作区',
  REORDER_WORKSPACE: '工作区排序', REORDER_PANEL_ITEM: '面板排序',
  SET_ALL_WORKSPACES_COLLAPSED: '折叠工作区', DELETE_WORKSPACE: '解散工作区',
  ARCHIVE_WORKSPACE: '归档工作区', RESTORE_ARCHIVE: '恢复归档', DELETE_ARCHIVE: '删除归档',
  ADD_TODO: '添加待办', UPDATE_TODO: '修改待办', DELETE_TODO: '删除待办',
  ADD_STASH_IMAGES: '暂存图片', DELETE_STASH_IMAGE: '删除暂存图片',
  CREATE_WORKSPACE_TAB: '新建标签页', CREATE_SIBLING_TAB: '新建同级标签',
  CREATE_CHILD_TAB: '新建子标签', DUPLICATE_TAB: '复制标签页', CLOSE_TAB: '关闭标签页',
  TOGGLE_TAB_COLLAPSE: '折叠标签', SET_TAB_TAG: '修改标签文字和颜色', SET_TAB_EMOJI: '修改标签表情', MOVE_TAB: '移动标签页',
  MOVE_TAB_TO_NEW_WINDOW: '移至新窗口',
  ADD_DIVIDER: '添加分隔线', UPDATE_DIVIDER: '修改分隔线', DELETE_DIVIDER: '删除分隔线',
  REORDER_WORKSPACE_ITEM: '工作区内排序', QUICK_ORGANIZE_WORKSPACE: '整理工作区',
  EXECUTE_WORKSPACE_CLEANUP: '清理噪音标签', APPLY_AI_ORGANIZE_WORKSPACE: 'AI 整理工作区',
  SMART_ORGANIZE_UNGROUPED: '智能整理',
};

interface EntityChange<T> {
  id: string;
  // Existing entities store only changed fields. Creation/deletion stores the full entity.
  before: Partial<T> | null;
  after: Partial<T> | null;
}

export interface HistoryEntry {
  label: string;
  workspaces: EntityChange<Workspace>[];
  tabs: EntityChange<TabNode>[];
  archives: EntityChange<ArchivedWorkspace>[];
  workspaceOrder?: { before: string[]; after: string[] };
  archiveOrder?: { before: string[]; after: string[] };
  panelOrder?: { before: PanelItemRef[]; after: PanelItemRef[] };
  closedSessions?: Record<number, string>;
  retry?: HistoryEntry;
}

export interface HistoryData {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function diffEntities<T extends object>(
  before: Record<string, T>, after: Record<string, T>, ignored: string[] = []
): EntityChange<T>[] {
  const changes: EntityChange<T>[] = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[id];
    const b = after[id];
    if (!a || !b) {
      changes.push({ id, before: a ? clone(a) : null, after: b ? clone(b) : null });
      continue;
    }
    const keys = (Object.keys({ ...a, ...b }) as (keyof T)[])
      .filter((key) => !ignored.includes(String(key)) && !equal(a[key], b[key]));
    if (keys.length) {
      const pick = (value: T) => Object.fromEntries(keys.map((key) => [key, value[key]])) as Partial<T>;
      changes.push({ id, before: clone(pick(a)), after: clone(pick(b)) });
    }
  }
  return changes;
}

export function createHistoryEntry(before: AppState, after: AppState, label: string): HistoryEntry | null {
  const entry: HistoryEntry = {
    label,
    workspaces: diffEntities(
      Object.fromEntries(before.workspaces.map((w) => [w.id, w])),
      Object.fromEntries(after.workspaces.map((w) => [w.id, w])), ['chromeGroupId', 'updatedAt']
    ),
    tabs: diffEntities(before.tabs, after.tabs, [
      'url', 'title', 'favIconUrl', 'active', 'audible', 'muted', 'mutedByExtension', 'status', 'discarded', 'autoTag', 'domainTag', 'lastAccessed', 'positionPinned',
    ]),
    archives: diffEntities(
      Object.fromEntries(before.archives.map((a) => [a.id, a])),
      Object.fromEntries(after.archives.map((a) => [a.id, a]))
    ),
  };
  if (!equal(before.panelOrder, after.panelOrder)) {
    entry.panelOrder = { before: clone(before.panelOrder), after: clone(after.panelOrder) };
  }
  for (const [key, list] of [['workspaceOrder', 'workspaces'], ['archiveOrder', 'archives']] as const) {
    const a = before[list].map((item) => item.id);
    const b = after[list].map((item) => item.id);
    if (!equal(a, b)) entry[key] = { before: a, after: b };
  }
  return entry.workspaces.length || entry.tabs.length || entry.archives.length || entry.panelOrder || entry.workspaceOrder || entry.archiveOrder ? entry : null;
}

/** Old close records also captured unrelated asynchronous browser regrouping. */
export function sanitizeCloseHistory(entry: HistoryEntry): void {
  if (entry.retry) sanitizeCloseHistory(entry.retry);
  if (entry.label !== HISTORY_LABELS.CLOSE_TAB) return;
  const closedIds = new Set(entry.tabs.filter(change => change.before && !change.after).map(change => Number(change.id)));
  for (const change of entry.tabs) {
    if (!change.before || !change.after) continue;
    const promoted = closedIds.has(change.before.parentTabId!);
    for (const key of Object.keys({ ...change.before, ...change.after }) as (keyof TabNode)[]) {
      if (promoted && (key === 'parentTabId' || key === 'order')) continue;
      delete change.before[key];
      delete change.after[key];
    }
  }
  entry.tabs = entry.tabs.filter(change => !change.before || !change.after || Object.keys(change.before).length);
  for (const change of entry.workspaces) {
    if (!change.before || !change.after) continue;
    for (const key of Object.keys({ ...change.before, ...change.after }) as (keyof Workspace)[]) {
      if (key === 'rootOrder') continue;
      delete change.before[key];
      delete change.after[key];
    }
  }
  delete entry.workspaceOrder;
  delete entry.archiveOrder;
  delete entry.panelOrder;
  entry.archives = [];
}

export function historyStatus(history: HistoryData, busy = false) {
  return {
    undoLabel: history.undo.at(-1)?.label ?? null,
    redoLabel: history.redo.at(-1)?.label ?? null,
    busy,
  };
}

export function recordHistory(history: HistoryData, entry: HistoryEntry | null): void {
  if (!entry) return;
  history.undo.push(entry);
  history.undo.splice(0, Math.max(0, history.undo.length - HISTORY_LIMIT));
  history.redo = [];
}

function applyEntities<T extends object>(
  entities: Record<string, T>, changes: EntityChange<T>[], direction: 'undo' | 'redo'
): number {
  let skipped = 0;
  for (const change of changes) {
    const source = direction === 'undo' ? change.after : change.before;
    const target = direction === 'undo' ? change.before : change.after;
    const current = entities[change.id];
    if (!target) {
      if (current) delete entities[change.id];
    } else if (!source) {
      if (!current) entities[change.id] = clone(target) as T;
      else skipped++;
    } else if (current) {
      for (const key of Object.keys({ ...source, ...target }) as (keyof T)[]) {
        // Browser-side moves and edits after this operation take precedence.
        if (equal(current[key], source[key])) {
          if (target[key] === undefined) delete current[key];
          else current[key] = clone(target[key]) as T[keyof T];
        } else skipped++;
      }
    } else skipped++;
  }
  return skipped;
}

export function applyHistoryEntry(state: AppState, entry: HistoryEntry, direction: 'undo' | 'redo'): number {
  const workspaces = Object.fromEntries(state.workspaces.map((w) => [w.id, w]));
  const archives = Object.fromEntries(state.archives.map((a) => [a.id, a]));
  let skipped = applyEntities(workspaces, entry.workspaces, direction);
  skipped += applyEntities(state.tabs, entry.tabs, direction);
  skipped += applyEntities(archives, entry.archives, direction);
  const ordered = <T>(items: Record<string, T>, order?: { before: string[]; after: string[] }): T[] => {
    const ids = order ? (direction === 'undo' ? order.before : order.after) : [];
    return [...ids, ...Object.keys(items).filter((id) => !ids.includes(id))].filter((id) => items[id]).map((id) => items[id]);
  };
  state.workspaces = ordered(workspaces, entry.workspaceOrder);
  state.archives = ordered(archives, entry.archiveOrder);
  if (entry.panelOrder) {
    const source = direction === 'undo' ? entry.panelOrder.after : entry.panelOrder.before;
    const target = direction === 'undo' ? entry.panelOrder.before : entry.panelOrder.after;
    const key = (ref: PanelItemRef) => `${ref.kind}:${ref.id}`;
    const known = new Set([...source, ...target].map(key));
    state.panelOrder = [...clone(target), ...state.panelOrder.filter((ref) => !known.has(key(ref)))];
  }
  // Externally closed parents/workspaces must not leave dangling tree references.
  for (const tab of Object.values(state.tabs)) {
    if (tab.workspaceId && !workspaces[tab.workspaceId]) tab.workspaceId = null;
    const parent = tab.parentTabId === null ? null : state.tabs[tab.parentTabId];
    if (!parent || parent.workspaceId !== tab.workspaceId || parent.windowId !== tab.windowId) tab.parentTabId = null;
  }
  return skipped;
}

export function remapHistoryTab(entry: HistoryEntry, oldId: number, newId: number): void {
  if (entry.retry) remapHistoryTab(entry.retry, oldId, newId);
  for (const change of entry.tabs) {
    if (change.id === String(oldId)) change.id = String(newId);
    for (const node of [change.before, change.after]) {
      if (!node) continue;
      if (node.tabId === oldId) node.tabId = newId;
      if (node.parentTabId === oldId) node.parentTabId = newId;
      if (node.createdFrom?.tabId === oldId) node.createdFrom.tabId = newId;
    }
  }
  for (const change of entry.workspaces) {
    for (const ws of [change.before, change.after]) {
      for (const ref of ws?.rootOrder ?? []) if (ref.kind === 'tab' && ref.tabId === oldId) ref.tabId = newId;
    }
  }
  if (entry.closedSessions?.[oldId]) {
    entry.closedSessions[newId] = entry.closedSessions[oldId];
    delete entry.closedSessions[oldId];
  }
}

export function remapStateTab(state: AppState, oldId: number, newId: number): void {
  if (state.tabs[oldId]) {
    state.tabs[newId] = state.tabs[oldId];
    state.tabs[newId].tabId = newId;
    delete state.tabs[oldId];
  }
  for (const node of Object.values(state.tabs)) {
    if (node.parentTabId === oldId) node.parentTabId = newId;
    if (node.createdFrom?.tabId === oldId) node.createdFrom.tabId = newId;
  }
  for (const ws of state.workspaces) {
    for (const ref of ws.rootOrder) if (ref.kind === 'tab' && ref.tabId === oldId) ref.tabId = newId;
  }
}
