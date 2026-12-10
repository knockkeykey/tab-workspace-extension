import type {
  ArchivedTabSnapshot,
  TabNode,
  Workspace,
  WorkspaceDivider,
  WorkspaceRootEntry,
} from './types';

export interface TreeTabItem {
  node: TabNode;
  children: TreeTabItem[];
  depth: number;
}

export type WorkspaceTreeRow =
  | { kind: 'tab'; item: TreeTabItem }
  | { kind: 'divider'; divider: WorkspaceDivider };

export function buildTabTree(nodes: TabNode[]): TreeTabItem[] {
  const sorted = [...nodes].sort((a, b) => a.order - b.order || a.tabId - b.tabId);
  const byId = new Map<number, TabNode>();
  for (const n of sorted) byId.set(n.tabId, n);

  const childrenMap = new Map<number | null, TabNode[]>();
  for (const n of sorted) {
    const validParent =
      n.parentTabId !== null && n.parentTabId !== n.tabId && byId.has(n.parentTabId)
        ? n.parentTabId
        : null;
    const list = childrenMap.get(validParent) ?? [];
    list.push(n);
    childrenMap.set(validParent, list);
  }

  const visited = new Set<number>();
  const build = (parentId: number | null, depth: number): TreeTabItem[] => {
    const list = childrenMap.get(parentId) ?? [];
    const result: TreeTabItem[] = [];
    for (const node of list) {
      if (visited.has(node.tabId)) continue;
      visited.add(node.tabId);
      result.push({
        node,
        depth,
        children: build(node.tabId, depth + 1),
      });
    }
    return result;
  };

  return build(null, 0);
}

export function isDescendant(
  tabs: Record<number, TabNode>,
  candidateChildId: number,
  ancestorId: number
): boolean {
  let curr = tabs[candidateChildId];
  const seen = new Set<number>();
  while (curr && curr.parentTabId !== null) {
    if (curr.parentTabId === ancestorId) return true;
    if (seen.has(curr.parentTabId)) break;
    seen.add(curr.parentTabId);
    curr = tabs[curr.parentTabId];
  }
  return false;
}

export function collectSubtreeIds(tabs: Record<number, TabNode>, rootTabId: number): number[] {
  const root = tabs[rootTabId];
  if (!root) return [];
  const result: number[] = [];
  const queue = [rootTabId];
  const seen = new Set<number>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    for (const node of Object.values(tabs)) {
      if (node.parentTabId === id && node.workspaceId === root.workspaceId &&
        node.windowId === root.windowId && !seen.has(node.tabId)) {
        queue.push(node.tabId);
      }
    }
  }
  return result;
}

/** Close one row while keeping its surviving children in its visual slot. */
export function removeTabFromTree(
  tabs: Record<number, TabNode>,
  tabId: number,
  workspace?: Workspace,
  promoteChildren = true
): void {
  const removed = tabs[tabId];
  if (!removed) return;
  const children = promoteChildren
    ? Object.values(tabs).filter(tab => tab.parentTabId === tabId &&
      tab.workspaceId === removed.workspaceId && tab.windowId === removed.windowId)
      .sort((a, b) => a.order - b.order || a.tabId - b.tabId)
    : [];

  // Complete partial/legacy ordering before the parent disappears from the tree.
  if (workspace) {
    const order = buildWorkspaceRootRows(
      Object.values(tabs).filter(tab => tab.workspaceId === workspace.id),
      workspace.dividers, workspace.rootOrder
    );
    workspace.rootOrder = order.flatMap<WorkspaceRootEntry>(row => row.kind === 'divider'
      ? [{ kind: 'divider' as const, id: row.divider.id }]
      : row.item.node.tabId === tabId
        ? children.filter(tab => tab.workspaceId === workspace.id)
          .map(tab => ({ kind: 'tab' as const, tabId: tab.tabId }))
        : [{ kind: 'tab' as const, tabId: row.item.node.tabId }]);
  }

  if (children.length) {
    const siblings = Object.values(tabs).filter(tab =>
      tab.workspaceId === removed.workspaceId && tab.windowId === removed.windowId &&
      tab.parentTabId === removed.parentTabId
    ).sort((a, b) => a.order - b.order || a.tabId - b.tabId);
    const next = siblings.flatMap(tab => tab.tabId === tabId ? children : [tab]);
    const baseOrder = Math.min(...siblings.map(tab => tab.order));
    next.forEach((tab, index) => { tab.order = baseOrder + index * 0.001; });
    for (const child of children) child.parentTabId = removed.parentTabId;
  }
  delete tabs[tabId];
}

