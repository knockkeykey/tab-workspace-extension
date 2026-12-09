import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck, Trash2, X } from 'lucide-react';
import type { CleanupCandidate, CleanupCandidateCategory, WorkspaceCleanupPlan } from '../../shared/types';
import { getDomainLabel } from '../../shared/url';

const CATEGORY_META: Record<
  CleanupCandidateCategory,
  { title: string; hint: string }
> = {
  duplicate: {
    title: '重复标签',
    hint: '默认勾选，保留最活跃或最新的一个',
  },
  ephemeral: {
    title: '空白 / 异常 / 回调页',
    hint: '默认勾选，一次性残留页面',
  },
  search: {
    title: '搜索结果页',
    hint: '默认不勾选，按需清理',
  },
  stale: {
    title: '长期未访问',
    hint: '默认不勾选，按需清理',
  },
};

const CATEGORY_ORDER: CleanupCandidateCategory[] = ['duplicate', 'ephemeral', 'search', 'stale'];

interface WorkspaceCleanupDialogProps {
  workspaceName: string;
  plan: WorkspaceCleanupPlan;
  busy: boolean;
  onConfirm: (tabIds: number[]) => void;
  onClose: () => void;
}

export const WorkspaceCleanupDialog: React.FC<WorkspaceCleanupDialogProps> = ({
  workspaceName,
  plan,
  busy,
  onConfirm,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    () => new Set(plan.candidates.filter((c) => c.defaultChecked).map((c) => c.tabId))
  );

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.showModal();
    return () => {
      dialogRef.current?.close();
      previous?.focus();
    };
  }, []);

  const grouped = useMemo(() => {
    const map = new Map<CleanupCandidateCategory, CleanupCandidate[]>();
    for (const c of plan.candidates) {
      const list = map.get(c.category) ?? [];
      list.push(c);
      map.set(c.category, list);
    }
    return CATEGORY_ORDER
      .map((cat) => ({ category: cat, items: map.get(cat) ?? [] }))
      .filter((g) => g.items.length > 0);
  }, [plan.candidates]);

  const toggleTab = (tabId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) next.delete(tabId);
      else next.add(tabId);
      return next;
    });
  };

  const toggleCategory = (items: CleanupCandidate[]) => {
    const allChecked = items.every((i) => selectedIds.has(i.tabId));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        if (allChecked) next.delete(item.tabId);
        else next.add(item.tabId);
      }
      return next;
    });
  };

  const selectedCount = selectedIds.size;

  return (
    <dialog
      ref={dialogRef}
      className="smart-dialog ws-cleanup-dialog"
      aria-labelledby="ws-cleanup-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="smart-dialog-header">
        <div className="dialog-title-stack">
          <h2 id="ws-cleanup-title">清理噪音标签</h2>
          <span className="dialog-subtitle">{workspaceName}</span>
        </div>
        <button className="icon-btn" aria-label="关闭" disabled={busy} onClick={onClose}>
          <X size={16} />
        </button>
      </div>

      <div className="smart-dialog-body ws-cleanup-body">
        {grouped.length === 0 ? (
          <div className="ws-dialog-empty">
            <p className="ws-dialog-empty-title">当前工作区很干净</p>
            <p className="ws-dialog-empty-desc">
              未检测到重复页、空白/报错页、搜索结果页或超过 {plan.staleDays} 天未访问的标签。
            </p>
          </div>
        ) : (
          <div className="cleanup-groups">
            {grouped.map(({ category, items }) => {
              const meta = CATEGORY_META[category];
              const allChecked = items.every((i) => selectedIds.has(i.tabId));
              return (
                <div key={category} className="cleanup-group">
                  <div className="cleanup-group-head">
                    <div className="cleanup-group-title-row">
                      <span className="cleanup-group-title">
                        {category === 'stale' ? `超过 ${plan.staleDays} 天未访问` : meta.title}
                      </span>
                      <span className="cleanup-group-count">{items.length}</span>
                    </div>
                    <button
                      type="button"
                      className="cleanup-toggle-all"
                      onClick={() => toggleCategory(items)}
                    >
                      {allChecked ? '取消全选' : '全选'}
                    </button>
                  </div>
                  <div className="cleanup-group-list">
                    {items.map((item) => {
                      const checked = selectedIds.has(item.tabId);
                      const domain = getDomainLabel(item.url);
                      return (
                        <label
                          key={item.tabId}
                          className={`cleanup-item ${checked ? 'is-checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy}
                            onChange={() => toggleTab(item.tabId)}
                          />
                          <div className="cleanup-item-main">
                            <span className="cleanup-item-title" title={item.title}>
                              {item.title}
                            </span>
                            <span className="cleanup-item-meta">
                              {domain ? `${domain} · ` : ''}
                              {item.reason}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="ws-dialog-protect-note">
          <ShieldCheck size={13} />
          <span>
            已自动保护 {plan.protectedCount} 个标签（当前活跃、播放声音、手动打标或含子标签）
          </span>
        </div>
      </div>

      <div className="smart-dialog-footer ws-dialog-footer">
        <button
          type="button"
          className="ws-dialog-btn-ghost"
          disabled={busy}
          onClick={onClose}
        >
          取消
        </button>
        {grouped.length > 0 && (
          <button
            type="button"
            className="ws-dialog-btn-danger"
            disabled={busy || selectedCount === 0}
            onClick={() => onConfirm([...selectedIds])}
          >
            <Trash2 size={13} />
            {busy ? '清理中…' : `关闭所选 (${selectedCount})`}
          </button>
        )}
      </div>
    </dialog>
  );
};
