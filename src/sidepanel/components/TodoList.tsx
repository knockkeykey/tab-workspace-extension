import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ListTodo,
  Plus,
} from 'lucide-react';
import { Collapsible } from '../../shared/Collapsible';
import { useFlipList } from '../../shared/motion';
import { sendMessage } from '../../shared/runtime';
import type { StashedImage, TodoItem } from '../../shared/types';
import { ImageStash } from './ImageStash';
import { isSameDay, TodoCalendarView } from './TodoCalendarView';
import { TodoRow } from './TodoRow';
import { TodoTimePopover } from './TodoTimePopover';

interface TodoListProps {
  workspaceId: string;
  todos: TodoItem[];
  stashedImages?: StashedImage[];
}

type TodoViewMode = 'list' | 'calendar';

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

export const TodoList: React.FC<TodoListProps> = ({ workspaceId, todos, stashedImages }) => {
  const [viewMode, setViewMode] = useState<TodoViewMode>('list');
  const [title, setTitle] = useState('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  });
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [editingTodoId, setEditingTodoId] = useState<string | null>(null);
  const [timePicker, setTimePicker] = useState<{
    todoId: string;
    anchorEl: HTMLElement;
  } | null>(null);

  const pendingListRef = useRef<HTMLDivElement>(null);
  const completedListRef = useRef<HTMLDivElement>(null);

  // Always default back to list mode when switching workspaces
  useEffect(() => {
    setViewMode('list');
    setTimePicker(null);
    setEditingTodoId(null);
    setCompletedExpanded(false);
  }, [workspaceId]);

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
    if (viewMode !== 'calendar') return null;
    return defaultTimestampForDate(selectedDate, nowMs);
  }, [viewMode, selectedDate, nowMs]);

  const { pendingTodos, completedTodos } = useMemo(() => {
    const pending: TodoItem[] = [];
    const completed: TodoItem[] = [];
    for (const todo of todos) {
      if (todo.completed) {
        completed.push(todo);
      } else {
        pending.push(todo);
      }
    }

    // Overdue items pinned to top (earliest due first), others newest-created first
    pending.sort((a, b) => {
      const aOverdue = a.dueAt !== undefined && a.dueAt <= nowMs;
      const bOverdue = b.dueAt !== undefined && b.dueAt <= nowMs;
      if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;
      if (aOverdue && bOverdue) return (a.dueAt ?? 0) - (b.dueAt ?? 0);
      return b.createdAt - a.createdAt;
    });

    completed.sort((a, b) => b.createdAt - a.createdAt);

    return { pendingTodos: pending, completedTodos: completed };
  }, [todos, nowMs]);

  const pendingSig = pendingTodos.map((t) => `${t.id}:${t.dueAt ?? ''}`).join('|');
  const completedSig = completedTodos.map((t) => t.id).join('|');
  useFlipList(pendingListRef, pendingSig, {
    enabled: viewMode === 'list',
    duration: 220,
    maxAnimatedItems: 16,
  });
  useFlipList(completedListRef, completedSig, {
    enabled: viewMode === 'list' && completedExpanded,
    duration: 220,
    maxAnimatedItems: 16,
  });

  const handleSelectDate = (date: Date) => {
    setSelectedDate(date);
  };

  const handleToggleTodo = (todo: TodoItem) => {
    if (timePicker?.todoId === todo.id) {
      setTimePicker(null);
    }
    if (editingTodoId === todo.id) {
      setEditingTodoId(null);
    }
    sendMessage({
      type: 'UPDATE_TODO',
      workspaceId,
      todoId: todo.id,
      patch: { completed: !todo.completed },
    });
  };

  const handleDeleteTodo = (todoId: string) => {
    if (timePicker?.todoId === todoId) {
      setTimePicker(null);
    }
    if (editingTodoId === todoId) {
      setEditingTodoId(null);
    }
    sendMessage({ type: 'DELETE_TODO', workspaceId, todoId });
  };

  const handleStartEdit = useCallback((todoId: string) => {
    setTimePicker(null);
    setEditingTodoId(todoId);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingTodoId(null);
  }, []);

  const handleSaveEdit = useCallback(
    (todoId: string, nextTitle: string) => {
      setEditingTodoId(null);
      sendMessage({
        type: 'UPDATE_TODO',
        workspaceId,
        todoId,
        patch: { title: nextTitle },
      });
    },
    [workspaceId],
  );

  const handleOpenTimePicker = useCallback((todo: TodoItem, anchorEl: HTMLElement) => {
    setEditingTodoId(null);
    setTimePicker((cur) => {
      if (cur && cur.todoId === todo.id && cur.anchorEl === anchorEl) {
        return null;
      }
      return { todoId: todo.id, anchorEl };
    });
  }, []);

  const handleCloseTimePicker = useCallback(() => {
    setTimePicker(null);
  }, []);

  const handleSetDue = useCallback(
    (todoId: string, dueAt: number | null, isCountdown: boolean) => {
      sendMessage({
        type: 'UPDATE_TODO',
        workspaceId,
        todoId,
        patch: { dueAt, isCountdown },
      });
      setNowMs(Date.now());
    },
    [workspaceId],
  );

  const handleAdd = async () => {
    const trimmed = title.trim();
    if (!trimmed) return;

    const dueAt =
      viewMode === 'calendar' ? defaultTimestampForDate(selectedDate, Date.now()) : undefined;

    await sendMessage({
      type: 'ADD_TODO',
      workspaceId,
      title: trimmed,
      dueAt,
      isCountdown: false,
    });
    setNowMs(Date.now());
    setTitle('');
  };

  const activeTimeTodo = useMemo(() => {
    if (!timePicker) return null;
    const found = todos.find((t) => t.id === timePicker.todoId);
    if (!found || found.completed) return null;
    return found;
  }, [timePicker, todos]);

  const pendingCount = pendingTodos.length;

  const renderListRow = (todo: TodoItem) => {
    const due = todo.dueAt
      ? formatDue(todo.dueAt, nowMs, todo.completed, todo.isCountdown)
      : null;

    return (
      <TodoRow
        key={todo.id}
        todo={todo}
        due={due}
        isTimeOpen={activeTimeTodo?.id === todo.id}
        isEditing={editingTodoId === todo.id && !todo.completed}
        onToggle={handleToggleTodo}
        onDelete={handleDeleteTodo}
        onOpenTimePicker={handleOpenTimePicker}
        onStartEdit={handleStartEdit}
        onSaveEdit={handleSaveEdit}
        onCancelEdit={handleCancelEdit}
      />
    );
  };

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

        <div className="todo-view-toggle" role="tablist" aria-label="待办视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'list'}
            className={`todo-view-toggle-btn ${viewMode === 'list' ? 'active' : ''}`}
            onClick={() => {
              setViewMode('list');
              setTimePicker(null);
              setEditingTodoId(null);
            }}
          >
            <ListTodo size={11} />
            <span>列表</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'calendar'}
            className={`todo-view-toggle-btn ${viewMode === 'calendar' ? 'active' : ''}`}
            onClick={() => {
              setViewMode('calendar');
              setTimePicker(null);
              setEditingTodoId(null);
            }}
          >
            <CalendarDays size={11} />
            <span>日历</span>
          </button>
        </div>
      </div>

      {/* Minimal top input box (no time chips) */}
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
      </div>

      {viewMode === 'list' ? (
        <div className="todo-list-view">
          {pendingTodos.length > 0 ? (
            <div className="todo-list-items" ref={pendingListRef}>
              {pendingTodos.map((todo) => renderListRow(todo))}
            </div>
          ) : completedTodos.length === 0 ? (
            <div className="todo-list-empty">输入待办并回车，需要时再给单条待办补时间</div>
          ) : null}

          {completedTodos.length > 0 && (
            <div className={`todo-completed-section ${completedExpanded ? 'expanded' : ''}`}>
              <button
                type="button"
                className="todo-cal-unscheduled-trigger"
                onClick={() => setCompletedExpanded((v) => !v)}
              >
                <span className="todo-cal-unscheduled-left">
                  <CheckCircle2 size={12} />
                  <span>已完成</span>
                  <span className="todo-cal-unscheduled-badge">{completedTodos.length}</span>
                </span>
                <span className="disclosure-chevron" data-open={String(completedExpanded)}>
                  <ChevronRight size={13} />
                </span>
              </button>
              <Collapsible open={completedExpanded}>
                <div className="todo-cal-unscheduled-list" ref={completedListRef}>
                  {completedTodos.map((todo) => renderListRow(todo))}
                </div>
              </Collapsible>
            </div>
          )}
        </div>
      ) : (
        <TodoCalendarView
          todos={todos}
          nowMs={nowMs}
          selectedDate={selectedDate}
          activeTimeTodoId={activeTimeTodo?.id ?? null}
          editingTodoId={editingTodoId}
          onSelectDate={handleSelectDate}
          onToggleTodo={handleToggleTodo}
          onDeleteTodo={handleDeleteTodo}
          onOpenTimePicker={handleOpenTimePicker}
          onStartEdit={handleStartEdit}
          onSaveEdit={handleSaveEdit}
          onCancelEdit={handleCancelEdit}
          formatDue={formatDue}
        />
      )}

      {activeTimeTodo && timePicker && (
        <TodoTimePopover
          todo={activeTimeTodo}
          anchorEl={timePicker.anchorEl}
          onSetDue={(dueAt, isCountdown) => handleSetDue(activeTimeTodo.id, dueAt, isCountdown)}
          onClose={handleCloseTimePicker}
        />
      )}

      <ImageStash key={workspaceId} workspaceId={workspaceId} images={stashedImages} />
    </div>
  );
};
