import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Inbox,
  Timer,
  Trash2,
} from 'lucide-react';
import { Collapsible } from '../../shared/Collapsible';
import { useFlipList } from '../../shared/motion';
import type { TodoItem } from '../../shared/types';

export interface FormattedDue {
  label: string;
  overdue: boolean;
  countdown: boolean;
}

interface TodoCalendarViewProps {
  todos: TodoItem[];
  nowMs: number;
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  onToggleTodo: (todo: TodoItem) => void;
  onDeleteTodo: (todoId: string) => void;
  formatDue: (ts: number, nowMs: number, completed: boolean, isCountdown?: boolean) => FormattedDue;
}

const WEEKDAYS_MON_FIRST = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

interface CalendarCell {
  date: Date;
  dayKey: string;
  inCurrentMonth: boolean;
}

interface DayStatus {
  hasOverdue: boolean;
  hasActive: boolean;
  hasCompleted: boolean;
  count: number;
}

export function getDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function buildMonthGridMonFirst(year: number, month: number): CalendarCell[] {
  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0, Sunday = 6
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalNeeded = startOffset + daysInMonth;
  const totalCells = totalNeeded <= 35 ? 35 : 42;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const dayOffset = i - startOffset + 1;
    const cellDate = new Date(year, month, dayOffset);
    cells.push({
      date: cellDate,
      dayKey: getDayKey(cellDate),
      inCurrentMonth: cellDate.getMonth() === month,
    });
  }
  return cells;
}

function formatAgendaHeading(date: Date, today: Date): string {
  const base = `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAY_NAMES[date.getDay()]}`;
  if (isSameDay(date, today)) return `${base} · 今天`;

  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (isSameDay(date, tomorrow)) return `${base} · 明天`;

  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (isSameDay(date, yesterday)) return `${base} · 昨天`;

  if (date.getFullYear() !== today.getFullYear()) {
    return `${date.getFullYear()}年${base}`;
  }
  return base;
}

function sortTodos(list: TodoItem[]): TodoItem[] {
  return [...list].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (a.dueAt && b.dueAt) return a.dueAt - b.dueAt;
    if (a.dueAt) return -1;
    if (b.dueAt) return 1;
    return a.createdAt - b.createdAt;
  });
}

