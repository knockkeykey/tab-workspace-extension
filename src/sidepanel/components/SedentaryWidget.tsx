import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  PersonStanding,
  Play,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type {
  PanelItemRef,
  SedentaryWidget as SedentaryWidgetType,
} from '../../shared/types';
import {
  formatCountdownMs,
  formatDurationShort,
  getLocalDateKey,
  getRecentDateKeys,
  getSedentaryIntervalMs,
  getTodaySedentaryStat,
  SEDENTARY_PRESET_MINUTES,
} from '../../shared/widgets';
import { WidgetCard } from './WidgetCard';

export function playSedentaryChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // E5 -> A5 gentle chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.13, now + idx * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.5);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 900);
  } catch {
    // Audio playback may be blocked if no user gesture yet
  }
}

interface SedentaryWidgetProps {
  widget: SedentaryWidgetType;
  draggedPanelItem: PanelItemRef | null;
  dropPosition: 'before' | 'after' | null;
  canDrag?: boolean;
  onShowToast?: (text: string) => void;
  onDragStartPanelItem: (item: PanelItemRef) => void;
  onDragEndPanelItem: () => void;
  onDragOverPanelItem: (target: PanelItemRef, position: 'before' | 'after') => void;
  onDragLeavePanelItem: (target: PanelItemRef) => void;
  onDropPanelItem: (
    source: PanelItemRef,
    target: PanelItemRef,
    position: 'before' | 'after'
  ) => void;
}

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

function getShortDayLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return '今';
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return WEEKDAY_LABELS[dt.getDay()] ?? '';
}

