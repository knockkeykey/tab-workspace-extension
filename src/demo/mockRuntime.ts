import { collectSubtreeIds, removeTabFromTree } from '../shared/tree';
import { planSmartOrganize } from '../shared/smartOrganize';
import { applyHistoryEntry, createHistoryEntry, HISTORY_LABELS, historyStatus, recordHistory, type HistoryData } from '../shared/history';
import { pinnedLayoutChanged, tabProtectionError, TAB_PINNED_ERROR } from '../shared/tabProtection';
import { normalizeTagEmojiId, pushRecentTagEmoji } from '../shared/tagEmojis';
import type { MockRuntimeBridge } from '../shared/runtime';
import type {
  AppState,
  BroadcastEvent,
  PanelItemRef,
  RuntimeMessage,
  SedentaryConfig,
  SedentaryWidget,
  Workspace,
  WorkspaceColorId,
} from '../shared/types';
import {
  createDefaultQuickLinksConfig,
  createDefaultSedentaryConfig,
  createDefaultSedentaryRuntime,
  getLocalDateKey,
  getSedentaryIntervalMs,
  isSamePanelItem,
  normalizePanelOrder,
  recordSedentaryStandUp,
  sanitizeSedentaryConfig,
} from '../shared/widgets';
import { DEMO_ICONS } from './demoIcons';
import { refreshDomainTags, setDomainTag } from '../shared/domainTagging';
import { updateImageStash } from '../shared/imageStash';

const COLORS: WorkspaceColorId[] = ['blue', 'purple', 'teal', 'orange', 'green', 'indigo', 'pink', 'red'];

function cloneState(s: AppState): AppState {
  return JSON.parse(JSON.stringify(s)) as AppState;
}

export interface DemoRuntimeController {
  bridge: MockRuntimeBridge;
  getState: () => AppState;
  resetState: (next: AppState) => void;
  destroy: () => void;
}

