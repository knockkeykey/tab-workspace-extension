import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowRightLeft,
  ChevronRight,
  Clock,
  Eraser,
  Globe,
  LayoutGrid,
  MoreHorizontal,
  Pencil,
  Plus,
  SeparatorHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Zap,
} from 'lucide-react';
import { WORKSPACE_COLORS } from '../../shared/colors';
import { Collapsible } from '../../shared/Collapsible';
import { usePresence } from '../../shared/motion';
import { sendMessage } from '../../shared/runtime';
import { buildWorkspaceRootRows } from '../../shared/tree';
import type {
  AiOrganizeSection,
  PanelItemRef,
  TabNode,
  Workspace,
  WorkspaceCleanupPlan,
  WorkspaceOrganizeMode,
} from '../../shared/types';
import { isSamePanelItem } from '../../shared/widgets';
import { AiOrganizePreviewDialog } from './AiOrganizePreviewDialog';
import { TabTree } from './TabTree';
import { TodoList } from './TodoList';
import { PANEL_ITEM_MIME, parsePanelItem, serializePanelItem } from './WidgetCard';
import { WorkspaceCleanupDialog } from './WorkspaceCleanupDialog';

interface WorkspaceCardProps {
  positionLocks?: Set<number>;
  workspace: Workspace;
  tabs: TabNode[];
  totalTabCount?: number;
  currentWindowId?: number | null;
  windowBadge?: string;
  windowLabelMap?: Map<number, string>;
  showTabWindowBadges?: boolean;
  locatedTabId: number | null;
  locatedWorkspaceId: string | null;
  isAbsorbing?: boolean;
  motionEnabled?: boolean;
  onAbsorbWorkspace?: (workspaceId: string) => void;
  draggedTabId: number | null;
  draggedDivider: { workspaceId: string; dividerId: string } | null;
  draggedPanelItem: PanelItemRef | null;
  panelDropPosition: 'before' | 'after' | null;
  canDragWorkspace?: boolean;
  forceExpanded?: boolean;
  hideDividers?: boolean;
  forceActiveTab?: 'tree' | 'todos';
  forceMenuOpen?: boolean;
  inlineActionsTabId?: number;
  recentTagEmojis?: string[];
  onMoveToCurrentWindow?: () => void;
  onDragStartTab: (tabId: number) => void;
  onDragEndTab: () => void;
  onDragStartDivider: (workspaceId: string, dividerId: string) => void;
  onDragEndDivider: () => void;
  onDragStartPanelItem: (item: PanelItemRef) => void;
  onDragEndPanelItem: () => void;
  onDragOverPanelItem: (target: PanelItemRef, position: 'before' | 'after') => void;
  onDragLeavePanelItem: (target: PanelItemRef) => void;
  onDropPanelItem: (
    source: PanelItemRef,
    target: PanelItemRef,
    position: 'before' | 'after'
  ) => void;
  hasDeepSeekKey?: boolean;
  onOpenAiSettings?: () => void;
  onShowToast: (text: string) => void;
}

