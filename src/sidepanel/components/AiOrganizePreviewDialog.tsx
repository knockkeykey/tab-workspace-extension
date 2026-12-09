import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, RefreshCw, Sparkles, X } from 'lucide-react';
import type { AiOrganizeSection, TabNode } from '../../shared/types';
import { getDomainLabel } from '../../shared/url';

interface AiOrganizePreviewDialogProps {
  workspaceName: string;
  tabs: TabNode[];
  sections: AiOrganizeSection[] | null;
  loading: boolean;
  applying: boolean;
  error: string | null;
  onRegenerate: () => void;
  onApply: (sections: AiOrganizeSection[]) => void;
  onClose: () => void;
}

const NEW_SECTION_VALUE = '__NEW_SECTION__';

export const AiOrganizePreviewDialog: React.FC<AiOrganizePreviewDialogProps> = ({
  workspaceName,
  tabs,
  sections,
  loading,
  applying,
  error,
  onRegenerate,
  onApply,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [draftSections, setDraftSections] = useState<AiOrganizeSection[]>([]);

  useEffect(() => {
    setDraftSections(sections ? sections.map((s) => ({ title: s.title, tabIds: [...s.tabIds] })) : []);
  }, [sections]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.showModal();
    return () => {
      dialogRef.current?.close();
      previous?.focus();
    };
  }, []);

  const tabMap = useMemo(() => new Map(tabs.map((t) => [t.tabId, t])), [tabs]);
  const busy = loading || applying;

  const handleRenameSection = (idx: number, nextTitle: string) => {
    setDraftSections((prev) =>
      prev.map((sec, i) => (i === idx ? { ...sec, title: nextTitle } : sec))
    );
  };

  const handleMoveTab = (fromIdx: number, tabId: number, targetValue: string) => {
    setDraftSections((prev) => {
      const next = prev.map((sec) => ({ title: sec.title, tabIds: [...sec.tabIds] }));
      const source = next[fromIdx];
      if (!source) return prev;
      source.tabIds = source.tabIds.filter((id) => id !== tabId);

      if (targetValue === NEW_SECTION_VALUE) {
        next.push({ title: `新分组 ${next.length + 1}`, tabIds: [tabId] });
      } else {
        const targetIdx = Number(targetValue);
        if (Number.isInteger(targetIdx) && next[targetIdx]) {
          next[targetIdx].tabIds.push(tabId);
        } else {
          return prev;
        }
      }

      return next.filter((sec) => sec.tabIds.length > 0);
    });
  };

  return (
    <dialog
      ref={dialogRef}
      className="smart-dialog ai-organize-dialog"
      aria-labelledby="ai-organize-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="smart-dialog-header">
        <div className="dialog-title-stack">
          <h2 id="ai-organize-title" className="dialog-title-with-icon">
            <Sparkles size={15} />
            AI 语义整理预览
          </h2>
          <span className="dialog-subtitle">{workspaceName} · DeepSeek（可直接改名或调整分组）</span>
        </div>
        <button className="icon-btn" aria-label="关闭" disabled={busy} onClick={onClose}>
          <X size={16} />
        </button>
      </div>

      <div className="smart-dialog-body ai-preview-body">
        {loading ? (
          <div className="ws-dialog-empty">
            <p className="ws-dialog-empty-title">DeepSeek 正在分析标签主题…</p>
            <p className="ws-dialog-empty-desc">
              结合标签标题、子树摘要、工作区锚点与页面主标题生成方案，不读取网页正文。
            </p>
          </div>
        ) : error ? (
          <div className="ws-dialog-empty">
            <p className="ws-dialog-empty-title is-error">AI 整理未能完成</p>
            <p className="ws-dialog-empty-desc">{error}</p>
          </div>
        ) : draftSections.length > 0 ? (
          <div className="ai-sections-list">
            {draftSections.map((section, idx) => (
              <div key={`sec-${idx}`} className="ai-section-card">
                <div className="ai-section-head">
                  <div className="ai-section-title-edit">
                    <Pencil size={11} className="ai-section-edit-icon" />
                    <input
                      type="text"
                      className="ai-section-title-input"
                      aria-label={`分组 ${idx + 1} 名称`}
                      value={section.title}
                      disabled={busy}
                      onChange={(e) => handleRenameSection(idx, e.target.value)}
                    />
                  </div>
                  <span className="ai-section-count">{section.tabIds.length}</span>
                </div>
                <ul className="ai-section-tabs">
                  {section.tabIds.map((tabId) => {
                    const tab = tabMap.get(tabId);
                    if (!tab) return null;
                    const domain = getDomainLabel(tab.url);
                    return (
                      <li key={tabId} className="ai-section-tab">
                        <div className="ai-section-tab-info">
                          <span className="ai-section-tab-title" title={tab.title}>
                            {tab.title || tab.url}
                          </span>
                          {domain && <span className="ai-section-tab-domain">{domain}</span>}
                        </div>
                        <select
                          className="ai-section-move-select"
                          aria-label={`调整 ${tab.title} 所属分组`}
                          value={String(idx)}
                          disabled={busy}
                          onChange={(e) => handleMoveTab(idx, tabId, e.target.value)}
                        >
                          {draftSections.map((opt, optIdx) => (
                            <option key={optIdx} value={String(optIdx)}>
                              {opt.title.trim() || `分组 ${optIdx + 1}`}
                            </option>
                          ))}
                          <option value={NEW_SECTION_VALUE}>＋ 移到新建小节</option>
                        </select>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <div className="ws-dialog-empty">
            <p className="ws-dialog-empty-title">暂无可用的分组方案</p>
          </div>
        )}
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
        <div className="ws-dialog-footer-right">
          <button
            type="button"
            className="ws-dialog-btn-secondary"
            disabled={busy}
            onClick={onRegenerate}
          >
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
            重新整理
          </button>
          <button
            type="button"
            className="smart-dialog-button"
            disabled={busy || draftSections.length === 0}
            onClick={() => onApply(draftSections)}
          >
            {applying ? '应用中…' : '应用方案'}
          </button>
        </div>
      </div>
    </dialog>
  );
};
