import type { MockRuntimeBridge } from '../shared/runtime';
import type {
  AppState,
  BroadcastEvent,
  PanelItemRef,
  PomodoroWidget,
  RuntimeMessage,
  Workspace,
  WorkspaceColorId,
} from '../shared/types';
import {
  createDefaultPomodoroConfig,
  createDefaultPomodoroRuntime,
  createDefaultQuickLinksConfig,
  isSamePanelItem,
  normalizePanelOrder,
} from '../shared/widgets';
import { DEMO_ICONS } from './demoIcons';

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

  const emit = (evt: BroadcastEvent) => {
    for (const fn of listeners) {
      fn(evt);
    }
  };

  const emitState = () => {
    emit({ type: 'STATE_UPDATED', state: cloneState(state) });
  };

  // Real-time pomodoro tick in demo mode
  const timer = window.setInterval(() => {
    let changed = false;
    const now = Date.now();
    for (const w of state.widgets) {
      if (w.type === 'pomodoro' && w.runtime.status === 'running' && w.runtime.endAt) {
        const left = Math.max(0, w.runtime.endAt - now);
        w.runtime.remainingMs = left;
        if (left === 0) {
          w.runtime.status = 'idle';
          w.runtime.endAt = null;
          w.runtime.completedToday += 1;
          w.runtime.remainingMs = w.config.focusMinutes * 60_000;
        }
        changed = true;
      }
    }
    if (changed) emitState();
  }, 1000);

  const sendMessage = async <T = { ok: boolean }>(msg: RuntimeMessage): Promise<T> => {
    switch (msg.type) {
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
          chromeGroupId: null,
          collapsed: false,
          activeTab: 'tree',
          todos: [],
          dividers: [],
          rootOrder: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        state.workspaces.push(ws);
        state.panelOrder = [
          ...normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets),
        ];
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

      case 'ACTIVATE_TAB': {
        for (const tab of Object.values(state.tabs)) {
          tab.active = tab.tabId === msg.tabId;
        }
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
        const toDelete = new Set<number>([msg.tabId]);
        if (msg.includeSubtree) {
          let added = true;
          while (added) {
            added = false;
            for (const t of Object.values(state.tabs)) {
              if (t.parentTabId !== null && toDelete.has(t.parentTabId) && !toDelete.has(t.tabId)) {
                toDelete.add(t.tabId);
                added = true;
              }
            }
          }
        } else {
          const closing = state.tabs[msg.tabId];
          for (const t of Object.values(state.tabs)) {
            if (t.parentTabId === msg.tabId) {
              t.parentTabId = closing?.parentTabId ?? null;
            }
          }
        }
        for (const id of toDelete) {
          delete state.tabs[id];
        }
        for (const ws of state.workspaces) {
          ws.rootOrder = ws.rootOrder.filter(
            (e) => !(e.kind === 'tab' && toDelete.has(e.tabId))
          );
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
          windowId: 1,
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
        return { ok: true } as T;
      }

      case 'CREATE_CHILD_TAB': {
        const parent = state.tabs[msg.parentTabId];
        if (!parent) return { ok: false } as T;
        const id = nextTabId++;
        parent.collapsed = false;
        state.tabs[id] = {
          tabId: id,
          windowId: 1,
          workspaceId: parent.workspaceId,
          parentTabId: parent.tabId,
          order: Object.keys(state.tabs).length,
          url: 'https://developer.mozilla.org',
          title: `子页面 · 来自 ${parent.title.slice(0, 14)}`,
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

      case 'MOVE_TAB': {
        const tab = state.tabs[msg.tabId];
        if (!tab) return { ok: false } as T;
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
        if (msg.targetWorkspaceId && msg.targetParentTabId === null) {
          const newWs = state.workspaces.find((w) => w.id === msg.targetWorkspaceId);
          if (newWs && !newWs.rootOrder.some((e) => e.kind === 'tab' && e.tabId === tab.tabId)) {
            newWs.rootOrder.push({ kind: 'tab', tabId: tab.tabId });
          }
        }
        emitState();
        return { ok: true } as T;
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
          Object.assign(todo, msg.patch);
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
          msg.widgetType === 'pomodoro'
            ? (() => {
                const config = createDefaultPomodoroConfig();
                return {
                  id,
                  type: 'pomodoro' as const,
                  name: msg.name?.trim() || '番茄钟',
                  color: msg.color ?? 'orange',
                  config,
                  runtime: createDefaultPomodoroRuntime(config, now),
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

      case 'DELETE_WIDGET': {
        state.widgets = state.widgets.filter((w) => w.id !== msg.widgetId);
        state.panelOrder = state.panelOrder.filter(
          (p) => !(p.kind === 'widget' && p.id === msg.widgetId)
        );
        emitState();
        return { ok: true } as T;
      }

      case 'POMODORO_ACTION': {
        const w = state.widgets.find(
          (item): item is PomodoroWidget => item.id === msg.widgetId && item.type === 'pomodoro'
        );
        if (w) {
          const now = Date.now();
          if (msg.action === 'start') {
            w.runtime.status = 'running';
            w.runtime.endAt = now + w.runtime.remainingMs;
          } else if (msg.action === 'pause') {
            if (w.runtime.endAt) {
              w.runtime.remainingMs = Math.max(0, w.runtime.endAt - now);
            }
            w.runtime.status = 'paused';
            w.runtime.endAt = null;
          } else if (msg.action === 'reset') {
            w.runtime.status = 'idle';
            w.runtime.endAt = null;
            const mins =
              w.runtime.phase === 'focus'
                ? w.config.focusMinutes
                : w.runtime.phase === 'shortBreak'
                  ? w.config.shortBreakMinutes
                  : w.config.longBreakMinutes;
            w.runtime.remainingMs = mins * 60_000;
          } else if (msg.action === 'switchPhase' && msg.phase) {
            w.runtime.phase = msg.phase;
            w.runtime.status = 'idle';
            w.runtime.endAt = null;
            const mins =
              msg.phase === 'focus'
                ? w.config.focusMinutes
                : msg.phase === 'shortBreak'
                  ? w.config.shortBreakMinutes
                  : w.config.longBreakMinutes;
            w.runtime.remainingMs = mins * 60_000;
          }
          emitState();
        }
        return { ok: true } as T;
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

      case 'SMART_ORGANIZE_UNGROUPED': {
        const ungrouped = Object.values(state.tabs).filter((t) => t.workspaceId === null);
        if (ungrouped.length === 0) {
          return { ok: true, created: 0 } as unknown as T;
        }
        const id = `ws_smart_${Date.now().toString(36)}`;
        const ws: Workspace = {
          id,
          name: '开源与技术问答',
          color: 'green',
          chromeGroupId: null,
          collapsed: false,
          activeTab: 'tree',
          todos: [],
          dividers: [],
          rootOrder: ungrouped.map((t) => ({ kind: 'tab', tabId: t.tabId })),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        for (const t of ungrouped) {
          t.workspaceId = id;
          t.parentTabId = null;
        }
        state.workspaces.push(ws);
        state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
        emitState();
        return { ok: true, created: 1 } as unknown as T;
      }

      case 'OPEN_QUICK_LINK':
        return { ok: true } as T;

      default:
        return { ok: true } as T;
    }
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
      emitState();
    },
    destroy: () => {
      window.clearInterval(timer);
      listeners.clear();
    },
  };
}
