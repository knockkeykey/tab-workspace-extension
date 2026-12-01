import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Plus, X } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type { TodoItem } from '../../shared/types';
import { AppleCountdownPicker } from './AppleCountdownPicker';
import { AppleDateTimePicker } from './AppleDateTimePicker';
import { isSameDay, TodoCalendarView } from './TodoCalendarView';

interface TodoListProps {
  workspaceId: string;
  todos: TodoItem[];
}

type CountdownPreset = '10m' | '30m';
type SchedulePreset = 'today' | 'tomorrow' | 'friday';
type DuePreset = 'none' | CountdownPreset | SchedulePreset | 'custom-countdown' | 'custom-date';

const COUNTDOWN_MINUTES: Record<CountdownPreset, number> = {
  '10m': 10,
  '30m': 30,
};

function isCountdownPreset(preset: DuePreset): preset is CountdownPreset {
  return preset === '10m' || preset === '30m';
}

function isSchedulePreset(preset: DuePreset): preset is SchedulePreset {
  return preset === 'today' || preset === 'tomorrow' || preset === 'friday';
}

function formatDue(
  ts: number,
  nowMs: number,
  completed: boolean,
  isCountdown?: boolean,
): { label: string; overdue: boolean; countdown: boolean } {
  const now = new Date(nowMs);
  const d = new Date(ts);
  const sameDay = isSameDay(now, d);

  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const hhmm = `${hh}:${mm}`;

  let staticLabel: string;
  if (sameDay) {
    staticLabel = `今天 ${hhmm}`;
  } else {
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    if (isSameDay(tomorrow, d)) {
      staticLabel = `明天 ${hhmm}`;
    } else {
      staticLabel = `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
    }
  }

  if (completed) {
    return { label: staticLabel, overdue: false, countdown: false };
  }

  const diff = ts - nowMs;
  if (diff <= 0) {
    return {
      label: `已超时 · ${sameDay ? hhmm : staticLabel}`,
      overdue: true,
      countdown: false,
    };
  }

  if (diff < 60 * 60_000) {
    const totalSec = Math.ceil(diff / 1000);
    const remMin = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const remSec = String(totalSec % 60).padStart(2, '0');
    return {
      label: `剩余 ${remMin}:${remSec} · ${hhmm}`,
      overdue: false,
      countdown: true,
    };
  }

  if (diff <= 6 * 60 * 60_000 || isCountdown) {
    const totalMin = Math.ceil(diff / 60_000);
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    const rem = mins > 0 ? `${hours}小时${mins}分` : `${hours}小时`;
    return {
      label: `剩余 ${rem} · ${sameDay ? hhmm : staticLabel}`,
      overdue: false,
      countdown: true,
    };
  }

  return { label: staticLabel, overdue: false, countdown: false };
}

function presetTimestamp(kind: CountdownPreset | SchedulePreset): number {
  if (isCountdownPreset(kind)) {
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

function defaultTimestampForDate(date: Date, nowMs: number): number {
  const now = new Date(nowMs);
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 10, 0, 0, 0);
  if (isSameDay(d, now)) {
    d.setHours(18, 0, 0, 0);
    if (d.getTime() <= nowMs) {
      d.setHours(now.getHours() + 1, 0, 0, 0);
    }
  }
  return d.getTime();
}

function formatCalendarBindLabel(ts: number, nowMs: number): string {
  const now = new Date(nowMs);
  const d = new Date(ts);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (isSameDay(d, now)) return `今天 ${hhmm}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (isSameDay(d, tomorrow)) return `明天 ${hhmm}`;
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
}

export const TodoList: React.FC<TodoListProps> = ({ workspaceId, todos }) => {
  const [title, setTitle] = useState('');
  const [duePreset, setDuePreset] = useState<DuePreset>('none');
  const [customTimestamp, setCustomTimestamp] = useState<number | null>(null);
  const [customCountdownMinutes, setCustomCountdownMinutes] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  });
  const [calendarBindDismissed, setCalendarBindDismissed] = useState(false);

  const hasActiveDue = todos.some((t) => !t.completed && t.dueAt !== undefined);
  const hasMinuteCountdown = todos.some(
    (t) =>
      !t.completed &&
      t.dueAt !== undefined &&
      t.dueAt > nowMs &&
      t.dueAt - nowMs <= 60 * 60_000,
  );

  useEffect(() => {
    if (!hasActiveDue) return;
    const intervalMs = hasMinuteCountdown ? 1000 : 15_000;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [hasActiveDue, hasMinuteCountdown]);

  const calendarBoundTimestamp = useMemo(() => {
    if (calendarBindDismissed || duePreset !== 'none') {
      return null;
    }
    return defaultTimestampForDate(selectedDate, nowMs);
  }, [calendarBindDismissed, duePreset, selectedDate, nowMs]);

  const handleSelectDate = (date: Date) => {
    setSelectedDate(date);
    setCalendarBindDismissed(false);
    setDuePreset('none');
    setCustomTimestamp(null);
    setCustomCountdownMinutes(null);
  };

  const handleToggleTodo = (todo: TodoItem) => {
    sendMessage({
      type: 'UPDATE_TODO',
      workspaceId,
      todoId: todo.id,
      patch: { completed: !todo.completed },
    });
  };

  const handleDeleteTodo = (todoId: string) => {
    sendMessage({ type: 'DELETE_TODO', workspaceId, todoId });
  };

  const handleAdd = async () => {
    const trimmed = title.trim();
    if (!trimmed) return;

    let dueAt: number | undefined;
    let isCountdown = false;
    if (isCountdownPreset(duePreset)) {
      dueAt = presetTimestamp(duePreset);
      isCountdown = true;
    } else if (duePreset === 'custom-countdown' && customCountdownMinutes !== null) {
      dueAt = Date.now() + customCountdownMinutes * 60_000;
      isCountdown = true;
    } else if (isSchedulePreset(duePreset)) {
      dueAt = presetTimestamp(duePreset);
    } else if (duePreset === 'custom-date' && customTimestamp !== null) {
      dueAt = customTimestamp;
    } else if (calendarBoundTimestamp !== null) {
      dueAt = defaultTimestampForDate(selectedDate, Date.now());
    }

    await sendMessage({ type: 'ADD_TODO', workspaceId, title: trimmed, dueAt, isCountdown });
    setNowMs(Date.now());
    setTitle('');
    setDuePreset('none');
    setCustomTimestamp(null);
    setCustomCountdownMinutes(null);
  };

  const togglePreset = (preset: CountdownPreset | SchedulePreset) => {
    setDuePreset((cur) => (cur === preset ? 'none' : preset));
  };

  const pendingCount = todos.filter((t) => !t.completed).length;

  return (
    <div className="todo-wrap">
      <div className="todo-view-bar">
        <span className="todo-view-summary">
          {todos.length === 0
            ? '暂无待办'
            : pendingCount > 0
              ? `待完成 ${pendingCount} 项`
              : '已全部完成'}
        </span>
      </div>

      <TodoCalendarView
        todos={todos}
        nowMs={nowMs}
        selectedDate={selectedDate}
        onSelectDate={handleSelectDate}
        onToggleTodo={handleToggleTodo}
        onDeleteTodo={handleDeleteTodo}
        formatDue={formatDue}
      />

      <div className="todo-add-box">
        <div className="todo-add-row">
          <input
            className="todo-add-input"
            placeholder={
              calendarBoundTimestamp !== null
                ? `添加到 ${formatCalendarBindLabel(calendarBoundTimestamp, nowMs)}，回车保存…`
                : '添加待办，回车保存…'
            }
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAdd();
            }}
          />
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            title="添加待办"
            onClick={handleAdd}
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="todo-quick-times">
          {calendarBoundTimestamp !== null && (
            <span className="time-chip-bound" title="新建待办将默认排期到此时间">
              <CalendarDays size={11} className="time-chip-bound-icon" />
              <span>{formatCalendarBindLabel(calendarBoundTimestamp, nowMs)}</span>
              <button
                type="button"
                className="time-chip-bound-clear"
                title="取消日期绑定（建无日期待办）"
                onClick={() => setCalendarBindDismissed(true)}
              >
                <X size={10} strokeWidth={2.5} />
              </button>
            </span>
          )}
          <button
            type="button"
            className={`time-chip ${duePreset === '10m' ? 'active' : ''}`}
            onClick={() => togglePreset('10m')}
          >
            10分钟后
          </button>
          <button
            type="button"
            className={`time-chip ${duePreset === '30m' ? 'active' : ''}`}
            onClick={() => togglePreset('30m')}
          >
            半小时后
          </button>
          <button
            type="button"
            className={`time-chip ${duePreset === 'today' ? 'active' : ''}`}
            onClick={() => togglePreset('today')}
          >
            今天
          </button>
          <button
            type="button"
            className={`time-chip ${duePreset === 'tomorrow' ? 'active' : ''}`}
            onClick={() => togglePreset('tomorrow')}
          >
            明天
          </button>
          <button
            type="button"
            className={`time-chip ${duePreset === 'friday' ? 'active' : ''}`}
            onClick={() => togglePreset('friday')}
          >
            本周五
          </button>
          <AppleCountdownPicker
            value={customCountdownMinutes}
            seedMinutes={isCountdownPreset(duePreset) ? COUNTDOWN_MINUTES[duePreset] : null}
            active={duePreset === 'custom-countdown'}
            onChange={(mins) => {
              setCustomCountdownMinutes(mins);
              setDuePreset(mins !== null ? 'custom-countdown' : 'none');
            }}
          />
          <AppleDateTimePicker
            value={customTimestamp}
            seedTimestamp={
              isCountdownPreset(duePreset) || isSchedulePreset(duePreset)
                ? presetTimestamp(duePreset)
                : duePreset === 'custom-countdown' && customCountdownMinutes !== null
                  ? Date.now() + customCountdownMinutes * 60_000
                  : calendarBoundTimestamp
            }
            active={duePreset === 'custom-date'}
            onChange={(ts) => {
              setCustomTimestamp(ts);
              setDuePreset(ts !== null ? 'custom-date' : 'none');
            }}
          />
        </div>
      </div>
    </div>
  );
};
