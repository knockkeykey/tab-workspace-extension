import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  LayoutGrid,
  Link2,
  LocateFixed,
  Plus,
  Search,
  Settings,
  Sparkles,
  Timer,
  X,
} from 'lucide-react';
import { fetchAppState, sendMessage, subscribeEvents } from '../shared/runtime';
import { getEffectiveTag } from '../shared/tagEngine';
import { applyTheme } from '../shared/theme';
import { buildTabTree } from '../shared/tree';
import type { AppState, PanelItemRef, PanelWidget, TabNode, WidgetType, Workspace } from '../shared/types';
import {
  getWidgetCatalogEntry,
  isSamePanelItem,
  normalizePanelOrder,
  POMODORO_PHASE_LABELS,
  WIDGET_CATALOG,
} from '../shared/widgets';
import { playPomodoroChime, PomodoroWidget } from './components/PomodoroWidget';
import { QuickDropDock } from './components/QuickDropDock';
import { QuickLinksWidget } from './components/QuickLinksWidget';
import { TabTree } from './components/TabTree';
import { WorkspaceCard } from './components/WorkspaceCard';
import './sidepanel.css';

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
}

export const App: React.FC<SidePanelAppProps> = ({
  embedded = false,
  demoMode = false,
  staticState,
  initialSearchQuery = '',
  forceOpenMenuWorkspaceId,
}) => {
  const [state, setState] = useState<AppState | null>(staticState ?? null);
  const [ungroupedCollapsed, setUngroupedCollapsed] = useState(false);
  const [locatedTabId, setLocatedTabId] = useState<number | null>(null);
  const [locatedWorkspaceId, setLocatedWorkspaceId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draggedTabId, setDraggedTabId] = useState<number | null>(null);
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
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const locateTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (staticState) {
      setState(staticState);
    }
  }, [staticState]);

  const showToast = (text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  };

  const triggerLocateEffect = (tabId: number, workspaceId: string | null, toastText?: string) => {
    if (workspaceId === null) setUngroupedCollapsed(false);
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
        triggerLocateEffect(evt.tabId, evt.workspaceId, evt.toast);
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
      } else if (evt.type === 'POMODORO_FINISHED') {
        if (evt.soundEnabled) playPomodoroChime();
        const finishedLabel = POMODORO_PHASE_LABELS[evt.finishedPhase];
        const nextLabel = POMODORO_PHASE_LABELS[evt.nextPhase];
        showToast(`${evt.widgetName}：${finishedLabel}结束，下一阶段 ${nextLabel}`);
      }
    });
  }, [staticState, embedded]);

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
      };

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
    return result;
  }, [state, tabsByWorkspace, isSearching, normalizedQuery]);

  const filteredUngroupedTabs = useMemo(() => {
    if (!isSearching) return ungroupedTabs;
    return ungroupedTabs.filter((t) => matchesTabQuery(t, normalizedQuery));
  }, [ungroupedTabs, isSearching, normalizedQuery]);

  const ungroupedTree = useMemo(
    () => buildTabTree(filteredUngroupedTabs),
    [filteredUngroupedTabs]
  );

  const hasExpandedSections = useMemo(() => {
    const anyWsExpanded = (state?.workspaces ?? []).some((ws) => !ws.collapsed);
    const ungroupedExpanded = ungroupedTabs.length > 0 && !ungroupedCollapsed;
    return anyWsExpanded || ungroupedExpanded;
  }, [state, ungroupedTabs.length, ungroupedCollapsed]);

  const handleToggleCollapseAll = async () => {
    const nextCollapsed = hasExpandedSections;
    setUngroupedCollapsed(nextCollapsed);
    await sendMessage({
      type: 'SET_ALL_WORKSPACES_COLLAPSED',
      collapsed: nextCollapsed,
    });
  };

  const handleSearchEnter = () => {
    if (!isSearching) return;
    const firstWorkspace = panelItems.find(
      (item): item is Extract<RenderPanelItem, { kind: 'workspace' }> =>
        item.kind === 'workspace' && item.tabs.length > 0
    );
    const firstTab = firstWorkspace?.tabs[0] ?? filteredUngroupedTabs[0];
    if (firstTab) {
      sendMessage({ type: 'ACTIVATE_TAB', tabId: firstTab.tabId });
    }
  };

  const handleLocate = async () => {
    const res = await sendMessage<{ ok: boolean; tabId?: number; workspaceId?: string | null }>({
      type: 'LOCATE_ACTIVE_TAB',
    });
    if (res?.ok && res.tabId !== undefined) {
      triggerLocateEffect(res.tabId, res.workspaceId ?? null);
    }
  };

  const handleSmartOrganize = async () => {
    const res = await sendMessage<{ ok: boolean; created?: number }>({
      type: 'SMART_ORGANIZE_UNGROUPED',
    });
    if (res?.created && res.created > 0) {
      showToast(`已智能创建 ${res.created} 个工作区`);
    } else {
      showToast('未发现可按规则归组的未分组标签');
    }
  };

  const openExtensionPage = (path: string) => {
    if (demoMode) {
      showToast(path.includes('archive') ? '演示模式：归档空间入口' : '演示模式：设置页入口');
      return;
    }
    chrome.tabs.create({ url: chrome.runtime.getURL(path) });
  };

  const handleQuickDropToWorkspace = async (workspace: Workspace, tabId: number) => {
    const res = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: workspace.id,
      targetParentTabId: null,
    });
    if (res?.ok) {
      showToast(`已移入「${workspace.name}」`);
    }
  };

  const handleQuickDropToUngrouped = async (tabId: number) => {
    const res = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: null,
      targetParentTabId: null,
    });
    if (res?.ok) {
      showToast('已移出到「未分组」');
    }
  };

  const handleQuickDropToNewWorkspace = async (tabId: number) => {
    const created = await sendMessage<{ ok: boolean; workspace?: Workspace }>({
      type: 'CREATE_WORKSPACE',
    });
    if (!created?.ok || !created.workspace) return;
    const moved = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: created.workspace.id,
      targetParentTabId: null,
    });
    if (moved?.ok) {
      showToast(`已新建「${created.workspace.name}」并移入`);
    }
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
    await sendMessage({ type: 'CREATE_WORKSPACE' });
  };

  const handleCreateWidget = async (widgetType: WidgetType) => {
    setAddMenuOpen(false);
    await sendMessage({ type: 'CREATE_WIDGET', widgetType });
  };

  return (
    <div className={`sp-shell ${embedded ? 'is-embedded' : ''}`}>
      <header className="sp-header">
        <div className="sp-header-row">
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
              className="icon-btn"
              title={hasExpandedSections ? '全部折叠工作区' : '全部展开工作区'}
              onClick={handleToggleCollapseAll}
            >
              {hasExpandedSections ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
            </button>
            <button
              className="icon-btn"
              title="定位当前标签所在工作区"
              onClick={handleLocate}
            >
              <LocateFixed size={15} />
            </button>
            <div className="sp-add-wrap" ref={addMenuRef}>
              <button
                className={`icon-btn ${addMenuOpen ? 'is-active' : ''}`}
                title="新建工作区或小组件"
                onClick={() => setAddMenuOpen((v) => !v)}
              >
                <Plus size={16} />
              </button>
              {addMenuOpen && (
                <div className="popover-menu sp-add-menu">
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
                      {item.type === 'quickLinks' ? <Link2 size={13} /> : <Timer size={13} />}
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              className="icon-btn"
              title="归档"
              onClick={() => openExtensionPage('archive.html')}
            >
              <Archive size={15} />
            </button>
            <button
              className="icon-btn"
              title="设置"
              onClick={() => openExtensionPage('options.html')}
            >
              <Settings size={15} />
            </button>
          </div>
        </div>
      </header>

      <div className="sp-body-row">
        <main className="sp-content">
        {!isSearching && state && panelItems.length === 0 && (
          <div className="ws-empty" style={{ paddingTop: 28 }}>
            暂无工作区或小组件，点击右上角「+」新建，或直接拖入标签页
          </div>
        )}

        {isSearching && panelItems.length === 0 && filteredUngroupedTabs.length === 0 && (
          <div className="ws-empty" style={{ paddingTop: 28 }}>
            未找到与「{searchQuery.trim()}」匹配的标签页、工作区或小组件
          </div>
        )}

        {panelItems.map((entry) => {
          const itemRef: PanelItemRef =
            entry.kind === 'workspace'
              ? { kind: 'workspace', id: entry.ws.id }
              : { kind: 'widget', id: entry.widget.id };
          const dropPos =
            panelDropTarget && isSamePanelItem(panelDropTarget.item, itemRef)
              ? panelDropTarget.position
              : null;

          if (entry.kind === 'widget') {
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

            if (entry.widget.type === 'quickLinks') {
              return (
                <QuickLinksWidget
                  key={`wgt-${entry.widget.id}`}
                  widget={entry.widget}
                  allTabs={state?.tabs ?? {}}
                  draggedTabId={draggedTabId}
                  onDragEndTab={clearTabDrag}
                  onShowToast={showToast}
                  {...commonWidgetProps}
                />
              );
            }

            return (
              <PomodoroWidget
                key={`wgt-${entry.widget.id}`}
                widget={entry.widget}
                {...commonWidgetProps}
              />
            );
          }

          return (
            <WorkspaceCard
              key={`ws-${entry.ws.id}`}
              workspace={entry.ws}
              tabs={entry.tabs}
              totalTabCount={isSearching ? entry.totalCount : undefined}
              locatedTabId={locatedTabId}
              locatedWorkspaceId={locatedWorkspaceId}
              draggedTabId={draggedTabId}
              draggedDivider={draggedDivider}
              draggedPanelItem={draggedPanelItem}
              panelDropPosition={dropPos}
              canDragWorkspace={!isSearching}
              forceExpanded={isSearching}
              hideDividers={isSearching}
              forceActiveTab={entry.forceActiveTab}
              forceMenuOpen={forceOpenMenuWorkspaceId === entry.ws.id}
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
              onShowToast={showToast}
            />
          );
        })}

        {filteredUngroupedTabs.length > 0 && (
          <section
            id="ungrouped-card"
            className="ungrouped-card"
            data-ws-color="blue"
            onDragOver={(e) => {
              if (draggedTabId !== null) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const raw = e.dataTransfer.getData('text/plain');
              const sourceId = Number(raw) || draggedTabId;
              if (sourceId) {
                sendMessage({
                  type: 'MOVE_TAB',
                  tabId: sourceId,
                  targetWorkspaceId: null,
                  targetParentTabId: null,
                });
              }
              clearTabDrag();
            }}
          >
            <div className="ungrouped-header">
              <button
                className="ungrouped-title"
                onClick={() => setUngroupedCollapsed((v) => !v)}
              >
                {!isSearching && ungroupedCollapsed ? (
                  <ChevronRight size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
                <span>
                  未分组 (
                  {isSearching && filteredUngroupedTabs.length !== ungroupedTabs.length
                    ? `${filteredUngroupedTabs.length}/${ungroupedTabs.length}`
                    : filteredUngroupedTabs.length}
                  )
                </span>
              </button>
              {!isSearching && (
                <div className="ungrouped-actions">
                  <button
                    className="icon-btn icon-btn-sm"
                    title="在未分组中新建标签页"
                    onClick={() => {
                      setUngroupedCollapsed(false);
                      sendMessage({ type: 'CREATE_WORKSPACE_TAB', workspaceId: null });
                    }}
                  >
                    <Plus size={14} />
                  </button>
                  <button
                    className="smart-btn"
                    title="按标签规则将未分组标签归入新工作区"
                    onClick={handleSmartOrganize}
                  >
                    <Sparkles size={12} />
                    <span>智能整理</span>
                  </button>
                </div>
              )}
            </div>

            {(isSearching || !ungroupedCollapsed) && (
              <div className="ws-body">
                <TabTree
                  items={ungroupedTree}
                  workspaceId={null}
                  locatedTabId={locatedTabId}
                  draggedTabId={draggedTabId}
                  forceExpanded={isSearching}
                  onDragStartTab={startTabDrag}
                  onDragEndTab={clearTabDrag}
                />
              </div>
            )}
          </section>
        )}
        </main>

        <QuickDropDock
          draggedTab={quickDropVisible ? draggedTab : null}
          workspaces={state?.workspaces ?? []}
          tabCountsByWorkspace={tabCountsByWorkspace}
          onDropToWorkspace={handleQuickDropToWorkspace}
          onDropToUngrouped={handleQuickDropToUngrouped}
          onDropToNewWorkspace={handleQuickDropToNewWorkspace}
          onDragCleanup={clearTabDrag}
        />
      </div>

      {toast && <div className="sp-toast">{toast}</div>}
    </div>
  );
};