export interface ArchivedTreeItem {
  node: ArchivedTabSnapshot;
  children: ArchivedTreeItem[];
  depth: number;
}

export function buildArchivedTree(nodes: ArchivedTabSnapshot[]): ArchivedTreeItem[] {
  const byId = new Map<string, ArchivedTabSnapshot>();
  for (const n of nodes) byId.set(n.id, n);

  const childrenMap = new Map<string | null, ArchivedTabSnapshot[]>();
  for (const n of nodes) {
    const validParent =
      n.parentId !== null && n.parentId !== n.id && byId.has(n.parentId) ? n.parentId : null;
    const list = childrenMap.get(validParent) ?? [];
    list.push(n);
    childrenMap.set(validParent, list);
  }

  const visited = new Set<string>();
  const build = (parentId: string | null, depth: number): ArchivedTreeItem[] => {
    const list = childrenMap.get(parentId) ?? [];
    const result: ArchivedTreeItem[] = [];
    for (const node of list) {
      if (visited.has(node.id)) continue;
      visited.add(node.id);
      result.push({
        node,
        depth,
        children: build(node.id, depth + 1),
      });
    }
    return result;
  };

  return build(null, 0);
}

/**
 * Build ordered root rows (root tab trees interleaved with workspace dividers).
 * Respects `rootOrder` when present; any unindexed root tabs or dividers are appended.
 */
export function buildWorkspaceRootRows(
  nodes: TabNode[],
  dividers: WorkspaceDivider[] = [],
  rootOrder: WorkspaceRootEntry[] = []
): WorkspaceTreeRow[] {
  const tree = buildTabTree(nodes);
  const treeByTabId = new Map<number, TreeTabItem>();
  for (const item of tree) {
    treeByTabId.set(item.node.tabId, item);
  }

  const dividerById = new Map<string, WorkspaceDivider>();
  for (const d of dividers) {
    dividerById.set(d.id, d);
  }

  const placedTabs = new Set<number>();
  const placedDividers = new Set<string>();
  const rows: WorkspaceTreeRow[] = [];

  for (const entry of rootOrder) {
    if (entry.kind === 'tab') {
      const item = treeByTabId.get(entry.tabId);
      if (item && !placedTabs.has(entry.tabId)) {
        placedTabs.add(entry.tabId);
        rows.push({ kind: 'tab', item });
      }
    } else {
      const divider = dividerById.get(entry.id);
      if (divider && !placedDividers.has(entry.id)) {
        placedDividers.add(entry.id);
        rows.push({ kind: 'divider', divider });
      }
    }
  }

  for (const item of tree) {
    if (!placedTabs.has(item.node.tabId)) {
      placedTabs.add(item.node.tabId);
      rows.push({ kind: 'tab', item });
    }
  }

  for (const divider of dividers) {
    if (!placedDividers.has(divider.id)) {
      placedDividers.add(divider.id);
      rows.push({ kind: 'divider', divider });
    }
  }

  return rows;
}

/**
 * Flatten a list of TreeTabItems in pre-order DFS to produce Chrome tab strip order.
 */
export function flattenTreeTabIds(items: TreeTabItem[]): number[] {
  const result: number[] = [];
  const walk = (list: TreeTabItem[]) => {
    for (const item of list) {
      result.push(item.node.tabId);
      if (item.children.length > 0) walk(item.children);
    }
  };
  walk(items);
  return result;
}
