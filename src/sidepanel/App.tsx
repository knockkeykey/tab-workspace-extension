import { StorageNotice } from '../shared/StorageNotice';
import { positionLockedTabIds } from '../shared/tabProtection';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleHelp,
  LayoutGrid,
  Link2,
  LocateFixed,
  PersonStanding,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Undo2,
  Redo2,
  X,
} from 'lucide-react';
import { Collapsible } from '../shared/Collapsible';
import { useFlipList, usePresence } from '../shared/motion';
import { fetchAppState, isMockRuntimeActive, sendMessage, subscribeEvents } from '../shared/runtime';
import { getEffectiveTag } from '../shared/tagEngine';
import type { SmartOrganizeGroup } from '../shared/smartOrganize';
import { SmartOrganizeDialog } from './components/SmartOrganizeDialog';
import { applyTheme } from '../shared/theme';
import { buildTabTree } from '../shared/tree';
import type {
  AppState,
  PanelItemRef,
  PanelWidget,
  TabNode,
  WidgetType,
  WindowInfo,
  Workspace,
} from '../shared/types';
import {
  getWidgetCatalogEntry,
  isSamePanelItem,
  normalizePanelOrder,
  WIDGET_CATALOG,
} from '../shared/widgets';
import { playSedentaryChime, SedentaryWidget } from './components/SedentaryWidget';
import { QuickDropDock, type QuickDropTarget } from './components/QuickDropDock';
import { PlayingTabsButton } from './components/PlayingTabsButton';
import { RecentTabsButton } from './components/RecentTabsButton';
import { QuickLinksWidget } from './components/QuickLinksWidget';
import { TabTree } from './components/TabTree';
import { WorkspaceCard } from './components/WorkspaceCard';
import { PANEL_ITEM_MIME, parsePanelItem, serializePanelItem } from './components/WidgetCard';
import { beginTabPointerDrag, tabWindowBounds } from './tabPointerDrag';
import './sidepanel.css';

function toChineseNumeral(n: number): string {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (n < 10) return digits[n] ?? String(n);
  if (n === 10) return '十';
  if (n < 20) return `十${digits[n - 10]}`;
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `${digits[tens]}十${ones > 0 ? digits[ones] : ''}`;
  }
  return String(n);
}

function matchesTabQuery(node: TabNode, q: string): boolean {
  if (node.title.toLowerCase().includes(q)) return true;
  if (node.url.toLowerCase().includes(q)) return true;
  const tag = getEffectiveTag(node);
  if (tag && tag.label.toLowerCase().includes(q)) return true;
  return false;
}

export interface SidePanelAppProps {
  embedded?: boolean;
  demoMode?: boolean;
  staticState?: AppState;
  initialSearchQuery?: string;
  forceOpenMenuWorkspaceId?: string;
  demoQuickDropTabId?: number;
  demoInlineActionsTabId?: number;
  forceOpenAddMenu?: boolean;
}

