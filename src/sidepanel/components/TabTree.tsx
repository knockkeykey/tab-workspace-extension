import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Globe,
  Loader2,
  Pencil,
  Plus,
  Tag,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import { getEffectiveTag } from '../../shared/tagEngine';
import type { TreeTabItem, WorkspaceTreeRow } from '../../shared/tree';
import type { TabNode, TagTone, WorkspaceDivider, WorkspaceRootEntry } from '../../shared/types';

// Matches .tree-children: margin-left(14) + border-left(1.5) + padding-left(10)
const INDENT_STEP = 25.5;

interface TabTreeProps {
  items?: TreeTabItem[];
  rows?: WorkspaceTreeRow[];
  workspaceId: string | null;
  currentWindowId?: number | null;
  windowLabelMap?: Map<number, string>;
  showWindowBadge?: boolean;
  locatedTabId: number | null;
  draggedTabId: number | null;
  draggedDivider?: { workspaceId: string; dividerId: string } | null;
  forceExpanded?: boolean;
  onDragStartTab: (tabId: number) => void;
  onDragEndTab: () => void;
  onDragStartDivider?: (workspaceId: string, dividerId: string) => void;
  onDragEndDivider?: () => void;
}

type TabDropTarget = {
  kind: 'tab';
  tabId: number;
  mode: 'before' | 'after' | 'nest';
  targetDepth: number;
  targetParentTabId: number | null;
  referenceTabId: number;
};

type DropTargetState =
  | TabDropTarget
  | { kind: 'divider'; dividerId: string; mode: 'before' | 'after' }
  | null;

const TONES: Array<{ id: TagTone; label: string }> = [
  { id: 'deep', label: '深' },
  { id: 'medium', label: '中' },
  { id: 'soft', label: '浅' },
  { id: 'subtle', label: '极浅' },
];

