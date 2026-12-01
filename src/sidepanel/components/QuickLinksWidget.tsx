import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type {
  PanelItemRef,
  QuickLinkItem,
  QuickLinksWidget as QuickLinksWidgetType,
  TabNode,
} from '../../shared/types';
import { getDomainLabel } from '../../shared/url';
import { WidgetCard } from './WidgetCard';

const QUICK_LINK_MIME = 'application/x-tabspace-quick-link';

const FALLBACK_PALETTE = [
  '#007aff',
  '#5856d6',
  '#af52de',
  '#ff2d55',
  '#ff3b30',
  '#ff9500',
  '#00a3a6',
  '#34c759',
];

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function isImageUrl(value?: string): boolean {
  if (!value) return false;
  return /^(https?:\/\/|data:image\/)/i.test(value.trim());
}

function buildFaviconCandidates(link: QuickLinkItem): string[] {
  const candidates: string[] = [];
  if (link.customIcon && isImageUrl(link.customIcon)) {
    candidates.push(link.customIcon.trim());
  }
  if (link.favIconUrl && isImageUrl(link.favIconUrl)) {
    candidates.push(link.favIconUrl.trim());
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      candidates.push(
        chrome.runtime.getURL(
          `/_favicon/?pageUrl=${encodeURIComponent(link.url)}&size=64`
        )
      );
    }
  } catch {
    // ignore if runtime URL is unavailable
  }
  try {
    const u = new URL(link.url);
    candidates.push(`${u.origin}/favicon.ico`);
  } catch {
    // ignore invalid URL
  }
  return Array.from(new Set(candidates));
}

const QuickLinkIcon: React.FC<{ link: QuickLinkItem }> = ({ link }) => {
  const customEmoji =
    link.customIcon && !isImageUrl(link.customIcon) ? link.customIcon.trim() : null;

  const candidates = useMemo(() => buildFaviconCandidates(link), [
    link.url,
    link.favIconUrl,
    link.customIcon,
  ]);
  const [srcIdx, setSrcIdx] = useState(0);

  useEffect(() => {
    setSrcIdx(0);
  }, [candidates]);

  if (customEmoji) {
    return (
      <span className="ql-emoji" aria-hidden="true">
        {Array.from(customEmoji).slice(0, 2).join('')}
      </span>
    );
  }

  const currentSrc = candidates[srcIdx];
  if (currentSrc) {
    return (
      <img
        className="ql-favicon"
        src={currentSrc}
        alt=""
        loading="lazy"
        onError={() => setSrcIdx((i) => i + 1)}
      />
    );
  }

  const label = link.title.trim() || getDomainLabel(link.url) || '?';
  const initial = Array.from(label)[0]?.toUpperCase() ?? '?';
  const bg = FALLBACK_PALETTE[hashString(link.url) % FALLBACK_PALETTE.length];

  return (
    <span className="ql-fallback" style={{ background: bg }} aria-hidden="true">
      {initial}
    </span>
  );
};

interface QuickLinksWidgetProps {
  widget: QuickLinksWidgetType;
  allTabs: Record<number, TabNode>;
  draggedTabId: number | null;
  draggedPanelItem: PanelItemRef | null;
  dropPosition: 'before' | 'after' | null;
  canDrag?: boolean;
  onDragEndTab: () => void;
  onDragStartPanelItem: (item: PanelItemRef) => void;
  onDragEndPanelItem: () => void;
  onDragOverPanelItem: (target: PanelItemRef, position: 'before' | 'after') => void;
  onDragLeavePanelItem: (target: PanelItemRef) => void;
  onDropPanelItem: (
    source: PanelItemRef,
    target: PanelItemRef,
    position: 'before' | 'after'
  ) => void;
  onShowToast: (text: string) => void;
}

const ROW_OPTIONS = [1, 2, 3, 4, 5, 6];