export const App: React.FC<SidePanelAppProps> = ({
  embedded = false,
  demoMode = false,
  staticState,
  initialSearchQuery = '',
  forceOpenMenuWorkspaceId,
  demoQuickDropTabId,
  demoInlineActionsTabId,
  forceOpenAddMenu = false,
}) => {
  const [state, setState] = useState<AppState | null>(staticState ?? null);
  const positionLocks = positionLockedTabIds(state?.tabs ?? {});
  const [currentWindowId, setCurrentWindowId] = useState<number | null>(null);
  const [isIncognitoWindow, setIsIncognitoWindow] = useState(false);
  const [viewScope, setViewScope] = useState<'current' | number>('current');
  const [dragOverWindowId, setDragOverWindowId] = useState<number | null>(null);
  const [ungroupedCollapsedByWindow, setUngroupedCollapsedByWindow] = useState<Record<string, boolean>>({});
  const [locatedTabId, setLocatedTabId] = useState<number | null>(null);
  const [locatedWorkspaceId, setLocatedWorkspaceId] = useState<string | null>(null);
  const [absorbedWorkspaceIds, setAbsorbedWorkspaceIds] = useState<Set<string>>(() => new Set());
  const absorbTimersRef = useRef<Map<string, number>>(new Map());
  const contentRef = useRef<HTMLElement>(null);
  const prevScopeRef = useRef<string>('current');
  const [pendingCreatedTabId, setPendingCreatedTabId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const lastToastRef = useRef<string>('');
  if (toast) lastToastRef.current = toast;
  const toastPresence = usePresence(Boolean(toast), 140);
  const toolbarLayoutRef = useRef<HTMLDivElement>(null);
  const playingPresence = usePresence(Object.values(state?.tabs ?? {}).some(tab =>
    (tab.audible && !tab.muted) || (tab.muted && tab.mutedByExtension)), 140);
  // Measure from the stable header, since the right-aligned toolbar changes
  // width and position when the audio button mounts or finishes exiting.
  useFlipList(toolbarLayoutRef, String(playingPresence.mounted), {
    itemSelector: '.sp-actions > [data-toolbar-key]',
    keyAttr: 'toolbarKey',
    duration: 200,
    resetOnResize: true,
  });
  const [smartHelpOpen, setSmartHelpOpen] = useState(false);
  const [smartBusy, setSmartBusy] = useState(false);
  const smartLock = useRef(false);
  const [draggedTabId, setDraggedTabId] = useState<number | null>(null);
  const tabPointerDrag = useRef<(() => void) | null>(null);
  const suppressDragClick = useRef(false);
  const [quickDropVisible, setQuickDropVisible] = useState(false);
  const [draggedDivider, setDraggedDivider] = useState<{
    workspaceId: string;
    dividerId: string;
  } | null>(null);
  const [draggedPanelItem, setDraggedPanelItem] = useState<PanelItemRef | null>(null);
  const [panelDropTarget, setPanelDropTarget] = useState<{
    item: PanelItemRef;
    position: 'before' | 'after';
  } | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const showAddMenu = addMenuOpen || (demoMode && forceOpenAddMenu);
  const addMenuPresence = usePresence(showAddMenu, 120);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const locateTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const historyLock = useRef(false);
  const [historyPending, setHistoryPending] = useState(false);

  const handleHistory = async (type: 'UNDO' | 'REDO') => {
    if (historyLock.current || state?.history?.busy) return;
    const label = type === 'UNDO' ? state?.history?.undoLabel : state?.history?.redoLabel;
    if (!label) return;
    historyLock.current = true;
    setHistoryPending(true);
    try {
      const result = await sendMessage<{ ok: boolean; label?: string; error?: string; reopened?: number; skipped?: number; changed?: boolean }>({ type });
      if (!result?.ok) showToast(result?.error || '恢复未完成，请重试');
      else if (!result.changed) showToast('相关标签已变化，已跳过失效的记录');
      else showToast(`${type === 'UNDO' ? '已撤回' : '已重做'}：${result.label}${result.reopened ? '（部分页面已重新打开）' : ''}${result.skipped ? '（已保留浏览器中的后续修改）' : ''}`);
    } catch {
      showToast('恢复未完成，请重试');
    } finally {
      historyLock.current = false;
      setHistoryPending(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      const key = event.key.toLowerCase();
      const type = key === 'z' ? (event.shiftKey ? 'REDO' : 'UNDO') : !event.metaKey && key === 'y' ? 'REDO' : null;
      if (!type) return;
      event.preventDefault();
      void handleHistory(type);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state?.history, historyPending]);

  useEffect(() => {
    if (staticState) {
      setState(staticState);
    }
  }, [staticState]);

  const isUngroupedCollapsed = (winKey: string) => Boolean(ungroupedCollapsedByWindow[winKey]);
  const setUngroupedCollapsedFor = (winKey: string, collapsed: boolean) => {
    setUngroupedCollapsedByWindow((prev) => ({ ...prev, [winKey]: collapsed }));
  };
  const toggleUngroupedCollapsedFor = (winKey: string) => {
    setUngroupedCollapsedByWindow((prev) => ({ ...prev, [winKey]: !prev[winKey] }));
  };

  useEffect(() => {
    if (embedded || staticState) return;
    if (typeof chrome !== 'undefined' && chrome.windows?.getCurrent) {
      chrome.windows
        .getCurrent()
        .then((win) => {
          if (win.id !== undefined) setCurrentWindowId(win.id);
          if (win.incognito) setIsIncognitoWindow(true);
        })
        .catch(() => {});
    }
  }, [embedded, staticState]);

  const showToast = (text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  };

  const triggerLocateEffect = (
    tabId: number,
    workspaceId: string | null,
    toastText?: string,
    targetWindowId?: number
  ) => {
    if (workspaceId === null) {
      const key = targetWindowId !== undefined ? String(targetWindowId) : 'default';
      setUngroupedCollapsedFor(key, false);
      setUngroupedCollapsedFor('default', false);
    }
    setLocatedTabId(tabId);
    setLocatedWorkspaceId(workspaceId);
    if (toastText) showToast(toastText);

    window.setTimeout(() => {
      const el = document.getElementById(`tab-row-${tabId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);

    if (locateTimerRef.current) window.clearTimeout(locateTimerRef.current);
    locateTimerRef.current = window.setTimeout(() => {
      setLocatedTabId(null);
      setLocatedWorkspaceId(null);
    }, 2200);
  };

  useEffect(() => {
    if (pendingCreatedTabId === null) return;
    const tab = state?.tabs[pendingCreatedTabId];
    if (!tab) return;
    triggerLocateEffect(tab.tabId, tab.workspaceId, undefined, tab.windowId);
    setPendingCreatedTabId(null);
  }, [pendingCreatedTabId, state]);

  useEffect(() => {
    if (staticState) return;
    fetchAppState()
      .then((s) => {
        setState(s);
        if (!embedded) applyTheme(s.settings.theme);
      })
      .catch(() => {});
    return subscribeEvents((evt) => {
      if (evt.type === 'STATE_UPDATED') {
        setState(evt.state);
        if (!embedded) applyTheme(evt.state.settings.theme);
      } else if (evt.type === 'LOCATE_TAB_EFFECT') {
        if (
          evt.windowId !== undefined &&
          currentWindowId !== null &&
          evt.windowId !== currentWindowId
        ) {
          return;
        }
        triggerLocateEffect(evt.tabId, evt.workspaceId, evt.toast, evt.windowId);
      } else if (evt.type === 'CLOSE_SIDE_PANEL') {
        if (embedded) return;
        if (evt.windowId !== undefined && typeof chrome !== 'undefined' && chrome.windows?.getCurrent) {
          chrome.windows
            .getCurrent()
            .then((win) => {
              if (win.id === evt.windowId) {
                window.close();
              }
            })
            .catch(() => window.close());
        } else {
          window.close();
        }
      } else if (evt.type === 'SEDENTARY_REMINDER') {
        if (evt.soundEnabled) playSedentaryChime();
        showToast(
          evt.overdueMinutes > 0
            ? `${evt.widgetName}：已超时 ${evt.overdueMinutes} 分钟，该起身活动了`
            : `${evt.widgetName}：时间到了，起来活动一下吧`
        );
      }
    });
  }, [staticState, embedded, currentWindowId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const startTabDrag = (tabId: number) => {
    setDraggedTabId(tabId);
    setQuickDropVisible(false);
  };

  const clearTabDrag = () => {
    setDraggedTabId(null);
    setQuickDropVisible(false);
  };

  useEffect(() => () => tabPointerDrag.current?.(), []);

  const handleTabPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0 || e.pointerType !== 'mouse') return;
    tabPointerDrag.current?.();
    suppressDragClick.current = false;
    if (demoMode || staticState || isMockRuntimeActive() || !(e.target instanceof Element)) return;

    const row = e.target.closest<HTMLElement>('.tab-row[draggable="true"]');
    if (!row || e.target.closest('button, input, textarea, select, a, [contenteditable]')) return;
    const tabId = Number(row.id.slice('tab-row-'.length));
    tabPointerDrag.current = beginTabPointerDrag(e.nativeEvent, row, e.currentTarget, contentRef.current,
      () => { suppressDragClick.current = true; },
      point => {
        tabPointerDrag.current = null;
        clearTabDrag();
        if (!point) return;
        void sendMessage<{ ok: boolean; error?: string }>({
          type: 'MOVE_TAB_TO_NEW_WINDOW', tabId, bounds: tabWindowBounds(point),
        })
          .then(result => {
            if (!result?.ok) showToast(result?.error || '无法将标签页移到新窗口，请重试');
          })
          .catch(() => showToast('无法将标签页移到新窗口，请重试'));
      },
    );
  };

  useEffect(() => {
    if (draggedTabId === null) return;
    const sourceWorkspaceId = state?.tabs[draggedTabId]?.workspaceId ?? null;
    const sourceContainerId = sourceWorkspaceId ? `ws-card-${sourceWorkspaceId}` : 'ungrouped-card';

    const onDragOver = (e: DragEvent) => {
      if (e.clientX === 0 && e.clientY === 0) return;
      const sourceEl = document.getElementById(sourceContainerId);
      if (!sourceEl) {
        setQuickDropVisible(true);
        return;
      }
      const rect = sourceEl.getBoundingClientRect();
      const isOutside =
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom;
      if (isOutside) {
        setQuickDropVisible(true);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearTabDrag();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (e.buttons === 0) clearTabDrag();
    };

    window.addEventListener('dragover', onDragOver, true);
    window.addEventListener('dragend', clearTabDrag, true);
    window.addEventListener('mouseup', clearTabDrag, true);
    window.addEventListener('pointerup', clearTabDrag, true);
    window.addEventListener('blur', clearTabDrag);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousemove', onMouseMove, true);
    return () => {
      window.removeEventListener('dragover', onDragOver, true);
      window.removeEventListener('dragend', clearTabDrag, true);
      window.removeEventListener('mouseup', clearTabDrag, true);
      window.removeEventListener('pointerup', clearTabDrag, true);
      window.removeEventListener('blur', clearTabDrag);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove, true);
    };
  }, [draggedTabId, state]);

  useEffect(() => {
    if (draggedPanelItem === null) return;
    const clearPanelDrag = () => {
      setDraggedPanelItem(null);
      setPanelDropTarget(null);
    };
    window.addEventListener('dragend', clearPanelDrag);
    return () => window.removeEventListener('dragend', clearPanelDrag);
  }, [draggedPanelItem]);

  useEffect(() => {
    if (!addMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  const { orderedWindows, windowLabelMap } = useMemo(() => {
    const raw = state?.windows ?? [];
    const list: Array<WindowInfo & { label: string; isCurrent: boolean }> = [];
    const labelMap = new Map<number, string>();

    const sorted = [...raw].sort((a, b) => a.order - b.order);
    const currentWin =
      currentWindowId !== null ? sorted.find((w) => w.windowId === currentWindowId) : undefined;
    const others = sorted.filter((w) => w.windowId !== currentWindowId);

    if (currentWin) {
      list.push({ ...currentWin, label: '当前窗口', isCurrent: true });
      labelMap.set(currentWin.windowId, '当前窗口');
    }
    others.forEach((w, idx) => {
      const label = `窗口${toChineseNumeral(idx + 2)}`;
      list.push({ ...w, label, isCurrent: false });
      labelMap.set(w.windowId, label);
    });

    return { orderedWindows: list, windowLabelMap: labelMap };
  }, [state?.windows, currentWindowId]);

  const isMultiWindow = orderedWindows.length >= 2;

  useEffect(() => {
    if (!isMultiWindow && viewScope !== 'current') {
      setViewScope('current');
      return;
    }
    if (
      typeof viewScope === 'number' &&
      !orderedWindows.some((w) => w.windowId === viewScope)
    ) {
      setViewScope('current');
    }
  }, [isMultiWindow, orderedWindows, viewScope]);

  const viewedWindowId: number | null = useMemo(() => {
    if (currentWindowId === null) return null;
    if (viewScope === 'current') return currentWindowId;
    return viewScope;
  }, [currentWindowId, viewScope]);

  const effectiveActionWindowId: number | undefined = useMemo(() => {
    if (viewedWindowId !== null) return viewedWindowId;
    if (currentWindowId !== null) return currentWindowId;
    return undefined;
  }, [viewedWindowId, currentWindowId]);

  const { tabsByWorkspace, tabCountsByWorkspace, ungroupedTabs } = useMemo(() => {
    const map = new Map<string, TabNode[]>();
    const counts = new Map<string, number>();
    const ungrouped: TabNode[] = [];
    if (!state) return { tabsByWorkspace: map, tabCountsByWorkspace: counts, ungroupedTabs: ungrouped };

    for (const node of Object.values(state.tabs)) {
      if (node.workspaceId) {
        const arr = map.get(node.workspaceId) ?? [];
        arr.push(node);
        map.set(node.workspaceId, arr);
        counts.set(node.workspaceId, arr.length);
      } else {
        ungrouped.push(node);
      }
    }
    return { tabsByWorkspace: map, tabCountsByWorkspace: counts, ungroupedTabs: ungrouped };
  }, [state]);

  const draggedTab = useMemo(
    () => (draggedTabId !== null && state ? (state.tabs[draggedTabId] ?? null) : null),
    [draggedTabId, state]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  const scopedUngroupedTabs = useMemo(() => {
    if (isSearching) {
      const matched = ungroupedTabs.filter((t) => matchesTabQuery(t, normalizedQuery));
      if (currentWindowId !== null && isMultiWindow) {
        return [...matched].sort((a, b) => {
          const aRank = a.windowId === currentWindowId ? 0 : 1;
          const bRank = b.windowId === currentWindowId ? 0 : 1;
          return aRank - bRank;
        });
      }
      return matched;
    }
    if (viewedWindowId !== null) {
      return ungroupedTabs.filter((t) => t.windowId === viewedWindowId);
    }
    return ungroupedTabs;
  }, [ungroupedTabs, isSearching, normalizedQuery, viewedWindowId, currentWindowId, isMultiWindow]);

  type RenderPanelItem =
    | {
        kind: 'workspace';
        ws: Workspace;
        tabs: TabNode[];
        totalCount: number;
        forceActiveTab?: 'tree' | 'todos';
      }
    | {
        kind: 'widget';
        widget: PanelWidget;
      }
    | { kind: 'ungrouped' };

  const panelItems = useMemo<RenderPanelItem[]>(() => {
    if (!state) return [];
    const wsById = new Map(state.workspaces.map((ws) => [ws.id, ws]));
    const widgetById = new Map((state.widgets ?? []).map((w) => [w.id, w]));
    const order = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets ?? []);

    const result: RenderPanelItem[] = [];
    for (const ref of order) {
      if (ref.kind === 'workspace') {
        const ws = wsById.get(ref.id);
        if (!ws) continue;
        if (!isSearching && viewedWindowId !== null && ws.windowId !== null && ws.windowId !== viewedWindowId) {
          continue;
        }
        const allWsTabs = tabsByWorkspace.get(ws.id) ?? [];
        if (!isSearching) {
          result.push({
            kind: 'workspace',
            ws,
            tabs: allWsTabs,
            totalCount: allWsTabs.length,
          });
        } else {
          const nameMatched = ws.name.toLowerCase().includes(normalizedQuery);
          const matchedTabs = nameMatched
            ? allWsTabs
            : allWsTabs.filter((t) => matchesTabQuery(t, normalizedQuery));
          const todoMatched = ws.todos.some((td) =>
            td.title.toLowerCase().includes(normalizedQuery)
          );
          if (nameMatched || matchedTabs.length > 0 || todoMatched) {
            result.push({
              kind: 'workspace',
              ws,
              tabs: matchedTabs,
              totalCount: allWsTabs.length,
              forceActiveTab: matchedTabs.length === 0 && todoMatched ? 'todos' : 'tree',
            });
          }
        }
      } else if (ref.kind === 'ungrouped') {
        if (scopedUngroupedTabs.length > 0) result.push({ kind: 'ungrouped' });
      } else {
        const widget = widgetById.get(ref.id);
        if (!widget) continue;
        if (!isSearching) {
          result.push({ kind: 'widget', widget });
        } else {
          const catalog = getWidgetCatalogEntry(widget.type);
          const linkMatched =
            widget.type === 'quickLinks' &&
            widget.links.some(
              (l) =>
                l.title.toLowerCase().includes(normalizedQuery) ||
                l.url.toLowerCase().includes(normalizedQuery)
            );
          const matched =
            widget.name.toLowerCase().includes(normalizedQuery) ||
            catalog.label.toLowerCase().includes(normalizedQuery) ||
            linkMatched;
          if (matched) {
            result.push({ kind: 'widget', widget });
          }
        }
      }
    }

    // In search mode, prioritize current window workspaces over other windows
    if (isSearching && currentWindowId !== null && isMultiWindow) {
      result.sort((a, b) => {
        const aRank =
          a.kind !== 'workspace' ? 0 : a.ws.windowId === currentWindowId ? 0 : 1;
        const bRank =
          b.kind !== 'workspace' ? 0 : b.ws.windowId === currentWindowId ? 0 : 1;
        return aRank - bRank;
      });
    }

    return result;
  }, [state, tabsByWorkspace, scopedUngroupedTabs.length, isSearching, normalizedQuery, viewedWindowId, currentWindowId, isMultiWindow]);

  const visibleWorkspaces = useMemo(() => {
    const allWs = state?.workspaces ?? [];
    if (viewedWindowId === null) return allWs;
    return allWs.filter((ws) => ws.windowId === null || ws.windowId === viewedWindowId);
  }, [state?.workspaces, viewedWindowId]);

  const quickDropTargets = useMemo(() => {
    if (!state) return [];
    const targetWinId = viewedWindowId ?? currentWindowId;
    const wsById = new Map(state.workspaces.map(ws => [ws.id, ws]));
    return normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets ?? []).flatMap<QuickDropTarget>(ref => {
      if (ref.kind === 'ungrouped') return [{ kind: 'ungrouped' as const }];
      const ws = ref.kind === 'workspace' ? wsById.get(ref.id) : undefined;
      if (!ws || (targetWinId !== null && ws.windowId !== null && ws.windowId !== targetWinId)) return [];
      return [{ kind: 'workspace' as const, workspace: ws }];
    });
  }, [state, viewedWindowId, currentWindowId]);

  const currentUngroupedKey = viewedWindowId !== null ? String(viewedWindowId) : 'default';

  const currentScopeKey = String(viewScope);
  const scopeJustChanged = prevScopeRef.current !== currentScopeKey;
  useEffect(() => {
    prevScopeRef.current = currentScopeKey;
  }, [currentScopeKey]);

  // Anti-noise: mute FLIP & arrival flash while searching, switching window scope, or rendering static promo snapshots.
  const motionEnabled = !isSearching && !scopeJustChanged && !staticState;

  const panelFlipSignature = useMemo(() => {
    const ids = panelItems.map((entry) =>
      entry.kind === 'ungrouped' ? `ungrouped:${currentUngroupedKey}` :
        entry.kind === 'widget' ? `widget:${entry.widget.id}` : `ws:${entry.ws.id}`
    );
    return ids.join('|');
  }, [panelItems, currentUngroupedKey]);

  useFlipList(contentRef, panelFlipSignature, {
    enabled: motionEnabled,
    maxAnimatedItems: 16,
    duration: 230,
    exitAnimation: true,
  });

  const hasExpandedSections = useMemo(() => {
    const anyWsExpanded = visibleWorkspaces.some((ws) => !ws.collapsed);
    const ungroupedExpanded =
      scopedUngroupedTabs.length > 0 && !isUngroupedCollapsed(currentUngroupedKey);
    return anyWsExpanded || ungroupedExpanded;
  }, [
    visibleWorkspaces,
    scopedUngroupedTabs.length,
    currentUngroupedKey,
    ungroupedCollapsedByWindow,
  ]);

  const handleToggleCollapseAll = async () => {
    const nextCollapsed = hasExpandedSections;
    setUngroupedCollapsedFor(currentUngroupedKey, nextCollapsed);
    await sendMessage({
      type: 'SET_ALL_WORKSPACES_COLLAPSED',
      collapsed: nextCollapsed,
      windowId: viewedWindowId ?? undefined,
    });
  };

  const handleSearchEnter = () => {
    if (!isSearching) return;
    const firstWorkspace = panelItems.find(
      (item): item is Extract<RenderPanelItem, { kind: 'workspace' }> =>
        item.kind === 'workspace' && item.tabs.length > 0
    );
    const firstTab = firstWorkspace?.tabs[0] ?? scopedUngroupedTabs[0];
    if (firstTab) {
      sendMessage({ type: 'ACTIVATE_TAB', tabId: firstTab.tabId });
    }
  };

  const handleCreateTab = async (workspaceId: string | null, targetWindowId = effectiveActionWindowId) => {
    if (workspaceId === null) {
      setAddMenuOpen(false);
      setSearchQuery('');
      setUngroupedCollapsedFor(targetWindowId !== undefined ? String(targetWindowId) : 'default', false);
    }
    try {
      const result = await sendMessage<{ ok: boolean; tabId?: number; error?: string }>({
        type: 'CREATE_WORKSPACE_TAB', workspaceId, windowId: targetWindowId,
      });
      if (!result?.ok || result.tabId === undefined) {
        showToast(result?.error || '新建标签页失败，请重试');
        return;
      }
      if (workspaceId !== null) {
        setSearchQuery('');
        if (targetWindowId !== undefined && targetWindowId !== viewedWindowId) {
          setViewScope(targetWindowId === currentWindowId ? 'current' : targetWindowId);
        }
      }
      // State broadcasts can arrive after the message response; wait for the row.
      setPendingCreatedTabId(result.tabId);
    } catch {
      showToast('新建标签页失败，请重试');
    }
  };

  const handleLocate = async () => {
    if (viewScope !== 'current') {
      setViewScope('current');
    }
    const res = await sendMessage<{ ok: boolean; tabId?: number; workspaceId?: string | null }>({
      type: 'LOCATE_ACTIVE_TAB',
      windowId: currentWindowId ?? undefined,
    });
    if (res?.ok && res.tabId !== undefined) {
      triggerLocateEffect(res.tabId, res.workspaceId ?? null, undefined, currentWindowId ?? undefined);
    }
  };

  const handleSmartOrganize = async (targetWindowId?: number) => {
    if (smartLock.current) return;
    smartLock.current = true;
    setSmartBusy(true);
    const windowId = targetWindowId ?? effectiveActionWindowId;
    try {
      const preview = await sendMessage<{ ok: boolean; plan: SmartOrganizeGroup[] }>({ type: 'PREVIEW_SMART_ORGANIZE', windowId });
      if (!preview?.ok) throw new Error('plan failed');
      if (!preview.plan.length) {
        showToast('未发现可按规则归组的未分组标签');
        return;
      }
      const existingWsIds = new Set((state?.workspaces ?? []).map((w) => w.id));
      const res = await sendMessage<{ ok: boolean; created?: number; stale?: boolean }>({
        type: 'SMART_ORGANIZE_UNGROUPED', windowId, plan: preview.plan,
      });
      if (res?.stale) {
        showToast('标签或规则已变化，请再次点击智能整理');
      } else if (res?.ok) {
        showToast(`已创建 ${res.created ?? 0} 个工作区并移入标签`);
        fetchAppState()
          .then((fresh) => {
            const addedIds = fresh.workspaces
              .filter((w) => !existingWsIds.has(w.id))
              .map((w) => w.id);
            triggerWorkspaceAbsorb(addedIds);
          })
          .catch(() => {});
      } else {
        showToast('整理未完成，请检查标签后重试');
      }
    } catch {
      showToast('整理未完成，请检查标签后重试');
    } finally {
      smartLock.current = false;
      setSmartBusy(false);
    }
  };

  const handleMoveWorkspaceToCurrentWindow = async (ws: Workspace) => {
    if (currentWindowId === null) return;
    const res = await sendMessage<{ ok: boolean; error?: string }>({
      type: 'MOVE_WORKSPACE_TO_WINDOW',
      workspaceId: ws.id,
      targetWindowId: currentWindowId,
    });
    if (res?.ok) {
      showToast(`已将「${ws.name}」移至当前窗口`);
    } else {
      showToast(res?.error || '移动未完成，请重试');
    }
  };

  const handleDropTabOnWindowPill = async (targetWindowId: number, label: string, tabId: number) => {
    const res = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: null,
      targetParentTabId: null,
      targetWindowId,
    });
    if (res?.ok) {
      showToast(`已移至「${label}」`);
    }
  };

  const openExtensionPage = (path: string) => {
    if (demoMode) {
      showToast(path.includes('archive') ? '演示模式：归档空间入口' : '演示模式：设置页入口');
      return;
    }
    chrome.tabs.create({ url: chrome.runtime.getURL(path) });
  };

  const triggerWorkspaceAbsorb = (ids: string[]) => {
    if (!ids.length) return;
    setAbsorbedWorkspaceIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    for (const id of ids) {
      const existing = absorbTimersRef.current.get(id);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        absorbTimersRef.current.delete(id);
        setAbsorbedWorkspaceIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 480);
      absorbTimersRef.current.set(id, timer);
    }
  };

  useEffect(() => {
    const timers = absorbTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const handleQuickDropToWorkspace = async (workspace: Workspace, tabId: number) => {
    const res = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: workspace.id,
      targetParentTabId: null,
    });
    if (res?.ok) {
      triggerWorkspaceAbsorb([workspace.id]);
      showToast(`已移入「${workspace.name}」`);
    }
  };

  const handleQuickDropToUngrouped = async (tabId: number) => {
    const res = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: null,
      targetParentTabId: null,
      targetWindowId: effectiveActionWindowId,
    });
    if (res?.ok) {
      showToast('已移出到「未分组」');
    }
  };

  const handleQuickDropToNewWorkspace = async (tabId: number) => {
    const created = await sendMessage<{ ok: boolean; workspace?: Workspace }>({
      type: 'CREATE_WORKSPACE_WITH_TAB',
      tabId,
      windowId: effectiveActionWindowId,
    });
    if (!created?.ok || !created.workspace) return;
    triggerWorkspaceAbsorb([created.workspace.id]);
    showToast(`已新建「${created.workspace.name}」并移入`);
  };

  const handleDropPanelItem = async (
    source: PanelItemRef,
    target: PanelItemRef,
    position: 'before' | 'after'
  ) => {
    setDraggedPanelItem(null);
    setPanelDropTarget(null);
    if (isSamePanelItem(source, target)) {
      return;
    }
    await sendMessage({
      type: 'REORDER_PANEL_ITEM',
      item: source,
      target,
      position,
    });
  };

  const handleCreateWorkspace = async () => {
    setAddMenuOpen(false);
    await sendMessage({ type: 'CREATE_WORKSPACE', windowId: effectiveActionWindowId });
  };

  const handleCreateWidget = async (widgetType: WidgetType) => {
    setAddMenuOpen(false);
    await sendMessage({ type: 'CREATE_WIDGET', widgetType });
  };

  const renderWidgetItem = (widget: PanelWidget) => {
    const itemRef: PanelItemRef = { kind: 'widget', id: widget.id };
    const dropPos =
      panelDropTarget && isSamePanelItem(panelDropTarget.item, itemRef)
        ? panelDropTarget.position
        : null;
    const commonWidgetProps = {
      draggedPanelItem,
      dropPosition: dropPos,
      canDrag: !isSearching,
      onDragStartPanelItem: (ref: PanelItemRef) => {
        setDraggedPanelItem(ref);
        setPanelDropTarget(null);
      },
      onDragEndPanelItem: () => {
        setDraggedPanelItem(null);
        setPanelDropTarget(null);
      },
      onDragOverPanelItem: (target: PanelItemRef, position: 'before' | 'after') => {
        setPanelDropTarget((prev) =>
          prev && isSamePanelItem(prev.item, target) && prev.position === position
            ? prev
            : { item: target, position }
        );
      },
      onDragLeavePanelItem: (target: PanelItemRef) => {
        setPanelDropTarget((prev) =>
          prev && isSamePanelItem(prev.item, target) ? null : prev
        );
      },
      onDropPanelItem: handleDropPanelItem,
    };

    if (widget.type === 'quickLinks') {
      return (
        <QuickLinksWidget
          key={`wgt-${widget.id}`}
          widget={widget}
          allTabs={state?.tabs ?? {}}
          draggedTabId={draggedTabId}
          onDragEndTab={clearTabDrag}
          onShowToast={showToast}
          {...commonWidgetProps}
        />
      );
    }

    return (
      <SedentaryWidget
        key={`wgt-${widget.id}`}
        widget={widget}
        onShowToast={showToast}
        {...commonWidgetProps}
      />
    );
  };

  const renderWorkspaceItem = (
    entry: Extract<RenderPanelItem, { kind: 'workspace' }>,
    showSearchBadge = false
  ) => {
    const itemRef: PanelItemRef = { kind: 'workspace', id: entry.ws.id };
    const dropPos =
      panelDropTarget && isSamePanelItem(panelDropTarget.item, itemRef)
        ? panelDropTarget.position
        : null;
    const isOtherWindow =
      currentWindowId !== null &&
      entry.ws.windowId !== null &&
      entry.ws.windowId !== currentWindowId;
    const wsBadge =
      showSearchBadge && isOtherWindow && entry.ws.windowId !== null
        ? windowLabelMap.get(entry.ws.windowId)
        : undefined;

    return (
      <WorkspaceCard
        positionLocks={positionLocks}
        key={`ws-${entry.ws.id}`}
        workspace={entry.ws}
        tabs={entry.tabs}
        totalTabCount={isSearching ? entry.totalCount : undefined}
        currentWindowId={currentWindowId}
        windowBadge={wsBadge}
        windowLabelMap={windowLabelMap}
        showTabWindowBadges={false}
        locatedTabId={locatedTabId}
        locatedWorkspaceId={locatedWorkspaceId}
        isAbsorbing={absorbedWorkspaceIds.has(entry.ws.id)}
        motionEnabled={motionEnabled}
        onAbsorbWorkspace={(id) => triggerWorkspaceAbsorb([id])}
        draggedTabId={draggedTabId}
        draggedDivider={draggedDivider}
        draggedPanelItem={draggedPanelItem}
        panelDropPosition={dropPos}
        canDragWorkspace={!isSearching}
        recentTagEmojis={state?.recentTagEmojis}
        forceExpanded={isSearching}
        hideDividers={isSearching}
        forceActiveTab={entry.forceActiveTab}
        forceMenuOpen={forceOpenMenuWorkspaceId === entry.ws.id}
        inlineActionsTabId={demoMode ? demoInlineActionsTabId : undefined}
        onMoveToCurrentWindow={
          isOtherWindow ? () => handleMoveWorkspaceToCurrentWindow(entry.ws) : undefined
        }
        onDragStartTab={startTabDrag}
        onDragEndTab={clearTabDrag}
        onDragStartDivider={(workspaceId, dividerId) =>
          setDraggedDivider({ workspaceId, dividerId })
        }
        onDragEndDivider={() => setDraggedDivider(null)}
        onDragStartPanelItem={(ref) => {
          setDraggedPanelItem(ref);
          setPanelDropTarget(null);
        }}
        onDragEndPanelItem={() => {
          setDraggedPanelItem(null);
          setPanelDropTarget(null);
        }}
        onDragOverPanelItem={(target, position) => {
          setPanelDropTarget((prev) =>
            prev && isSamePanelItem(prev.item, target) && prev.position === position
              ? prev
              : { item: target, position }
          );
        }}
        onDragLeavePanelItem={(target) => {
          setPanelDropTarget((prev) =>
            prev && isSamePanelItem(prev.item, target) ? null : prev
          );
        }}
        onDropPanelItem={handleDropPanelItem}
        onCreateTab={() => void handleCreateTab(entry.ws.id, entry.ws.windowId ?? undefined)}
        hasDeepSeekKey={Boolean(state?.settings.deepseekApiKey?.trim())}
        onOpenAiSettings={() => openExtensionPage('options.html#ai-organize')}
        onShowToast={showToast}
      />
    );
  };

  const renderUngroupedSection = (
    tabs: TabNode[],
    totalUngroupedCount: number,
    targetWindowId: number | undefined,
    winKey: string,
    showTabBadges = false
  ) => {
    if (tabs.length === 0) return null;
    const collapsed = isUngroupedCollapsed(winKey);
    const tree = buildTabTree(tabs);
    const itemRef: PanelItemRef = { kind: 'ungrouped', id: 'ungrouped' };
    const isDraggingSelf = isSamePanelItem(draggedPanelItem, itemRef);
    const dropPosition = panelDropTarget && isSamePanelItem(panelDropTarget.item, itemRef)
      ? panelDropTarget.position : null;

    return (
      <section
        key={`ungrouped-${winKey}`}
        id={winKey === currentUngroupedKey ? 'ungrouped-card' : `ungrouped-card-${winKey}`}
        data-flip-key={`ungrouped:${winKey}`}
        className={[
          'ungrouped-card',
          isDraggingSelf ? 'is-dragging-ws' : '',
          dropPosition === 'before' ? 'ws-drop-before' : '',
          dropPosition === 'after' ? 'ws-drop-after' : '',
        ].filter(Boolean).join(' ')}
        data-ws-color="blue"
        onDragOver={(e) => {
          if (draggedPanelItem) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (!isDraggingSelf) {
              const rect = e.currentTarget.getBoundingClientRect();
              const position = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
              setPanelDropTarget({ item: itemRef, position });
            }
            return;
          }
          if (draggedTabId !== null) e.preventDefault();
        }}
        onDragLeave={(e) => {
          if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) return;
          setPanelDropTarget(prev => prev && isSamePanelItem(prev.item, itemRef) ? null : prev);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const source = parsePanelItem(e.dataTransfer.getData(PANEL_ITEM_MIME)) ?? draggedPanelItem;
          if (source) {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const position = dropPosition ?? (e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
            void handleDropPanelItem(source, itemRef, position);
            return;
          }
          const raw = e.dataTransfer.getData('text/plain');
          const sourceId = Number(raw) || draggedTabId;
          if (sourceId) {
            sendMessage({
              type: 'MOVE_TAB',
              tabId: sourceId,
              targetWorkspaceId: null,
              targetParentTabId: null,
              targetWindowId,
            });
          }
          clearTabDrag();
        }}
      >
        <div
          className={`ungrouped-header ${!isSearching ? 'is-draggable' : ''}`}
          draggable={!isSearching}
          title={!isSearching ? '拖动标题调整未分组位置' : undefined}
          onDragStart={(e) => {
            const target = e.target as HTMLElement;
            if (isSearching || target.closest('.ungrouped-actions')) {
              e.preventDefault();
              return;
            }
            e.stopPropagation();
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData(PANEL_ITEM_MIME, serializePanelItem(itemRef));
            setDraggedPanelItem(itemRef);
            setPanelDropTarget(null);
          }}
          onDragEnd={() => {
            setDraggedPanelItem(null);
            setPanelDropTarget(null);
          }}
        >
          <button
            className="ungrouped-title"
            onClick={() => toggleUngroupedCollapsedFor(winKey)}
          >
            <span className="disclosure-chevron" data-open={String(isSearching || !collapsed)}>
              <ChevronRight size={14} />
            </span>
            <span>
              未分组 (
              {isSearching && tabs.length !== totalUngroupedCount
                ? `${tabs.length}/${totalUngroupedCount}`
                : tabs.length}
              )
            </span>
          </button>
          {!isSearching && (
            <div className="ungrouped-actions">
              <button
                className="icon-btn icon-btn-sm"
                title="在未分组中新建标签页"
                onClick={() => void handleCreateTab(null, targetWindowId)}
              >
                <Plus size={14} />
              </button>
              <button
                className="icon-btn icon-btn-sm"
                title="智能整理"
                aria-label="智能整理未分组标签"
                disabled={smartBusy}
                onClick={() => handleSmartOrganize(targetWindowId)}
              >
                <Sparkles size={14} />
              </button>
              <button className="icon-btn icon-btn-sm" title="如何分配工作区" aria-label="如何分配工作区"
                onClick={() => setSmartHelpOpen(true)}>
                <CircleHelp size={14} />
              </button>
            </div>
          )}
        </div>

        <Collapsible open={isSearching || !collapsed}>
          <div className="ws-body">
            <TabTree
              positionLocks={positionLocks}
              items={tree}
              workspaceId={null}
              currentWindowId={currentWindowId}
              windowLabelMap={windowLabelMap}
              showWindowBadge={showTabBadges}
              locatedTabId={locatedTabId}
              draggedTabId={draggedTabId}
              forceExpanded={isSearching}
              motionEnabled={motionEnabled}
              recentTagEmojis={state?.recentTagEmojis}
              onDragStartTab={startTabDrag}
              onDragEndTab={clearTabDrag}
            />
          </div>
        </Collapsible>
      </section>
    );
  };

  if (isIncognitoWindow) {
    return (
      <div className="sp-shell">
        <div className="sp-incognito-notice">
          <ShieldAlert size={28} />
          <div className="sp-incognito-title">无痕窗口已隔离</div>
          <div className="sp-incognito-desc">
            为保护隐私，TabSpace 不会在无痕窗口中展示普通窗口的工作区，也不会将无痕浏览标签写入归档或本地记录。
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`sp-shell ${embedded ? 'is-embedded' : ''}`}
      onPointerDown={handleTabPointerDown}
      onClickCapture={e => {
        if (!suppressDragClick.current || e.detail === 0) return;
        suppressDragClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <header className="sp-header">
        <div className="sp-header-row" ref={toolbarLayoutRef}>
          <div className="sp-search-bar" title="搜索标签页、链接、标签或工作区 (⌘K)">
            <Search size={13} className="sp-search-icon" />
            <input
              ref={searchInputRef}
              className="sp-search-input"
              placeholder="搜索…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (searchQuery) {
                    setSearchQuery('');
                  } else {
                    e.currentTarget.blur();
                  }
                } else if (e.key === 'Enter') {
                  handleSearchEnter();
                }
              }}
            />
            {searchQuery && (
              <button
                className="sp-search-clear"
                title="清空搜索"
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="sp-actions">
            <button
              data-toolbar-key="undo"
              className="icon-btn"
              aria-label={state?.history?.undoLabel ? `撤回：${state.history.undoLabel}` : '撤回'}
              title={state?.history?.undoLabel ? `撤回：${state.history.undoLabel} (⌘Z / Ctrl+Z)` : '暂无可撤回的操作'}
              disabled={!state?.history?.undoLabel || state.history.busy || historyPending}
              onClick={() => void handleHistory('UNDO')}
            ><Undo2 size={15} /></button>
            <button
              data-toolbar-key="redo"
              className="icon-btn"
              aria-label={state?.history?.redoLabel ? `重做：${state.history.redoLabel}` : '重做'}
              title={state?.history?.redoLabel ? `重做：${state.history.redoLabel} (⌘⇧Z / Ctrl+Shift+Z)` : '暂无可重做的操作'}
              disabled={!state?.history?.redoLabel || state.history.busy || historyPending}
              onClick={() => void handleHistory('REDO')}
            ><Redo2 size={15} /></button>
            <button
              data-toolbar-key="collapse"
              className="icon-btn"
              title={hasExpandedSections ? '全部折叠工作区' : '全部展开工作区'}
              onClick={handleToggleCollapseAll}
            >
              {hasExpandedSections ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
            </button>
            <PlayingTabsButton tabs={state?.tabs} presence={playingPresence} onShowToast={showToast} />
            <button
              data-toolbar-key="locate"
              className="icon-btn"
              title="定位当前标签所在工作区"
              onClick={handleLocate}
            >
              <LocateFixed size={15} />
            </button>
            <RecentTabsButton
              recentTabIds={currentWindowId === null ? undefined : state?.recentReturnTabs?.[currentWindowId]}
              tabs={state?.tabs}
              workspaces={state?.workspaces}
              currentWindowId={currentWindowId}
              onShowToast={showToast}
            />
            <div className="sp-add-wrap" ref={addMenuRef} data-toolbar-key="add">
              <button
                className={`icon-btn ${showAddMenu ? 'is-active' : ''}`}
                title="新建标签页、工作区或小组件"
                onClick={() => setAddMenuOpen((v) => !v)}
              >
                <Plus size={16} />
              </button>
              {addMenuPresence.mounted && (
                <div className="popover-menu sp-add-menu" data-presence={addMenuPresence.state}>
                  <button className="popover-item" onClick={() => void handleCreateTab(null)}>
                    <Plus size={13} />
                    <span>新建标签页</span>
                  </button>
                  <button className="popover-item" onClick={handleCreateWorkspace}>
                    <LayoutGrid size={13} />
                    <span>新建工作区</span>
                  </button>
                  <div className="popover-divider" />
                  <div className="popover-section-label">小组件</div>
                  {WIDGET_CATALOG.map((item) => (
                    <button
                      key={item.type}
                      className="popover-item"
                      onClick={() => handleCreateWidget(item.type)}
                    >
                      {item.type === 'quickLinks' ? <Link2 size={13} /> : <PersonStanding size={13} />}
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              className="icon-btn"
              title="归档"
              data-toolbar-key="archive"
              onClick={() => openExtensionPage('archive.html')}
            >
              <Archive size={15} />
            </button>
            <button
              className="icon-btn"
              title="设置"
              data-toolbar-key="settings"
              onClick={() => openExtensionPage('options.html')}
            >
              <Settings size={15} />
            </button>
          </div>
        </div>

        {isMultiWindow && !isSearching && (
          <div className="sp-window-strip" role="tablist" aria-label="浏览器窗口切换">
            {orderedWindows.map((win) => {
              const isSelected =
                (win.isCurrent && viewScope === 'current') || viewScope === win.windowId;
              const isDropTarget = dragOverWindowId === win.windowId;
              return (
                <button
                  key={win.windowId}
                  role="tab"
                  aria-selected={isSelected}
                  className={[
                    'sp-window-pill',
                    isSelected ? 'is-active' : '',
                    isDropTarget ? 'is-drop-target' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  title={
                    win.activeTabTitle
                      ? `${win.label} · 当前标签：${win.activeTabTitle}`
                      : win.label
                  }
                  onClick={() => setViewScope(win.isCurrent ? 'current' : win.windowId)}
                  onDragOver={(e) => {
                    if (draggedTabId === null) return;
                    e.preventDefault();
                    if (dragOverWindowId !== win.windowId) {
                      setDragOverWindowId(win.windowId);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    if (dragOverWindowId === win.windowId) {
                      setDragOverWindowId(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const raw = e.dataTransfer.getData('text/plain');
                    const sourceId = Number(raw) || draggedTabId;
                    setDragOverWindowId(null);
                    if (sourceId) {
                      handleDropTabOnWindowPill(win.windowId, win.label, sourceId);
                    }
                    clearTabDrag();
                  }}
                >
                  <span>{win.label}</span>
                  <span className="sp-window-pill-count">{win.tabCount}</span>
                </button>
              );
            })}
          </div>
        )}
      </header>

      <div className="sp-body-row">
        <main className="sp-content" ref={contentRef}>
          {!staticState && <StorageNotice />}
        {!isSearching && state && panelItems.length === 0 && scopedUngroupedTabs.length === 0 && (
          <div className="ws-empty" style={{ paddingTop: 28 }}>
            暂无工作区或小组件，点击右上角「+」新建，或直接拖入标签页
          </div>
        )}

        {isSearching && panelItems.length === 0 && scopedUngroupedTabs.length === 0 && (
          <div className="ws-empty" style={{ paddingTop: 28 }}>
            未找到与「{searchQuery.trim()}」匹配的标签页、工作区或小组件
          </div>
        )}

        {panelItems.map((entry) => {
          if (entry.kind === 'ungrouped') {
            return renderUngroupedSection(
              scopedUngroupedTabs,
              isSearching ? ungroupedTabs.length : scopedUngroupedTabs.length,
              effectiveActionWindowId,
              currentUngroupedKey,
              isSearching && isMultiWindow
            );
          }
          if (entry.kind === 'widget') return renderWidgetItem(entry.widget);
          return renderWorkspaceItem(entry, isSearching && isMultiWindow);
        })}
        </main>

        <QuickDropDock
          draggedTab={
            quickDropVisible ? draggedTab :
              demoMode && demoQuickDropTabId ? state?.tabs[demoQuickDropTabId] ?? null : null
          }
          targets={quickDropTargets}
          tabCountsByWorkspace={tabCountsByWorkspace}
          onDropToWorkspace={handleQuickDropToWorkspace}
          onDropToUngrouped={handleQuickDropToUngrouped}
          onDropToNewWorkspace={handleQuickDropToNewWorkspace}
          onDragCleanup={clearTabDrag}
        />
      </div>

      {smartHelpOpen && <SmartOrganizeDialog onClose={() => setSmartHelpOpen(false)} />}
      {toastPresence.mounted && (
        <div className="sp-toast" data-presence={toastPresence.state}>
          {toast ?? lastToastRef.current}
        </div>
      )}
    </div>
  );
};
