import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Timer, X } from 'lucide-react';

interface AppleCountdownPickerProps {
  /** Currently active custom countdown duration in minutes, or null */
  value: number | null;
  /** Optional fallback duration (minutes) used to seed the picker when opening from a preset */
  seedMinutes?: number | null;
  /** Whether the custom countdown pill should appear in active (accent) state */
  active?: boolean;
  onChange: (minutes: number | null) => void;
}

const QUICK_DURATIONS: Array<{ label: string; minutes: number }> = [
  { label: '5分', minutes: 5 },
  { label: '15分', minutes: 15 },
  { label: '25分', minutes: 25 },
  { label: '45分', minutes: 45 },
  { label: '2小时', minutes: 120 },
];

const POPOVER_WIDTH = 244;
const POPOVER_ESTIMATED_HEIGHT = 186;
const MAX_HOURS = 99;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDurationLabel(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours}小时${mins}分后`;
  if (hours > 0) return `${hours}小时后`;
  return `${mins}分钟后`;
}

function formatTargetPreview(totalMinutes: number): string {
  if (totalMinutes <= 0) return '请设置至少 1 分钟';
  const now = new Date();
  const target = new Date(now.getTime() + totalMinutes * 60_000);
  const hhmm = `${pad2(target.getHours())}:${pad2(target.getMinutes())}`;
  const sameDay =
    now.getFullYear() === target.getFullYear() &&
    now.getMonth() === target.getMonth() &&
    now.getDate() === target.getDate();
  if (sameDay) return `预计 今天 ${hhmm} 提醒`;

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    tomorrow.getFullYear() === target.getFullYear() &&
    tomorrow.getMonth() === target.getMonth() &&
    tomorrow.getDate() === target.getDate();
  if (isTomorrow) return `预计 明天 ${hhmm} 提醒`;

  return `预计 ${target.getMonth() + 1}/${target.getDate()} ${hhmm} 提醒`;
}

export const AppleCountdownPicker: React.FC<AppleCountdownPickerProps> = ({
  value,
  seedMinutes,
  active = false,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [wsColor, setWsColor] = useState<string | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number; placement: 'bottom' | 'top' }>({
    top: 0,
    left: 0,
    placement: 'bottom',
  });

  const [hours, setHours] = useState<number>(0);
  const [minutes, setMinutes] = useState<number>(20);
  const [hourText, setHourText] = useState<string>('00');
  const [minuteText, setMinuteText] = useState<string>('20');

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const syncDraftFromMinutes = useCallback((total: number) => {
    const clamped = Math.max(1, Math.min(MAX_HOURS * 60 + 59, Math.round(total)));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    setHours(h);
    setMinutes(m);
    setHourText(pad2(h));
    setMinuteText(pad2(m));
  }, []);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popHeight = popoverRef.current?.offsetHeight || POPOVER_ESTIMATED_HEIGHT;
    const margin = 8;

    let left = rect.left;
    if (left + POPOVER_WIDTH > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - POPOVER_WIDTH - margin);
    }
    if (left < margin) left = margin;

    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    let top: number;
    let placement: 'bottom' | 'top';

    if (spaceBelow >= popHeight + 10 || spaceBelow >= spaceAbove) {
      placement = 'bottom';
      top = Math.min(rect.bottom + 6, window.innerHeight - popHeight - margin);
    } else {
      placement = 'top';
      top = Math.max(margin, rect.top - popHeight - 6);
    }

    setPosition({ top, left, placement });
  }, []);

  const handleOpenToggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const colorHost = triggerRef.current?.closest('[data-ws-color]');
    setWsColor(colorHost?.getAttribute('data-ws-color') ?? null);

    const initial = value ?? seedMinutes ?? 20;
    syncDraftFromMinutes(initial);
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };

    const handleReposition = () => updatePosition();

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePosition]);

  const applyDuration = useCallback(
    (nextH: number, nextM: number) => {
      let total = nextH * 60 + nextM;
      if (total < 1) total = 1;
      if (total > MAX_HOURS * 60 + 59) total = MAX_HOURS * 60 + 59;
      const h = Math.floor(total / 60);
      const m = total % 60;
      setHours(h);
      setMinutes(m);
      setHourText(pad2(h));
      setMinuteText(pad2(m));
      onChange(total);
    },
    [onChange],
  );

  const handleHourBlur = () => {
    const parsed = parseInt(hourText, 10);
    if (Number.isNaN(parsed)) {
      setHourText(pad2(hours));
      return;
    }
    const clampedH = Math.min(MAX_HOURS, Math.max(0, parsed));
    applyDuration(clampedH, minutes);
  };

  const handleMinuteBlur = () => {
    const parsed = parseInt(minuteText, 10);
    if (Number.isNaN(parsed)) {
      setMinuteText(pad2(minutes));
      return;
    }
    const clampedM = Math.min(59, Math.max(0, parsed));
    applyDuration(hours, clampedM);
  };

  const handleHourKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      applyDuration(hours + 1, minutes);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      applyDuration(Math.max(0, hours - 1), minutes);
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const handleMinuteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      applyDuration(hours, minutes + 5);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      applyDuration(hours, minutes - 5);
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const totalMinutes = hours * 60 + minutes;

  const handleClear = () => {
    onChange(null);
    setOpen(false);
  };

  const handleDone = () => {
    const parsedH = parseInt(hourText, 10);
    const parsedM = parseInt(minuteText, 10);
    const finalH = Number.isNaN(parsedH) ? hours : Math.min(MAX_HOURS, Math.max(0, parsedH));
    const finalM = Number.isNaN(parsedM) ? minutes : Math.min(59, Math.max(0, parsedM));
    applyDuration(finalH, finalM);
    setOpen(false);
  };

  const showActiveValue = active && value !== null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`apple-dt-trigger ${showActiveValue ? 'active' : ''} ${open ? 'open' : ''}`}
        onClick={handleOpenToggle}
        title="设置自定义倒计时"
      >
        <Timer size={11} className="apple-dt-trigger-icon" />
        <span className="apple-dt-trigger-text">
          {showActiveValue ? formatDurationLabel(value) : '自定义倒计时'}
        </span>
        {showActiveValue && (
          <span
            role="button"
            tabIndex={-1}
            className="apple-dt-trigger-clear"
            title="清除倒计时"
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
              setOpen(false);
            }}
          >
            <X size={10} strokeWidth={2.5} />
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className={`apple-dt-popover placement-${position.placement}`}
            data-ws-color={wsColor ?? undefined}
            style={{ top: position.top, left: position.left, width: POPOVER_WIDTH }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="apple-dt-header">
              <div className="apple-dt-month-title">自定义倒计时</div>
              <span className="apple-cd-preview-badge">{formatDurationLabel(Math.max(1, totalMinutes))}</span>
            </div>

            <div className="apple-cd-inputs">
              <div className="apple-cd-field">
                <div className="apple-dt-time-pill apple-cd-pill">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    aria-label="倒计时小时"
                    className="apple-dt-time-num apple-cd-num"
                    value={hourText}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setHourText(e.target.value.replace(/\D/g, '').slice(0, 2))}
                    onBlur={handleHourBlur}
                    onKeyDown={handleHourKeyDown}
                    onWheel={(e) => {
                      e.preventDefault();
                      applyDuration(hours + (e.deltaY < 0 ? 1 : -1), minutes);
                    }}
                  />
                  <span className="apple-cd-unit">小时</span>
                </div>
              </div>

              <div className="apple-cd-field">
                <div className="apple-dt-time-pill apple-cd-pill">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    aria-label="倒计时分钟"
                    className="apple-dt-time-num apple-cd-num"
                    value={minuteText}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setMinuteText(e.target.value.replace(/\D/g, '').slice(0, 2))}
                    onBlur={handleMinuteBlur}
                    onKeyDown={handleMinuteKeyDown}
                    onWheel={(e) => {
                      e.preventDefault();
                      applyDuration(hours, minutes + (e.deltaY < 0 ? 5 : -5));
                    }}
                  />
                  <span className="apple-cd-unit">分钟</span>
                </div>
              </div>
            </div>

            <div className="apple-dt-quick-times apple-cd-quick">
              {QUICK_DURATIONS.map((qd) => {
                const isCurrent = totalMinutes === qd.minutes;
                return (
                  <button
                    key={qd.label}
                    type="button"
                    className={`apple-dt-quick-chip ${isCurrent ? 'active' : ''}`}
                    onClick={() => applyDuration(Math.floor(qd.minutes / 60), qd.minutes % 60)}
                  >
                    {qd.label}
                  </button>
                );
              })}
            </div>

            <div className="apple-cd-target-hint">{formatTargetPreview(totalMinutes)}</div>

            <div className="apple-dt-divider" />

            <div className="apple-dt-footer">
              <button type="button" className="apple-dt-clear-btn" onClick={handleClear}>
                清除
              </button>
              <button type="button" className="apple-dt-done-btn" onClick={handleDone}>
                完成
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
