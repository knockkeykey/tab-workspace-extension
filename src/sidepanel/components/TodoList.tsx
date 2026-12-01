import React, { useState } from 'react';
import { Check, Clock, Plus, Trash2 } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type { TodoItem } from '../../shared/types';
import { AppleDateTimePicker } from './AppleDateTimePicker';

interface TodoListProps {
  workspaceId: string;
  todos: TodoItem[];
}

function formatDue(ts: number): { label: string; overdue: boolean } {
  const now = new Date();
  const d = new Date(ts);
  const overdue = ts < Date.now();
  const sameDay =
    now.getFullYear() === d.getFullYear() &&
    now.getMonth() === d.getMonth() &&
    now.getDate() === d.getDate();

  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return { label: `今天 ${hh}:${mm}`, overdue };

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (
    tomorrow.getFullYear() === d.getFullYear() &&
    tomorrow.getMonth() === d.getMonth() &&
    tomorrow.getDate() === d.getDate()
  ) {
    return { label: `明天 ${hh}:${mm}`, overdue };
  }

  return { label: `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`, overdue };
}

function presetTimestamp(kind: 'today' | 'tomorrow' | 'friday'): number {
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

export const TodoList: React.FC<TodoListProps> = ({ workspaceId, todos }) => {
  const [title, setTitle] = useState('');
  const [duePreset, setDuePreset] = useState<'none' | 'today' | 'tomorrow' | 'friday' | 'custom'>('none');
  const [customTimestamp, setCustomTimestamp] = useState<number | null>(null);

  const handleAdd = async () => {
    const trimmed = title.trim();
    if (!trimmed) return;

    let dueAt: number | undefined;
    if (duePreset === 'today' || duePreset === 'tomorrow' || duePreset === 'friday') {
      dueAt = presetTimestamp(duePreset);
    } else if (duePreset === 'custom' && customTimestamp !== null) {
      dueAt = customTimestamp;
    }

    await sendMessage({ type: 'ADD_TODO', workspaceId, title: trimmed, dueAt });
    setTitle('');
    setDuePreset('none');
    setCustomTimestamp(null);
  };

  const sorted = [...todos].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (a.dueAt && b.dueAt) return a.dueAt - b.dueAt;
    if (a.dueAt) return -1;
    if (b.dueAt) return 1;
    return a.createdAt - b.createdAt;
  });

  return (
    <div className="todo-wrap">
      {sorted.length === 0 ? (
        <div className="ws-empty">暂无待办事项</div>
      ) : (
        sorted.map((todo) => {
          const due = todo.dueAt ? formatDue(todo.dueAt) : null;
          return (
            <div className="todo-item" key={todo.id}>
              <button
                className={`todo-check ${todo.completed ? 'checked' : ''}`}
                onClick={() =>
                  sendMessage({
                    type: 'UPDATE_TODO',
                    workspaceId,
                    todoId: todo.id,
                    patch: { completed: !todo.completed },
                  })
                }
              >
                {todo.completed && <Check size={11} strokeWidth={3} />}
              </button>

              <div className="todo-main">
                <div className={`todo-title ${todo.completed ? 'done' : ''}`}>
                  {todo.title}
                </div>
                {due && (
                  <div className={`todo-due ${due.overdue && !todo.completed ? 'overdue' : ''}`}>
                    <Clock size={10} />
                    <span>{due.label}</span>
                  </div>
                )}
              </div>

              <button
                className="todo-del"
                title="删除待办"
                onClick={() =>
                  sendMessage({ type: 'DELETE_TODO', workspaceId, todoId: todo.id })
                }
              >
                <Trash2 size={12} />
              </button>
            </div>
          );
        })
      )}

      <div className="todo-add-box">
        <div className="todo-add-row">
          <input
            className="todo-add-input"
            placeholder="添加待办，回车保存…"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAdd();
            }}
          />
          <button
            className="icon-btn icon-btn-sm"
            title="添加待办"
            onClick={handleAdd}
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="todo-quick-times">
          <button
            type="button"
            className={`time-chip ${duePreset === 'today' ? 'active' : ''}`}
            onClick={() => setDuePreset(duePreset === 'today' ? 'none' : 'today')}
          >
            今天
          </button>
          <button
            type="button"
            className={`time-chip ${duePreset === 'tomorrow' ? 'active' : ''}`}
            onClick={() => setDuePreset(duePreset === 'tomorrow' ? 'none' : 'tomorrow')}
          >
            明天
          </button>
          <button
            type="button"
            className={`time-chip ${duePreset === 'friday' ? 'active' : ''}`}
            onClick={() => setDuePreset(duePreset === 'friday' ? 'none' : 'friday')}
          >
            本周五
          </button>
          <AppleDateTimePicker
            value={customTimestamp}
            seedTimestamp={
              duePreset === 'today' || duePreset === 'tomorrow' || duePreset === 'friday'
                ? presetTimestamp(duePreset)
                : null
            }
            active={duePreset === 'custom'}
            onChange={(ts) => {
              setCustomTimestamp(ts);
              setDuePreset(ts !== null ? 'custom' : 'none');
            }}
          />
        </div>
      </div>
    </div>
  );
};