export const TodoCalendarView: React.FC<TodoCalendarViewProps> = ({
  todos,
  nowMs,
  selectedDate,
  onSelectDate,
  onToggleTodo,
  onDeleteTodo,
  formatDue,
}) => {
  const [viewYear, setViewYear] = useState<number>(() => selectedDate.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => selectedDate.getMonth());
  const [overdueExpanded, setOverdueExpanded] = useState(false);
  const [unscheduledExpanded, setUnscheduledExpanded] = useState(false);

  const today = useMemo(() => {
    const d = new Date(nowMs);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }, [nowMs]);

  const startOfTodayMs = today.getTime();
  const todayKey = getDayKey(today);
  const selectedKey = getDayKey(selectedDate);

  const cells = useMemo(() => buildMonthGridMonFirst(viewYear, viewMonth), [viewYear, viewMonth]);

  const { dayStatusMap, todosByDay, pastOverdueTodos, unscheduledTodos } = useMemo(() => {
    const statusMap = new Map<string, DayStatus>();
    const byDay = new Map<string, TodoItem[]>();
    const pastOverdue: TodoItem[] = [];
    const unscheduled: TodoItem[] = [];

    for (const todo of todos) {
      if (todo.dueAt === undefined) {
        unscheduled.push(todo);
        continue;
      }

      const d = new Date(todo.dueAt);
      const key = getDayKey(d);
      const bucket = byDay.get(key);
      if (bucket) {
        bucket.push(todo);
      } else {
        byDay.set(key, [todo]);
      }

      const status = statusMap.get(key) ?? {
        hasOverdue: false,
        hasActive: false,
        hasCompleted: false,
        count: 0,
      };
      status.count += 1;
      if (todo.completed) {
        status.hasCompleted = true;
      } else if (todo.dueAt <= nowMs) {
        status.hasOverdue = true;
      } else {
        status.hasActive = true;
      }
      statusMap.set(key, status);

      if (!todo.completed && todo.dueAt < startOfTodayMs) {
        pastOverdue.push(todo);
      }
    }

    return {
      dayStatusMap: statusMap,
      todosByDay: byDay,
      pastOverdueTodos: sortTodos(pastOverdue),
      unscheduledTodos: sortTodos(unscheduled),
    };
  }, [todos, nowMs, startOfTodayMs]);

  const selectedDayTodos = useMemo(() => {
    return sortTodos(todosByDay.get(selectedKey) ?? []);
  }, [todosByDay, selectedKey]);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const jumpToDate = (date: Date) => {
    const normalized = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    setViewYear(normalized.getFullYear());
    setViewMonth(normalized.getMonth());
    onSelectDate(normalized);
  };

  const agendaListRef = useRef<HTMLDivElement>(null);
  const unscheduledListRef = useRef<HTMLDivElement>(null);

  const isViewingToday =
    viewYear === today.getFullYear() &&
    viewMonth === today.getMonth() &&
    selectedKey === todayKey;

  const agendaSig = selectedDayTodos.map((t) => `${t.id}:${t.completed}`).join('|');
  const unscheduledSig = unscheduledTodos.map((t) => `${t.id}:${t.completed}`).join('|');
  useFlipList(agendaListRef, agendaSig, { duration: 220, maxAnimatedItems: 12 });
  useFlipList(unscheduledListRef, unscheduledSig, {
    enabled: unscheduledExpanded,
    duration: 220,
    maxAnimatedItems: 12,
  });

  const renderTodoRow = (todo: TodoItem, showJumpDate?: boolean) => {
    const due = todo.dueAt
      ? formatDue(todo.dueAt, nowMs, todo.completed, todo.isCountdown)
      : null;

    return (
      <div className="todo-item" key={todo.id} data-flip-key={todo.id}>
        <button
          type="button"
          className={`todo-check ${todo.completed ? 'checked' : ''}`}
          onClick={() => onToggleTodo(todo)}
        >
          {todo.completed && <Check size={11} strokeWidth={3} />}
        </button>

        <div className="todo-main">
          <div className={`todo-title ${todo.completed ? 'done' : ''}`}>{todo.title}</div>
          {due && (
            <div
              className={`todo-due ${
                due.overdue && !todo.completed
                  ? 'overdue'
                  : due.countdown && !todo.completed
                    ? 'countdown'
                    : ''
              }`}
            >
              {due.countdown ? <Timer size={10} /> : <Clock size={10} />}
              <span>{due.label}</span>
            </div>
          )}
        </div>

        {showJumpDate && todo.dueAt !== undefined && (
          <button
            type="button"
            className="todo-cal-jump"
            title="定位到该日期"
            onClick={() => jumpToDate(new Date(todo.dueAt!))}
          >
            <CalendarDays size={12} />
          </button>
        )}

        <button
          type="button"
          className="todo-del"
          title="删除待办"
          onClick={() => onDeleteTodo(todo.id)}
        >
          <Trash2 size={12} />
        </button>
      </div>
    );
  };

  return (
    <div className="todo-cal">
      {/* Compact Apple Calendar Card */}
      <div className="todo-cal-card">
        <div className="todo-cal-header">
          <span className="todo-cal-month">
            {viewYear}年{viewMonth + 1}月
          </span>
          <div className="todo-cal-nav">
            <button
              type="button"
              className={`todo-cal-today-btn ${isViewingToday ? 'is-current' : ''}`}
              onClick={() => jumpToDate(today)}
            >
              今天
            </button>
            <button
              type="button"
              className="todo-cal-nav-btn"
              title="上个月"
              onClick={() => shiftMonth(-1)}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="todo-cal-nav-btn"
              title="下个月"
              onClick={() => shiftMonth(1)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        <div className="todo-cal-weekdays">
          {WEEKDAYS_MON_FIRST.map((w, idx) => (
            <div
              key={w}
              className={`todo-cal-weekday ${idx >= 5 ? 'weekend' : ''}`}
            >
              {w}
            </div>
          ))}
        </div>

        <div className="todo-cal-grid">
          {cells.map((cell) => {
            const isSelected = cell.dayKey === selectedKey;
            const isToday = cell.dayKey === todayKey;
            const status = dayStatusMap.get(cell.dayKey);

            return (
              <button
                key={cell.dayKey}
                type="button"
                className={[
                  'todo-cal-cell',
                  !cell.inCurrentMonth ? 'outside' : '',
                  isToday ? 'today' : '',
                  isSelected ? 'selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => jumpToDate(cell.date)}
              >
                <span className="todo-cal-day-num">{cell.date.getDate()}</span>
                <span className="todo-cal-dots" aria-hidden="true">
                  {status?.hasOverdue && <span className="todo-cal-dot overdue" />}
                  {status?.hasActive && <span className="todo-cal-dot active" />}
                  {status?.hasCompleted && <span className="todo-cal-dot completed" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Past-day overdue reminder strip */}
      {pastOverdueTodos.length > 0 && (
        <div className={`todo-cal-overdue-strip ${overdueExpanded ? 'expanded' : ''}`}>
          <button
            type="button"
            className="todo-cal-overdue-trigger"
            onClick={() => setOverdueExpanded((v) => !v)}
          >
            <span className="todo-cal-overdue-left">
              <AlertCircle size={12} />
              <span>跨日已逾期 {pastOverdueTodos.length} 项</span>
            </span>
            <span className="disclosure-chevron" data-open={String(overdueExpanded)}>
              <ChevronRight size={13} />
            </span>
          </button>
          <Collapsible open={overdueExpanded}>
            <div className="todo-cal-overdue-list">
              {pastOverdueTodos.map((todo) => renderTodoRow(todo, true))}
            </div>
          </Collapsible>
        </div>
      )}

      {/* Selected Day Agenda */}
      <div className="todo-cal-agenda">
        <div className="todo-cal-agenda-header">
          <span className="todo-cal-agenda-title">
            {formatAgendaHeading(selectedDate, today)}
          </span>
          <span className="todo-cal-agenda-count">
            {selectedDayTodos.length > 0 ? `${selectedDayTodos.length} 项` : '无安排'}
          </span>
        </div>

        {selectedDayTodos.length === 0 ? (
          <div className="todo-cal-agenda-empty">当日暂无待办</div>
        ) : (
          <div className="todo-cal-agenda-list" ref={agendaListRef}>
            {selectedDayTodos.map((todo) => renderTodoRow(todo))}
          </div>
        )}
      </div>

      {/* Collapsible Unscheduled Section */}
      {unscheduledTodos.length > 0 && (
        <div className={`todo-cal-unscheduled ${unscheduledExpanded ? 'expanded' : ''}`}>
          <button
            type="button"
            className="todo-cal-unscheduled-trigger"
            onClick={() => setUnscheduledExpanded((v) => !v)}
          >
            <span className="todo-cal-unscheduled-left">
              <Inbox size={12} />
              <span>未排期</span>
              <span className="todo-cal-unscheduled-badge">{unscheduledTodos.length}</span>
            </span>
            <span className="disclosure-chevron" data-open={String(unscheduledExpanded)}>
              <ChevronRight size={13} />
            </span>
          </button>
          <Collapsible open={unscheduledExpanded}>
            <div className="todo-cal-unscheduled-list" ref={unscheduledListRef}>
              {unscheduledTodos.map((todo) => renderTodoRow(todo))}
            </div>
          </Collapsible>
        </div>
      )}
    </div>
  );
};
