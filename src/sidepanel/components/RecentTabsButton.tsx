import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftToLine, Globe } from 'lucide-react';
import { RECENT_TABS_LIMIT } from '../../shared/externalTabReturn';
import { sendMessage } from '../../shared/runtime';
import type { TabNode, Workspace } from '../../shared/types';
import { TabPopover } from './TabPopover';

const LONG_PRESS_MS = 400;

export const RecentTabsButton: React.FC<{
  recentTabIds?: number[];
  tabs?: Record<number, TabNode>;
  workspaces?: Workspace[];
  currentWindowId: number | null;
  onShowToast: (message: string) => void;
}> = ({ recentTabIds, tabs, workspaces, currentWindowId, onShowToast }) => {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [pending, setPending] = useState(false);
  const lockRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  const workspaceNameMap = useMemo(
    () => new Map((workspaces ?? []).map((ws) => [ws.id, ws.name])),
    [workspaces]
  );

  const recentTabs = useMemo(() => {
    if (currentWindowId === null || !recentTabIds?.length || !tabs) return [];
    const list: TabNode[] = [];
    for (const id of recentTabIds) {
      const tab = tabs[id];
      if (!tab || tab.windowId !== currentWindowId || tab.active) continue;
      list.push(tab);
      if (list.length >= RECENT_TABS_LIMIT) break;
    }
    return list;
  }, [recentTabIds, tabs, currentWindowId]);

  const topTab = recentTabs[0];
  const canReturn = Boolean(topTab);

  useEffect(() => {
    if (recentTabs.length === 0) setAnchor(null);
  }, [recentTabs.length]);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => clearLongPress, []);

  const returnToTab = async (tabId: number) => {
    if (lockRef.current || currentWindowId === null) return;
    lockRef.current = true;
    setPending(true);
    setAnchor(null);
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>({
        type: 'RETURN_TO_RECENT_TAB',
        windowId: currentWindowId,
        tabId,
      });
      if (!result?.ok) onShowToast(result?.error || '返回未完成，请重试');
    } catch {
      onShowToast('返回未完成，请重试');
    } finally {
      lockRef.current = false;
      setPending(false);
    }
  };

  const topLabel = topTab ? (topTab.title || topTab.url || '原标签页') : '';
  const buttonTitle = !canReturn
    ? '暂无可返回的标签页'
    : recentTabs.length > 1
      ? `左键返回：${topLabel} · 右键/长按查看最近 (${recentTabs.length})`
      : `返回：${topLabel}`;

  return (
    <>
      <button
        className={`icon-btn sp-return-button ${anchor ? 'is-active' : ''}`}
        title={buttonTitle}
        aria-label={buttonTitle}
        aria-haspopup={canReturn ? 'menu' : undefined}
        aria-expanded={canReturn ? Boolean(anchor) : undefined}
        disabled={!canReturn || pending}
        onPointerDown={(event) => {
          if (event.button !== 0 || !canReturn || pending) return;
          clearLongPress();
          longPressTriggeredRef.current = false;
          const el = event.currentTarget;
          longPressTimerRef.current = window.setTimeout(() => {
            longPressTimerRef.current = null;
            longPressTriggeredRef.current = true;
            setAnchor(el);
          }, LONG_PRESS_MS);
        }}
        onPointerUp={clearLongPress}
        onPointerLeave={clearLongPress}
        onPointerCancel={clearLongPress}
        onContextMenu={(event) => {
          if (!canReturn) return;
          event.preventDefault();
          clearLongPress();
          setAnchor(anchor ? null : event.currentTarget);
        }}
        onClick={() => {
          if (longPressTriggeredRef.current) {
            longPressTriggeredRef.current = false;
            return;
          }
          if (anchor) {
            setAnchor(null);
            return;
          }
          if (topTab) void returnToTab(topTab.tabId);
        }}
        onKeyDown={(event) => {
          if (canReturn && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault();
            setAnchor(event.currentTarget);
          }
        }}
      >
        <ArrowLeftToLine size={15} />
      </button>

      {anchor && recentTabs.length > 0 && (
        <TabPopover
          anchor={anchor}
          role="menu"
          label="最近访问的标签页"
          className="sp-recent-menu"
          onClose={() => setAnchor(null)}
        >
          <div className="popover-section-label">最近访问</div>
          {recentTabs.map((tab, index) => {
            const label = tab.title || tab.url || '新标签页';
            const wsName = tab.workspaceId
              ? workspaceNameMap.get(tab.workspaceId) || '工作区'
              : '未分组';
            return (
              <button
                key={tab.tabId}
                role="menuitem"
                className="popover-item sp-recent-item"
                title={`${label}\n${wsName}`}
                onClick={() => void returnToTab(tab.tabId)}
              >
                {tab.favIconUrl ? (
                  <img className="sp-recent-favicon" src={tab.favIconUrl} alt="" />
                ) : (
                  <Globe size={14} className="sp-recent-favicon" />
                )}
                <span className="sp-recent-text">
                  <span className="sp-recent-title">{label}</span>
                  <span className="sp-recent-caption">{wsName}</span>
                </span>
                {index === 0 && <span className="sp-recent-badge">上一个</span>}
              </button>
            );
          })}
        </TabPopover>
      )}
    </>
  );
};
