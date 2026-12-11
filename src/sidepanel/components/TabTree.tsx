import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Copy,
  CornerDownRight,
  Globe,
  Loader2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  SmilePlus,
  Tag,
  X,
} from 'lucide-react';
import { positionLockedTabIds, TAB_PINNED_ERROR } from '../../shared/tabProtection';
import { usePresence } from '../../shared/motion';
import { sendMessage } from '../../shared/runtime';
import { TabFavicon } from '../../shared/TabFavicon';
import { getEffectiveTag } from '../../shared/tagEngine';
import { getTagEmojiLabel, isValidTagEmojiId } from '../../shared/tagEmojis';
import type { TreeTabItem, WorkspaceTreeRow } from '../../shared/tree';
import type { TabNode, TagTone, WorkspaceDivider, WorkspaceRootEntry } from '../../shared/types';
import { TabPopover } from './TabPopover';
import { TagEmojiIcon, TagEmojiPickerPanel } from './TagEmojiPicker';
import { useTreeRemovalMotion } from './useTreeRemovalMotion';
import '../../shared/domainTagging.css';

// Share the rendered geometry with all drag hit areas and insertion indicators.
const DEFAULT_INDENT_STEP = 16;
const MAX_TREE_INDENT = 48;
const TREE_TOGGLE_CENTER = 13.5;

const TabAudioWaveBg: React.FC<{ active: boolean }> = ({ active }) => {
  const presence = usePresence(active, 360);
  if (!presence.mounted) return null;

  return (
    <span className="tab-audio-wave-bg" data-presence={presence.state} aria-hidden="true">
      <span className="tab-audio-wave-track">
        <span className="tab-audio-wave-layer tab-audio-wave-layer-1">
          <svg
            className="tab-audio-wave-svg"
            viewBox="0 0 400 32"
            preserveAspectRatio="none"
          >
            <path
              className="tab-audio-wave-fill"
              d="M0 26 C38 26 62 15 100 15 C138 15 162 26 200 26 C238 26 262 15 300 15 C338 15 362 26 400 26 L400 32 L0 32 Z"
            />
          </svg>
        </span>
        <span className="tab-audio-wave-layer tab-audio-wave-layer-2">
          <svg
            className="tab-audio-wave-svg"
            viewBox="0 0 400 32"
            preserveAspectRatio="none"
          >
            <path
              className="tab-audio-wave-fill"
              d="M0 17 C36 17 64 27 100 27 C136 27 164 17 200 17 C236 17 264 27 300 27 C336 27 364 17 400 17 L400 32 L0 32 Z"
            />
          </svg>
        </span>
      </span>
    </span>
  );
};

type OriginGroup = {
  sourceId: number;
  targetIds: number[];
  x: number;
  onRail: boolean;
  sourceY: number;
  targetYs: number[];
  minY: number;
  maxY: number;
};


