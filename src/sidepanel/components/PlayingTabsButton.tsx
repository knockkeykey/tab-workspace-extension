import React, { useEffect, useMemo, useState } from 'react';
import { Globe, Volume2, VolumeX } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type { TabNode } from '../../shared/types';
import { TabPopover } from './TabPopover';

export const PlayingTabsButton: React.FC<{
  tabs?: Record<number, TabNode>;
  currentWindowId: number | null;
  windowLabelMap: Map<number, string>;
  onShowToast: (message: string) => void;
}> = ({ tabs, currentWindowId, windowLabelMap, onShowToast }) => {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const playingTabs = useMemo(() => Object.values(tabs ?? {})
    .filter(tab => tab.audible)
    .sort((a, b) => Number(b.windowId === currentWindowId) - Number(a.windowId === currentWindowId)
      || a.windowId - b.windowId || a.order - b.order), [tabs, currentWindowId]);

  useEffect(() => {
    if (playingTabs.length === 0) setAnchor(null);
  }, [playingTabs.length]);

  const activate = async (tab: TabNode) => {
    setAnchor(null);
    try {
      const result = await sendMessage({ type: 'ACTIVATE_TAB', tabId: tab.tabId });
      if (!result?.ok) onShowToast('该标签已关闭，请重新选择播放标签');
    } catch {
      onShowToast('无法切换播放标签，请重试');
    }
  };

  if (playingTabs.length === 0) return null;
  const multiple = playingTabs.length > 1;
  const title = multiple ? `查看 ${playingTabs.length} 个播放标签`
    : `切换到播放标签：${playingTabs[0].title || playingTabs[0].url || '新标签页'}`;

  return <>
    <button
      className={`icon-btn sp-playing-button ${anchor ? 'is-active' : ''}`}
      title={title}
      aria-label={title}
      aria-haspopup={multiple || anchor ? 'menu' : undefined}
      aria-expanded={multiple || anchor ? Boolean(anchor) : undefined}
      onClick={(event) => {
        if (anchor) setAnchor(null);
        else if (multiple) setAnchor(event.currentTarget);
        else void activate(playingTabs[0]);
      }}
      onKeyDown={(event) => {
        if (multiple && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
          event.preventDefault();
          setAnchor(event.currentTarget);
        }
      }}
    >
      <Volume2 size={15} />
      {multiple && <span className="sp-playing-count" aria-hidden="true">
        {playingTabs.length > 99 ? '99+' : playingTabs.length}
      </span>}
    </button>
    {anchor && <TabPopover anchor={anchor} role="menu" label="正在播放的标签页"
      className="sp-playing-menu" onClose={() => setAnchor(null)}>
      {playingTabs.map(tab => {
        const label = tab.title || tab.url || '新标签页';
        const windowLabel = windowLabelMap.get(tab.windowId) || '其他窗口';
        return <button key={tab.tabId} role="menuitem" className="popover-item sp-playing-item"
          title={`${label}\n${windowLabel}${tab.muted ? ' · 已静音' : ''}`}
          onClick={() => void activate(tab)}>
          {tab.favIconUrl ? <img className="sp-playing-favicon" src={tab.favIconUrl} alt="" />
            : <Globe size={14} className="sp-playing-favicon" />}
          <span className="sp-playing-text">
            <span className="sp-playing-title">{label}</span>
            <span className="sp-playing-caption">{windowLabel}{tab.muted ? ' · 已静音' : ''}</span>
          </span>
          {tab.muted ? <VolumeX size={13} className="sp-playing-status is-muted" />
            : <Volume2 size={13} className="sp-playing-status" />}
        </button>;
      })}
    </TabPopover>}
  </>;
};
