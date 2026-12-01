import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, SlidersHorizontal, Timer } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type { PanelItemRef, PomodoroPhase, PomodoroWidget as PomodoroWidgetType } from '../../shared/types';
import {
  formatCountdownMs,
  getLocalDateKey,
  getPhaseDurationMs,
  POMODORO_PHASE_LABELS,
} from '../../shared/widgets';
import { WidgetCard } from './WidgetCard';

export function playPomodoroChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1174.66]; // A5 -> D6 soft bell
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.16 + 0.02);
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

interface PomodoroWidgetProps {
  widget: PomodoroWidgetType;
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
}

const PHASES: PomodoroPhase[] = ['focus', 'shortBreak', 'longBreak'];

export const PomodoroWidget: React.FC<PomodoroWidgetProps> = ({
  widget,
  draggedPanelItem,
  dropPosition,
  canDrag = true,
  onDragStartPanelItem,
  onDragEndPanelItem,
  onDragOverPanelItem,
  onDragLeavePanelItem,
  onDropPanelItem,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const completionPingedRef = useRef<number | null>(null);

  const { config, runtime } = widget;
  const isRunning = runtime.status === 'running' && runtime.endAt !== null;

  useEffect(() => {
    if (!isRunning) {
      completionPingedRef.current = null;
      return;
    }
    setNow(Date.now());
    const id = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (runtime.endAt && current >= runtime.endAt && completionPingedRef.current !== runtime.endAt) {
        completionPingedRef.current = runtime.endAt;
        sendMessage({ type: 'GET_STATE' }).catch(() => {});
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [isRunning, runtime.endAt]);

  const totalMs = getPhaseDurationMs(config, runtime.phase);
  const displayRemainingMs = isRunning && runtime.endAt
    ? Math.max(0, runtime.endAt - now)
    : runtime.remainingMs;
  const progress = totalMs > 0 ? Math.min(1, Math.max(0, 1 - displayRemainingMs / totalMs)) : 0;

  const todayCount =
    runtime.completedDate === getLocalDateKey(now) ? runtime.completedToday : 0;

  const handleToggleStart = () => {
    sendMessage({
      type: 'POMODORO_ACTION',
      widgetId: widget.id,
      action: isRunning ? 'pause' : 'start',
    });
  };

  const handleReset = () => {
    sendMessage({
      type: 'POMODORO_ACTION',
      widgetId: widget.id,
      action: 'reset',
    });
  };

  const handleSwitchPhase = (phase: PomodoroPhase) => {
    if (phase === runtime.phase && runtime.status === 'idle') return;
    sendMessage({
      type: 'POMODORO_ACTION',
      widgetId: widget.id,
      action: 'switchPhase',
      phase,
    });
  };

  const updateConfigField = (patch: Partial<PomodoroWidgetType['config']>) => {
    sendMessage({
      type: 'UPDATE_WIDGET',
      widgetId: widget.id,
      patch: { config: patch },
    });
  };

  return (
    <WidgetCard
      widget={widget}
      icon={<Timer size={14} />}
      headerBadge={
        <span
          className="pomo-today-badge"
          title={`今日已完成 ${todayCount} 个番茄`}
        >
          🍅 ×{todayCount}
        </span>
      }
      headerExtraActions={
        <button
          className={`icon-btn icon-btn-sm ${settingsOpen ? 'is-active' : ''}`}
          title="番茄钟设置"
          onClick={() => setSettingsOpen((v) => !v)}
        >
          <SlidersHorizontal size={13} />
        </button>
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
      <div className="pomo-body">
        <div className="pomo-main-row">
          <div className="pomo-time-col">
            <div className={`pomo-time ${isRunning ? 'is-running' : ''}`}>
              {formatCountdownMs(displayRemainingMs)}
            </div>
            <div className="pomo-status-sub">
              {POMODORO_PHASE_LABELS[runtime.phase]}
              {isRunning ? ' · 进行中' : runtime.status === 'paused' ? ' · 已暂停' : ''}
            </div>
          </div>

          <div className="pomo-controls-col">
            <div className="pomo-phase-pills" role="tablist" aria-label="番茄时钟阶段">
              {PHASES.map((p) => (
                <button
                  key={p}
                  role="tab"
                  aria-selected={runtime.phase === p}
                  className={`pomo-phase-btn ${runtime.phase === p ? 'is-active' : ''}`}
                  onClick={() => handleSwitchPhase(p)}
                >
                  {POMODORO_PHASE_LABELS[p]}
                </button>
              ))}
            </div>

            <div className="pomo-action-row">
              <button
                className={`pomo-primary-btn ${isRunning ? 'is-running' : ''}`}
                onClick={handleToggleStart}
                title={isRunning ? '暂停' : '开始'}
              >
                {isRunning ? <Pause size={13} /> : <Play size={13} />}
                <span>{isRunning ? '暂停' : runtime.status === 'paused' ? '继续' : '开始'}</span>
              </button>
              <button
                className="icon-btn icon-btn-sm pomo-reset-btn"
                onClick={handleReset}
                title="重置当前阶段"
                disabled={runtime.status === 'idle' && displayRemainingMs === totalMs}
              >
                <RotateCcw size={13} />
              </button>
            </div>
          </div>
        </div>

        <div className="pomo-progress-track" aria-hidden="true">
          <div
            className="pomo-progress-fill"
            style={{ width: `${Math.round(progress * 1000) / 10}%` }}
          />
        </div>

        {settingsOpen && (
          <div className="pomo-settings">
            <div className="pomo-duration-grid">
              <label className="pomo-field">
                <span>专注(分)</span>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={config.focusMinutes}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 1) {
                      updateConfigField({ focusMinutes: v });
                    }
                  }}
                />
              </label>
              <label className="pomo-field">
                <span>短休(分)</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={config.shortBreakMinutes}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 1) {
                      updateConfigField({ shortBreakMinutes: v });
                    }
                  }}
                />
              </label>
              <label className="pomo-field">
                <span>长休(分)</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={config.longBreakMinutes}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 1) {
                      updateConfigField({ longBreakMinutes: v });
                    }
                  }}
                />
              </label>
            </div>

            <div className="pomo-toggles">
              <label className="pomo-toggle-label">
                <input
                  type="checkbox"
                  checked={config.soundEnabled}
                  onChange={(e) => updateConfigField({ soundEnabled: e.target.checked })}
                />
                <span>到点提示音</span>
              </label>
              <label className="pomo-toggle-label">
                <input
                  type="checkbox"
                  checked={config.autoStartNext}
                  onChange={(e) => updateConfigField({ autoStartNext: e.target.checked })}
                />
                <span>自动进入下一阶段</span>
              </label>
            </div>
          </div>
        )}
      </div>
    </WidgetCard>
  );
};