interface TabTreeProps {
  positionLocks?: Set<number>;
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
  motionEnabled?: boolean;
  inlineActionsTabId?: number;
  recentTagEmojis?: string[];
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
  positionLocks,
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
  motionEnabled = true,
  inlineActionsTabId,
  recentTagEmojis,
  onDragStartTab,
  onDragEndTab,
  onDragStartDivider,
  onDragEndDivider,
}) => {
  const treeRef = useRef<HTMLDivElement>(null);
  const [originGroups, setOriginGroups] = useState<OriginGroup[]>([]);
  const [relatedTabId, setRelatedTabId] = useState<number | null>(null);
  const [editingTagTabId, setEditingTagTabId] = useState<number | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [tagTone, setTagTone] = useState<TagTone>('medium');
  const [tagEmojiDraft, setTagEmojiDraft] = useState<string | null>(null);
  const [tagEditorEmojiOpen, setTagEditorEmojiOpen] = useState(false);
  const [emojiPickerTabId, setEmojiPickerTabId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTargetState>(null);
  const [editingDividerId, setEditingDividerId] = useState<string | null>(null);
  const [dividerDraft, setDividerDraft] = useState('');
  const [menuTabId, setMenuTabId] = useState<number | null>(null);
  const closeMenu = useCallback(() => setMenuTabId(null), []);
  const [popoverAnchor, setPopoverAnchor] = useState<HTMLButtonElement | null>(null);

  const effectiveRows: WorkspaceTreeRow[] =
    rows ?? (items ?? []).map((item) => ({ kind: 'tab', item }));
  const visibleNodes = new Map<number, TabNode>();
  const collectNodes = (item: TreeTabItem) => {
    visibleNodes.set(item.node.tabId, item.node);
    item.children.forEach(collectNodes);
  };
  effectiveRows.forEach(row => { if (row.kind === 'tab') collectNodes(row.item); });
  const lockedTabIds = positionLocks ?? positionLockedTabIds(Object.fromEntries(visibleNodes));
  const maxDepthOf = (item: TreeTabItem): number =>
    Math.max(item.depth, ...item.children.map(maxDepthOf));
  const maxDepth = Math.max(1, ...effectiveRows.map((row) => row.kind === 'tab' ? maxDepthOf(row.item) : 0));
  const indentStep = Math.min(DEFAULT_INDENT_STEP, MAX_TREE_INDENT / maxDepth);

  // Measure actual visible rows: collapsed subtrees and dividers can sit between siblings.
  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    const measure = () => {
      const bounds = tree.getBoundingClientRect();
      const grouped = new Map<number, { baseX: number; onRail: boolean; sourceY: number; targetIds: number[]; targetYs: number[] }>();
      for (const node of visibleNodes.values()) {
        if (!node.createdFrom) continue;
        const source = visibleNodes.get(node.createdFrom.tabId);
        if (!source || source.parentTabId !== node.parentTabId || source.workspaceId !== node.workspaceId) continue;
        const sourceRow = tree.querySelector<HTMLElement>(`#tab-row-${source.tabId}`);
        const targetRow = tree.querySelector<HTMLElement>(`#tab-row-${node.tabId}`);
        if (!sourceRow || !targetRow) continue;
        const a = sourceRow.getBoundingClientRect();
        const b = targetRow.getBoundingClientRect();
        const rowLeft = a.left - bounds.left;
        const isRoot = rowLeft < 1;
        const onRail = !isRoot;
        const baseX = isRoot ? -5 : Math.round((rowLeft + TREE_TOGGLE_CENTER - indentStep) * 2) / 2;
        const sourceY = a.top - bounds.top + a.height / 2;
        const targetY = b.top - bounds.top + b.height / 2;
        let entry = grouped.get(source.tabId);
        if (!entry) {
          entry = { baseX, onRail, sourceY, targetIds: [], targetYs: [] };
          grouped.set(source.tabId, entry);
        }
        entry.targetIds.push(node.tabId);
        entry.targetYs.push(targetY);
      }
      const rawGroups = [...grouped.entries()].map(([sourceId, entry]) => {
        const endpoints = [
          { tabId: sourceId, y: entry.sourceY },
          ...entry.targetIds.map((tabId, idx) => ({ tabId, y: entry.targetYs[idx] })),
        ];
        let minEndpoint = endpoints[0];
        let maxEndpoint = endpoints[0];
        for (const ep of endpoints) {
          if (ep.y < minEndpoint.y) minEndpoint = ep;
          if (ep.y > maxEndpoint.y) maxEndpoint = ep;
        }
        return {
          sourceId,
          targetIds: entry.targetIds,
          baseX: entry.baseX,
          onRail: entry.onRail,
          sourceY: entry.sourceY,
          targetYs: entry.targetYs,
          minY: minEndpoint.y,
          maxY: maxEndpoint.y,
          minTabId: minEndpoint.tabId,
          maxTabId: maxEndpoint.tabId,
        };
      });
      // Co-align on the parent tree guide by default; share the same rail for chained
      // origin links that meet end-to-end on the same tab, and only nudge truly overlapping ranges.
      const lanesByRail = new Map<number, Array<{ endY: number; endTabId: number }>>();
      const groups: OriginGroup[] = rawGroups
        .sort((a, b) => a.baseX - b.baseX || a.minY - b.minY || a.maxY - b.maxY)
        .map(({ baseX, minTabId, maxTabId, ...rest }) => {
          const lanes = lanesByRail.get(baseX) ?? [];
          let lane = lanes.findIndex(
            ({ endY, endTabId }) =>
              rest.minY > endY + 4 ||
              (endTabId === minTabId && Math.abs(rest.minY - endY) <= 1)
          );
          if (lane === -1) {
            lane = lanes.length;
            lanes.push({ endY: rest.maxY, endTabId: maxTabId });
          } else {
            lanes[lane] = { endY: rest.maxY, endTabId: maxTabId };
          }
          lanesByRail.set(baseX, lanes);
          const x = lane === 0 ? baseX : baseX - lane * 4.5;
          return { ...rest, x, onRail: rest.onRail && lane === 0 };
        });
      setOriginGroups(previous => JSON.stringify(previous) === JSON.stringify(groups) ? previous : groups);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tree);
    tree.addEventListener('tree-motion-end', measure);
    return () => {
      observer.disconnect();
      tree.removeEventListener('tree-motion-end', measure);
    };
  }, [items, rows, forceExpanded, indentStep]);

  useTreeRemovalMotion(treeRef, effectiveRows, forceExpanded, indentStep, motionEnabled);

  const activeOrigins = new Set(originGroups.filter(group =>
    group.sourceId === relatedTabId || group.targetIds.includes(relatedTabId ?? -1)
  ).map(group => group.sourceId));
  const linkedTabs = new Set(originGroups.filter(group => activeOrigins.has(group.sourceId))
    .flatMap(group => [group.sourceId, ...group.targetIds]));

  const isSameWorkspaceDividerDrag =
    workspaceId !== null &&
    draggedDivider !== null &&
    draggedDivider.workspaceId === workspaceId;

  const openTagEditor = (
    tabId: number,
    currentLabel: string,
    currentTone: TagTone,
    currentEmoji: string | null = null
  ) => {
    setMenuTabId(null);
    setEmojiPickerTabId(null);
    setEditingTagTabId(tabId);
    setTagInput(currentLabel);
    setTagTone(currentTone);
    setTagEmojiDraft(currentEmoji);
    setTagEditorEmojiOpen(false);
  };

  const openEmojiPicker = (tabId: number, anchor: HTMLButtonElement) => {
    setMenuTabId(null);
    setEditingTagTabId(null);
    setPopoverAnchor(anchor);
    setEmojiPickerTabId((current) => (current === tabId ? null : tabId));
  };

  const selectTabEmoji = async (tabId: number, emoji: string | null) => {
    setEmojiPickerTabId(null);
    await sendMessage({
      type: 'SET_TAB_EMOJI',
      tabId,
      emoji,
    });
  };

  const saveTag = async (tabId: number, initialEmoji: string | null = null) => {
    const label = tagInput.trim();
    await sendMessage({
      type: 'SET_TAB_TAG',
      tabId,
      tag: label ? { label, tone: tagTone } : null,
    });
    if (tagEmojiDraft !== initialEmoji) {
      await sendMessage({
        type: 'SET_TAB_EMOJI',
        tabId,
        emoji: tagEmojiDraft,
      });
    }
    setEditingTagTabId(null);
    setTagEditorEmojiOpen(false);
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
        data-tree-motion={`divider:${divider.id}`}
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
    const treeLeft = rect.left - depth * indentStep;

    // Dragging a child tab leftwards on its own row => outdent to a shallower sibling level
    if (sourceTabId === node.tabId) {
      if (depth === 0) return null;
      if (e.clientX >= rect.left + 4) return null;
      const targetDepth = Math.max(
        0,
        Math.min(depth - 1, Math.floor((e.clientX - treeLeft) / indentStep))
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
          Math.min(depth, Math.floor((e.clientX - treeLeft) / indentStep))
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
    const isPositionLocked = lockedTabIds.has(node.tabId);
    const tag = getEffectiveTag(node);
    const activeEmoji = node.tagEmoji && isValidTagEmojiId(node.tagEmoji) ? node.tagEmoji : null;
    const isLocated = locatedTabId === node.tabId;
    const isEditingTag = editingTagTabId === node.tabId;
    const isPickingEmoji = emojiPickerTabId === node.tabId;
    const isMenuOpen = menuTabId === node.tabId;
    const previewLabel = tagInput.trim();
    const displayedTag = isEditingTag
      ? (previewLabel ? { label: previewLabel, tone: tagTone } : node.domainTag ?? node.autoTag)
      : tag;
    const displayedEmoji = isEditingTag ? tagEmojiDraft : activeEmoji;
    const sourceTitle = node.createdFrom
      ? visibleNodes.get(node.createdFrom.tabId)?.title || node.createdFrom.title
      : null;
    const details = [
      node.title || node.url || '新标签页',
      node.url,
      node.positionPinned ? '已固定位置；请在“更多”中解除固定后再移动或关闭' : '',
      sourceTitle ? `来自：${sourceTitle}` : '',
      displayedTag ? `标签：${displayedTag.label}` : '',
      depth > 0 ? ancestors.map((ancestor) => ancestor.title || ancestor.url || '新标签页').join(' › ') : '',
    ].filter(Boolean).join('\n');

    const activeTabDrop =
      dropTarget?.kind === 'tab' && dropTarget.tabId === node.tabId ? dropTarget : null;
    const isNestOver = activeTabDrop?.mode === 'nest';
    const isDropLine =
      activeTabDrop !== null && (activeTabDrop.mode === 'before' || activeTabDrop.mode === 'after');
    const indicatorLeft = isDropLine ? (activeTabDrop.targetDepth - depth) * indentStep : 0;

    const isSounding = node.audible && !node.muted;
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
          data-tree-motion={`tab:${node.tabId}`}
          className={[
            'tab-row',
            linkedTabs.has(node.tabId) ? 'is-origin-related' : '',
            isPrimaryActive ? 'is-active' : '',
            isSecondaryActive ? 'is-window-active' : '',
            isSounding ? 'is-audible' : '',
            node.discarded ? 'is-discarded' : '',
            draggedTabId === node.tabId ? 'is-drag-source' : '',
            isLocated ? 'locate-pulse' : '',
            isNestOver ? 'drag-over-tab' : '',
            isEditingTag || isMenuOpen ? 'has-popover' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onMouseEnter={() => setRelatedTabId(node.tabId)}
          onMouseLeave={() => setRelatedTabId(null)}
          onFocus={() => setRelatedTabId(node.tabId)}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setRelatedTabId(null); }}
          draggable={!isPositionLocked && !isEditingTag && !isMenuOpen}
          tabIndex={0}
          aria-label={`${node.title || node.url || '新标签页'}${isSounding ? '（正在播放音频）' : ''}${node.positionPinned ? '（已固定）' : ''}`}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              sendMessage({ type: 'ACTIVATE_TAB', tabId: node.tabId });
            }
          }}
          onDragStart={(e) => {
            e.stopPropagation();
            if (isPositionLocked) { e.preventDefault(); return; }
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
          <TabAudioWaveBg active={isSounding} />

          {draggedTabId !== null && depth > 0 && (
            <div
              className="tab-row-drag-gutter"
              style={{ left: -depth * indentStep, width: depth * indentStep }}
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
              aria-label={node.collapsed ? '展开子标签' : '折叠子标签'}
              aria-expanded={forceExpanded || !node.collapsed}
              onClick={(e) => {
                e.stopPropagation();
                sendMessage({ type: 'TOGGLE_TAB_COLLAPSE', tabId: node.tabId });
              }}
            >
              <span className="disclosure-chevron" data-open={String(forceExpanded || !node.collapsed)}>
                <ChevronRight size={13} />
              </span>
            </button>
          ) : (
            <span className="tab-chevron-spacer" title={details} />
          )}

          {node.status === 'loading' ? (
            <span className="tab-status-icon">
              <Loader2 size={14} className="spin" />
            </span>
          ) : (
            <TabFavicon src={node.favIconUrl} className="tab-favicon" fallback={
              <span className="tab-favicon-fallback">
                <Globe size={11} />
              </span>
            } />
          )}

          <span className="tab-title" title={details}>
            {node.title || node.url || '新标签页'}
          </span>

          {node.positionPinned && (
            <span className="tab-position-pin" role="img" aria-label="已固定位置"
              title="已固定位置；请在“更多”中解除固定后再移动或关闭">
              <Pin size={12} />
            </span>
          )}

          {windowBadgeLabel && (
            <span className="tab-window-badge" title={`位于 ${windowBadgeLabel}`}>
              {windowBadgeLabel}
            </span>
          )}

          {displayedTag ? (
            <span className={`tab-tag-wrap ${displayedEmoji ? 'has-emoji' : ''}`}>
              <span className={`tag-pill ${displayedEmoji ? 'has-emoji' : ''}`} data-tone={displayedTag.tone} title={displayedTag.label}>
                {displayedEmoji && (
                  <button
                    type="button"
                    className="tag-pill-emoji-btn"
                    title={`表情：${getTagEmojiLabel(displayedEmoji)}（点击更换或清除）`}
                    aria-label={`更换标签表情 ${getTagEmojiLabel(displayedEmoji)}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openEmojiPicker(node.tabId, e.currentTarget);
                    }}
                  >
                    <TagEmojiIcon emojiId={displayedEmoji} size={13} />
                  </button>
                )}
                <span className="tag-pill-text">{displayedTag.label}</span>
              </span>
            </span>
          ) : displayedEmoji ? (
            <span className="tab-tag-wrap tab-tag-wrap-emoji-only">
              <button
                type="button"
                className="tab-emoji-only"
                title={`表情：${getTagEmojiLabel(displayedEmoji)}（点击更换或清除）`}
                aria-label={`更换标签表情 ${getTagEmojiLabel(displayedEmoji)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  openEmojiPicker(node.tabId, e.currentTarget);
                }}
              >
                <TagEmojiIcon emojiId={displayedEmoji} size={15} />
              </button>
            </span>
          ) : null}

          <div className="tab-hover-actions" onClick={(e) => e.stopPropagation()} onDragStart={(e) => e.preventDefault()}>
            {inlineActionsTabId === node.tabId ? <>
              <button className="icon-btn icon-btn-sm" title="新建同级标签页" aria-label="新建同级标签页"
                onClick={() => sendMessage({ type: 'CREATE_SIBLING_TAB', sourceTabId: node.tabId })}>
                <Plus size={13} />
              </button>
              <button className="icon-btn icon-btn-sm" title="复制副本" aria-label="复制副本"
                onClick={() => sendMessage({ type: 'DUPLICATE_TAB', tabId: node.tabId })}>
                <Copy size={12} />
              </button>
              <button className="icon-btn icon-btn-sm" title="手动打标签" aria-label="手动打标签"
                onClick={(e) => {
                  setMenuTabId(null);
                  setPopoverAnchor(e.currentTarget);
                  openTagEditor(node.tabId, tag?.label ?? '', tag?.tone ?? 'medium', activeEmoji);
                }}>
                <Tag size={12} />
              </button>
            </> : <button
              className="icon-btn icon-btn-sm"
              title="更多操作"
              aria-label="更多操作"
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              onClick={(e) => {
                setPopoverAnchor(e.currentTarget);
                setEditingTagTabId(null);
                setEmojiPickerTabId(null);
                setMenuTabId(current => current === node.tabId ? null : node.tabId);
              }}
            >
              <MoreHorizontal size={14} />
            </button>}
            <button
              className="icon-btn icon-btn-sm tab-quick-close"
              title={isPositionLocked ? TAB_PINNED_ERROR : "关闭标签（按住 Shift / Alt 点击关闭整棵子树）"}
              aria-label="关闭标签"
              disabled={isPositionLocked}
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

          {isMenuOpen && popoverAnchor && (
            <TabPopover anchor={popoverAnchor} role="menu" label="标签页操作"
              actionMenu onClose={closeMenu}>
              <button className="popover-item" role="menuitem" aria-keyshortcuts="S" onClick={() => {
                setMenuTabId(null);
                popoverAnchor.focus();
                sendMessage({ type: 'CREATE_SIBLING_TAB', sourceTabId: node.tabId });
              }}><Plus size={13} />新建同级标签页<kbd className="tab-menu-shortcut" aria-hidden="true">S</kbd></button>
              <button className="popover-item" role="menuitem" aria-keyshortcuts="C" onClick={() => {
                setMenuTabId(null);
                popoverAnchor.focus();
                sendMessage({ type: 'CREATE_CHILD_TAB', parentTabId: node.tabId });
              }}><CornerDownRight size={13} />新建子标签页<kbd className="tab-menu-shortcut" aria-hidden="true">C</kbd></button>
              <button className="popover-item" role="menuitem" aria-keyshortcuts="D" onClick={() => {
                setMenuTabId(null);
                popoverAnchor.focus();
                sendMessage({ type: 'DUPLICATE_TAB', tabId: node.tabId });
              }}><Copy size={12} />复制副本<kbd className="tab-menu-shortcut" aria-hidden="true">D</kbd></button>
              <button className="popover-item" role="menuitem" aria-keyshortcuts="T" onClick={() =>
                openTagEditor(node.tabId, tag?.label ?? '', tag?.tone ?? 'medium', activeEmoji)
              }><Tag size={12} />手动设置标签<kbd className="tab-menu-shortcut" aria-hidden="true">T</kbd></button>
              <button className="popover-item" role="menuitem" aria-keyshortcuts="E" onClick={() => {
                setMenuTabId(null);
                setEditingTagTabId(null);
                setEmojiPickerTabId(node.tabId);
              }}><SmilePlus size={12} />{activeEmoji ? '更换标签表情' : '添加标签表情'}<kbd className="tab-menu-shortcut" aria-hidden="true">E</kbd></button>
              <button className="popover-item" role="menuitem" aria-keyshortcuts="P"
                title={node.positionPinned ? '解除后可移动和关闭标签页' : '保留当前树位置，防止在扩展内误移或误删'}
                onClick={() => {
                  setMenuTabId(null);
                  popoverAnchor.focus();
                  sendMessage({ type: 'SET_TAB_POSITION_PINNED', tabId: node.tabId, pinned: !node.positionPinned });
                }}>
                {node.positionPinned ? <PinOff size={13} /> : <Pin size={13} />}
                {node.positionPinned ? '解除固定' : '固定标签页'}
                <kbd className="tab-menu-shortcut" aria-hidden="true">P</kbd>
              </button>
              <div className="popover-divider" role="separator" />
              <button className="popover-item danger" role="menuitem" aria-keyshortcuts="X" disabled={isPositionLocked} title={isPositionLocked ? TAB_PINNED_ERROR : undefined} onClick={(e) => {
                setMenuTabId(null);
                sendMessage({ type: 'CLOSE_TAB', tabId: node.tabId, includeSubtree: e.altKey || e.shiftKey });
              }}><X size={13} />关闭标签<kbd className="tab-menu-shortcut" aria-hidden="true">X</kbd></button>
              {hasChildren && <button className="popover-item danger" role="menuitem" aria-keyshortcuts="Shift+X" disabled={isPositionLocked} title={isPositionLocked ? TAB_PINNED_ERROR : undefined} onClick={() => {
                setMenuTabId(null);
                sendMessage({ type: 'CLOSE_TAB', tabId: node.tabId, includeSubtree: true });
              }}><X size={13} />关闭整棵子树<kbd className="tab-menu-shortcut" aria-hidden="true">Shift+X</kbd></button>}
            </TabPopover>
          )}

          {isPickingEmoji && popoverAnchor && (
            <TabPopover
              anchor={popoverAnchor}
              className="emoji-picker-popover"
              role="dialog"
              label="选择标签表情"
              onClose={() => setEmojiPickerTabId(null)}
            >
              <TagEmojiPickerPanel
                selectedEmoji={activeEmoji}
                recentEmojis={recentTagEmojis}
                onSelect={(emoji) => selectTabEmoji(node.tabId, emoji)}
              />
            </TabPopover>
          )}

          {isEditingTag && popoverAnchor && (
            <TabPopover
              anchor={popoverAnchor}
              className="tag-editor"
              role="dialog"
              label="设置标签"
              onClose={() => {
                setEditingTagTabId(null);
                setTagEditorEmojiOpen(false);
              }}
            >
              {node.domainTag && <p className="domain-tag-hint">此页沿用域名标签「{node.domainTag.label}」。这里仅修改当前标签页；域名标签可在设置中管理。</p>}
              <div className="tag-input-row">
                <button
                  type="button"
                  className={`tag-editor-emoji-btn ${tagEmojiDraft ? 'has-emoji' : ''} ${tagEditorEmojiOpen ? 'open' : ''}`}
                  title={tagEmojiDraft ? `已选表情：${getTagEmojiLabel(tagEmojiDraft)}（点击更换）` : '添加标签表情'}
                  aria-label="选择标签表情"
                  aria-expanded={tagEditorEmojiOpen}
                  onClick={() => setTagEditorEmojiOpen((open) => !open)}
                >
                  {tagEmojiDraft ? <TagEmojiIcon emojiId={tagEmojiDraft} size={18} /> : <SmilePlus size={15} />}
                </button>
                <input
                  className="tag-input"
                  aria-label="标签名称"
                  autoFocus
                  placeholder="输入标签名（留空恢复自动）"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveTag(node.tabId, activeEmoji);
                    if (e.key === 'Escape') {
                      setEditingTagTabId(null);
                      setTagEditorEmojiOpen(false);
                    }
                  }}
                />
              </div>
              {tagEditorEmojiOpen && (
                <TagEmojiPickerPanel
                  compact
                  selectedEmoji={tagEmojiDraft}
                  recentEmojis={recentTagEmojis}
                  onSelect={(emoji) => {
                    setTagEmojiDraft(emoji);
                    setTagEditorEmojiOpen(false);
                  }}
                />
              )}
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
                    setTagEditorEmojiOpen(false);
                  }}
                >
                  清除手动
                </button>
                <div className="tag-editor-actions">
                  <button
                    className="btn-ghost-xs"
                    onClick={() => {
                      setEditingTagTabId(null);
                      setTagEditorEmojiOpen(false);
                    }}
                  >
                    取消
                  </button>
                  <button
                    className="btn-primary-xs"
                    onClick={() => saveTag(node.tabId, activeEmoji)}
                  >
                    确定
                  </button>
                </div>
              </div>
            </TabPopover>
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

  const orderedOriginGroups = activeOrigins.size > 0
    ? [
        ...originGroups.filter(group => !activeOrigins.has(group.sourceId)),
        ...originGroups.filter(group => activeOrigins.has(group.sourceId)),
      ]
    : originGroups;

  return (
    <div ref={treeRef} className="tree-list" style={{ '--tree-indent': `${indentStep}px` } as React.CSSProperties}>
      <svg className="tab-origin-links" aria-hidden="true">
        {orderedOriginGroups.map(group => {
          const isHighlighted = activeOrigins.has(group.sourceId);
          const isDimmed = activeOrigins.size > 0 && !isHighlighted;
          return (
            <g
              key={group.sourceId}
              data-source-tab={group.sourceId}
              data-target-tab={group.targetIds.join(',')}
              className={[
                group.onRail ? 'is-on-rail' : 'is-root-rail',
                isHighlighted ? 'is-highlighted' : isDimmed ? 'is-dimmed' : '',
              ].filter(Boolean).join(' ')}
            >
              <path className="origin-track" d={`M ${group.x} ${group.minY} V ${group.maxY}`} />
              {group.onRail && (
                <circle className="origin-node-halo" cx={group.x} cy={group.sourceY} r="3.1" />
              )}
              <circle className="origin-source-dot" cx={group.x} cy={group.sourceY} r="2.1" />
              {group.targetYs.map((targetY, idx) => (
                <React.Fragment key={group.targetIds[idx]}>
                  {group.onRail && (
                    <circle className="origin-node-halo" cx={group.x} cy={targetY} r="2.7" />
                  )}
                  <circle className="origin-target-dot" cx={group.x} cy={targetY} r="1.8" />
                </React.Fragment>
              ))}
            </g>
          );
        })}
      </svg>
      {effectiveRows.map((row) =>
        row.kind === 'divider' ? renderDivider(row.divider) : renderBranch(row.item, [])
      )}
    </div>
  );
};