export const TabTree: React.FC<TabTreeProps> = ({
  items,
  rows,
  workspaceId,
  currentWindowId = null,
  windowLabelMap,
  showWindowBadge = false,
  locatedTabId,
  draggedTabId,
  draggedDivider = null,
  forceExpanded = false,
  onDragStartTab,
  onDragEndTab,
  onDragStartDivider,
  onDragEndDivider,
}) => {
  const [editingTagTabId, setEditingTagTabId] = useState<number | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [tagTone, setTagTone] = useState<TagTone>('medium');
  const [dropTarget, setDropTarget] = useState<DropTargetState>(null);
  const [editingDividerId, setEditingDividerId] = useState<string | null>(null);
  const [dividerDraft, setDividerDraft] = useState('');

  const effectiveRows: WorkspaceTreeRow[] =
    rows ?? (items ?? []).map((item) => ({ kind: 'tab', item }));

  const isSameWorkspaceDividerDrag =
    workspaceId !== null &&
    draggedDivider !== null &&
    draggedDivider.workspaceId === workspaceId;

  const openTagEditor = (tabId: number, currentLabel: string, currentTone: TagTone) => {
    setEditingTagTabId(tabId);
    setTagInput(currentLabel);
    setTagTone(currentTone);
  };

  const saveTag = async (tabId: number) => {
    const label = tagInput.trim();
    await sendMessage({
      type: 'SET_TAB_TAG',
      tabId,
      tag: label ? { label, tone: tagTone } : null,
    });
    setEditingTagTabId(null);
  };

  const startEditDivider = (divider: WorkspaceDivider) => {
    setEditingDividerId(divider.id);
    setDividerDraft(divider.label ?? '');
  };

  const commitDividerLabel = async (dividerId: string) => {
    setEditingDividerId(null);
    if (!workspaceId) return;
    await sendMessage({
      type: 'UPDATE_DIVIDER',
      workspaceId,
      dividerId,
      label: dividerDraft,
    });
  };

  const parseDraggedItem = (
    e: React.DragEvent
  ): WorkspaceRootEntry | null => {
    if (isSameWorkspaceDividerDrag && draggedDivider) {
      return { kind: 'divider', id: draggedDivider.dividerId };
    }
    const rawDivider = e.dataTransfer.getData('application/x-tabspace-divider');
    if (rawDivider) {
      try {
        const parsed = JSON.parse(rawDivider) as { workspaceId: string; dividerId: string };
        if (parsed.workspaceId === workspaceId && parsed.dividerId) {
          return { kind: 'divider', id: parsed.dividerId };
        }
      } catch {
        // Ignore
      }
      return null;
    }
    const rawTab = e.dataTransfer.getData('text/plain');
    const sourceTabId = Number(rawTab) || draggedTabId;
    if (sourceTabId) {
      return { kind: 'tab', tabId: sourceTabId };
    }
    return null;
  };

  const renderDivider = (divider: WorkspaceDivider) => {
    const isEditing = editingDividerId === divider.id;
    const isDropBefore =
      dropTarget?.kind === 'divider' &&
      dropTarget.dividerId === divider.id &&
      dropTarget.mode === 'before';
    const isDropAfter =
      dropTarget?.kind === 'divider' &&
      dropTarget.dividerId === divider.id &&
      dropTarget.mode === 'after';

    return (
      <div
        key={`div-${divider.id}`}
        className={[
          'tree-divider-row',
          divider.label ? 'has-label' : '',
          isEditing ? 'is-editing' : '',
          isDropBefore ? 'drop-before' : '',
          isDropAfter ? 'drop-after' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        draggable={!isEditing && workspaceId !== null}
        onDragStart={(e) => {
          if (!workspaceId) return;
          e.stopPropagation();
          e.dataTransfer.setData(
            'application/x-tabspace-divider',
            JSON.stringify({ workspaceId, dividerId: divider.id })
          );
          onDragStartDivider?.(workspaceId, divider.id);
        }}
        onDragEnd={() => {
          setDropTarget(null);
          onDragEndDivider?.();
        }}
        onDragOver={(e) => {
          if (!workspaceId) return;
          const canAcceptTab = draggedTabId !== null;
          const canAcceptDivider =
            isSameWorkspaceDividerDrag && draggedDivider?.dividerId !== divider.id;
          if (!canAcceptTab && !canAcceptDivider) return;

          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const mode = e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
          setDropTarget({ kind: 'divider', dividerId: divider.id, mode });
        }}
        onDragLeave={() => {
          if (dropTarget?.kind === 'divider' && dropTarget.dividerId === divider.id) {
            setDropTarget(null);
          }
        }}
        onDrop={(e) => {
          if (e.dataTransfer.types.includes('application/x-tabspace-workspace')) return;
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const position = e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
          setDropTarget(null);
          if (!workspaceId) return;
          const dragged = parseDraggedItem(e);
          if (!dragged) {
            onDragEndTab();
            onDragEndDivider?.();
            return;
          }
          if (dragged.kind === 'divider' && dragged.id === divider.id) {
            onDragEndDivider?.();
            return;
          }
          sendMessage({
            type: 'REORDER_WORKSPACE_ITEM',
            workspaceId,
            item: dragged,
            target: { kind: 'divider', id: divider.id },
            position,
          });
          onDragEndTab();
          onDragEndDivider?.();
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          startEditDivider(divider);
        }}
        title={isEditing ? undefined : '双击编辑标题，拖动调整位置'}
      >
        <span className="tree-divider-line" />
        {isEditing ? (
          <input
            className="tree-divider-input"
            autoFocus
            placeholder="分组标题（留空纯线）"
            value={dividerDraft}
            onChange={(e) => setDividerDraft(e.target.value)}
            onBlur={() => commitDividerLabel(divider.id)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitDividerLabel(divider.id);
              if (e.key === 'Escape') setEditingDividerId(null);
            }}
          />
        ) : divider.label ? (
          <span className="tree-divider-label">{divider.label}</span>
        ) : null}
        {(isEditing || divider.label) && <span className="tree-divider-line" />}

        {!isEditing && workspaceId && (
          <div className="tree-divider-actions" onClick={(e) => e.stopPropagation()}>
            <button
              className="icon-btn icon-btn-xs"
              title="编辑分隔线标题"
              onClick={() => startEditDivider(divider)}
            >
              <Pencil size={11} />
            </button>
            <button
              className="icon-btn icon-btn-xs"
              title="删除分隔线"
              onClick={() =>
                sendMessage({
                  type: 'DELETE_DIVIDER',
                  workspaceId,
                  dividerId: divider.id,
                })
              }
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const computeTabDropTarget = (
    e: React.DragEvent<HTMLDivElement>,
    item: TreeTabItem,
    ancestors: TabNode[],
    sourceTabId: number
  ): TabDropTarget | null => {
    const { node, depth } = item;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientY - rect.top) / rect.height;
    const treeLeft = rect.left - depth * INDENT_STEP;

    // Dragging a child tab leftwards on its own row => outdent to a shallower sibling level
    if (sourceTabId === node.tabId) {
      if (depth === 0) return null;
      if (e.clientX >= rect.left + 4) return null;
      const targetDepth = Math.max(
        0,
        Math.min(depth - 1, Math.floor((e.clientX - treeLeft) / INDENT_STEP))
      );
      const refNode = ancestors[targetDepth];
      if (!refNode) return null;
      const targetParentTabId = targetDepth === 0 ? null : ancestors[targetDepth - 1].tabId;
      return {
        kind: 'tab',
        tabId: node.tabId,
        mode: 'after',
        targetDepth,
        targetParentTabId,
        referenceTabId: refNode.tabId,
      };
    }

    // Hovering over the top edge => insert as sibling before `node`
    if (ratio < 0.3) {
      if (ancestors.some((a) => a.tabId === sourceTabId)) return null;
      return {
        kind: 'tab',
        tabId: node.tabId,
        mode: 'before',
        targetDepth: depth,
        targetParentTabId: node.parentTabId,
        referenceTabId: node.tabId,
      };
    }

    // Hovering over the bottom edge (or pulled left into the indent gutter) => insert after,
    // supporting horizontal leftward pull to outdent to any ancestor's sibling level
    if (ratio > 0.7 || (depth > 0 && e.clientX < rect.left + 4)) {
      let targetDepth = depth;
      if (depth > 0 && e.clientX < rect.left + 4) {
        targetDepth = Math.max(
          0,
          Math.min(depth, Math.floor((e.clientX - treeLeft) / INDENT_STEP))
        );
      }
      // Prevent placing a node inside or relative to its own subtree
      if (ancestors.slice(0, targetDepth + 1).some((a) => a.tabId === sourceTabId)) {
        return null;
      }
      const refNode = ancestors[targetDepth] ?? node;
      const targetParentTabId = targetDepth === 0 ? null : ancestors[targetDepth - 1].tabId;
      return {
        kind: 'tab',
        tabId: node.tabId,
        mode: 'after',
        targetDepth,
        targetParentTabId,
        referenceTabId: refNode.tabId,
      };
    }

    // Hovering over the middle => nest as a child of `node`
    if (ancestors.some((a) => a.tabId === sourceTabId)) return null;
    return {
      kind: 'tab',
      tabId: node.tabId,
      mode: 'nest',
      targetDepth: depth + 1,
      targetParentTabId: node.tabId,
      referenceTabId: node.tabId,
    };
  };

  const renderBranch = (item: TreeTabItem, parentAncestors: TabNode[] = []) => {
    const { node, children, depth } = item;
    const ancestors = [...parentAncestors, node];
    const hasChildren = children.length > 0;
    const tag = getEffectiveTag(node);
    const isLocated = locatedTabId === node.tabId;
    const isEditingTag = editingTagTabId === node.tabId;
    const previewLabel = tagInput.trim();
    const displayedTag = isEditingTag
      ? (previewLabel ? { label: previewLabel, tone: tagTone } : node.autoTag)
      : tag;

    const activeTabDrop =
      dropTarget?.kind === 'tab' && dropTarget.tabId === node.tabId ? dropTarget : null;
    const isNestOver = activeTabDrop?.mode === 'nest';
    const isDropLine =
      activeTabDrop !== null && (activeTabDrop.mode === 'before' || activeTabDrop.mode === 'after');
    const indicatorLeft = isDropLine ? (activeTabDrop.targetDepth - depth) * INDENT_STEP : 0;

    const isPrimaryActive =
      node.active && (currentWindowId === null || node.windowId === currentWindowId);
    const isSecondaryActive =
      node.active && currentWindowId !== null && node.windowId !== currentWindowId;
    const windowBadgeLabel =
      showWindowBadge && currentWindowId !== null && node.windowId !== currentWindowId
        ? windowLabelMap?.get(node.windowId)
        : undefined;

    return (
      <div className="tree-branch" key={node.tabId}>
        <div
          id={`tab-row-${node.tabId}`}
          className={[
            'tab-row',
            isPrimaryActive ? 'is-active' : '',
            isSecondaryActive ? 'is-window-active' : '',
            node.discarded ? 'is-discarded' : '',
            isLocated ? 'locate-pulse' : '',
            isNestOver ? 'drag-over-tab' : '',
            isEditingTag ? 'has-popover' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          draggable
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.setData('text/plain', String(node.tabId));
            onDragStartTab(node.tabId);
          }}
          onDragEnd={() => {
            setDropTarget(null);
            onDragEndTab();
          }}
          onDragOver={(e) => {
            if (depth === 0 && workspaceId !== null && isSameWorkspaceDividerDrag) {
              e.preventDefault();
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const mode = e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
              setDropTarget({
                kind: 'tab',
                tabId: node.tabId,
                mode,
                targetDepth: 0,
                targetParentTabId: null,
                referenceTabId: node.tabId,
              });
              return;
            }
            if (draggedTabId !== null) {
              const target = computeTabDropTarget(e, item, ancestors, draggedTabId);
              if (target) {
                e.preventDefault();
                e.stopPropagation();
                setDropTarget(target);
              } else if (dropTarget?.kind === 'tab' && dropTarget.tabId === node.tabId) {
                setDropTarget(null);
              }
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
            if (dropTarget?.kind === 'tab' && dropTarget.tabId === node.tabId) {
              setDropTarget(null);
            }
          }}
          onDrop={(e) => {
            if (e.dataTransfer.types.includes('application/x-tabspace-workspace')) return;
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientY - rect.top) / rect.height;
            setDropTarget(null);

            const dragged = parseDraggedItem(e);
            if (!dragged) {
              onDragEndTab();
              onDragEndDivider?.();
              return;
            }

            if (dragged.kind === 'divider') {
              if (depth === 0 && workspaceId !== null) {
                const position = ratio < 0.5 ? 'before' : 'after';
                sendMessage({
                  type: 'REORDER_WORKSPACE_ITEM',
                  workspaceId,
                  item: dragged,
                  target: { kind: 'tab', tabId: node.tabId },
                  position,
                });
              }
              onDragEndDivider?.();
              return;
            }

            const target = computeTabDropTarget(e, item, ancestors, dragged.tabId);
            if (!target) {
              onDragEndTab();
              return;
            }

            if (target.mode === 'before' || target.mode === 'after') {
              if (target.targetDepth === 0 && workspaceId !== null) {
                sendMessage({
                  type: 'REORDER_WORKSPACE_ITEM',
                  workspaceId,
                  item: dragged,
                  target: { kind: 'tab', tabId: target.referenceTabId },
                  position: target.mode,
                });
              } else {
                sendMessage({
                  type: 'MOVE_TAB',
                  tabId: dragged.tabId,
                  targetWorkspaceId: workspaceId,
                  targetParentTabId: target.targetParentTabId,
                  targetWindowId: node.windowId,
                  referenceTabId: target.referenceTabId,
                  position: target.mode,
                });
              }
            } else {
              sendMessage({
                type: 'MOVE_TAB',
                tabId: dragged.tabId,
                targetWorkspaceId: workspaceId,
                targetParentTabId: target.targetParentTabId,
                targetWindowId: node.windowId,
              });
            }
            onDragEndTab();
          }}
          onClick={() => sendMessage({ type: 'ACTIVATE_TAB', tabId: node.tabId })}
        >
          {draggedTabId !== null && depth > 0 && (
            <div
              className="tab-row-drag-gutter"
              style={{ left: -depth * INDENT_STEP, width: depth * INDENT_STEP }}
            />
          )}

          {isDropLine && (
            <div
              className={`tab-drop-indicator is-${activeTabDrop.mode}`}
              style={{ left: indicatorLeft }}
            />
          )}

          {hasChildren ? (
            <button
              className="tab-chevron"
              title={node.collapsed ? '展开子标签' : '折叠子标签'}
              onClick={(e) => {
                e.stopPropagation();
                sendMessage({ type: 'TOGGLE_TAB_COLLAPSE', tabId: node.tabId });
              }}
            >
              {node.collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
          ) : (
            <span className="tab-chevron-spacer" />
          )}

          {node.status === 'loading' ? (
            <span className="tab-status-icon">
              <Loader2 size={14} className="spin" />
            </span>
          ) : node.favIconUrl ? (
            <img className="tab-favicon" src={node.favIconUrl} alt="" />
          ) : (
            <span className="tab-favicon-fallback">
              <Globe size={11} />
            </span>
          )}

          <span className="tab-title" title={`${node.title}\n${node.url}`}>
            {node.title || node.url || '新标签页'}
          </span>

          {windowBadgeLabel && (
            <span className="tab-window-badge" title={`位于 ${windowBadgeLabel}`}>
              {windowBadgeLabel}
            </span>
          )}

          {node.audible && (
            <span className="tab-status-icon" title={node.muted ? '已静音' : '正在播放音频'}>
              {node.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
            </span>
          )}

          {displayedTag && (
            <span className="tab-tag-wrap">
              <span className="tag-pill" data-tone={displayedTag.tone} title={displayedTag.label}>
                {displayedTag.label}
              </span>
            </span>
          )}

          <div className="tab-hover-actions" onClick={(e) => e.stopPropagation()}>
            <button
              className="icon-btn icon-btn-sm"
              title="在当前节点下新建子标签"
              onClick={() => sendMessage({ type: 'CREATE_CHILD_TAB', parentTabId: node.tabId })}
            >
              <Plus size={13} />
            </button>
            <button
              className="icon-btn icon-btn-sm"
              title="复制副本"
              onClick={() => sendMessage({ type: 'DUPLICATE_TAB', tabId: node.tabId })}
            >
              <Copy size={12} />
            </button>
            <button
              className="icon-btn icon-btn-sm"
              title="手动设置标签"
              onClick={() =>
                openTagEditor(node.tabId, tag?.label ?? '', tag?.tone ?? 'medium')
              }
            >
              <Tag size={12} />
            </button>
            <button
              className="icon-btn icon-btn-sm"
              title="关闭标签（按住 Shift / Alt 点击关闭整棵子树）"
              onClick={(e) =>
                sendMessage({
                  type: 'CLOSE_TAB',
                  tabId: node.tabId,
                  includeSubtree: e.altKey || e.shiftKey,
                })
              }
            >
              <X size={13} />
            </button>
          </div>

          {isEditingTag && (
            <div
              className="popover-menu tag-editor"
              onClick={(e) => e.stopPropagation()}
            >
              <input
                className="tag-input"
                aria-label="标签名称"
                autoFocus
                placeholder="输入标签名（留空恢复自动）"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveTag(node.tabId);
                  if (e.key === 'Escape') setEditingTagTabId(null);
                }}
              />
              <div className="tone-row" role="group" aria-label="标签色阶">
                {TONES.map((t) => (
                  <button
                    key={t.id}
                    className={`tone-btn tag-pill ${tagTone === t.id ? 'selected' : ''}`}
                    data-tone={t.id}
                    aria-pressed={tagTone === t.id}
                    onClick={() => setTagTone(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="tag-editor-footer">
                <button
                  className="btn-ghost-xs"
                  onClick={() => {
                    sendMessage({ type: 'SET_TAB_TAG', tabId: node.tabId, tag: null });
                    setEditingTagTabId(null);
                  }}
                >
                  清除手动
                </button>
                <div className="tag-editor-actions">
                  <button
                    className="btn-ghost-xs"
                    onClick={() => setEditingTagTabId(null)}
                  >
                    取消
                  </button>
                  <button
                    className="btn-primary-xs"
                    onClick={() => saveTag(node.tabId)}
                  >
                    确定
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {hasChildren && (forceExpanded || !node.collapsed) && (
          <div className="tree-children">
            {children.map((child) => renderBranch(child, ancestors))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="tree-list">
      {effectiveRows.map((row) =>
        row.kind === 'divider' ? renderDivider(row.divider) : renderBranch(row.item, [])
      )}
    </div>
  );
};
