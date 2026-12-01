import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { WORKSPACE_COLORS } from '../../shared/colors';
import { sendMessage } from '../../shared/runtime';
import type { PanelItemRef, PanelWidget } from '../../shared/types';
import { isSamePanelItem } from '../../shared/widgets';

export const PANEL_ITEM_MIME = 'application/x-tabspace-panel-item';

export function serializePanelItem(item: PanelItemRef): string {
  return JSON.stringify(item);
}

export function parsePanelItem(raw: string): PanelItemRef | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PanelItemRef>;
    if ((parsed.kind === 'workspace' || parsed.kind === 'widget') && typeof parsed.id === 'string') {
      return { kind: parsed.kind, id: parsed.id };
    }
  } catch {
    // ignore malformed drag payloads
  }
  return null;
}

interface WidgetCardProps {
  widget: PanelWidget;
  icon: React.ReactNode;
  headerBadge?: React.ReactNode;
  headerExtraActions?: React.ReactNode;
  extraClassName?: string;
  draggedPanelItem: PanelItemRef | null;
  dropPosition: 'before' | 'after' | null;
  canDrag?: boolean;
  onDragStartPanelItem: (item: PanelItemRef) => void;
  onDragEndPanelItem: () => void;
  onDragOverPanelItem: (target: PanelItemRef, position: 'before' | 'after') => void;
  onDragLeavePanelItem: (target: PanelItemRef) => void;
  onDropPanelItem: (
    source: PanelItemRef,
    target: PanelItemRef,
    position: 'before' | 'after'
  ) => void;
  onExternalDragOver?: (e: React.DragEvent<HTMLElement>) => void;
  onExternalDragLeave?: (e: React.DragEvent<HTMLElement>) => void;
  onExternalDrop?: (e: React.DragEvent<HTMLElement>) => void;
  children: React.ReactNode;
}

export const WidgetCard: React.FC<WidgetCardProps> = ({
  widget,
  icon,
  headerBadge,
  headerExtraActions,
  extraClassName,
  draggedPanelItem,
  dropPosition,
  canDrag = true,
  onDragStartPanelItem,
  onDragEndPanelItem,
  onDragOverPanelItem,
  onDragLeavePanelItem,
  onDropPanelItem,
  onExternalDragOver,
  onExternalDragLeave,
  onExternalDrop,
  children,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(widget.name);
  const menuRef = useRef<HTMLDivElement>(null);

  const selfRef: PanelItemRef = { kind: 'widget', id: widget.id };
  const isDraggingSelf = isSamePanelItem(draggedPanelItem, selfRef);
  const isHeaderDraggable = canDrag && !renaming && !menuOpen;

  useEffect(() => {
    setNameDraft(widget.name);
  }, [widget.name]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const commitRename = async () => {
    setRenaming(false);
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== widget.name) {
      await sendMessage({
        type: 'UPDATE_WIDGET',
        widgetId: widget.id,
        patch: { name: trimmed },
      });
    } else {
      setNameDraft(widget.name);
    }
  };

  const handleDelete = async () => {
    setMenuOpen(false);
    await sendMessage({ type: 'DELETE_WIDGET', widgetId: widget.id });
  };

  return (
    <section
      id={`widget-card-${widget.id}`}
      className={[
        'ws-card',
        'widget-card',
        extraClassName ?? '',
        isDraggingSelf ? 'is-dragging-ws' : '',
        dropPosition === 'before' ? 'ws-drop-before' : '',
        dropPosition === 'after' ? 'ws-drop-after' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-ws-color={widget.color}
      onDragOver={(e) => {
        if (draggedPanelItem === null) {
          onExternalDragOver?.(e);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!isDraggingSelf) {
          const rect = e.currentTarget.getBoundingClientRect();
          const pos: 'before' | 'after' =
            e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
          onDragOverPanelItem(selfRef, pos);
        }
      }}
      onDragLeave={(e) => {
        if (draggedPanelItem === null) {
          onExternalDragLeave?.(e);
          return;
        }
        if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) {
          return;
        }
        onDragLeavePanelItem(selfRef);
      }}
      onDrop={(e) => {
        const source =
          parsePanelItem(e.dataTransfer.getData(PANEL_ITEM_MIME)) ?? draggedPanelItem;
        if (!source) {
          onExternalDrop?.(e);
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const pos: 'before' | 'after' =
          dropPosition ?? (e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
        onDropPanelItem(source, selfRef, pos);
      }}
    >
      <div
        className={`ws-header widget-header ${isHeaderDraggable ? 'is-draggable' : ''}`}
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
          <span className="ws-icon" aria-hidden="true">
            {icon}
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
                  setNameDraft(widget.name);
                }
              }}
            />
          ) : (
            <span
              className="ws-title"
              title="双击重命名"
              onDoubleClick={() => setRenaming(true)}
            >
              {widget.name}
            </span>
          )}
          {headerBadge}
        </div>

        <div className="ws-header-right" ref={menuRef}>
          {headerExtraActions}
          <button
            className="icon-btn icon-btn-sm"
            title="更多操作"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <MoreHorizontal size={14} />
          </button>

          {menuOpen && (
            <div className="popover-menu">
              <button
                className="popover-item"
                onClick={() => {
                  setMenuOpen(false);
                  setRenaming(true);
                }}
              >
                <Pencil size={13} />
                <span>重命名</span>
              </button>

              <div className="popover-divider" />
              <div className="color-picker-row">
                {WORKSPACE_COLORS.map((c) => (
                  <button
                    key={c.id}
                    className={`color-swatch ${widget.color === c.id ? 'is-selected' : ''}`}
                    style={{ background: c.hex }}
                    title={c.label}
                    onClick={async () => {
                      await sendMessage({
                        type: 'UPDATE_WIDGET',
                        widgetId: widget.id,
                        patch: { color: c.id },
                      });
                    }}
                  />
                ))}
              </div>
              <div className="popover-divider" />

              <button className="popover-item is-danger" onClick={handleDelete}>
                <Trash2 size={13} />
                <span>移除小组件</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {children}
    </section>
  );
};
