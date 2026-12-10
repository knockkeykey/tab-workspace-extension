import React, { useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type { PresenceState } from '../../shared/motion';
import type { TabNode } from '../../shared/types';

export const PlayingTabsButton: React.FC<{
  tabs?: Record<number, TabNode>;
  presence: { mounted: boolean; state: PresenceState };
  onShowToast: (message: string) => void;
}> = ({ tabs, presence, onShowToast }) => {
  const [pending, setPending] = useState(false);
  const soundingTabs = Object.values(tabs ?? {}).filter(tab => tab.audible && !tab.muted);
  // Chrome records which extension muted a tab, keeping restore available
  // after playback stops or the side panel is reopened.
  const mutedTabs = Object.values(tabs ?? {}).filter(tab => tab.muted && tab.mutedByExtension);
  const restoring = soundingTabs.length === 0;
  const targets = restoring ? mutedTabs : soundingTabs;
  const visible = targets.length > 0;
  const lastVisible = useRef({ restoring, count: targets.length });
  if (visible) lastVisible.current = { restoring, count: targets.length };
  if (!presence.mounted) return null;
  // Keep the previous icon/count while it fades out, instead of swapping to
  // an empty restore button for the last frame of playback.
  const display = visible ? { restoring, count: targets.length } : lastVisible.current;

  const action = restoring ? '恢复声音' : '静音';
  const title = display.restoring ? `恢复 ${display.count} 个标签页的声音`
    : `静音 ${display.count} 个正在出声的标签页`;

  const toggleMute = async () => {
    if (pending || !visible) return;
    setPending(true);
    try {
      const result = await sendMessage<{ ok: boolean; updatedCount?: number; failedCount?: number }>({
        type: 'SET_TABS_MUTED', tabIds: targets.map(tab => tab.tabId), muted: !restoring,
      });
      if (!result?.ok) {
        onShowToast(result?.updatedCount
          ? `已${action} ${result.updatedCount} 个标签页，另有 ${result.failedCount ?? 1} 个未成功，请重试`
          : `${action}失败，标签页可能已关闭，请重试`);
      }
    } catch {
      onShowToast(`无法${action}，请重试`);
    } finally {
      setPending(false);
    }
  };

  return <button
    className={`icon-btn sp-playing-button ${display.restoring ? 'is-active' : ''}`}
    data-presence={presence.state}
    title={title}
    aria-label={title}
    aria-pressed={display.restoring}
    aria-hidden={!visible || undefined}
    disabled={pending || !visible}
    onClick={() => void toggleMute()}
  >
    {display.restoring ? <VolumeX size={15} /> : <Volume2 size={15} />}
    {display.count > 1 && <span className="sp-playing-count" aria-hidden="true">
      {display.count > 99 ? '99+' : display.count}
    </span>}
  </button>;
};
