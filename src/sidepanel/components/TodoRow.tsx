import React, { useLayoutEffect, useRef, useState } from 'react';
import { CalendarDays, Check, Clock, Pencil, Timer, Trash2 } from 'lucide-react';
import type { TodoItem } from '../../shared/types';

export interface FormattedDue {
  label: string;
  overdue: boolean;
  countdown: boolean;
}

export interface TodoRowProps {
  todo: TodoItem;
  due: FormattedDue | null;
  isTimeOpen: boolean;
  isEditing: boolean;
  onToggle: (todo: TodoItem) => void;
  onDelete: (todoId: string) => void;
  onOpenTimePicker: (todo: TodoItem, anchorEl: HTMLElement) => void;
  onStartEdit: (todoId: string) => void;
  onSaveEdit: (todoId: string, nextTitle: string) => void;
  onCancelEdit: () => void;
  onJumpDate?: (dueAt: number) => void;
}

const MAX_EDIT_TEXTAREA_HEIGHT = 180;

function resizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  const nextHeight = Math.min(el.scrollHeight, MAX_EDIT_TEXTAREA_HEIGHT);
  el.style.height = `${nextHeight}px`;
  el.style.overflowY = el.scrollHeight > MAX_EDIT_TEXTAREA_HEIGHT ? 'auto' : 'hidden';
}

interface TodoEditTextareaProps {
  initialValue: string;
  onSave: (nextTitle: string) => void;
  onCancel: () => void;
}

const TodoEditTextarea: React.FC<TodoEditTextareaProps> = ({
  initialValue,
  onSave,
  onCancel,
}) => {
  const [draft, setDraft] = useState(initialValue);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const closingRef = useRef(false);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
    resizeTextarea(el);
  }, []);

  useLayoutEffect(() => {
    resizeTextarea(textareaRef.current);
  }, [draft]);

  const commitEdit = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === initialValue) {
      onCancel();
      return;
    }
    onSave(trimmed);
  };

  const cancelEdit = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    onCancel();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      commitEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelEdit();
    }
  };

  return (
    <textarea
      ref={textareaRef}
      className="todo-edit-input"
      rows={1}
      value={draft}
      aria-label="编辑待办内容"
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={commitEdit}
    />
  );
};

export const TodoRow: React.FC<TodoRowProps> = ({
  todo,
  due,
  isTimeOpen,
  isEditing,
  onToggle,
  onDelete,
  onOpenTimePicker,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onJumpDate,
}) => {
  const canEdit = !todo.completed;

  return (
    <div
      className={`todo-item ${isTimeOpen ? 'is-time-open' : ''} ${isEditing ? 'is-editing' : ''}`}
      data-flip-key={todo.id}
    >
      <button
        type="button"
        className={`todo-check ${todo.completed ? 'checked' : ''}`}
        onClick={() => onToggle(todo)}
      >
        {todo.completed && <Check size={11} strokeWidth={3} />}
      </button>

      <div className="todo-main">
        {isEditing ? (
          <TodoEditTextarea
            initialValue={todo.title}
            onSave={(nextTitle) => onSaveEdit(todo.id, nextTitle)}
            onCancel={onCancelEdit}
          />
        ) : (
          <div
            className={`todo-title ${todo.completed ? 'done' : ''}`}
            title={todo.title}
            onDoubleClick={canEdit ? () => onStartEdit(todo.id) : undefined}
          >
            {todo.title}
          </div>
        )}

        {due &&
          (todo.completed ? (
            <div className="todo-due">
              {due.countdown ? <Timer size={10} /> : <Clock size={10} />}
              <span>{due.label}</span>
            </div>
          ) : (
            <button
              type="button"
              className={`todo-due todo-due-btn ${
                due.overdue ? 'overdue' : due.countdown ? 'countdown' : ''
              } ${isTimeOpen ? 'active' : ''}`}
              title="修改或清除时间"
              onClick={(e) => onOpenTimePicker(todo, e.currentTarget)}
            >
              {due.countdown ? <Timer size={10} /> : <Clock size={10} />}
              <span>{due.label}</span>
            </button>
          ))}
      </div>

      {!isEditing && (
        <div className="todo-actions">
          {canEdit && (
            <button
              type="button"
              className="todo-edit-btn"
              title="编辑待办"
              onClick={() => onStartEdit(todo.id)}
            >
              <Pencil size={12} />
            </button>
          )}

          {canEdit && !due && (
            <button
              type="button"
              className={`todo-time-btn ${isTimeOpen ? 'active' : ''}`}
              title="设置时间"
              onClick={(e) => onOpenTimePicker(todo, e.currentTarget)}
            >
              <Clock size={12} />
            </button>
          )}

          {onJumpDate && todo.dueAt !== undefined && (
            <button
              type="button"
              className="todo-cal-jump"
              title="定位到该日期"
              onClick={() => onJumpDate(todo.dueAt!)}
            >
              <CalendarDays size={12} />
            </button>
          )}

          <button
            type="button"
            className="todo-del"
            title="删除待办"
            onClick={() => onDelete(todo.id)}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </div>
  );
};
