import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';

interface AppleDateTimePickerProps {
  /** Currently active custom timestamp (ms), or null */
  value: number | null;
  /** Optional fallback timestamp used to seed the picker when opening from a preset */
  seedTimestamp?: number | null;
  /** Whether the custom picker pill should appear in active (accent) state */
  active?: boolean;
  onChange: (timestamp: number | null) => void;
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const QUICK_TIMES: Array<{ label: string; hour: number; minute: number }> = [
  { label: '09:30', hour: 9, minute: 30 },
  { label: '12:00', hour: 12, minute: 0 },
  { label: '15:00', hour: 15, minute: 0 },
  { label: '18:00', hour: 18, minute: 0 },
  { label: '21:00', hour: 21, minute: 0 },
];

const POPOVER_WIDTH = 256;
const POPOVER_ESTIMATED_HEIGHT = 336;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function getDefaultDate(): Date {
  const d = new Date();
  d.setSeconds(0, 0);
  if (d.getHours() < 18) {
    d.setHours(18, 0);
  } else {
    d.setHours(d.getHours() + 1, 0);
  }
  return d;
}

function formatTriggerLabel(ts: number): string {
  const now = new Date();
  const d = new Date(ts);
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (isSameDay(now, d)) return `今天 ${hhmm}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (isSameDay(tomorrow, d)) return `明天 ${hhmm}`;
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
}

interface CalendarCell {
  date: Date;
  inCurrentMonth: boolean;
}

function buildCalendarGrid(year: number, month: number): CalendarCell[] {
  const firstDay = new Date(year, month, 1);
  const startWeekday = firstDay.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalNeeded = startWeekday + daysInMonth;
  const totalCells = totalNeeded <= 35 ? 35 : 42;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const dayOffset = i - startWeekday + 1;
    const cellDate = new Date(year, month, dayOffset);
    cells.push({
      date: cellDate,
      inCurrentMonth: cellDate.getMonth() === month,
    });
  }
  return cells;
}

export const AppleDateTimePicker: React.FC<AppleDateTimePickerProps> = ({
  value,
  seedTimestamp,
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

  // Draft date/time state while popover is open
  const [draftDate, setDraftDate] = useState<Date>(() => getDefaultDate());
  const [viewYear, setViewYear] = useState<number>(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => new Date().getMonth());
  const [hourText, setHourText] = useState<string>('18');
  const [minuteText, setMinuteText] = useState<string>('00');

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const syncDraftFromDate = useCallback((d: Date) => {
    const next = new Date(d.getTime());
    next.setSeconds(0, 0);
    setDraftDate(next);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
    setHourText(pad2(next.getHours()));
    setMinuteText(pad2(next.getMinutes()));
  }, []);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popHeight = popoverRef.current?.offsetHeight || POPOVER_ESTIMATED_HEIGHT;
    const margin = 8;

    // Align right edge of popover with right edge of trigger, clamped within viewport
    let left = rect.right - POPOVER_WIDTH;
    if (left < margin) left = margin;
    if (left + POPOVER_WIDTH > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - POPOVER_WIDTH - margin);
    }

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

    const initial = value
      ? new Date(value)
      : seedTimestamp
        ? new Date(seedTimestamp)
        : getDefaultDate();
    syncDraftFromDate(initial);
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, viewYear, viewMonth, updatePosition]);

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

  const commitDate = useCallback(
    (next: Date) => {
      const clean = new Date(next.getTime());
      clean.setSeconds(0, 0);
      setDraftDate(clean);
      setHourText(pad2(clean.getHours()));
      setMinuteText(pad2(clean.getMinutes()));
      onChange(clean.getTime());
    },
    [onChange],
  );

  const handleSelectDay = (cell: CalendarCell) => {
    const next = new Date(
      cell.date.getFullYear(),
      cell.date.getMonth(),
      cell.date.getDate(),
      draftDate.getHours(),
      draftDate.getMinutes(),
      0,
      0,
    );
    if (!cell.inCurrentMonth) {
      setViewYear(next.getFullYear());
      setViewMonth(next.getMonth());
    }
    commitDate(next);
  };

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleJumpToday = () => {
    const now = new Date();
    const next = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      draftDate.getHours(),
      draftDate.getMinutes(),
      0,
      0,
    );
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
    commitDate(next);
  };

  const applyTime = (hour: number, minute: number) => {
    const clampedH = ((hour % 24) + 24) % 24;
    const clampedM = ((minute % 60) + 60) % 60;
    const next = new Date(draftDate.getTime());
    next.setHours(clampedH, clampedM, 0, 0);
    commitDate(next);
  };

  const handleHourBlur = () => {
    const parsed = parseInt(hourText, 10);
    if (Number.isNaN(parsed)) {
      setHourText(pad2(draftDate.getHours()));
      return;
    }
    applyTime(Math.min(23, Math.max(0, parsed)), draftDate.getMinutes());
  };

  const handleMinuteBlur = () => {
    const parsed = parseInt(minuteText, 10);
    if (Number.isNaN(parsed)) {
      setMinuteText(pad2(draftDate.getMinutes()));
      return;
    }
    applyTime(draftDate.getHours(), Math.min(59, Math.max(0, parsed)));
  };

  const handleHourKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      applyTime(draftDate.getHours() + 1, draftDate.getMinutes());
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      applyTime(draftDate.getHours() - 1, draftDate.getMinutes());
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const handleMinuteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      applyTime(draftDate.getHours(), draftDate.getMinutes() + 5);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      applyTime(draftDate.getHours(), draftDate.getMinutes() - 5);
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const handleClear = () => {
    onChange(null);
    setOpen(false);
  };

  const handleDone = () => {
    commitDate(draftDate);
    setOpen(false);
  };

  const today = useMemo(() => new Date(), []);
  const cells = useMemo(() => buildCalendarGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const showActiveValue = active && value !== null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`apple-dt-trigger ${showActiveValue ? 'active' : ''} ${open ? 'open' : ''}`}
        onClick={handleOpenToggle}
        title="选择自定义日期和时间"
      >
        <Calendar size={11} className="apple-dt-trigger-icon" />
        <span className="apple-dt-trigger-text">
          {showActiveValue ? formatTriggerLabel(value) : '自定义日期'}
        </span>
        {showActiveValue && (
          <span
            role="button"
            tabIndex={-1}
            className="apple-dt-trigger-clear"
            title="清除时间"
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
            {/* Month Navigation Header */}
            <div className="apple-dt-header">
              <div className="apple-dt-month-title">
                {viewYear}年{viewMonth + 1}月
              </div>
              <div className="apple-dt-nav">
                <button
                  type="button"
                  className="apple-dt-today-btn"
                  onClick={handleJumpToday}
                  title="跳到今天"
                >
                  今天
                </button>
                <button
                  type="button"
                  className="apple-dt-nav-btn"
                  onClick={handlePrevMonth}
                  title="上个月"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="apple-dt-nav-btn"
                  onClick={handleNextMonth}
                  title="下个月"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>

            {/* Weekday Header */}
            <div className="apple-dt-weekdays">
              {WEEKDAYS.map((w) => (
                <div key={w} className="apple-dt-weekday">
                  {w}
                </div>
              ))}
            </div>

            {/* Calendar Days Grid */}
            <div className="apple-dt-grid">
              {cells.map((cell) => {
                const selected = isSameDay(cell.date, draftDate);
                const isToday = isSameDay(cell.date, today);
                const key = `${cell.date.getFullYear()}-${cell.date.getMonth()}-${cell.date.getDate()}`;
                return (
                  <button
                    key={key}
                    type="button"
                    className={[
                      'apple-dt-day',
                      !cell.inCurrentMonth ? 'outside' : '',
                      isToday ? 'today' : '',
                      selected ? 'selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => handleSelectDay(cell)}
                  >
                    {cell.date.getDate()}
                  </button>
                );
              })}
            </div>

            <div className="apple-dt-divider" />

            {/* Time Input + Quick Presets */}
            <div className="apple-dt-time-section">
              <div className="apple-dt-time-row">
                <span className="apple-dt-time-label">
                  <Clock size={12} />
                  时间
                </span>
                <div className="apple-dt-time-pill">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    aria-label="小时"
                    className="apple-dt-time-num"
                    value={hourText}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setHourText(e.target.value.replace(/\D/g, '').slice(0, 2))}
                    onBlur={handleHourBlur}
                    onKeyDown={handleHourKeyDown}
                    onWheel={(e) => {
                      e.preventDefault();
                      applyTime(draftDate.getHours() + (e.deltaY < 0 ? 1 : -1), draftDate.getMinutes());
                    }}
                  />
                  <span className="apple-dt-time-colon">:</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    aria-label="分钟"
                    className="apple-dt-time-num"
                    value={minuteText}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setMinuteText(e.target.value.replace(/\D/g, '').slice(0, 2))}
                    onBlur={handleMinuteBlur}
                    onKeyDown={handleMinuteKeyDown}
                    onWheel={(e) => {
                      e.preventDefault();
                      applyTime(draftDate.getHours(), draftDate.getMinutes() + (e.deltaY < 0 ? 5 : -5));
                    }}
                  />
                </div>
              </div>

              <div className="apple-dt-quick-times">
                {QUICK_TIMES.map((qt) => {
                  const isCurrent =
                    draftDate.getHours() === qt.hour && draftDate.getMinutes() === qt.minute;
                  return (
                    <button
                      key={qt.label}
                      type="button"
                      className={`apple-dt-quick-chip ${isCurrent ? 'active' : ''}`}
                      onClick={() => applyTime(qt.hour, qt.minute)}
                    >
                      {qt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="apple-dt-divider" />

            {/* Footer */}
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
