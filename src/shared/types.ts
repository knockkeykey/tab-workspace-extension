export type WorkspaceColorId =
  | 'blue'
  | 'indigo'
  | 'purple'
  | 'pink'
  | 'red'
  | 'orange'
  | 'teal'
  | 'green';

export type TagTone = 'deep' | 'medium' | 'soft' | 'subtle';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface TagBadge {
  label: string;
  tone: TagTone;
  ruleId?: string;
}

export interface TodoItem {
  id: string;
  title: string;
  completed: boolean;
  dueAt?: number; // Unix ms
  isCountdown?: boolean;
  notified?: boolean;
  createdAt: number;
}

export interface WorkspaceDivider {
  id: string;
  label?: string;
}

export type WorkspaceRootEntry =
  | { kind: 'tab'; tabId: number }
  | { kind: 'divider'; id: string };

export interface Workspace {
  id: string;
  name: string;
  color: WorkspaceColorId;
  chromeGroupId: number | null;
  collapsed: boolean;
  activeTab: 'tree' | 'todos';
  todos: TodoItem[];
  dividers: WorkspaceDivider[];
  rootOrder: WorkspaceRootEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface TabNode {
  tabId: number;
  windowId: number;
  workspaceId: string | null; // null => ungrouped
  parentTabId: number | null;
  order: number;
  url: string;
  title: string;
  favIconUrl?: string;
  discarded: boolean;
  active: boolean;
  audible: boolean;
  muted: boolean;
  status?: 'loading' | 'complete';
  collapsed: boolean;
  autoTag: TagBadge | null;
  manualTag: TagBadge | null;
  openedExternally: boolean; // true if no opener in an existing workspace
}

export interface ArchivedTabSnapshot {
  id: string;
  parentId: string | null;
  url: string;
  title: string;
  favIconUrl?: string;
  tag: TagBadge | null;
}

export interface ArchivedDividerSnapshot {
  id: string;
  label?: string;
}

export type ArchivedRootEntry =
  | { kind: 'tab'; id: string }
  | { kind: 'divider'; id: string };

export interface ArchivedWorkspace {
  id: string;
  name: string;
  color: WorkspaceColorId;
  archivedAt: number;
  createdAt: number;
  tabs: ArchivedTabSnapshot[];
  todos: TodoItem[];
  dividers?: ArchivedDividerSnapshot[];
  rootOrder?: ArchivedRootEntry[];
}

export interface TagRule {
  id: string;
  name: string; // Tag label displayed in pill, e.g. "ones-缺陷", "设计稿"
  tone: TagTone;
  enabled: boolean;
  urlPattern: string; // regex or substring matched against URL
  titlePattern?: string; // legacy optional regex matched against page title
  domSelector?: string; // optional CSS selector (empty => document.body.innerText)
  domTextPattern?: string; // optional regex matched against selected DOM text
  enableSmartGroup?: boolean; // legacy field migrated to Settings.smartGroupRules
  smartGroupName?: string; // legacy field migrated to Settings.smartGroupRules
}

export interface SmartGroupRule {
  id: string;
  name: string; // workspace name created when threshold is met
  enabled: boolean;
  tagRuleIds: string[]; // tag rules that belong to this smart group
}

export interface Settings {
  theme: ThemeMode;
  smartGroupEnabled: boolean;
  smartGroupThreshold: number; // default 2, configurable to 1
  dedupEnabled: boolean;
  dedupNormalizeUrl: boolean;
  todoReminderEnabled: boolean;
  todoReminderLeadMinutes: number; // default 15
  tagRules: TagRule[];
  smartGroupRules: SmartGroupRule[];
}

export interface AppState {
  version: number;
  workspaces: Workspace[];
  tabs: Record<number, TabNode>;
  archives: ArchivedWorkspace[];
  settings: Settings;
}

export interface ToastMessage {
  id: string;
  text: string;
}

export type RuntimeMessage =
  | { type: 'GET_STATE' }
  | { type: 'CREATE_WORKSPACE'; name?: string; color?: WorkspaceColorId }
  | { type: 'UPDATE_WORKSPACE'; workspaceId: string; patch: Partial<Pick<Workspace, 'name' | 'color' | 'collapsed' | 'activeTab'>> }
  | {
      type: 'REORDER_WORKSPACE';
      workspaceId: string;
      targetWorkspaceId: string;
      position: 'before' | 'after';
    }
  | { type: 'SET_ALL_WORKSPACES_COLLAPSED'; collapsed: boolean }
  | { type: 'DELETE_WORKSPACE'; workspaceId: string; closeTabs?: boolean }
  | { type: 'ARCHIVE_WORKSPACE'; workspaceId: string }
  | { type: 'RESTORE_ARCHIVE'; archiveId: string; tabIds?: string[]; deleteAfter?: boolean }
  | { type: 'DELETE_ARCHIVE'; archiveId: string }
  | { type: 'ADD_TODO'; workspaceId: string; title: string; dueAt?: number; isCountdown?: boolean }
  | { type: 'UPDATE_TODO'; workspaceId: string; todoId: string; patch: Partial<Pick<TodoItem, 'title' | 'completed' | 'dueAt' | 'isCountdown'>> }
  | { type: 'DELETE_TODO'; workspaceId: string; todoId: string }
  | { type: 'ACTIVATE_TAB'; tabId: number }
  | { type: 'CREATE_CHILD_TAB'; parentTabId: number }
  | { type: 'DUPLICATE_TAB'; tabId: number }
  | { type: 'CLOSE_TAB'; tabId: number; includeSubtree?: boolean }
  | { type: 'TOGGLE_TAB_COLLAPSE'; tabId: number }
  | { type: 'SET_TAB_TAG'; tabId: number; tag: TagBadge | null }
  | {
      type: 'MOVE_TAB';
      tabId: number;
      targetWorkspaceId: string | null;
      targetParentTabId: number | null;
      referenceTabId?: number;
      position?: 'before' | 'after';
    }
  | { type: 'ADD_DIVIDER'; workspaceId: string; label?: string }
  | { type: 'UPDATE_DIVIDER'; workspaceId: string; dividerId: string; label: string }
  | { type: 'DELETE_DIVIDER'; workspaceId: string; dividerId: string }
  | {
      type: 'REORDER_WORKSPACE_ITEM';
      workspaceId: string;
      item: WorkspaceRootEntry;
      target: WorkspaceRootEntry;
      position: 'before' | 'after';
    }
  | { type: 'QUICK_ORGANIZE_WORKSPACE'; workspaceId: string }
  | { type: 'SMART_ORGANIZE_UNGROUPED' }
  | { type: 'LOCATE_ACTIVE_TAB' }
  | { type: 'UPDATE_SETTINGS'; settings: Settings }
  | { type: 'IMPORT_STATE'; payload: unknown }
  | { type: 'EXPORT_STATE' };

export type BroadcastEvent =
  | { type: 'STATE_UPDATED'; state: AppState }
  | { type: 'LOCATE_TAB_EFFECT'; tabId: number; workspaceId: string | null; toast?: string };
