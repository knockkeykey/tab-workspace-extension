import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Timer,
  X,
} from 'lucide-react';
import type { TodoItem } from '../../shared/types';
import { isSameDay } from './TodoCalendarView';

interface TodoTimePopoverProps {
  todo: TodoItem;
  anchorEl: HTMLElement;
  onSetDue: (dueAt: number | null, isCountdown: boolean) => void;
  onClose: () => void;
}

type PopoverPanel = 'quick' | 'countdown' | 'date';
type CountdownPreset = '10m' | '30m';
type SchedulePreset = 'today' | 'tomorrow' | 'friday';

const COUNTDOWN_MINUTES: Record<CountdownPreset, number> = {
  '10m': 10,
  '30m': 30,
};

const QUICK_DURATIONS: Array<{ label: string; minutes: number }> = [
  { label: '5分', minutes: 5 },
  { label: '15分', minutes: 15 },
  { label: '25分', minutes: 25 },
  { label: '45分', minutes: 45 },
  { label: '2小时', minutes: 120 },
];

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const QUICK_TIMES: Array<{ label: string; hour: number; minute: number }> = [
  { label: '09:30', hour: 9, minute: 30 },
  { label: '12:00', hour: 12, minute: 0 },
  { label: '15:00', hour: 15, minute: 0 },
  { label: '18:00', hour: 18, minute: 0 },
  { label: '21:00', hour: 21, minute: 0 },
];

const MAX_HOURS = 99;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function presetTimestamp(kind: CountdownPreset | SchedulePreset): number {
  if (kind === '10m' || kind === '30m') {
    return Date.now() + COUNTDOWN_MINUTES[kind] * 60_000;
  }
  const d = new Date();
  d.setSeconds(0, 0);
  if (kind === 'today') {
    d.setHours(18, 0);
    if (d.getTime() <= Date.now()) d.setHours(new Date().getHours() + 1, 0);
    return d.getTime();
  }
  if (kind === 'tomorrow') {
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0);
    return d.getTime();
  }
  // Upcoming Friday 18:00
  const day = d.getDay();
  const delta = (5 - day + 7) % 7 || 7;
  d.setDate(d.getDate() + delta);
  d.setHours(18, 0);
  return d.getTime();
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
  if (isSameDay(now, target)) return `预计 今天 ${hhmm} 提醒`;

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (isSameDay(tomorrow, target)) return `预计 明天 ${hhmm} 提醒`;

  return `预计 ${target.getMonth() + 1}/${target.getDate()} ${hhmm} 提醒`;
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