export function createDemoRuntime(initialState: AppState): DemoRuntimeController {
  let state = cloneState(initialState);
  const listeners = new Set<(event: BroadcastEvent) => void>();
  let nextTabId = 9000;
  let history: HistoryData = { undo: [], redo: [] };
  state.history = historyStatus(history);

  const emit = (evt: BroadcastEvent) => {
    for (const fn of listeners) {
      fn(evt);
    }
  };

  const emitState = () => {
    refreshDomainTags(state);
    state.history = historyStatus(history);
    emit({ type: 'STATE_UPDATED', state: cloneState(state) });
  };

  // Real-time sedentary timer check in demo mode
  const timer = window.setInterval(() => {
    let changed = false;
    const now = Date.now();
    for (const w of state.widgets) {
      if (w.type === 'sedentary' && w.runtime.status === 'running' && w.runtime.dueAt) {
        if (now >= w.runtime.dueAt) {
          w.runtime.status = 'overdue';
          w.runtime.overdueAlertCount = 1;
          changed = true;
        }
      }
    }
    if (changed) emitState();
  }, 1000);

  const executeMessage = async <T = { ok: boolean }>(msg: RuntimeMessage): Promise<T> => {
    const protectionError = tabProtectionError(state, msg);
    if (protectionError) return { ok: false, error: protectionError } as T;
    switch (msg.type) {
      case 'SET_DOMAIN_TAG': {
        const ok = setDomainTag(state, msg.host, msg.tag);
        if (ok) emitState();
        return { ok } as T;
      }
      case 'UNDO':
      case 'REDO': {
        const direction = msg.type === 'UNDO' ? 'undo' : 'redo';
        const entry = history[direction].at(-1);
        if (!entry) return { ok: false } as T;
        const preview = cloneState(state);
        applyHistoryEntry(preview, entry, direction);
        if (pinnedLayoutChanged(state, preview)) return { ok: false, error: TAB_PINNED_ERROR } as T;
        history[direction].pop();
        const before = cloneState(state);
        const skipped = applyHistoryEntry(state, entry, direction);
        const effective = direction === 'undo'
          ? createHistoryEntry(state, before, entry.label)
          : createHistoryEntry(before, state, entry.label);
        if (effective) history[direction === 'undo' ? 'redo' : 'undo'].push(effective);
        emitState();
        return { ok: true, label: entry.label, skipped, changed: Boolean(effective) } as T;
      }
      case 'CREATE_WORKSPACE_WITH_TAB': {
        if (!state.tabs[msg.tabId]) return { ok: false } as T;
        const result = await executeMessage<{ ok: boolean; workspace: Workspace }>({ type: 'CREATE_WORKSPACE', windowId: msg.windowId });
        await executeMessage({ type: 'MOVE_TAB', tabId: msg.tabId, targetWorkspaceId: result.workspace.id, targetParentTabId: null });
        return result as T;
      }
      case 'GET_STATE':
        return { ok: true, state: cloneState(state) } as unknown as T;

      case 'UPDATE_WORKSPACE': {
        const ws = state.workspaces.find((w) => w.id === msg.workspaceId);
        if (ws) {
          Object.assign(ws, msg.patch, { updatedAt: Date.now() });
          emitState();
        }
        return { ok: true } as T;
      }

      case 'SET_ALL_WORKSPACES_COLLAPSED': {
        for (const ws of state.workspaces) {
          ws.collapsed = msg.collapsed;
        }
        emitState();
        return { ok: true } as T;
      }

      case 'CREATE_WORKSPACE': {
        const id = `ws_demo_${Date.now().toString(36)}`;
        const ws: Workspace = {
          id,
          name: msg.name?.trim() || `新工作区 ${state.workspaces.length + 1}`,
          color: msg.color ?? COLORS[state.workspaces.length % COLORS.length],
          windowId: msg.windowId ?? 1,
          chromeGroupId: null,
          collapsed: false,
          activeTab: 'tree',
          todos: [],
          dividers: [],
          rootOrder: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
        state.workspaces.push(ws);
        state.panelOrder.push({ kind: 'workspace', id: ws.id });
        emitState();
        return { ok: true, workspace: ws } as unknown as T;
      }

      case 'DELETE_WORKSPACE': {
        state.workspaces = state.workspaces.filter((w) => w.id !== msg.workspaceId);
        state.panelOrder = state.panelOrder.filter(
          (p) => !(p.kind === 'workspace' && p.id === msg.workspaceId)
        );
        for (const tab of Object.values(state.tabs)) {
          if (tab.workspaceId === msg.workspaceId) {
            if (msg.closeTabs) {
              delete state.tabs[tab.tabId];
            } else {
              tab.workspaceId = null;
              tab.parentTabId = null;
            }
          }
        }
        emitState();
        return { ok: true } as T;
      }

      case 'ARCHIVE_WORKSPACE': {
        state.workspaces = state.workspaces.filter((w) => w.id !== msg.workspaceId);
        state.panelOrder = state.panelOrder.filter(
          (p) => !(p.kind === 'workspace' && p.id === msg.workspaceId)
        );
        for (const tab of Object.values(state.tabs)) {
          if (tab.workspaceId === msg.workspaceId) {
            delete state.tabs[tab.tabId];
          }
        }
        emitState();
        return { ok: true } as T;
      }

      case 'RETURN_TO_RECENT_TAB': {
        const list = state.recentReturnTabs?.[msg.windowId] ?? [];
        const id = msg.tabId !== undefined ? (list.includes(msg.tabId) ? msg.tabId : undefined) : list[0];
        const target = id === undefined ? undefined : state.tabs[id];
        if (!target || target.windowId !== msg.windowId) return { ok: false, error: '原标签页已关闭' } as T;
        const prevActive = Object.values(state.tabs).find(t => t.windowId === msg.windowId && t.active)?.tabId;
        for (const tab of Object.values(state.tabs)) {
          if (tab.windowId === msg.windowId) tab.active = tab.tabId === id;
        }
        const nextList = [
          ...(prevActive !== undefined && prevActive !== id ? [prevActive] : []),
          ...list.filter(tabId => tabId !== id && tabId !== prevActive),
        ].slice(0, 8);
        state.recentReturnTabs = { ...(state.recentReturnTabs ?? {}), [msg.windowId]: nextList };
        emitState();
        emit({ type: 'LOCATE_TAB_EFFECT', tabId: target.tabId, workspaceId: target.workspaceId, windowId: msg.windowId });
        return { ok: true } as T;
      }

      case 'ACTIVATE_TAB': {
        for (const tab of Object.values(state.tabs)) {
          tab.active = tab.tabId === msg.tabId;
        }
        emitState();
        return { ok: true } as T;
      }

      case 'SET_TABS_MUTED': {
        let updatedCount = 0;
        let failedCount = 0;
        for (const tabId of new Set(msg.tabIds)) {
          const tab = state.tabs[tabId];
          if (!tab) { failedCount++; continue; }
          if (msg.muted ? tab.audible && !tab.muted : tab.muted && tab.mutedByExtension) {
            tab.muted = msg.muted;
            tab.mutedByExtension = msg.muted;
            updatedCount++;
          }
        }
        emitState();
        return { ok: failedCount === 0, updatedCount, failedCount } as T;
      }

      case 'SET_TAB_POSITION_PINNED': {
        const tab = state.tabs[msg.tabId];
        if (!tab || typeof msg.pinned !== 'boolean') return { ok: false } as T;
        tab.positionPinned = msg.pinned;
        emitState();
        return { ok: true } as T;
      }

      case 'TOGGLE_TAB_COLLAPSE': {
        const tab = state.tabs[msg.tabId];
        if (tab) {
          tab.collapsed = !tab.collapsed;
          emitState();
        }
        return { ok: true } as T;
      }

      case 'CLOSE_TAB': {
        const ids = msg.includeSubtree ? collectSubtreeIds(state.tabs, msg.tabId) : [msg.tabId];
        for (const id of ids) {
          const tab = state.tabs[id];
          removeTabFromTree(state.tabs, id,
            state.workspaces.find(ws => ws.id === tab?.workspaceId), !msg.includeSubtree);
        }
        emitState();
        return { ok: true } as T;
      }

      case 'CREATE_WORKSPACE_TAB': {
        const id = nextTabId++;
        const ws = msg.workspaceId
          ? state.workspaces.find((w) => w.id === msg.workspaceId)
          : undefined;
        state.tabs[id] = {
          tabId: id,
          windowId: ws?.windowId ?? msg.windowId ?? 1,
          workspaceId: msg.workspaceId,
          parentTabId: null,
          order: Object.keys(state.tabs).length,
          url: 'https://github.com/explore',
          title: '新演示标签页 · GitHub Explore',
          favIconUrl: DEMO_ICONS.github,
          discarded: false,
          active: true,
          audible: false,
          muted: false,
          status: 'complete',
          collapsed: false,
          autoTag: null,
          manualTag: null,
          openedExternally: false,
        };
        for (const t of Object.values(state.tabs)) {
          if (t.tabId !== id) t.active = false;
        }
        if (ws) {
          ws.rootOrder.push({ kind: 'tab', tabId: id });
        }
        emitState();
        return { ok: true, tabId: id } as T;
      }

      case 'CREATE_SIBLING_TAB':
      case 'CREATE_CHILD_TAB': {
        const sibling = msg.type === 'CREATE_SIBLING_TAB';
        const parent = state.tabs[sibling ? msg.sourceTabId : msg.parentTabId];
        if (!parent) return { ok: false } as T;
        const id = nextTabId++;
        if (!sibling) parent.collapsed = false;
        const childOrder = Object.values(state.tabs).filter(tab =>
          tab.parentTabId === parent.tabId && tab.workspaceId === parent.workspaceId &&
          tab.windowId === parent.windowId).reduce((max, tab) => Math.max(max, tab.order), 0) + 1;
        state.tabs[id] = {
          tabId: id,
          windowId: parent.windowId,
          workspaceId: parent.workspaceId,
          parentTabId: sibling ? parent.parentTabId : parent.tabId,
          createdFrom: sibling ? { tabId: parent.tabId, title: parent.title } : undefined,
          order: sibling ? parent.order + 0.001 : childOrder,
          url: 'https://developer.mozilla.org',
          title: sibling ? '新标签页' : `子页面 · 来自 ${parent.title.slice(0, 14)}`,
          favIconUrl: parent.favIconUrl ?? DEMO_ICONS.mdn,
          discarded: false,
          active: true,
          audible: false,
          muted: false,
          status: 'complete',
          collapsed: false,
          autoTag: null,
          manualTag: null,
          openedExternally: false,
        };
        if (sibling && parent.parentTabId === null) {
          const ws = state.workspaces.find(w => w.id === parent.workspaceId);
          if (ws) {
            const index = ws.rootOrder.findIndex(e => e.kind === 'tab' && e.tabId === parent.tabId);
            ws.rootOrder.splice(index < 0 ? ws.rootOrder.length : index + 1, 0, { kind: 'tab', tabId: id });
          }
        }
        for (const t of Object.values(state.tabs)) {
          if (t.tabId !== id) t.active = false;
        }
        emitState();
        return { ok: true } as T;
      }

      case 'DUPLICATE_TAB': {
        const src = state.tabs[msg.tabId];
        if (!src) return { ok: false } as T;
        const id = nextTabId++;
        state.tabs[id] = {
          ...src,
          positionPinned: false,
          tabId: id,
          order: src.order + 0.5,
          active: true,
        };
        for (const t of Object.values(state.tabs)) {
          if (t.tabId !== id) t.active = false;
        }
        if (src.workspaceId && src.parentTabId === null) {
          const ws = state.workspaces.find((w) => w.id === src.workspaceId);
          if (ws) {
            const idx = ws.rootOrder.findIndex((e) => e.kind === 'tab' && e.tabId === src.tabId);
            if (idx !== -1) ws.rootOrder.splice(idx + 1, 0, { kind: 'tab', tabId: id });
            else ws.rootOrder.push({ kind: 'tab', tabId: id });
          }
        }
        emitState();
        return { ok: true } as T;
      }

      case 'SET_TAB_TAG': {
        const tab = state.tabs[msg.tabId];
        if (tab) {
          tab.manualTag = msg.tag;
          emitState();
        }
        return { ok: true } as T;
      }

      case 'SET_TAB_EMOJI': {
        const tab = state.tabs[msg.tabId];
        if (tab) {
          const emoji = msg.emoji === null ? null : normalizeTagEmojiId(msg.emoji);
          if (msg.emoji !== null && !emoji) return { ok: false } as T;
          tab.tagEmoji = emoji;
          if (emoji) {
            state.recentTagEmojis = pushRecentTagEmoji(state.recentTagEmojis, emoji);
          }
          emitState();
        }
        return { ok: true } as T;
      }

      case 'MOVE_TAB': {
        const tab = state.tabs[msg.tabId];
        if (!tab) return { ok: false } as T;
        const subtree = collectSubtreeIds(state.tabs, msg.tabId);
        if (msg.targetParentTabId !== null && subtree.includes(msg.targetParentTabId)) return { ok: false } as T;
        const oldWs = tab.workspaceId
          ? state.workspaces.find((w) => w.id === tab.workspaceId)
          : undefined;
        if (oldWs) {
          oldWs.rootOrder = oldWs.rootOrder.filter(
            (e) => !(e.kind === 'tab' && e.tabId === tab.tabId)
          );
        }
        tab.workspaceId = msg.targetWorkspaceId;
        tab.parentTabId = msg.targetParentTabId;
        const targetWindowId = state.workspaces.find((ws) => ws.id === msg.targetWorkspaceId)?.windowId ?? msg.targetWindowId ?? tab.windowId;
        for (const id of subtree) {
          state.tabs[id].workspaceId = msg.targetWorkspaceId;
          state.tabs[id].windowId = targetWindowId;
        }
        if (msg.targetWorkspaceId && msg.targetParentTabId === null) {
          const newWs = state.workspaces.find((w) => w.id === msg.targetWorkspaceId);
          if (newWs && !newWs.rootOrder.some((e) => e.kind === 'tab' && e.tabId === tab.tabId)) {
            newWs.rootOrder.push({ kind: 'tab', tabId: tab.tabId });
          }
        }
        emitState();
        return { ok: true } as T;
      }

      case 'ADD_STASH_IMAGES':
      case 'DELETE_STASH_IMAGE': {
        const result = await updateImageStash(state, msg, async () => {});
        if (result.ok) emitState();
        return result as T;
      }

      case 'ADD_TODO': {
        const ws = state.workspaces.find((w) => w.id === msg.workspaceId);
        if (ws) {
          ws.todos.unshift({
            id: `td_${Date.now().toString(36)}`,
            title: msg.title,
            completed: false,
            dueAt: msg.dueAt,
            isCountdown: msg.isCountdown,
            createdAt: Date.now(),
          });
          emitState();
        }
        return { ok: true } as T;
      }

      case 'UPDATE_TODO': {
        const ws = state.workspaces.find((w) => w.id === msg.workspaceId);
        const todo = ws?.todos.find((t) => t.id === msg.todoId);
        if (todo) {
          const { dueAt, ...restPatch } = msg.patch;
          Object.assign(todo, restPatch);
          if (dueAt === null) {
            delete todo.dueAt;
            todo.isCountdown = false;
            todo.notified = false;
          } else if (dueAt !== undefined) {
            if (dueAt !== todo.dueAt) {
              todo.notified = false;
            }
            todo.dueAt = dueAt;
          }
          emitState();
        }
        return { ok: true } as T;
      }

      case 'DELETE_TODO': {
        const ws = state.workspaces.find((w) => w.id === msg.workspaceId);
        if (ws) {
          ws.todos = ws.todos.filter((t) => t.id !== msg.todoId);
          emitState();
        }
        return { ok: true } as T;
      }

      case 'ADD_DIVIDER': {
        const ws = state.workspaces.find((w) => w.id === msg.workspaceId);
        if (ws) {
          const id = `div_${Date.now().toString(36)}`;
          ws.dividers.push({ id, label: msg.label ?? '' });
          ws.rootOrder.push({ kind: 'divider', id });
          emitState();
        }
        return { ok: true } as T;
      }

      case 'UPDATE_DIVIDER': {
        const ws = state.workspaces.find((w) => w.id === msg.workspaceId);
        const div = ws?.dividers.find((d) => d.id === msg.dividerId);
        if (div) {
          div.label = msg.label;
          emitState();
        }
        return { ok: true } as T;
      }

      case 'DELETE_DIVIDER': {
        const ws = state.workspaces.find((w) => w.id === msg.workspaceId);
        if (ws) {
          ws.dividers = ws.dividers.filter((d) => d.id !== msg.dividerId);
          ws.rootOrder = ws.rootOrder.filter(
            (e) => !(e.kind === 'divider' && e.id === msg.dividerId)
          );
          emitState();
        }
        return { ok: true } as T;
      }

      case 'CREATE_WIDGET': {
        const now = Date.now();
        const id = `wgt_demo_${now.toString(36)}`;
        const widget =
          msg.widgetType === 'sedentary'
            ? (() => {
                const config = createDefaultSedentaryConfig();
                return {
                  id,
                  type: 'sedentary' as const,
                  name: msg.name?.trim() || '久坐提醒',
                  color: msg.color ?? 'green',
                  config,
                  runtime: createDefaultSedentaryRuntime(),
                  createdAt: now,
                  updatedAt: now,
                };
              })()
            : {
                id,
                type: 'quickLinks' as const,
                name: msg.name?.trim() || '常用入口',
                color: msg.color ?? 'indigo',
                config: createDefaultQuickLinksConfig(),
                links: [],
                createdAt: now,
                updatedAt: now,
              };
        state.widgets.push(widget);
        state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
        emitState();
        return { ok: true } as T;
      }

      case 'UPDATE_WIDGET': {
        const w = state.widgets.find((item) => item.id === msg.widgetId);
        if (w) {
          if (typeof msg.patch.name === 'string' && msg.patch.name.trim()) {
            w.name = msg.patch.name.trim();
          }
          if (msg.patch.color) {
            w.color = msg.patch.color;
          }
          if (msg.patch.config && w.type === 'sedentary') {
            const prevMinutes = w.config.intervalMinutes;
            w.config = sanitizeSedentaryConfig({
              ...w.config,
              ...(msg.patch.config as Partial<SedentaryConfig>),
            });
            if (
              w.config.intervalMinutes !== prevMinutes &&
              w.runtime.status === 'running' &&
              w.runtime.startedAt
            ) {
              const now = Date.now();
              const newMs = getSedentaryIntervalMs(w.config);
              const candidateDueAt = w.runtime.startedAt + newMs;
              w.runtime.dueAt = candidateDueAt > now ? candidateDueAt : now + newMs;
              w.runtime.nextReminderAt = w.runtime.dueAt;
            }
          } else if (msg.patch.config && w.type === 'quickLinks') {
            w.config = { ...w.config, ...msg.patch.config };
          }
          w.updatedAt = Date.now();
          emitState();
        }
        return { ok: true } as T;
      }

      case 'DELETE_WIDGET': {
        state.widgets = state.widgets.filter((w) => w.id !== msg.widgetId);
        state.panelOrder = state.panelOrder.filter(
          (p) => !(p.kind === 'widget' && p.id === msg.widgetId)
        );
        emitState();
        return { ok: true } as T;
      }

      case 'SEDENTARY_ACTION': {
        const w = state.widgets.find(
          (item): item is SedentaryWidget => item.id === msg.widgetId && item.type === 'sedentary'
        );
        if (w) {
          const now = Date.now();
          const intervalMs = getSedentaryIntervalMs(w.config);
          const today = getLocalDateKey(now);
          let counted = false;
          if (msg.action === 'start') {
            w.runtime.status = 'running';
            w.runtime.startedAt = now;
            w.runtime.dueAt = now + intervalMs;
            w.runtime.startedDate = today;
            w.runtime.overdueAlertCount = 0;
            w.runtime.nextReminderAt = w.runtime.dueAt;
          } else if (msg.action === 'standUp') {
            if (w.runtime.startedAt) {
              const satMs = Math.max(0, now - w.runtime.startedAt);
              const recorded = recordSedentaryStandUp(w.runtime.dailyStats, satMs, now);
              w.runtime.dailyStats = recorded.dailyStats;
              counted = recorded.counted;
            }
            w.runtime.status = 'running';
            w.runtime.startedAt = now;
            w.runtime.dueAt = now + intervalMs;
            w.runtime.startedDate = today;
            w.runtime.overdueAlertCount = 0;
            w.runtime.nextReminderAt = w.runtime.dueAt;
          } else if (msg.action === 'stop') {
            w.runtime.status = 'idle';
            w.runtime.startedAt = null;
            w.runtime.dueAt = null;
            w.runtime.startedDate = null;
            w.runtime.overdueAlertCount = 0;
            w.runtime.nextReminderAt = null;
          }
          emitState();
          return { ok: true, counted } as unknown as T;
        }
        return { ok: false } as T;
      }

      case 'REORDER_PANEL_ITEM': {
        const order: PanelItemRef[] = [
          ...normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets),
        ];
        const fromIdx = order.findIndex((i) => isSamePanelItem(i, msg.item));
        if (fromIdx !== -1) {
          const [moved] = order.splice(fromIdx, 1);
          const toIdx = order.findIndex((i) => isSamePanelItem(i, msg.target));
          if (toIdx !== -1) {
            order.splice(msg.position === 'before' ? toIdx : toIdx + 1, 0, moved);
            state.panelOrder = order;
            emitState();
          }
        }
        return { ok: true } as T;
      }

      case 'LOCATE_ACTIVE_TAB': {
        const active = Object.values(state.tabs).find((t) => t.active) ?? Object.values(state.tabs)[0];
        if (active) {
          return {
            ok: true,
            tabId: active.tabId,
            workspaceId: active.workspaceId,
          } as unknown as T;
        }
        return { ok: false } as T;
      }

      case 'PREVIEW_SMART_ORGANIZE':
        return { ok: true, plan: planSmartOrganize(state, msg.windowId) } as unknown as T;

      case 'SMART_ORGANIZE_UNGROUPED': {
        const plan = planSmartOrganize(state, msg.windowId);
        if (!msg.plan || JSON.stringify(msg.plan) !== JSON.stringify(plan)) {
          return { ok: false, stale: true, plan } as unknown as T;
        }
        for (const [index, group] of plan.entries()) {
          const id = `ws_smart_${Date.now().toString(36)}_${index}`;
          const ws: Workspace = {
            id, name: group.name, color: COLORS[index % COLORS.length],
            windowId: group.windowId, chromeGroupId: null, collapsed: false,
            activeTab: 'tree', todos: [], dividers: [],
            rootOrder: group.tabs.map((tab) => ({ kind: 'tab', tabId: tab.tabId })),
            createdAt: Date.now(), updatedAt: Date.now(),
          };
          for (const tab of group.tabs) {
            state.tabs[tab.tabId].workspaceId = id;
            state.tabs[tab.tabId].parentTabId = null;
            state.tabs[tab.tabId].openedExternally = false;
          }
          state.workspaces.push(ws);
        }
        state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
        emitState();
        return { ok: true, created: plan.length } as unknown as T;
      }

      case 'OPEN_QUICK_LINK':
        return { ok: true } as T;

      default:
        return { ok: true } as T;
    }
  };

  const sendMessage = async <T = { ok: boolean }>(msg: RuntimeMessage): Promise<T> => {
    const label = HISTORY_LABELS[msg.type];
    const before = label ? cloneState(state) : null;
    const result = await executeMessage<T>(msg);
    if (before && label) {
      recordHistory(history, createHistoryEntry(before, state, label));
      emitState();
    }
    return result;
  };

  return {
    bridge: {
      sendMessage,
      subscribeEvents: (handler) => {
        listeners.add(handler);
        return () => listeners.delete(handler);
      },
    },
    getState: () => cloneState(state),
    resetState: (next) => {
      state = cloneState(next);
      history = { undo: [], redo: [] };
      emitState();
    },
    destroy: () => {
      window.clearInterval(timer);
      listeners.clear();
    },
  };
}
