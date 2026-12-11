import React, { useEffect, useRef, useState } from 'react';
import { Inbox, Plus } from 'lucide-react';
import { usePresence } from '../../shared/motion';
import type { TabNode, Workspace } from '../../shared/types';

export type QuickDropTarget =
  | { kind: 'workspace'; workspace: Workspace }
  | { kind: 'ungrouped' };

type HoveredTarget =
  | { kind: 'workspace'; id: string }
  | { kind: 'ungrouped' }
  | { kind: 'new' }
  | null;

interface QuickDropDockProps {
  draggedTab: TabNode | null;
  targets: QuickDropTarget[];
  tabCountsByWorkspace: Map<string, number>;
  onDropToWorkspace: (workspace: Workspace, tabId: number) => void;
  onDropToUngrouped: (tabId: number) => void;
  onDropToNewWorkspace: (tabId: number) => void;
  onDragCleanup: () => void;
}

export const QuickDropDock: React.FC<QuickDropDockProps> = ({
  draggedTab,
  targets,
  tabCountsByWorkspace,
  onDropToWorkspace,
  onDropToUngrouped,
  onDropToNewWorkspace,
  onDragCleanup,
}) => {
  const [hovered, setHovered] = useState<HoveredTarget>(null);
  const lastTabRef = useRef<TabNode | null>(draggedTab);
  if (draggedTab) lastTabRef.current = draggedTab;
  const { mounted, state: presenceState } = usePresence(Boolean(draggedTab), 140);

  useEffect(() => {
    if (!draggedTab) {
      setHovered(null);
    }
  }, [draggedTab]);

  const activeTab = draggedTab ?? lastTabRef.current;
  if (!mounted || !activeTab) return null;

  const resolveSourceTabId = (e: React.DragEvent): number => {
    const raw = e.dataTransfer.getData('text/plain');
    return Number(raw) || activeTab.tabId;
  };

  const handleChipDragLeave = (
    e: React.DragEvent<HTMLDivElement>,
    matchesCurrent: boolean
  ) => {
    if (!matchesCurrent) return;
    if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) {
      return;
    }
    setHovered(null);
  };

  const showUngroupedTarget = activeTab.workspaceId !== null;

  const renderUngroupedTarget = () => {
    if (!showUngroupedTarget) return null;
    return (
      <div
        key="ungrouped"
        className={[
          'quick-drop-chip',
          'is-ungrouped',
          hovered?.kind === 'ungrouped' ? 'is-over' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          if (hovered?.kind !== 'ungrouped') {
            setHovered({ kind: 'ungrouped' });
          }
        }}
        onDragLeave={(e) =>
          handleChipDragLeave(e, hovered?.kind === 'ungrouped')
        }
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const tabId = resolveSourceTabId(e);
          setHovered(null);
          onDropToUngrouped(tabId);
          onDragCleanup();
        }}
      >
        <Inbox size={12} className="quick-drop-chip-icon" />
        <span className="quick-drop-name">未分组</span>
      </div>
    );
  };

  return (
    <aside
      className="quick-drop-dock"
      data-presence={presenceState}
      aria-label="快速移入工作区"
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setHovered(null);
        onDragCleanup();
      }}
    >
      <div className="quick-drop-chips">
        {targets.map((target) => {
          if (target.kind === 'ungrouped') return renderUngroupedTarget();
          const ws = target.workspace;
          const isCurrent = activeTab.workspaceId === ws.id;
          const isOver = hovered?.kind === 'workspace' && hovered.id === ws.id;
          const count = tabCountsByWorkspace.get(ws.id) ?? 0;

          return (
            <div
              key={ws.id}
              className={[
                'quick-drop-chip',
                isCurrent ? 'is-current' : '',
                isOver ? 'is-over' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              data-ws-color={ws.color}
              aria-disabled={isCurrent}
              onDragOver={(e) => {
                if (isCurrent) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                if (!isOver) {
                  setHovered({
                    kind: 'workspace',
                    id: ws.id,
                  });
                }
              }}
              onDragLeave={(e) => handleChipDragLeave(e, isOver)}
              onDrop={(e) => {
                if (isCurrent) return;
                e.preventDefault();
                e.stopPropagation();
                const tabId = resolveSourceTabId(e);
                setHovered(null);
                onDropToWorkspace(ws, tabId);
                onDragCleanup();
              }}
            >
              <span className="quick-drop-dot" />
              <span className="quick-drop-name">{ws.name}</span>
              {isCurrent ? (
                <span className="quick-drop-badge">当前</span>
              ) : (
                <span className="quick-drop-count">{count}</span>
              )}
            </div>
          );
        })}

        <div
          className={[
            'quick-drop-chip',
            'is-new',
            hovered?.kind === 'new' ? 'is-over' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            if (hovered?.kind !== 'new') {
              setHovered({ kind: 'new' });
            }
          }}
          onDragLeave={(e) => handleChipDragLeave(e, hovered?.kind === 'new')}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const tabId = resolveSourceTabId(e);
            setHovered(null);
            onDropToNewWorkspace(tabId);
            onDragCleanup();
          }}
        >
          <Plus size={12} className="quick-drop-chip-icon" />
          <span className="quick-drop-name">新建工作区</span>
        </div>
      </div>
    </aside>
  );
};