export const TodoTimePopover: React.FC<TodoTimePopoverProps> = ({
  todo,
  anchorEl,
  onSetDue,
  onClose,
}) => {
  const [panel, setPanel] = useState<PopoverPanel>('quick');
  const [position, setPosition] = useState<{ top: number; left: number; placement: 'bottom' | 'top' }>({
    top: 0,
    left: 0,
    placement: 'bottom',
  });
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const wsColor = useMemo(() => {
    return anchorEl.closest('[data-ws-color]')?.getAttribute('data-ws-color') ?? undefined;
  }, [anchorEl]);

  // Countdown draft state
  const [cdHours, setCdHours] = useState<number>(0);
  const [cdMinutes, setCdMinutes] = useState<number>(20);
  const [cdHourText, setCdHourText] = useState<string>('00');
  const [cdMinuteText, setCdMinuteText] = useState<string>('20');

  // Date/time draft state
  const [draftDate, setDraftDate] = useState<Date>(() =>
    todo.dueAt !== undefined ? new Date(todo.dueAt) : getDefaultDate(),
  );
  const [viewYear, setViewYear] = useState<number>(() => draftDate.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => draftDate.getMonth());
  const [dtHourText, setDtHourText] = useState<string>(() => pad2(draftDate.getHours()));
  const [dtMinuteText, setDtMinuteText] = useState<string>(() => pad2(draftDate.getMinutes()));

  const popoverWidth = panel === 'date' ? 256 : 244;

  const updatePosition = useCallback(() => {
    const rect = anchorEl.getBoundingClientRect();
    const popHeight =
      popoverRef.current?.offsetHeight ||
      (panel === 'date' ? 336 : panel === 'countdown' ? 196 : 168);
    const margin = 8;

    let left = rect.right - popoverWidth;
    if (left < margin) left = margin;
    if (left + popoverWidth > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popoverWidth - margin);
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
  }, [anchorEl, panel, popoverWidth]);

  useLayoutEffect(() => {
    updatePosition();
  }, [updatePosition, viewYear, viewMonth]);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target) || anchorEl.contains(target)) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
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
  }, [anchorEl, onClose, updatePosition]);

  // Reset panel when switching to a different todo
  useEffect(() => {
    setPanel('quick');
  }, [todo.id]);

  const openCountdownPanel = () => {
    const remainingMins =
      todo.isCountdown && todo.dueAt && todo.dueAt > Date.now()
        ? Math.max(1, Math.round((todo.dueAt - Date.now()) / 60_000))
        : 20;
    const clamped = Math.max(1, Math.min(MAX_HOURS * 60 + 59, remainingMins));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    setCdHours(h);
    setCdMinutes(m);
    setCdHourText(pad2(h));
    setCdMinuteText(pad2(m));
    setPanel('countdown');
  };

  const openDatePanel = () => {
    const seed = todo.dueAt !== undefined ? new Date(todo.dueAt) : getDefaultDate();
    seed.setSeconds(0, 0);
    setDraftDate(seed);
    setViewYear(seed.getFullYear());
    setViewMonth(seed.getMonth());
    setDtHourText(pad2(seed.getHours()));
    setDtMinuteText(pad2(seed.getMinutes()));
    setPanel('date');
  };

  const handleQuickPreset = (kind: CountdownPreset | SchedulePreset) => {
    const isCd = kind === '10m' || kind === '30m';
    onSetDue(presetTimestamp(kind), isCd);
    onClose();
  };

  const handleClear = () => {
    onSetDue(null, false);
    onClose();
  };

  // Countdown helpers
  const applyDurationDraft = (nextH: number, nextM: number) => {
    let total = nextH * 60 + nextM;
    if (total < 1) total = 1;
    if (total > MAX_HOURS * 60 + 59) total = MAX_HOURS * 60 + 59;
    const h = Math.floor(total / 60);
    const m = total % 60;
    setCdHours(h);
    setCdMinutes(m);
    setCdHourText(pad2(h));
    setCdMinuteText(pad2(m));
  };

  const handleCountdownDone = () => {
    const parsedH = parseInt(cdHourText, 10);
    const parsedM = parseInt(cdMinuteText, 10);
    const finalH = Number.isNaN(parsedH) ? cdHours : Math.min(MAX_HOURS, Math.max(0, parsedH));
    const finalM = Number.isNaN(parsedM) ? cdMinutes : Math.min(59, Math.max(0, parsedM));
    const total = Math.max(1, Math.min(MAX_HOURS * 60 + 59, finalH * 60 + finalM));
    onSetDue(Date.now() + total * 60_000, true);
    onClose();
  };

  // Date/time helpers
  const syncDateDraft = (next: Date) => {
    const clean = new Date(next.getTime());
    clean.setSeconds(0, 0);
    setDraftDate(clean);
    setDtHourText(pad2(clean.getHours()));
    setDtMinuteText(pad2(clean.getMinutes()));
  };

  const applyDateTimeDraft = (hour: number, minute: number) => {
    const clampedH = ((hour % 24) + 24) % 24;
    const clampedM = ((minute % 60) + 60) % 60;
    const next = new Date(draftDate.getTime());
    next.setHours(clampedH, clampedM, 0, 0);
    syncDateDraft(next);
  };

  const handleDateDone = () => {
    const parsedH = parseInt(dtHourText, 10);
    const parsedM = parseInt(dtMinuteText, 10);
    const finalH = Number.isNaN(parsedH) ? draftDate.getHours() : Math.min(23, Math.max(0, parsedH));
    const finalM = Number.isNaN(parsedM) ? draftDate.getMinutes() : Math.min(59, Math.max(0, parsedM));
    const next = new Date(draftDate.getTime());
    next.setHours(finalH, finalM, 0, 0);
    onSetDue(next.getTime(), false);
    onClose();
  };

  const today = useMemo(() => new Date(), []);
  const cells = useMemo(() => buildCalendarGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const totalCdMinutes = cdHours * 60 + cdMinutes;
  const hasDue = todo.dueAt !== undefined;

  return createPortal(
    <div
      ref={popoverRef}
      className={`apple-dt-popover todo-time-popover placement-${position.placement}`}
      data-ws-color={wsColor}
      style={{ top: position.top, left: position.left, width: popoverWidth }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {panel === 'quick' && (
        <>
          <div className="apple-dt-header">
            <div className="apple-dt-month-title">{hasDue ? '修改时间' : '设置时间'}</div>
            <button
              type="button"
              className="apple-dt-nav-btn"
              title="关闭"
              onClick={onClose}
            >
              <X size={13} />
            </button>
          </div>

          <div className="todo-tp-section">
            <div className="todo-tp-label">
              <Timer size={11} />
              <span>倒计时</span>
            </div>
            <div className="todo-tp-chips">
              <button
                type="button"
                className="time-chip"
                onClick={() => handleQuickPreset('10m')}
              >
                10分钟后
              </button>
              <button
                type="button"
                className="time-chip"
                onClick={() => handleQuickPreset('30m')}
              >
                半小时后
              </button>
              <button
                type="button"
                className="time-chip todo-tp-custom-chip"
                onClick={openCountdownPanel}
              >
                <span>自定义</span>
                <ChevronRight size={11} />
              </button>
            </div>
          </div>

          <div className="todo-tp-section">
            <div className="todo-tp-label">
              <Calendar size={11} />
              <span>日期</span>
            </div>
            <div className="todo-tp-chips">
              <button
                type="button"
                className="time-chip"
                onClick={() => handleQuickPreset('today')}
              >
                今天
              </button>
              <button
                type="button"
                className="time-chip"
                onClick={() => handleQuickPreset('tomorrow')}
              >
                明天
              </button>
              <button
                type="button"
                className="time-chip"
                onClick={() => handleQuickPreset('friday')}
              >
                本周五
              </button>
              <button
                type="button"
                className="time-chip todo-tp-custom-chip"
                onClick={openDatePanel}
              >
                <span>自定义日期</span>
                <ChevronRight size={11} />
              </button>
            </div>
          </div>

          {hasDue && (
            <>
              <div className="apple-dt-divider" />
              <div className="todo-tp-clear-row">
                <button
                  type="button"
                  className="apple-dt-clear-btn todo-tp-clear-btn"
                  onClick={handleClear}
                >
                  清除时间
                </button>
              </div>
            </>
          )}
        </>
      )}

      {panel === 'countdown' && (
        <>
          <div className="apple-dt-header">
            <button
              type="button"
              className="todo-tp-back-btn"
              onClick={() => setPanel('quick')}
            >
              <ChevronLeft size={13} />
              <span>自定义倒计时</span>
            </button>
            <span className="apple-cd-preview-badge">
              {formatDurationLabel(Math.max(1, totalCdMinutes))}
            </span>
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
                  value={cdHourText}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setCdHourText(e.target.value.replace(/\D/g, '').slice(0, 2))}
                  onBlur={() => {
                    const parsed = parseInt(cdHourText, 10);
                    if (Number.isNaN(parsed)) {
                      setCdHourText(pad2(cdHours));
                      return;
                    }
                    applyDurationDraft(Math.min(MAX_HOURS, Math.max(0, parsed)), cdMinutes);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      applyDurationDraft(cdHours + 1, cdMinutes);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      applyDurationDraft(Math.max(0, cdHours - 1), cdMinutes);
                    } else if (e.key === 'Enter') {
                      handleCountdownDone();
                    }
                  }}
                  onWheel={(e) => {
                    e.preventDefault();
                    applyDurationDraft(cdHours + (e.deltaY < 0 ? 1 : -1), cdMinutes);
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
                  value={cdMinuteText}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setCdMinuteText(e.target.value.replace(/\D/g, '').slice(0, 2))}
                  onBlur={() => {
                    const parsed = parseInt(cdMinuteText, 10);
                    if (Number.isNaN(parsed)) {
                      setCdMinuteText(pad2(cdMinutes));
                      return;
                    }
                    applyDurationDraft(cdHours, Math.min(59, Math.max(0, parsed)));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      applyDurationDraft(cdHours, cdMinutes + 5);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      applyDurationDraft(cdHours, cdMinutes - 5);
                    } else if (e.key === 'Enter') {
                      handleCountdownDone();
                    }
                  }}
                  onWheel={(e) => {
                    e.preventDefault();
                    applyDurationDraft(cdHours, cdMinutes + (e.deltaY < 0 ? 5 : -5));
                  }}
                />
                <span className="apple-cd-unit">分钟</span>
              </div>
            </div>
          </div>

          <div className="apple-dt-quick-times apple-cd-quick">
            {QUICK_DURATIONS.map((qd) => {
              const isCurrent = totalCdMinutes === qd.minutes;
              return (
                <button
                  key={qd.label}
                  type="button"
                  className={`apple-dt-quick-chip ${isCurrent ? 'active' : ''}`}
                  onClick={() => applyDurationDraft(Math.floor(qd.minutes / 60), qd.minutes % 60)}
                >
                  {qd.label}
                </button>
              );
            })}
          </div>

          <div className="apple-cd-target-hint">{formatTargetPreview(totalCdMinutes)}</div>

          <div className="apple-dt-divider" />

          <div className="apple-dt-footer">
            {hasDue ? (
              <button type="button" className="apple-dt-clear-btn" onClick={handleClear}>
                清除时间
              </button>
            ) : (
              <button type="button" className="apple-dt-clear-btn" onClick={() => setPanel('quick')}>
                返回
              </button>
            )}
            <button type="button" className="apple-dt-done-btn" onClick={handleCountdownDone}>
              完成
            </button>
          </div>
        </>
      )}

      {panel === 'date' && (
        <>
          <div className="apple-dt-header">
            <button
              type="button"
              className="todo-tp-back-btn"
              onClick={() => setPanel('quick')}
            >
              <ChevronLeft size={13} />
              <span>
                {viewYear}年{viewMonth + 1}月
              </span>
            </button>
            <div className="apple-dt-nav">
              <button
                type="button"
                className="apple-dt-today-btn"
                onClick={() => {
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
                  syncDateDraft(next);
                }}
                title="跳到今天"
              >
                今天
              </button>
              <button
                type="button"
                className="apple-dt-nav-btn"
                onClick={() => {
                  if (viewMonth === 0) {
                    setViewYear((y) => y - 1);
                    setViewMonth(11);
                  } else {
                    setViewMonth((m) => m - 1);
                  }
                }}
                title="上个月"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                className="apple-dt-nav-btn"
                onClick={() => {
                  if (viewMonth === 11) {
                    setViewYear((y) => y + 1);
                    setViewMonth(0);
                  } else {
                    setViewMonth((m) => m + 1);
                  }
                }}
                title="下个月"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div className="apple-dt-weekdays">
            {WEEKDAYS.map((w) => (
              <div key={w} className="apple-dt-weekday">
                {w}
              </div>
            ))}
          </div>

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
                  onClick={() => {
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
                    syncDateDraft(next);
                  }}
                >
                  {cell.date.getDate()}
                </button>
              );
            })}
          </div>

          <div className="apple-dt-divider" />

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
                  value={dtHourText}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setDtHourText(e.target.value.replace(/\D/g, '').slice(0, 2))}
                  onBlur={() => {
                    const parsed = parseInt(dtHourText, 10);
                    if (Number.isNaN(parsed)) {
                      setDtHourText(pad2(draftDate.getHours()));
                      return;
                    }
                    applyDateTimeDraft(Math.min(23, Math.max(0, parsed)), draftDate.getMinutes());
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      applyDateTimeDraft(draftDate.getHours() + 1, draftDate.getMinutes());
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      applyDateTimeDraft(draftDate.getHours() - 1, draftDate.getMinutes());
                    } else if (e.key === 'Enter') {
                      handleDateDone();
                    }
                  }}
                  onWheel={(e) => {
                    e.preventDefault();
                    applyDateTimeDraft(
                      draftDate.getHours() + (e.deltaY < 0 ? 1 : -1),
                      draftDate.getMinutes(),
                    );
                  }}
                />
                <span className="apple-dt-time-colon">:</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={2}
                  aria-label="分钟"
                  className="apple-dt-time-num"
                  value={dtMinuteText}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setDtMinuteText(e.target.value.replace(/\D/g, '').slice(0, 2))}
                  onBlur={() => {
                    const parsed = parseInt(dtMinuteText, 10);
                    if (Number.isNaN(parsed)) {
                      setDtMinuteText(pad2(draftDate.getMinutes()));
                      return;
                    }
                    applyDateTimeDraft(draftDate.getHours(), Math.min(59, Math.max(0, parsed)));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      applyDateTimeDraft(draftDate.getHours(), draftDate.getMinutes() + 5);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      applyDateTimeDraft(draftDate.getHours(), draftDate.getMinutes() - 5);
                    } else if (e.key === 'Enter') {
                      handleDateDone();
                    }
                  }}
                  onWheel={(e) => {
                    e.preventDefault();
                    applyDateTimeDraft(
                      draftDate.getHours(),
                      draftDate.getMinutes() + (e.deltaY < 0 ? 5 : -5),
                    );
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
                    onClick={() => applyDateTimeDraft(qt.hour, qt.minute)}
                  >
                    {qt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="apple-dt-divider" />

          <div className="apple-dt-footer">
            {hasDue ? (
              <button type="button" className="apple-dt-clear-btn" onClick={handleClear}>
                清除时间
              </button>
            ) : (
              <button type="button" className="apple-dt-clear-btn" onClick={() => setPanel('quick')}>
                返回
              </button>
            )}
            <button type="button" className="apple-dt-done-btn" onClick={handleDateDone}>
              完成
            </button>
          </div>
        </>
      )}
    </div>,
    document.body,
  );
};