export const WorkspaceCard: React.FC<WorkspaceCardProps> = ({
  positionLocks,
  workspace,
  tabs,
  totalTabCount,
  currentWindowId = null,
  windowBadge,
  windowLabelMap,
  showTabWindowBadges = false,
  locatedTabId,
  locatedWorkspaceId,
  isAbsorbing = false,
  motionEnabled = true,
  onAbsorbWorkspace,
  draggedTabId,
  draggedDivider,
  draggedPanelItem,
  panelDropPosition,
  canDragWorkspace = true,
  forceExpanded = false,
  hideDividers = false,
  forceActiveTab,
  forceMenuOpen = false,
  inlineActionsTabId,
  recentTagEmojis,
  onMoveToCurrentWindow,
  onDragStartTab,
  onDragEndTab,
  onDragStartDivider,
  onDragEndDivider,
  onDragStartPanelItem,
  onDragEndPanelItem,
  onDragOverPanelItem,
  onDragLeavePanelItem,
  onDropPanelItem,
  hasDeepSeekKey = false,
  onOpenAiSettings,
  onShowToast,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [organizeMenuOpen, setOrganizeMenuOpen] = useState(false);
  const [cleanupPlan, setCleanupPlan] = useState<WorkspaceCleanupPlan | null>(null);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [aiDialogOpen, setAiDialogOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiApplying, setAiApplying] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSections, setAiSections] = useState<AiOrganizeSection[] | null>(null);
  const [confirmDissolve, setConfirmDissolve] = useState(false);
  const menuPresence = usePresence(menuOpen || forceMenuOpen, 120);
  const organizeMenuPresence = usePresence(organizeMenuOpen, 120);
  const dissolvePresence = usePresence(confirmDissolve, 130);
  const [dissolveCloseTabs, setDissolveCloseTabs] = useState(true);
  const [dissolveBusy, setDissolveBusy] = useState(false);
  const [dissolveError, setDissolveError] = useState<string | null>(null);
  const dissolveLock = useRef(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(workspace.name);
  const [dragOverCard, setDragOverCard] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setNameDraft(workspace.name);
  }, [workspace.name]);

  useEffect(() => {
    if (!menuOpen && !organizeMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setOrganizeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen, organizeMenuOpen]);

  const rows = buildWorkspaceRootRows(
    tabs,
    hideDividers ? [] : workspace.dividers,
    hideDividers ? [] : workspace.rootOrder
  );
  const pendingTodos = workspace.todos.filter((t) => !t.completed).length;

  const handleCreateTab = async () => {
    await sendMessage({
      type: 'CREATE_WORKSPACE_TAB',
      workspaceId: workspace.id,
    });
  };

  const handleOrganizeMode = async (mode: WorkspaceOrganizeMode) => {
    setOrganizeMenuOpen(false);
    const res = await sendMessage<{
      ok: boolean;
      groupCount?: number;
      changed?: boolean;
      reason?: string;
      error?: string;
    }>({
      type: 'QUICK_ORGANIZE_WORKSPACE',
      workspaceId: workspace.id,
      mode,
    });
    if (!res?.ok) { onShowToast(res?.error || '整理未完成，请重试'); return; }
    const modeNameMap: Record<WorkspaceOrganizeMode, string> = {
      smart: '智能整理',
      tag: '按标签整理',
      domain: '按域名整理',
      recent: '按最近活跃整理',
    };
    if (!res.changed) {
      if (res.reason === 'too_few') {
        onShowToast('至少需要 2 个根级标签才可整理');
      } else if (res.reason === 'unchanged') {
        onShowToast('当前工作区已经很整齐了');
      } else {
        onShowToast('未发现可归组的标签');
      }
    } else if (res.groupCount && res.groupCount > 0) {
      onShowToast(`${modeNameMap[mode]}完成，已分为 ${res.groupCount} 组`);
    } else {
      onShowToast(`${modeNameMap[mode]}完成`);
    }
  };

  const handleOpenCleanup = async () => {
    setMenuOpen(false);
    setOrganizeMenuOpen(false);
    const res = await sendMessage<{ ok: boolean; plan?: WorkspaceCleanupPlan }>({
      type: 'PREVIEW_WORKSPACE_CLEANUP',
      workspaceId: workspace.id,
    });
    if (res?.ok && res.plan) {
      setCleanupPlan(res.plan);
    }
  };

  const handleConfirmCleanup = async (tabIds: number[]) => {
    setCleanupBusy(true);
    try {
      const res = await sendMessage<{ ok: boolean; closedCount?: number; error?: string }>({
        type: 'EXECUTE_WORKSPACE_CLEANUP',
        workspaceId: workspace.id,
        tabIds,
        expectedUrls: Object.fromEntries((cleanupPlan?.candidates ?? []).map(tab => [tab.tabId, tab.url])),
      });
      if (res?.ok) {
        setCleanupPlan(null);
        onShowToast(
          res.closedCount && res.closedCount > 0
            ? `已清理 ${res.closedCount} 个噪音标签`
            : '没有关闭任何标签'
        );
      } else {
        onShowToast(res?.error || '清理未完成，请重试');
      }
    } finally {
      setCleanupBusy(false);
    }
  };

  const requestAiPreview = async () => {
    setAiDialogOpen(true);
    setAiLoading(true);
    setAiError(null);
    setAiSections(null);
    try {
      const res = await sendMessage<{
        ok: boolean;
        sections?: AiOrganizeSection[];
        error?: string;
        needsApiKey?: boolean;
      }>({
        type: 'PREVIEW_AI_ORGANIZE_WORKSPACE',
        workspaceId: workspace.id,
      });
      if (res?.needsApiKey) {
        setAiDialogOpen(false);
        onShowToast('请先在设置中填写 DeepSeek API Key');
        onOpenAiSettings?.();
        return;
      }
      if (!res?.ok || !res.sections) {
        setAiError(res?.error || 'AI 整理失败，请稍后重试');
        return;
      }
      setAiSections(res.sections);
    } catch {
      setAiError('AI 整理请求失败，请检查网络或 API Key');
    } finally {
      setAiLoading(false);
    }
  };

  const handleTriggerAiOrganize = () => {
    setOrganizeMenuOpen(false);
    if (!hasDeepSeekKey) {
      onShowToast('请先在设置中配置 DeepSeek API Key');
      onOpenAiSettings?.();
      return;
    }
    void requestAiPreview();
  };

  const handleApplyAiSections = async (finalSections: AiOrganizeSection[]) => {
    if (!finalSections || finalSections.length === 0) return;
    setAiApplying(true);
    try {
      const res = await sendMessage<{ ok: boolean; groupCount?: number; error?: string }>({
        type: 'APPLY_AI_ORGANIZE_WORKSPACE',
        workspaceId: workspace.id,
        sections: finalSections,
      });
      if (res?.ok) {
        setAiDialogOpen(false);
        onShowToast(`AI 整理完成，已分为 ${res.groupCount ?? finalSections.length} 组`);
      } else {
        setAiError(res?.error || '应用 AI 整理方案失败，请重试');
      }
    } finally {
      setAiApplying(false);
    }
  };
  const isCollapsed = forceExpanded ? false : workspace.collapsed;
  const currentActiveTab = forceActiveTab ?? workspace.activeTab;
  const prevActiveTabRef = useRef(currentActiveTab);
  const [animateViewSwitch, setAnimateViewSwitch] = useState(false);

  useEffect(() => {
    if (prevActiveTabRef.current !== currentActiveTab) {
      prevActiveTabRef.current = currentActiveTab;
      setAnimateViewSwitch(true);
    }
  }, [currentActiveTab]);
  const countLabel =
    totalTabCount !== undefined && totalTabCount !== tabs.length
      ? `${tabs.length}/${totalTabCount}`
      : String(tabs.length);

  const commitRename = async () => {
    setRenaming(false);
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== workspace.name) {
      await sendMessage({
        type: 'UPDATE_WORKSPACE',
        workspaceId: workspace.id,
        patch: { name: trimmed },
      });
    } else {
      setNameDraft(workspace.name);
    }
  };

  const selfRef: PanelItemRef = { kind: 'workspace', id: workspace.id };
  const isHeaderDraggable = canDragWorkspace && !renaming && !menuOpen;
  const isDraggingSelf = isSamePanelItem(draggedPanelItem, selfRef);

  return (
    <section
      id={`ws-card-${workspace.id}`}
      data-flip-key={`ws:${workspace.id}`}
      className={[
        'ws-card',
        dragOverCard ? 'drag-over-card' : '',
        isDraggingSelf ? 'is-dragging-ws' : '',
        panelDropPosition === 'before' ? 'ws-drop-before' : '',
        panelDropPosition === 'after' ? 'ws-drop-after' : '',
        locatedWorkspaceId === workspace.id ? 'locate-pulse' : '',
        isAbsorbing ? 'workspace-absorb-pulse' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-ws-color={workspace.color}
      onDragOver={(e) => {
        if (draggedPanelItem !== null) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!isDraggingSelf) {
            const rect = e.currentTarget.getBoundingClientRect();
            const pos: 'before' | 'after' =
              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
            onDragOverPanelItem(selfRef, pos);
          }
          return;
        }
        if (draggedTabId !== null) {
          e.preventDefault();
          setDragOverCard(true);
        }
      }}
      onDragLeave={(e) => {
        if (draggedPanelItem !== null) {
          if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) {
            return;
          }
          onDragLeavePanelItem(selfRef);
          return;
        }
        setDragOverCard(false);
      }}
      onDrop={(e) => {
        const sourcePanelItem =
          parsePanelItem(e.dataTransfer.getData(PANEL_ITEM_MIME)) ?? draggedPanelItem;
        if (sourcePanelItem) {
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const pos: 'before' | 'after' =
            panelDropPosition ??
            (e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
          onDropPanelItem(sourcePanelItem, selfRef, pos);
          return;
        }
        e.preventDefault();
        setDragOverCard(false);
        const raw = e.dataTransfer.getData('text/plain');
        const sourceId = Number(raw) || draggedTabId;
        if (sourceId) {
          sendMessage({
            type: 'MOVE_TAB',
            tabId: sourceId,
            targetWorkspaceId: workspace.id,
            targetParentTabId: null,
          });
          onAbsorbWorkspace?.(workspace.id);
        }
        onDragEndTab();
      }}
    >
      <div
        className={`ws-header ${isHeaderDraggable ? 'is-draggable' : ''}`}
        draggable={isHeaderDraggable}
        onDragStart={(e) => {
          if (!isHeaderDraggable) {
            e.preventDefault();
            return;
          }
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, input, .popover-menu')) {
            e.preventDefault();
            return;
          }
          e.stopPropagation();
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(PANEL_ITEM_MIME, serializePanelItem(selfRef));
          onDragStartPanelItem(selfRef);
        }}
        onDragEnd={() => {
          onDragEndPanelItem();
        }}
      >
        <div className="ws-header-left">
          <button
            className="ws-collapse-btn"
            onClick={() =>
              sendMessage({
                type: 'UPDATE_WORKSPACE',
                workspaceId: workspace.id,
                patch: { collapsed: !workspace.collapsed },
              })
            }
          >
            <span className="disclosure-chevron" data-open={String(!isCollapsed)}>
              <ChevronRight size={14} />
            </span>
          </button>
          <span className="ws-icon" aria-hidden="true">
            <LayoutGrid size={14} />
          </span>
          {renaming ? (
            <input
              className="ws-title-input"
              autoFocus
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') {
                  setRenaming(false);
                  setNameDraft(workspace.name);
                }
              }}
            />
          ) : (
            <span
              className="ws-title"
              title="双击重命名"
              onDoubleClick={() => setRenaming(true)}
            >
              {workspace.name}
            </span>
          )}
          <span className="ws-count">{countLabel}</span>
          {windowBadge && (
            <span className="ws-window-badge" title={`位于 ${windowBadge}`}>
              {windowBadge}
            </span>
          )}
        </div>

        <div className="ws-header-right" ref={menuRef}>
          <button
            className="icon-btn icon-btn-sm"
            title="在工作区中新建标签页"
            onClick={handleCreateTab}
          >
            <Plus size={14} />
          </button>
          <button
            className={`icon-btn icon-btn-sm ${organizeMenuOpen ? 'is-active' : ''}`}
            title="整理工作区"
            aria-label="整理工作区"
            onClick={() => {
              setMenuOpen(false);
              setOrganizeMenuOpen((v) => !v);
            }}
          >
            <Sparkles size={13} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="清理噪音标签"
            aria-label="清理噪音标签"
            onClick={handleOpenCleanup}
          >
            <Eraser size={13} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="更多操作"
            onClick={() => {
              setOrganizeMenuOpen(false);
              setMenuOpen((v) => !v);
            }}
          >
            <MoreHorizontal size={14} />
          </button>

          {organizeMenuPresence.mounted && (
            <div className="popover-menu ws-organize-menu" data-presence={organizeMenuPresence.state}>
              <button
                className="popover-item"
                onClick={() => handleOrganizeMode('smart')}
              >
                <Zap size={13} />
                <span>一键智能整理</span>
              </button>
              <button
                className="popover-item"
                onClick={() => handleOrganizeMode('tag')}
              >
                <Tag size={13} />
                <span>按标签整理</span>
              </button>
              <button
                className="popover-item"
                onClick={() => handleOrganizeMode('domain')}
              >
                <Globe size={13} />
                <span>按域名整理</span>
              </button>
              <button
                className="popover-item"
                onClick={() => handleOrganizeMode('recent')}
              >
                <Clock size={13} />
                <span>按最近活跃整理</span>
              </button>
              <div className="popover-divider" />
              <button
                className="popover-item ws-organize-ai-item"
                onClick={handleTriggerAiOrganize}
              >
                <Sparkles size={13} />
                <span>AI 语义整理</span>
                <span className="popover-item-badge">
                  {hasDeepSeekKey ? 'DeepSeek' : '去配置'}
                </span>
              </button>
            </div>
          )}

          {menuPresence.mounted && (
            <div className="popover-menu" data-presence={menuPresence.state}>
              <div className="color-dots-row">
                {WORKSPACE_COLORS.map((c) => (
                  <button
                    key={c.id}
                    className={`color-dot-pick ${workspace.color === c.id ? 'selected' : ''}`}
                    style={{ background: c.hex }}
                    title={c.label}
                    onClick={() => {
                      sendMessage({
                        type: 'UPDATE_WORKSPACE',
                        workspaceId: workspace.id,
                        patch: { color: c.id },
                      });
                      setMenuOpen(false);
                    }}
                  />
                ))}
              </div>
              <div className="popover-divider" />
              <button
                className="popover-item"
                onClick={() => {
                  setMenuOpen(false);
                  setRenaming(true);
                }}
              >
                <Pencil size={13} />
                重命名
              </button>
              <button
                className="popover-item"
                onClick={() => {
                  setMenuOpen(false);
                  sendMessage({ type: 'ADD_DIVIDER', workspaceId: workspace.id });
                }}
              >
                <SeparatorHorizontal size={13} />
                添加分隔线
              </button>
              {onMoveToCurrentWindow && (
                <button
                  className="popover-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onMoveToCurrentWindow();
                  }}
                >
                  <ArrowRightLeft size={13} />
                  移至当前窗口
                </button>
              )}
              <button
                className="popover-item"
                onClick={() => {
                  setMenuOpen(false);
                  sendMessage<{ ok: boolean; error?: string }>({ type: 'ARCHIVE_WORKSPACE', workspaceId: workspace.id })
                    .then(res => { if (!res.ok) onShowToast(res.error || '归档未完成，请重试'); });
                }}
              >
                <Archive size={13} />
                归档工作区
              </button>
              <button
                className="popover-item danger"
                onClick={() => {
                  setMenuOpen(false);
                  setDissolveCloseTabs(true);
                  setDissolveError(null);
                  setConfirmDissolve(true);
                }}
              >
                <Trash2 size={13} />
                解散工作区
              </button>
            </div>
          )}
        </div>
      </div>

      <Collapsible open={!isCollapsed}>
        <div className="ws-segmented-wrap">
          <div className="ws-segmented" data-active={currentActiveTab}>
            <button
              className={`ws-seg-btn ${currentActiveTab === 'tree' ? 'active' : ''}`}
              onClick={() =>
                sendMessage({
                  type: 'UPDATE_WORKSPACE',
                  workspaceId: workspace.id,
                  patch: { activeTab: 'tree' },
                })
              }
            >
              <span>链接树</span>
              <span className="ws-seg-badge">{countLabel}</span>
            </button>
            <button
              className={`ws-seg-btn ${currentActiveTab === 'todos' ? 'active' : ''}`}
              onClick={() =>
                sendMessage({
                  type: 'UPDATE_WORKSPACE',
                  workspaceId: workspace.id,
                  patch: { activeTab: 'todos' },
                })
              }
            >
              <span>待办</span>
              {pendingTodos > 0 && <span className="ws-seg-badge">{pendingTodos}</span>}
            </button>
          </div>
        </div>

        <div className="ws-body">
          <div key={currentActiveTab} className={animateViewSwitch ? 'view-panel-enter' : undefined}>
            {currentActiveTab === 'tree' ? (
              <>
                {(workspace.recoveryTabs?.length || tabs.some(tab => workspace.chromeGroupId === null || tab.pendingChromeGrouping)) ? (
                  <div className="ws-recovery" role="status">
                    <span>{workspace.recoveryTabs?.length
                      ? `已保存 ${workspace.recoveryTabs.length} 个标签页，等待恢复`
                      : '标签页已保留，等待恢复分组'}</span>
                    <button disabled={recoveryBusy} onClick={async () => {
                      setRecoveryBusy(true);
                      try {
                        const result = await sendMessage<{ ok: boolean; error?: string }>({
                          type: 'RECOVER_WORKSPACE_TABS', workspaceId: workspace.id,
                        });
                        if (!result.ok) onShowToast(result.error || '恢复未完成，请重试');
                      } catch {
                        onShowToast('恢复未完成，已保存的标签页仍然保留');
                      } finally { setRecoveryBusy(false); }
                    }}>{recoveryBusy ? '恢复中…' : '立即恢复'}</button>
                  </div>
                ) : null}
                <TabTree
                  positionLocks={positionLocks}
                  rows={rows}
                  workspaceId={workspace.id}
                  currentWindowId={currentWindowId}
                  windowLabelMap={windowLabelMap}
                  showWindowBadge={showTabWindowBadges}
                  locatedTabId={locatedTabId}
                  draggedTabId={draggedTabId}
                  draggedDivider={draggedDivider}
                  forceExpanded={forceExpanded}
                  motionEnabled={motionEnabled}
                  inlineActionsTabId={inlineActionsTabId}
                  recentTagEmojis={recentTagEmojis}
                  onDragStartTab={onDragStartTab}
                  onDragEndTab={onDragEndTab}
                  onDragStartDivider={onDragStartDivider}
                  onDragEndDivider={onDragEndDivider}
                />
                {rows.length === 0 && (
                  <div className="ws-empty">暂无标签页，可拖入链接到此工作区</div>
                )}
              </>
            ) : (
              <TodoList
                workspaceId={workspace.id}
                todos={workspace.todos}
                stashedImages={workspace.stashedImages}
              />
            )}
          </div>
        </div>
      </Collapsible>

      {dissolvePresence.mounted && (
        <div
          className="confirm-overlay"
          data-presence={dissolvePresence.state}
          onClick={() => { if (!dissolveLock.current) setConfirmDissolve(false); }}
        >
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`解散工作区：${workspace.name}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="confirm-title">确定解散「{workspace.name}」？</div>
            <div className="confirm-desc">
              当前包含 {tabs.length} 个标签页。
              {workspace.todos.length > 0 && `解散后 ${workspace.todos.length} 条待办将被清空。`}
              请选择标签页的处理方式。
            </div>
            <div className="dissolve-options" role="radiogroup" aria-label="标签页处理方式">
              <label className="dissolve-option">
                <input type="radio" name={`dissolve-${workspace.id}`} checked={dissolveCloseTabs}
                  disabled={dissolveBusy} onChange={() => setDissolveCloseTabs(true)} />
                <span>删除工作区并关闭标签<small>同时关闭工作区中的全部 {tabs.length} 个浏览器标签页。</small></span>
              </label>
              <label className="dissolve-option">
                <input type="radio" name={`dissolve-${workspace.id}`} checked={!dissolveCloseTabs}
                  disabled={dissolveBusy} onChange={() => setDissolveCloseTabs(false)} />
                <span>删除工作区，保留标签<small>标签页移至当前所在窗口的未分组中，保持打开。</small></span>
              </label>
            </div>
            {dissolveError && <div className="confirm-desc" role="alert">{dissolveError}</div>}
            <div className="confirm-actions">
              <button
                className="confirm-btn-cancel"
                disabled={dissolveBusy}
                onClick={() => setConfirmDissolve(false)}
              >
                取消
              </button>
              <button
                className="confirm-btn-danger"
                disabled={dissolveBusy}
                onClick={async () => {
                  if (dissolveLock.current) return;
                  dissolveLock.current = true;
                  setDissolveBusy(true);
                  setDissolveError(null);
                  try {
                    const result = await sendMessage<{ ok: boolean; error?: string }>({
                      type: 'DELETE_WORKSPACE', workspaceId: workspace.id, closeTabs: dissolveCloseTabs,
                    });
                    if (!result?.ok) {
                      setDissolveError(result?.error || '解散未完成，请检查标签页后重试。');
                      return;
                    }
                    setConfirmDissolve(false);
                  } catch {
                    setDissolveError('解散未完成，请检查标签页后重试。');
                  } finally {
                    dissolveLock.current = false;
                    setDissolveBusy(false);
                  }
                }}
              >
                {dissolveBusy ? '正在解散…' : dissolveCloseTabs ? '删除并关闭标签' : '删除并保留标签'}
              </button>
            </div>
          </div>
        </div>
      )}

      {cleanupPlan && (
        <WorkspaceCleanupDialog
          workspaceName={workspace.name}
          plan={cleanupPlan}
          busy={cleanupBusy}
          onConfirm={handleConfirmCleanup}
          onClose={() => setCleanupPlan(null)}
        />
      )}

      {aiDialogOpen && (
        <AiOrganizePreviewDialog
          workspaceName={workspace.name}
          tabs={tabs}
          sections={aiSections}
          loading={aiLoading}
          applying={aiApplying}
          error={aiError}
          onRegenerate={requestAiPreview}
          onApply={handleApplyAiSections}
          onClose={() => setAiDialogOpen(false)}
        />
      )}
    </section>
  );
};
