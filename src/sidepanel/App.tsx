import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  LocateFixed,
  Plus,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { fetchAppState, sendMessage, subscribeEvents } from '../shared/runtime';
import { getEffectiveTag } from '../shared/tagEngine';
import { applyTheme } from '../shared/theme';
import { buildTabTree } from '../shared/tree';
import type { AppState, TabNode, Workspace } from '../shared/types';
import { QuickDropDock } from './components/QuickDropDock';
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

export const App: React.FC = () => {
  const [state, setState] = useState<AppState | null>(null);
  const [ungroupedCollapsed, setUngroupedCollapsed] = useState(false);
  const [locatedTabId, setLocatedTabId] = useState<number | null>(null);
  const [locatedWorkspaceId, setLocatedWorkspaceId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draggedTabId, setDraggedTabId] = useState<number | null>(null);
  const [draggedDivider, setDraggedDivider] = useState<{
    workspaceId: string;
    dividerId: string;
  } | null>(null);
  const [draggedWorkspaceId, setDraggedWorkspaceId] = useState<string | null>(null);
  const [workspaceDropTarget, setWorkspaceDropTarget] = useState<{
    workspaceId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const locateTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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
    fetchAppState()
      .then((s) => {
        setState(s);
        applyTheme(s.settings.theme);
      })
      .catch(() => {});
    return subscribeEvents((evt) => {
      if (evt.type === 'STATE_UPDATED') {
        setState(evt.state);
        applyTheme(evt.state.settings.theme);
      } else if (evt.type === 'LOCATE_TAB_EFFECT') {
        triggerLocateEffect(evt.tabId, evt.workspaceId, evt.toast);
      }
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (draggedTabId === null) return;
    const clearDrag = () => setDraggedTabId(null);
    window.addEventListener('dragend', clearDrag);
    return () => window.removeEventListener('dragend', clearDrag);
  }, [draggedTabId]);

  useEffect(() => {
    if (draggedWorkspaceId === null) return;
    const clearWsDrag = () => {
      setDraggedWorkspaceId(null);
      setWorkspaceDropTarget(null);
    };
    window.addEventListener('dragend', clearWsDrag);
    return () => window.removeEventListener('dragend', clearWsDrag);
  }, [draggedWorkspaceId]);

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

  const filteredWorkspaces = useMemo(() => {
    const list = state?.workspaces ?? [];
    if (!isSearching) {
      return list.map((ws) => ({
        ws,
        tabs: tabsByWorkspace.get(ws.id) ?? [],
        totalCount: (tabsByWorkspace.get(ws.id) ?? []).length,
        forceActiveTab: undefined as 'tree' | 'todos' | undefined,
      }));
    }

    const result: Array<{
      ws: Workspace;
      tabs: TabNode[];
      totalCount: number;
      forceActiveTab?: 'tree' | 'todos';
    }> = [];

    for (const ws of list) {
      const allWsTabs = tabsByWorkspace.get(ws.id) ?? [];
      const nameMatched = ws.name.toLowerCase().includes(normalizedQuery);
      const matchedTabs = nameMatched
        ? allWsTabs
        : allWsTabs.filter((t) => matchesTabQuery(t, normalizedQuery));
      const todoMatched = ws.todos.some((td) =>
        td.title.toLowerCase().includes(normalizedQuery)
      );

      if (nameMatched || matchedTabs.length > 0 || todoMatched) {
        result.push({
          ws,
          tabs: matchedTabs,
          totalCount: allWsTabs.length,
          forceActiveTab: matchedTabs.length === 0 && todoMatched ? 'todos' : 'tree',
        });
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

  const toggleSearch = () => {
    if (searchOpen) {
      setSearchOpen(false);
      setSearchQuery('');
    } else {
      setSearchOpen(true);
      window.setTimeout(() => searchInputRef.current?.focus(), 0);
    }
  };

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
    const firstTab =
      filteredWorkspaces.find((item) => item.tabs.length > 0)?.tabs[0] ??
      filteredUngroupedTabs[0];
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

  const handleDropWorkspace = async (
    sourceWorkspaceId: string,
    targetWorkspaceId: string,
    position: 'before' | 'after'
  ) => {
    setDraggedWorkspaceId(null);
    setWorkspaceDropTarget(null);
    if (!sourceWorkspaceId || !targetWorkspaceId || sourceWorkspaceId === targetWorkspaceId) {
      return;
    }
    await sendMessage({
      type: 'REORDER_WORKSPACE',
      workspaceId: sourceWorkspaceId,
      targetWorkspaceId,
      position,
    });
  };

  return (
    <div className="sp-shell">
      <header className="sp-header">
        <div className="sp-header-row">
          <div className="sp-brand">
            <span className="sp-brand-dot" />
            <span>TabSpace</span>
          </div>

          <div className="sp-actions">
            <button
              className={`icon-btn ${searchOpen ? 'is-active' : ''}`}
              title="搜索标签页与工作区 (⌘K)"
              onClick={toggleSearch}
            >
              <Search size={15} />
            </button>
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
            <button
              className="icon-btn"
              title="新建工作区"
              onClick={() => sendMessage({ type: 'CREATE_WORKSPACE' })}
            >
              <Plus size={16} />
            </button>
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

        {searchOpen && (
          <div className="sp-search-bar">
            <Search size={13} className="sp-search-icon" />
            <input
              ref={searchInputRef}
              className="sp-search-input"
              placeholder="搜索标签页、链接、标签或工作区…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchQuery('');
                  setSearchOpen(false);
                } else if (e.key === 'Enter') {
                  handleSearchEnter();
                }
              }}
            />
            <button
              className="sp-search-clear"
              title={searchQuery ? '清空搜索' : '关闭搜索'}
              onClick={() => {
                if (searchQuery) {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                } else {
                  setSearchOpen(false);
                }
              }}
            >
              <X size={13} />
            </button>
          </div>
        )}
      </header>

      <div className="sp-body-row">
        <main className="sp-content">
        {!isSearching && state && state.workspaces.length === 0 && (
          <div className="ws-empty" style={{ paddingTop: 28 }}>
            暂无工作区，点击右上角「+」新建，或直接拖入标签页
          </div>
        )}

        {isSearching && filteredWorkspaces.length === 0 && filteredUngroupedTabs.length === 0 && (
          <div className="ws-empty" style={{ paddingTop: 28 }}>
            未找到与「{searchQuery.trim()}」匹配的标签页或工作区
          </div>
        )}

        {filteredWorkspaces.map(({ ws, tabs, totalCount, forceActiveTab }) => (
          <WorkspaceCard
            key={ws.id}
            workspace={ws}
            tabs={tabs}
            totalTabCount={isSearching ? totalCount : undefined}
            locatedTabId={locatedTabId}
            locatedWorkspaceId={locatedWorkspaceId}
            draggedTabId={draggedTabId}
            draggedDivider={draggedDivider}
            draggedWorkspaceId={draggedWorkspaceId}
            workspaceDropPosition={
              workspaceDropTarget?.workspaceId === ws.id ? workspaceDropTarget.position : null
            }
            canDragWorkspace={!isSearching}
            forceExpanded={isSearching}
            hideDividers={isSearching}
            forceActiveTab={forceActiveTab}
            onDragStartTab={setDraggedTabId}
            onDragEndTab={() => setDraggedTabId(null)}
            onDragStartDivider={(workspaceId, dividerId) =>
              setDraggedDivider({ workspaceId, dividerId })
            }
            onDragEndDivider={() => setDraggedDivider(null)}
            onDragStartWorkspace={(workspaceId) => {
              setDraggedWorkspaceId(workspaceId);
              setWorkspaceDropTarget(null);
            }}
            onDragEndWorkspace={() => {
              setDraggedWorkspaceId(null);
              setWorkspaceDropTarget(null);
            }}
            onDragOverWorkspace={(targetWorkspaceId, position) => {
              setWorkspaceDropTarget((prev) =>
                prev?.workspaceId === targetWorkspaceId && prev.position === position
                  ? prev
                  : { workspaceId: targetWorkspaceId, position }
              );
            }}
            onDragLeaveWorkspace={(targetWorkspaceId) => {
              setWorkspaceDropTarget((prev) =>
                prev?.workspaceId === targetWorkspaceId ? null : prev
              );
            }}
            onDropWorkspace={handleDropWorkspace}
            onShowToast={showToast}
          />
        ))}

        {filteredUngroupedTabs.length > 0 && (
          <section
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
                <button
                  className="smart-btn"
                  title="按标签规则将未分组标签归入新工作区"
                  onClick={handleSmartOrganize}
                >
                  <Sparkles size={12} />
                  <span>智能整理</span>
                </button>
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
                  onDragStartTab={setDraggedTabId}
                  onDragEndTab={() => setDraggedTabId(null)}
                />
              </div>
            )}
          </section>
        )}
        </main>

        <QuickDropDock
          draggedTab={draggedTab}
          workspaces={state?.workspaces ?? []}
          tabCountsByWorkspace={tabCountsByWorkspace}
          onDropToWorkspace={handleQuickDropToWorkspace}
          onDropToUngrouped={handleQuickDropToUngrouped}
          onDropToNewWorkspace={handleQuickDropToNewWorkspace}
          onDragCleanup={() => setDraggedTabId(null)}
        />
      </div>

      {toast && <div className="sp-toast">{toast}</div>}
    </div>
  );
};
