import { StorageNotice } from '../shared/StorageNotice';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCircle2, Circle, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useFlipList } from '../shared/motion';
import { fetchAppState, sendMessage, subscribeEvents } from '../shared/runtime';
import { TabFavicon } from '../shared/TabFavicon';
import { getTagEmojiLabel, getTagEmojiUrl, isValidTagEmojiId } from '../shared/tagEmojis';
import { applyTheme } from '../shared/theme';
import { buildArchivedTree, type ArchivedTreeItem } from '../shared/tree';
import type { AppState, ArchivedWorkspace } from '../shared/types';
import './archive.css';

function formatDate(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

const ArchivedCard: React.FC<{ archive: ArchivedWorkspace }> = ({ archive }) => {
  const [tab, setTab] = useState<'tree' | 'todos'>('tree');
  const [restoreState, setRestoreState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [restoreError, setRestoreError] = useState('');
  const restoreInFlight = useRef(false);
  const restoreTimerRef = useRef<number | null>(null);
  const tree = useMemo(() => buildArchivedTree(archive.tabs), [archive.tabs]);

  useEffect(() => {
    return () => {
      if (restoreTimerRef.current !== null) window.clearTimeout(restoreTimerRef.current);
    };
  }, []);

  const handleRestore = async () => {
    if (restoreState === 'done' || restoreInFlight.current) return;
    restoreInFlight.current = true;
    setRestoreState('busy');
    setRestoreError('');
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>({
        type: 'RESTORE_ARCHIVE',
        archiveId: archive.id,
        deleteAfter: false,
      });
      if (!result.ok) throw new Error(result.error || '归档恢复失败');
      setRestoreState('done');
      if (restoreTimerRef.current !== null) window.clearTimeout(restoreTimerRef.current);
      restoreTimerRef.current = window.setTimeout(() => setRestoreState('idle'), 1800);
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : '归档恢复失败，请重试');
      setRestoreState('idle');
    } finally {
      restoreInFlight.current = false;
    }
  };

  const renderBranch = (item: ArchivedTreeItem) => (
    <div key={item.node.id}>
      <a
        className="arc-link-row"
        href={item.node.url}
        target="_blank"
        rel="noreferrer"
      >
        <TabFavicon src={item.node.favIconUrl}
          style={{ width: 15, height: 15, borderRadius: 4, flexShrink: 0, color: 'var(--text-tertiary)' }} />
        <span className="arc-link-title">{item.node.title || item.node.url}</span>
        {item.node.tag ? (
          <span className="tag-pill" data-tone={item.node.tag.tone} style={{ gap: 3 }}>
            {item.node.tagEmoji && isValidTagEmojiId(item.node.tagEmoji) && (
              <img
                src={getTagEmojiUrl(item.node.tagEmoji)}
                alt={getTagEmojiLabel(item.node.tagEmoji)}
                width={13}
                height={13}
                style={{ flexShrink: 0, display: 'block' }}
                draggable={false}
              />
            )}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.node.tag.label}</span>
          </span>
        ) : item.node.tagEmoji && isValidTagEmojiId(item.node.tagEmoji) ? (
          <img
            src={getTagEmojiUrl(item.node.tagEmoji)}
            alt={getTagEmojiLabel(item.node.tagEmoji)}
            title={getTagEmojiLabel(item.node.tagEmoji)}
            width={15}
            height={15}
            style={{ flexShrink: 0, display: 'block' }}
            draggable={false}
          />
        ) : null}
      </a>
      {item.children.length > 0 && (
        <div className="arc-tree-children">{item.children.map(renderBranch)}</div>
      )}
    </div>
  );

  return (
    <article
      className={`arc-card ${restoreState === 'done' ? 'workspace-absorb-pulse' : ''}`}
      data-flip-key={`arc:${archive.id}`}
      data-ws-color={archive.color}
    >
      <div className="arc-header">
        <div className="arc-title-wrap">
          <span className="arc-dot" />
          <span className="arc-name">{archive.name}</span>
          <span className="arc-date">归档于 {formatDate(archive.archivedAt)}</span>
        </div>

        <div className="arc-actions">
          <button
            className="btn-apple"
            disabled={restoreState !== 'idle'}
            onClick={() => void handleRestore()}
          >
            {restoreState === 'done' ? <Check size={13} /> : <RotateCcw size={13} />}
            {restoreState === 'busy' ? '恢复中…' : restoreState === 'done' ? '已恢复到侧边栏' : '恢复工作区'}
          </button>
          <button
            className="btn-apple-ghost"
            title="删除归档"
            onClick={() => sendMessage({ type: 'DELETE_ARCHIVE', archiveId: archive.id })}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {restoreError && <p className="arc-empty" role="alert">{restoreError}</p>}

      <div className="arc-segmented" data-active={tab}>
        <button
          className={`arc-seg-btn ${tab === 'tree' ? 'active' : ''}`}
          onClick={() => setTab('tree')}
        >
          链接树 ({archive.tabs.length})
        </button>
        <button
          className={`arc-seg-btn ${tab === 'todos' ? 'active' : ''}`}
          onClick={() => setTab('todos')}
        >
          待办 ({archive.todos.length})
        </button>
      </div>

      <div key={tab} className="view-panel-enter">
        {tab === 'tree' ? (
          tree.length > 0 ? (
            <div>{tree.map(renderBranch)}</div>
          ) : (
            <div style={{ color: 'var(--text-tertiary)', padding: '8px 4px' }}>无保存的链接</div>
          )
        ) : archive.todos.length > 0 ? (
          <div>
            {archive.todos.map((td) => (
              <div className={`arc-todo-row ${td.completed ? 'done' : ''}`} key={td.id}>
                {td.completed ? (
                  <CheckCircle2 size={15} style={{ color: 'var(--ws-accent)' }} />
                ) : (
                  <Circle size={15} style={{ color: 'var(--text-tertiary)' }} />
                )}
                <span>{td.title}</span>
                {td.dueAt && (
                  <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                    {formatDate(td.dueAt)}
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div style={{ color: 'var(--text-tertiary)', padding: '8px 4px' }}>无保存的待办</div>
        )}
      </div>
    </article>
  );
};

export const App: React.FC = () => {
  const [state, setState] = useState<AppState | null>(null);
  const [query, setQuery] = useState('');
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchAppState()
      .then((s) => {
        setState(s);
        applyTheme(s.settings.theme);
      })
      .catch(() => {});
    return subscribeEvents((evt) => {
      if (evt.type === 'STATE_UPDATED') {
        setState(evt.state);
        applyTheme(evt.state.settings.theme);
      }
    });
  }, []);

  const filtered = useMemo(() => {
    const list = state?.archives ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (arc) =>
        arc.name.toLowerCase().includes(q) ||
        arc.tabs.some(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            t.url.toLowerCase().includes(q) ||
            t.tag?.label.toLowerCase().includes(q)
        ) ||
        arc.todos.some((td) => td.title.toLowerCase().includes(q))
    );
  }, [state, query]);

  const archiveFlipSignature = useMemo(
    () => filtered.map((arc) => `arc:${arc.id}`).join('|'),
    [filtered]
  );

  useFlipList(gridRef, archiveFlipSignature, {
    enabled: !query.trim(),
    maxAnimatedItems: 16,
    duration: 220,
    exitAnimation: true,
    enterAnimation: true,
  });

  return (
    <div className="page-shell">
      <div className="page-container">
        <StorageNotice />
        <header className="page-header">
          <div>
            <h1 className="page-title">归档工作区</h1>
            <p className="page-subtitle">随时翻看已归档的链接树与待办，或一键恢复</p>
          </div>
          <div className="search-box">
            <Search size={14} style={{ color: 'var(--text-tertiary)' }} />
            <input
              placeholder="搜索工作区、链接或待办…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </header>

        {filtered.length === 0 ? (
          <div className="empty-state">
            {query ? '没有匹配的归档工作区' : '还没有归档的工作区'}
          </div>
        ) : (
          <div className="archive-grid" ref={gridRef}>
            {filtered.map((arc) => (
              <ArchivedCard key={arc.id} archive={arc} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