export const QuickLinksWidget: React.FC<QuickLinksWidgetProps> = ({
  widget,
  allTabs,
  draggedTabId,
  draggedPanelItem,
  dropPosition,
  canDrag = true,
  onDragEndTab,
  onDragStartPanelItem,
  onDragEndPanelItem,
  onDragOverPanelItem,
  onDragLeavePanelItem,
  onDropPanelItem,
  onShowToast,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [iconInput, setIconInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [draggedLinkId, setDraggedLinkId] = useState<string | null>(null);
  const [linkDropTarget, setLinkDropTarget] = useState<{
    linkId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [tabDropHover, setTabDropHover] = useState(false);

  const [contextMenu, setContextMenu] = useState<{
    link: QuickLinkItem;
    x: number;
    y: number;
  } | null>(null);

  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  const { config, links } = widget;

  useEffect(() => {
    if (!contextMenu) return;
    const close = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (draggedTabId === null) {
      setTabDropHover(false);
    }
  }, [draggedTabId]);

  const updateConfigField = (patch: Partial<QuickLinksWidgetType['config']>) => {
    sendMessage({
      type: 'UPDATE_WIDGET',
      widgetId: widget.id,
      patch: { config: patch },
    });
  };

  const openAddForm = () => {
    setEditingLinkId(null);
    setUrlInput('');
    setTitleInput('');
    setIconInput('');
    setFormError(null);
    setFormOpen(true);
    setSettingsOpen(false);
    window.setTimeout(() => urlInputRef.current?.focus(), 0);
  };

  const openEditForm = (link: QuickLinkItem) => {
    setEditingLinkId(link.id);
    setUrlInput(link.url);
    setTitleInput(link.title);
    setIconInput(link.customIcon ?? '');
    setFormError(null);
    setFormOpen(true);
    setSettingsOpen(false);
    window.setTimeout(() => urlInputRef.current?.focus(), 0);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingLinkId(null);
    setFormError(null);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedUrl = urlInput.trim();
    if (!trimmedUrl) {
      setFormError('请输入网址');
      return;
    }

    if (editingLinkId) {
      const res = await sendMessage<{ ok: boolean; duplicate?: boolean; error?: string }>({
        type: 'QUICK_LINK_UPDATE',
        widgetId: widget.id,
        linkId: editingLinkId,
        patch: {
          url: trimmedUrl,
          title: titleInput,
          customIcon: iconInput,
        },
      });
      if (res?.duplicate) {
        setFormError('该链接已存在于此小组件');
        return;
      }
      if (!res?.ok) {
        setFormError('请输入有效的 http/https 网址');
        return;
      }
      closeForm();
      onShowToast('已更新常用链接');
    } else {
      const res = await sendMessage<{ ok: boolean; duplicate?: boolean; error?: string }>({
        type: 'QUICK_LINK_ADD',
        widgetId: widget.id,
        link: {
          url: trimmedUrl,
          title: titleInput,
          customIcon: iconInput,
        },
      });
      if (res?.duplicate) {
        setFormError('该链接已存在于此小组件');
        return;
      }
      if (!res?.ok) {
        setFormError('请输入有效的 http/https 网址');
        return;
      }
      closeForm();
      onShowToast('已添加到常用链接');
    }
  };

  const handleAddCurrentTab = async () => {
    try {
      const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!activeTab?.url) {
        onShowToast('未获取到当前标签页');
        return;
      }
      const res = await sendMessage<{ ok: boolean; duplicate?: boolean; error?: string }>({
        type: 'QUICK_LINK_ADD',
        widgetId: widget.id,
        link: {
          title: activeTab.title || '',
          url: activeTab.url,
          favIconUrl: activeTab.favIconUrl,
        },
      });
      if (res?.duplicate) {
        onShowToast('当前页面已在常用链接中');
      } else if (!res?.ok) {
        onShowToast('当前页面不支持收藏（仅支持 http/https）');
      } else {
        onShowToast(`已收藏「${activeTab.title || getDomainLabel(activeTab.url)}」`);
      }
    } catch {
      onShowToast('获取当前标签页失败');
    }
  };

  const handleDeleteLink = async (link: QuickLinkItem) => {
    setContextMenu(null);
    if (editingLinkId === link.id) closeForm();
    await sendMessage({
      type: 'QUICK_LINK_DELETE',
      widgetId: widget.id,
      linkId: link.id,
    });
  };

  const handleOpenLink = (link: QuickLinkItem, active: boolean) => {
    sendMessage({
      type: 'OPEN_QUICK_LINK',
      url: link.url,
      active,
    });
  };

  const handleCopyUrl = async (link: QuickLinkItem) => {
    setContextMenu(null);
    try {
      await navigator.clipboard.writeText(link.url);
      onShowToast('已复制链接');
    } catch {
      onShowToast('复制失败');
    }
  };

  const handleExportJson = () => {
    const payload = {
      type: 'tabspace-quick-links',
      version: 1,
      name: widget.name,
      exportedAt: new Date().toISOString(),
      links: links.map((l) => ({
        title: l.title,
        url: l.url,
        ...(l.favIconUrl ? { favIconUrl: l.favIconUrl } : {}),
        ...(l.customIcon ? { customIcon: l.customIcon } : {}),
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    const safeName = widget.name.replace(/[\\/:*?"<>|]/g, '_') || 'quick-links';
    a.download = `${safeName}.json`;
    a.click();
    URL.revokeObjectURL(blobUrl);
    onShowToast(`已导出 ${links.length} 个常用链接`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const rawList = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { links?: unknown }).links)
          ? (parsed as { links: unknown[] }).links
          : null;
      if (!rawList) {
        onShowToast('JSON 格式不正确，需要包含 links 数组');
        return;
      }
      const normalizedInput = rawList
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          title: typeof item.title === 'string' ? item.title : undefined,
          url: typeof item.url === 'string' ? item.url : '',
          favIconUrl: typeof item.favIconUrl === 'string' ? item.favIconUrl : undefined,
          customIcon: typeof item.customIcon === 'string' ? item.customIcon : undefined,
        }));
      const res = await sendMessage<{ ok: boolean; added: number; skipped: number }>({
        type: 'QUICK_LINK_IMPORT',
        widgetId: widget.id,
        links: normalizedInput,
      });
      if (res?.ok) {
        if (res.added > 0 && res.skipped > 0) {
          onShowToast(`已导入 ${res.added} 个链接，跳过 ${res.skipped} 个重复或无效项`);
        } else if (res.added > 0) {
          onShowToast(`已导入 ${res.added} 个常用链接`);
        } else {
          onShowToast('没有可新增的链接（均已存在或无效）');
        }
      }
    } catch {
      onShowToast('读取 JSON 文件失败');
    }
  };

  const handleExternalDragOver = (e: React.DragEvent<HTMLElement>) => {
    if (draggedLinkId !== null || draggedTabId === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!tabDropHover) setTabDropHover(true);
  };

  const handleExternalDragLeave = (e: React.DragEvent<HTMLElement>) => {
    if (draggedTabId === null) return;
    if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) {
      return;
    }
    setTabDropHover(false);
  };

  const handleExternalDrop = async (e: React.DragEvent<HTMLElement>) => {
    if (draggedLinkId !== null || draggedTabId === null) return;
    e.preventDefault();
    e.stopPropagation();
    setTabDropHover(false);

    const raw = e.dataTransfer.getData('text/plain');
    const tabId = Number(raw) || draggedTabId;
    onDragEndTab();

    const tab = tabId ? allTabs[tabId] : undefined;
    if (!tab?.url) return;

    const res = await sendMessage<{ ok: boolean; duplicate?: boolean; error?: string }>({
      type: 'QUICK_LINK_ADD',
      widgetId: widget.id,
      link: {
        title: tab.title,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
      },
    });
    if (res?.duplicate) {
      onShowToast('该链接已在常用链接中');
    } else if (!res?.ok) {
      onShowToast('该页面不支持收藏（仅支持 http/https）');
    } else {
      onShowToast(`已收藏「${tab.title || getDomainLabel(tab.url)}」`);
    }
  };

  const handleContextMenu = (e: React.MouseEvent, link: QuickLinkItem) => {
    e.preventDefault();
    const menuWidth = 148;
    const menuHeight = 148;
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuWidth - 8));
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuHeight - 8));
    setContextMenu({ link, x, y });
  };

  const gridStyle = {
    '--ql-rows': String(config.visibleRows),
  } as React.CSSProperties;

  return (
    <WidgetCard
      widget={widget}
      icon={<Link2 size={14} />}
      extraClassName={tabDropHover ? 'ql-tab-drop-active' : ''}
      headerBadge={
        links.length > 0 ? (
          <span className="ql-count-badge" title={`共 ${links.length} 个常用链接`}>
            {links.length}
          </span>
        ) : undefined
      }
      headerExtraActions={
        <>
          <button
            className="icon-btn icon-btn-sm"
            title="一键收藏当前标签页"
            onClick={handleAddCurrentTab}
          >
            <BookmarkPlus size={13} />
          </button>
          <button
            className={`icon-btn icon-btn-sm ${formOpen && !editingLinkId ? 'is-active' : ''}`}
            title="手动添加链接"
            onClick={() => (formOpen && !editingLinkId ? closeForm() : openAddForm())}
          >
            <Plus size={13} />
          </button>
          {links.length > 0 && (
            <button
              className={`icon-btn icon-btn-sm ${editMode ? 'is-active' : ''}`}
              title={editMode ? '完成编辑' : '管理链接'}
              onClick={() => setEditMode((v) => !v)}
            >
              {editMode ? <Check size={13} /> : <Pencil size={12.5} />}
            </button>
          )}
          <button
            className={`icon-btn icon-btn-sm ${settingsOpen ? 'is-active' : ''}`}
            title="常用链接设置"
            onClick={() => {
              setSettingsOpen((v) => !v);
              if (!settingsOpen) setFormOpen(false);
            }}
          >
            <SlidersHorizontal size={13} />
          </button>
        </>
      }
      draggedPanelItem={draggedPanelItem}
      dropPosition={dropPosition}
      canDrag={canDrag}
      onDragStartPanelItem={onDragStartPanelItem}
      onDragEndPanelItem={onDragEndPanelItem}
      onDragOverPanelItem={onDragOverPanelItem}
      onDragLeavePanelItem={onDragLeavePanelItem}
      onDropPanelItem={onDropPanelItem}
      onExternalDragOver={handleExternalDragOver}
      onExternalDragLeave={handleExternalDragLeave}
      onExternalDrop={handleExternalDrop}
    >
      <div className="ql-body">
        {tabDropHover && (
          <div className="ql-drop-banner">松手即可收藏该标签页到「{widget.name}」</div>
        )}

        {links.length === 0 ? (
          <div className="ql-empty">
            <span className="ql-empty-text">暂无常用链接，可拖入标签页或点击下方添加</span>
            <div className="ql-empty-actions">
              <button className="ql-empty-btn is-primary" onClick={handleAddCurrentTab}>
                <BookmarkPlus size={12.5} />
                <span>收藏当前页</span>
              </button>
              <button className="ql-empty-btn" onClick={openAddForm}>
                <Plus size={12.5} />
                <span>手动添加</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`ql-grid ${config.showLabels ? 'is-labeled' : 'is-icons-only'}`}
            style={gridStyle}
          >
            {links.map((link) => {
              const isDraggingSelf = draggedLinkId === link.id;
              const isDropBefore =
                linkDropTarget?.linkId === link.id && linkDropTarget.position === 'before';
              const isDropAfter =
                linkDropTarget?.linkId === link.id && linkDropTarget.position === 'after';
              const domain = getDomainLabel(link.url);
              const tooltip = `${link.title}${domain ? ` · ${domain}` : ''}`;

              return (
                <div
                  key={link.id}
                  className={[
                    'ql-tile',
                    editMode ? 'is-edit-mode' : '',
                    isDraggingSelf ? 'is-dragging' : '',
                    isDropBefore ? 'is-drop-before' : '',
                    isDropAfter ? 'is-drop-after' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  draggable
                  title={editMode ? `点击编辑「${link.title}」` : tooltip}
                  onClick={(e) => {
                    if (editMode) {
                      openEditForm(link);
                      return;
                    }
                    handleOpenLink(link, !(e.metaKey || e.ctrlKey));
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && !editMode) {
                      e.preventDefault();
                      handleOpenLink(link, false);
                    }
                  }}
                  onContextMenu={(e) => handleContextMenu(e, link)}
                  onDragStart={(e) => {
                    e.stopPropagation();
                    setDraggedLinkId(link.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData(
                      QUICK_LINK_MIME,
                      JSON.stringify({ widgetId: widget.id, linkId: link.id })
                    );
                  }}
                  onDragEnd={() => {
                    setDraggedLinkId(null);
                    setLinkDropTarget(null);
                  }}
                  onDragOver={(e) => {
                    if (!draggedLinkId || draggedLinkId === link.id) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos: 'before' | 'after' =
                      e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
                    setLinkDropTarget((prev) =>
                      prev && prev.linkId === link.id && prev.position === pos
                        ? prev
                        : { linkId: link.id, position: pos }
                    );
                  }}
                  onDragLeave={(e) => {
                    if (!draggedLinkId) return;
                    if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) {
                      return;
                    }
                    setLinkDropTarget((prev) => (prev?.linkId === link.id ? null : prev));
                  }}
                  onDrop={(e) => {
                    if (!draggedLinkId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const sourceId = draggedLinkId;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos: 'before' | 'after' =
                      linkDropTarget?.linkId === link.id
                        ? linkDropTarget.position
                        : e.clientX < rect.left + rect.width / 2
                          ? 'before'
                          : 'after';
                    setDraggedLinkId(null);
                    setLinkDropTarget(null);
                    if (sourceId !== link.id) {
                      sendMessage({
                        type: 'QUICK_LINK_REORDER',
                        widgetId: widget.id,
                        linkId: sourceId,
                        targetLinkId: link.id,
                        position: pos,
                      });
                    }
                  }}
                >
                  <div className="ql-icon-box">
                    <QuickLinkIcon link={link} />
                  </div>
                  {config.showLabels && <span className="ql-label">{link.title}</span>}
                  {editMode && (
                    <button
                      type="button"
                      className="ql-remove-badge"
                      title="删除链接"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteLink(link);
                      }}
                    >
                      <X size={10} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {formOpen && (
          <form className="ql-drawer" onSubmit={handleSubmitForm}>
            <div className="ql-drawer-header">
              <span>{editingLinkId ? '编辑链接' : '添加常用链接'}</span>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                title="关闭"
                onClick={closeForm}
              >
                <X size={12} />
              </button>
            </div>
            <div className="ql-form-fields">
              <input
                ref={urlInputRef}
                className="ql-input"
                type="text"
                placeholder="网址，如 github.com 或 https://..."
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
              />
              <div className="ql-form-row">
                <input
                  className="ql-input"
                  type="text"
                  placeholder="名称（留空自动取域名）"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                />
                <input
                  className="ql-input ql-input-icon"
                  type="text"
                  placeholder="Emoji / 图标 URL"
                  title="可选：填入 Emoji 或自定义图片 URL 覆盖默认图标"
                  value={iconInput}
                  onChange={(e) => setIconInput(e.target.value)}
                />
              </div>
              {formError && <div className="ql-form-error">{formError}</div>}
              <div className="ql-form-actions">
                <button type="button" className="ql-btn-ghost" onClick={closeForm}>
                  取消
                </button>
                <button type="submit" className="ql-btn-primary">
                  {editingLinkId ? '保存修改' : '添加'}
                </button>
              </div>
            </div>
          </form>
        )}

        {settingsOpen && (
          <div className="ql-drawer">
            <div className="ql-setting-row">
              <span className="ql-setting-label">显示行数</span>
              <div className="ql-row-pills" role="radiogroup" aria-label="显示行数">
                {ROW_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={config.visibleRows === n}
                    className={`ql-row-pill ${config.visibleRows === n ? 'is-active' : ''}`}
                    onClick={() => updateConfigField({ visibleRows: n })}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="ql-setting-row">
              <label className="pomo-toggle-label">
                <input
                  type="checkbox"
                  checked={config.showLabels}
                  onChange={(e) => updateConfigField({ showLabels: e.target.checked })}
                />
                <span>图标下方显示名称</span>
              </label>
            </div>

            <div className="ql-share-row">
              <button
                type="button"
                className="ql-share-btn"
                onClick={handleExportJson}
                disabled={links.length === 0}
                title="导出为 JSON 文件分享给同事"
              >
                <Download size={12} />
                <span>导出 JSON</span>
              </button>
              <button
                type="button"
                className="ql-share-btn"
                onClick={() => fileInputRef.current?.click()}
                title="导入 JSON 文件（自动按网址合并去重）"
              >
                <Upload size={12} />
                <span>导入 JSON</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: 'none' }}
                onChange={handleImportFile}
              />
            </div>
          </div>
        )}
      </div>

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="popover-menu ql-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            className="popover-item"
            onClick={() => {
              const target = contextMenu.link;
              setContextMenu(null);
              handleOpenLink(target, true);
            }}
          >
            <ExternalLink size={13} />
            <span>新标签页打开</span>
          </button>
          <button
            className="popover-item"
            onClick={() => {
              const target = contextMenu.link;
              setContextMenu(null);
              openEditForm(target);
            }}
          >
            <Pencil size={13} />
            <span>编辑链接</span>
          </button>
          <button className="popover-item" onClick={() => handleCopyUrl(contextMenu.link)}>
            <Copy size={13} />
            <span>复制网址</span>
          </button>
          <div className="popover-divider" />
          <button
            className="popover-item is-danger"
            onClick={() => handleDeleteLink(contextMenu.link)}
          >
            <Trash2 size={13} />
            <span>删除</span>
          </button>
        </div>
      )}
    </WidgetCard>
  );
};
