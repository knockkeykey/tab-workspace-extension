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

export type WidgetType = 'sedentary' | 'quickLinks';

export interface SedentaryConfig {
  intervalMinutes: number; // default 45, 1..180
  soundEnabled: boolean; // default false
}

export interface SedentaryDailyStat {
  date: string; // local YYYY-MM-DD
  standUps: number;
  longestSitMs: number;
}

export type SedentaryStatus = 'idle' | 'running' | 'overdue';

export interface SedentaryRuntime {
  status: SedentaryStatus;
  startedAt: number | null;
  dueAt: number | null;
  startedDate: string | null; // local YYYY-MM-DD
  overdueAlertCount: number; // 0..3
  nextReminderAt: number | null;
  dailyStats: SedentaryDailyStat[];
}

export interface SedentaryWidget {
  id: string;
  type: 'sedentary';
  name: string;
  color: WorkspaceColorId;
  config: SedentaryConfig;
  runtime: SedentaryRuntime;
  createdAt: number;
  updatedAt: number;
}

export interface QuickLinkItem {
  id: string;
  title: string;
  url: string;
  favIconUrl?: string;
  customIcon?: string; // optional emoji or custom image URL
  createdAt: number;
}

export interface QuickLinksConfig {
  visibleRows: number; // 1..6, default 2
  showLabels: boolean; // default true
}

export interface QuickLinksWidget {
  id: string;
  type: 'quickLinks';
  name: string;
  color: WorkspaceColorId;
  config: QuickLinksConfig;
  links: QuickLinkItem[];
  createdAt: number;
  updatedAt: number;
}

export type PanelWidget = SedentaryWidget | QuickLinksWidget;

export type PanelItemRef =
  | { kind: 'workspace'; id: string }
  | { kind: 'widget'; id: string };

export interface WindowInfo {
  windowId: number;
  focused: boolean;
  order: number;
  activeTabTitle?: string;
  tabCount: number;
}

export interface Workspace {
  id: string;
  name: string;
  color: WorkspaceColorId;
  windowId: number | null;
  chromeGroupId: number | null;
  collapsed: boolean;
  activeTab: 'tree' | 'todos';
  todos: TodoItem[];
  dividers: WorkspaceDivider[];
  rootOrder: WorkspaceRootEntry[];
  // Tabs awaiting browser session restoration; kept out of the live tab list.
  recoveryTabs?: TabNode[];
  createdAt: number;
  updatedAt: number;
}

export interface TabNode {
  tabId: number;
  windowId: number;
  workspaceId: string | null; // null => ungrouped
  parentTabId: number | null;
  createdFrom?: { tabId: number; title: string }; // creation source, independent of tree hierarchy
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
  autoHideSidePanelOnFullscreen: boolean;
  smartGroupEnabled: boolean;
  smartGroupThreshold: number; // default 2, configurable to 1
  dedupEnabled: boolean;
  dedupNormalizeUrl: boolean;
  todoReminderEnabled: boolean;
  todoReminderLeadMinutes: number; // default 15
  tagRuleCatalogVersion?: number; // one-time built-in preset migration
  tagRules: TagRule[];
  smartGroupRules: SmartGroupRule[];
}

export interface AppState {
  version: number;
  workspaces: Workspace[];
  widgets: PanelWidget[];
  panelOrder: PanelItemRef[];
  tabs: Record<number, TabNode>;
  windows?: WindowInfo[];
  archives: ArchivedWorkspace[];
  settings: Settings;
  history?: { undoLabel: string | null; redoLabel: string | null; busy: boolean };
  /** Temporary return destinations for external-link visits, keyed by browser window. */
  externalReturnTargets?: Record<number, number>;
}

export interface ToastMessage {
  id: string;
  text: string;
}