export const SedentaryWidget: React.FC<SedentaryWidgetProps> = ({
  widget,
  draggedPanelItem,
  dropPosition,
  canDrag = true,
  onShowToast,
  onDragStartPanelItem,
  onDragEndPanelItem,
  onDragOverPanelItem,
  onDragLeavePanelItem,
  onDropPanelItem,
}) => {
  const [openPanel, setOpenPanel] = useState<'none' | 'stats' | 'settings'>('none');
  const [now, setNow] = useState(() => Date.now());
  const pingedTargetRef = useRef<number | null>(null);

  const { config, runtime } = widget;
  const isActive = runtime.status === 'running' || runtime.status === 'overdue';
  const isOverdue =
    runtime.status === 'overdue' ||
    (runtime.status === 'running' && runtime.dueAt !== null && now >= runtime.dueAt);

  useEffect(() => {
    if (!isActive) {
      pingedTargetRef.current = null;
      return;
    }
    setNow(Date.now());
    const id = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      const nextPingTarget =
        runtime.status === 'running' ? runtime.dueAt : runtime.nextReminderAt;
      if (
        nextPingTarget &&
        current >= nextPingTarget &&
        pingedTargetRef.current !== nextPingTarget
      ) {
        pingedTargetRef.current = nextPingTarget;
        sendMessage({ type: 'GET_STATE' }).catch(() => {});
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [isActive, runtime.status, runtime.dueAt, runtime.nextReminderAt]);

  const intervalMs = getSedentaryIntervalMs(config);
  const remainingMs =
    runtime.status === 'running' && runtime.dueAt
      ? Math.max(0, runtime.dueAt - now)
      : runtime.status === 'idle'
        ? intervalMs
        : 0;
  const overdueMs =
    isOverdue && runtime.dueAt ? Math.max(0, now - runtime.dueAt) : 0;
  const currentSitMs =
    isActive && runtime.startedAt ? Math.max(0, now - runtime.startedAt) : 0;
  const currentSitMinutes = Math.floor(currentSitMs / 60_000);

  // Depleting countdown bar: 100% -> 0% while running, 100% warning when overdue
  const progressPercent = isOverdue
    ? 100
    : runtime.status === 'running' && intervalMs > 0
      ? Math.min(100, Math.max(0, (remainingMs / intervalMs) * 100))
      : 100;

  const todayKey = getLocalDateKey(now);
  const todayStat = getTodaySedentaryStat(runtime, now);
  const todayLongestMs = Math.max(todayStat.longestSitMs, currentSitMs);

  const recent7Keys = getRecentDateKeys(7, now);
  const statByDate = new Map(runtime.dailyStats.map((item) => [item.date, item]));
  const recent7Data = recent7Keys.map((dateKey) => {
    const stat = statByDate.get(dateKey);
    return {
      date: dateKey,
      label: getShortDayLabel(dateKey, todayKey),
      isToday: dateKey === todayKey,
      standUps: stat?.standUps ?? 0,
      longestSitMs: stat?.longestSitMs ?? 0,
    };
  });
  const maxStandUps = Math.max(1, ...recent7Data.map((d) => d.standUps));

  const handleStart = () => {
    sendMessage({
      type: 'SEDENTARY_ACTION',
      widgetId: widget.id,
      action: 'start',
    }).catch(() => {});
  };

  const handleStandUp = async () => {
    try {
      const res = (await sendMessage({
        type: 'SEDENTARY_ACTION',
        widgetId: widget.id,
        action: 'standUp',
      })) as { ok?: boolean; counted?: boolean } | undefined;
      if (res?.ok) {
        onShowToast?.(
          res.counted
            ? '已记录起身，重新开始倒计时'
            : '不足 1 分钟不计次，已重新开始倒计时'
        );
      }
    } catch {
      // ignore
    }
  };

  const handleStop = () => {
    sendMessage({
      type: 'SEDENTARY_ACTION',
      widgetId: widget.id,
      action: 'stop',
    }).catch(() => {});
  };

  const updateConfigField = (patch: Partial<SedentaryWidgetType['config']>) => {
    sendMessage({
      type: 'UPDATE_WIDGET',
      widgetId: widget.id,
      patch: { config: patch },
    }).catch(() => {});
  };

  const togglePanel = (panel: 'stats' | 'settings') => {
    setOpenPanel((prev) => (prev === panel ? 'none' : panel));
  };

  return (
    <WidgetCard
      widget={widget}
      icon={<PersonStanding size={14} />}
      headerBadge={
        <span
          className="sedentary-today-badge"
          title={`今日已起身 ${todayStat.standUps} 次 · 最长连续久坐 ${formatDurationShort(todayLongestMs)}`}
        >
          起身 ×{todayStat.standUps}
        </span>
      }
      headerExtraActions={
        <>
          <button
            className={`icon-btn icon-btn-sm ${openPanel === 'stats' ? 'is-active' : ''}`}
            title="久坐统计"
            onClick={() => togglePanel('stats')}
          >
            <BarChart3 size={13} />
          </button>
          <button
            className={`icon-btn icon-btn-sm ${openPanel === 'settings' ? 'is-active' : ''}`}
            title="提醒设置"
            onClick={() => togglePanel('settings')}
          >
            <SlidersHorizontal size={13} />
          </button>
        </>
      }
      draggedPanelItem={draggedPanelItem}
      dropPosition={dropPosition}
      canDrag={canDrag}
      onDragStartPanelItem={onDragStartPanelItem}
      onDragEndPanelItem={onDragEndPanelItem}
      onDragOverPanelItem={onDragOverPanelItem}
      onDragLeavePanelItem={onDragLeavePanelItem}
      onDropPanelItem={onDropPanelItem}
    >
      <div className={`sedentary-body ${isOverdue ? 'is-overdue' : ''}`}>
        <div className="sedentary-main-row">
          <div className="sedentary-time-col">
            <div
              className={`sedentary-time ${
                isOverdue ? 'is-overdue' : isActive ? 'is-running' : ''
              }`}
            >
              {isOverdue ? `+${formatCountdownMs(overdueMs)}` : formatCountdownMs(remainingMs)}
            </div>
            <div className={`sedentary-status-sub ${isOverdue ? 'is-overdue' : ''}`}>
              {isOverdue
                ? '该起身活动了'
                : isActive
                  ? currentSitMinutes > 0
                    ? `已连续坐 ${currentSitMinutes} 分钟`
                    : `倒计时中 · ${config.intervalMinutes} 分钟`
                  : `未开始 · 每 ${config.intervalMinutes} 分钟提醒`}
            </div>
          </div>

          <div className="sedentary-action-row">
            {isActive ? (
              <>
                <button
                  className={`sedentary-primary-btn ${isOverdue ? 'is-overdue' : ''}`}
                  onClick={handleStandUp}
                  title="记录本次起身并重新开始倒计时"
                >
                  <PersonStanding size={13} />
                  <span>我站起来过了</span>
                </button>
                <button
                  className="icon-btn icon-btn-sm sedentary-stop-btn"
                  onClick={handleStop}
                  title="停止提醒"
                >
                  <Square size={11} />
                </button>
              </>
            ) : (
              <button
                className="sedentary-primary-btn"
                onClick={handleStart}
                title="开始久坐倒计时提醒"
              >
                <Play size={13} />
                <span>开始提醒</span>
              </button>
            )}
          </div>
        </div>

        <div
          className={`sedentary-progress-track ${
            isOverdue ? 'is-overdue' : !isActive ? 'is-idle' : ''
          }`}
          aria-hidden="true"
        >
          <div
            className={`sedentary-progress-fill ${
              isOverdue ? 'is-overdue' : !isActive ? 'is-idle' : ''
            }`}
            style={{ width: `${Math.round(progressPercent * 10) / 10}%` }}
          />
        </div>

        {openPanel === 'stats' && (
          <div className="sedentary-panel">
            <div className="sedentary-stat-cards">
              <div className="sedentary-stat-card">
                <span className="sedentary-stat-label">今日起身</span>
                <span className="sedentary-stat-value">
                  {todayStat.standUps}
                  <small> 次</small>
                </span>
              </div>
              <div className="sedentary-stat-card">
                <span className="sedentary-stat-label">今日最长连续</span>
                <span className="sedentary-stat-value">
                  {formatDurationShort(todayLongestMs)}
                </span>
              </div>
            </div>

            <div className="sedentary-chart-section">
              <div className="sedentary-chart-title">近 7 天起身次数</div>
              <div className="sedentary-bar-chart" role="list" aria-label="近 7 天起身次数">
                {recent7Data.map((day) => {
                  const barHeight =
                    day.standUps > 0 ? Math.max(18, Math.round((day.standUps / maxStandUps) * 100)) : 8;
                  return (
                    <div
                      key={day.date}
                      className={`sedentary-bar-col ${day.isToday ? 'is-today' : ''}`}
                      role="listitem"
                      title={`${day.date}：起身 ${day.standUps} 次${
                        day.longestSitMs > 0
                          ? `，最长连续 ${formatDurationShort(day.longestSitMs)}`
                          : ''
                      }`}
                    >
                      <span className="sedentary-bar-count">
                        {day.standUps > 0 ? day.standUps : ''}
                      </span>
                      <div className="sedentary-bar-track">
                        <div
                          className={`sedentary-bar-fill ${day.standUps === 0 ? 'is-empty' : ''}`}
                          style={{ height: `${barHeight}%` }}
                        />
                      </div>
                      <span className="sedentary-bar-label">{day.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {openPanel === 'settings' && (
          <div className="sedentary-panel">
            <div className="sedentary-preset-row">
              <div className="sedentary-preset-pills" role="group" aria-label="提醒间隔快捷档位">
                {SEDENTARY_PRESET_MINUTES.map((mins) => (
                  <button
                    key={mins}
                    className={`sedentary-preset-btn ${
                      config.intervalMinutes === mins ? 'is-active' : ''
                    }`}
                    onClick={() => updateConfigField({ intervalMinutes: mins })}
                  >
                    {mins} 分
                  </button>
                ))}
              </div>
              <label className="sedentary-custom-input">
                <span>自定义</span>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={config.intervalMinutes}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 1) {
                      updateConfigField({ intervalMinutes: v });
                    }
                  }}
                />
                <span>分</span>
              </label>
            </div>
            <label className="sedentary-toggle-label">
              <input
                type="checkbox"
                checked={config.soundEnabled}
                onChange={(e) => updateConfigField({ soundEnabled: e.target.checked })}
              />
              <span>到点播放轻提示音</span>
            </label>
          </div>
        )}
      </div>
    </WidgetCard>
  );
};