export type RuntimeMessage =
  | { type: 'GET_STATE' }
  | { type: 'RECOVER_WORKSPACE_TABS'; workspaceId?: string }
  | { type: 'UNDO' | 'REDO' }
  | { type: 'CREATE_WORKSPACE_WITH_TAB'; tabId: number; windowId?: number }
  | { type: 'CREATE_WORKSPACE'; name?: string; color?: WorkspaceColorId; windowId?: number }
  | { type: 'UPDATE_WORKSPACE'; workspaceId: string; patch: Partial<Pick<Workspace, 'name' | 'color' | 'collapsed' | 'activeTab'>> }
  | { type: 'MOVE_WORKSPACE_TO_WINDOW'; workspaceId: string; targetWindowId: number }
  | {
      type: 'REORDER_WORKSPACE';
      workspaceId: string;
      targetWorkspaceId: string;
      position: 'before' | 'after';
    }
  | {
      type: 'REORDER_PANEL_ITEM';
      item: PanelItemRef;
      target: PanelItemRef;
      position: 'before' | 'after';
    }
  | {
      type: 'CREATE_WIDGET';
      widgetType: WidgetType;
      name?: string;
      color?: WorkspaceColorId;
    }
  | {
      type: 'UPDATE_WIDGET';
      widgetId: string;
      patch: {
        name?: string;
        color?: WorkspaceColorId;
        config?: Partial<SedentaryConfig> | Partial<QuickLinksConfig>;
      };
    }
  | { type: 'DELETE_WIDGET'; widgetId: string }
  | {
      type: 'SEDENTARY_ACTION';
      widgetId: string;
      action: 'start' | 'standUp' | 'stop';
    }
  | {
      type: 'QUICK_LINK_ADD';
      widgetId: string;
      link: {
        title?: string;
        url: string;
        favIconUrl?: string;
        customIcon?: string;
      };
    }
  | {
      type: 'QUICK_LINK_UPDATE';
      widgetId: string;
      linkId: string;
      patch: {
        title?: string;
        url?: string;
        favIconUrl?: string;
        customIcon?: string;
      };
    }
  | { type: 'QUICK_LINK_DELETE'; widgetId: string; linkId: string }
  | {
      type: 'QUICK_LINK_REORDER';
      widgetId: string;
      linkId: string;
      targetLinkId: string;
      position: 'before' | 'after';
    }
  | {
      type: 'QUICK_LINK_IMPORT';
      widgetId: string;
      links: Array<{
        title?: string;
        url: string;
        favIconUrl?: string;
        customIcon?: string;
      }>;
    }
  | { type: 'OPEN_QUICK_LINK'; url: string; active?: boolean }
  | { type: 'SET_ALL_WORKSPACES_COLLAPSED'; collapsed: boolean; windowId?: number }
  | { type: 'DELETE_WORKSPACE'; workspaceId: string; closeTabs?: boolean }
  | { type: 'ARCHIVE_WORKSPACE'; workspaceId: string }
  | { type: 'RESTORE_ARCHIVE'; archiveId: string; tabIds?: string[]; deleteAfter?: boolean; windowId?: number }
  | { type: 'DELETE_ARCHIVE'; archiveId: string }
  | { type: 'ADD_TODO'; workspaceId: string; title: string; dueAt?: number; isCountdown?: boolean }
  | { type: 'UPDATE_TODO'; workspaceId: string; todoId: string; patch: Partial<Pick<TodoItem, 'title' | 'completed' | 'dueAt' | 'isCountdown'>> }
  | { type: 'DELETE_TODO'; workspaceId: string; todoId: string }
  | { type: 'ACTIVATE_TAB'; tabId: number }
  | { type: 'RETURN_FROM_EXTERNAL_TAB'; windowId: number }
  | { type: 'CREATE_WORKSPACE_TAB'; workspaceId: string | null; windowId?: number }
  | { type: 'CREATE_SIBLING_TAB'; sourceTabId: number }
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
      targetWindowId?: number;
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
  | { type: 'PREVIEW_SMART_ORGANIZE'; windowId?: number }
  | { type: 'SMART_ORGANIZE_UNGROUPED'; windowId?: number; plan?: import('./smartOrganize').SmartOrganizeGroup[] }
  | { type: 'LOCATE_ACTIVE_TAB'; windowId?: number }
  | { type: 'UPDATE_SETTINGS'; settings: Settings }
  | { type: 'IMPORT_STATE'; payload: unknown }
  | { type: 'EXPORT_STATE' };

export type BroadcastEvent =
  | { type: 'STATE_UPDATED'; state: AppState }
  | { type: 'LOCATE_TAB_EFFECT'; tabId: number; workspaceId: string | null; windowId?: number; toast?: string }
  | { type: 'CLOSE_SIDE_PANEL'; windowId?: number }
  | {
      type: 'SEDENTARY_REMINDER';
      widgetId: string;
      widgetName: string;
      overdueMinutes: number;
      alertCount: number;
      soundEnabled: boolean;
    };
