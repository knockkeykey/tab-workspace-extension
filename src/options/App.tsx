import { StorageNotice } from '../shared/StorageNotice';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GripVertical,
  HelpCircle,
  Monitor,
  Moon,
  Plus,
  RotateCcw,
  Sparkles,
  Undo2,
  Redo2,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { fetchAppState, sendMessage } from '../shared/runtime';
import { collectStashedImages, deleteImageBlobs, exportImageBackup, prepareImageBackup } from '../shared/imageStash';
import { isStateBackup } from '../shared/stateBackup';
import { DEFAULT_SMART_GROUP_RULES, DEFAULT_TAG_RULES } from '../shared/tagEngine';
import { applyTheme } from '../shared/theme';
import type { AppState, Settings, SmartGroupRule, TagRule, TagTone, ThemeMode } from '../shared/types';
import { SettingsEditor } from './settingsEditor';
import { DomainTagSettings } from './DomainTagSettings';
import { SnapshotSettings } from './SnapshotSettings';
import { UsageGuide } from './UsageGuide';
import './options.css';

const TONE_LIST: Array<{ value: TagTone; hint: string }> = [
  { value: 'deep', hint: '高醒目' },
  { value: 'medium', hint: '标准' },
  { value: 'soft', hint: '柔和' },
  { value: 'subtle', hint: '极浅描边' },
];

interface HelpTipProps {
  text: string;
  example?: string;
}

const HelpTip: React.FC<HelpTipProps> = ({ text, example }) => (
  <span className="help-tip" tabIndex={0} aria-label={text}>
    <HelpCircle size={13} />
    <span className="help-tip-bubble" role="tooltip">
      <span className="help-tip-text">{text}</span>
      {example && <code className="help-tip-example">{example}</code>}
    </span>
  </span>
);

const DomainKeywordsInput: React.FC<{
  keywords?: string[];
  onCommit: (keywords: string[]) => void;
}> = ({ keywords, onCommit }) => {
  const serialized = (keywords ?? []).join(', ');
  const [draft, setDraft] = useState(serialized);
  useEffect(() => {
    setDraft(serialized);
  }, [serialized]);

  const commit = () => {
    const parsed = draft
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    onCommit(parsed);
  };

  return (
    <input
      className="rule-input sg-domains-input"
      placeholder="例如：figma.com, github.com, notion.so"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
};

export const App: React.FC = () => {
  const [locationHash, setLocationHash] = useState(window.location.hash);
  const activeTab = locationHash === '#guide' ? 'guide' : 'settings';
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState('');
  const [sidePanelSettingsError, setSidePanelSettingsError] = useState(false);
  const [expandedRuleIds, setExpandedRuleIds] = useState<Set<string>>(new Set());
  const [tonePickerRuleId, setTonePickerRuleId] = useState<string | null>(null);
  const [showDeepSeekKey, setShowDeepSeekKey] = useState(false);
  const [deepseekTesting, setDeepseekTesting] = useState(false);
  const [deepseekTestResult, setDeepseekTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [highlightAiSection, setHighlightAiSection] = useState(false);
  const [draggedRuleId, setDraggedRuleId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'after' } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editor = useRef<SettingsEditor | null>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout>>();
  const undoShortcut = navigator.platform.includes('Mac') ? '⌘Z' : 'Ctrl+Z';
  const redoShortcut = navigator.platform.includes('Mac') ? '⇧⌘Z' : 'Ctrl+Shift+Z';

  useEffect(() => {
    const updateHash = () => setLocationHash(window.location.hash);
    window.addEventListener('hashchange', updateHash);
    return () => window.removeEventListener('hashchange', updateHash);
  }, []);

  const flashStatus = (message: string) => {
    clearTimeout(statusTimer.current);
    setStatus(message);
    statusTimer.current = setTimeout(() => setStatus(''), 2400);
  };

  useEffect(() => {
    let cancelled = false;
    fetchAppState()
      .then((s) => {
        if (cancelled) return;
        editor.current = new SettingsEditor(
          s.settings,
          async (next) => {
            const result = await sendMessage<{ ok: boolean }>({ type: 'UPDATE_SETTINGS', settings: next });
            if (!result?.ok) throw new Error('设置更新失败');
          },
          (next) => {
            setSettings(next);
            applyTheme(next.theme);
          },
          flashStatus,
        );
        setSettings(editor.current.current);
        applyTheme(s.settings.theme);
      })
      .catch(() => { if (!cancelled) setStatus('未能加载设置，请刷新重试'); });
    return () => {
      cancelled = true;
      clearTimeout(statusTimer.current);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeTab !== 'settings') return;
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;
      const key = event.key.toLowerCase();
      const action = key === 'z' ? (event.shiftKey ? 'redo' : 'undo')
        : !event.metaKey && key === 'y' ? 'redo' : null;
      if (!action) return;
      event.preventDefault();
      editor.current?.[action]();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab]);

  useEffect(() => {
    if (!tonePickerRuleId) return;
    const handleDocClick = () => setTonePickerRuleId(null);
    document.addEventListener('click', handleDocClick);
    return () => document.removeEventListener('click', handleDocClick);
  }, [tonePickerRuleId]);

  useEffect(() => {
    if (!settings || activeTab !== 'settings') return;
    const id = locationHash.slice(1);
    const frame = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ block: 'start' });
    });
    setHighlightAiSection(id === 'ai-organize');
    const timer = setTimeout(() => setHighlightAiSection(false), 2200);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [Boolean(settings), locationHash, activeTab]);

  const handleTestDeepSeek = async () => {
    if (!settings) return;
    setDeepseekTesting(true);
    setDeepseekTestResult(null);
    try {
      const res = await sendMessage<{ ok: boolean; error?: string }>({
        type: 'TEST_DEEPSEEK_CONNECTION',
        apiKey: settings.deepseekApiKey ?? '',
      });
      if (res?.ok) {
        setDeepseekTestResult({ ok: true, text: '连接成功，DeepSeek API 可用' });
      } else {
        setDeepseekTestResult({ ok: false, text: res?.error || '连接失败，请检查 API Key' });
      }
    } catch {
      setDeepseekTestResult({ ok: false, text: '测试请求失败，请检查网络' });
    } finally {
      setDeepseekTesting(false);
    }
  };

  const changeSettings = (next: Settings, group?: string) => {
    editor.current?.update(next, group);
  };

  // ==================== Tag Rule Helpers ====================

  const updateRule = (id: string, patch: Partial<TagRule>) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      tagRules: settings.tagRules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }, ['name', 'urlPattern', 'domSelector', 'domTextPattern'].includes(Object.keys(patch)[0])
      ? `tag:${id}:${Object.keys(patch)[0]}` : undefined);
  };

  const addRule = () => {
    if (!settings) return;
    const newRule: TagRule = {
      id: `rule_${Date.now().toString(36)}`,
      name: '新标签',
      tone: 'medium',
      enabled: false,
      urlPattern: '',
      domSelector: '',
      domTextPattern: '',
    };
    changeSettings({ ...settings, tagRules: [...settings.tagRules, newRule] });
  };

  const deleteRule = (id: string) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      tagRules: settings.tagRules.filter((r) => r.id !== id),
      smartGroupRules: settings.smartGroupRules.map((sg) => ({
        ...sg,
        tagRuleIds: sg.tagRuleIds.filter((rid) => rid !== id),
      })),
    });
  };

  const moveRuleByDelta = (index: number, delta: -1 | 1) => {
    if (!settings) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= settings.tagRules.length) return;
    const next = [...settings.tagRules];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    changeSettings({ ...settings, tagRules: next });
  };

  const reorderRule = (sourceId: string, targetId: string, position: 'before' | 'after') => {
    if (!settings || sourceId === targetId) return;
    const list = [...settings.tagRules];
    const fromIdx = list.findIndex((r) => r.id === sourceId);
    if (fromIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    const toIdx = list.findIndex((r) => r.id === targetId);
    if (toIdx === -1) return;
    list.splice(position === 'before' ? toIdx : toIdx + 1, 0, moved);
    changeSettings({ ...settings, tagRules: list });
  };

  const toggleRuleExpanded = (id: string) => {
    setExpandedRuleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // ==================== Smart Group Helpers ====================

  const updateSmartGroup = (id: string, patch: Partial<SmartGroupRule>) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      smartGroupRules: settings.smartGroupRules.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    }, 'name' in patch ? `group:${id}:name` : undefined);
  };

  const toggleSmartGroupTag = (groupId: string, tagRuleId: string) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      smartGroupRules: settings.smartGroupRules.map((g) => {
        if (g.id !== groupId) return g;
        const exists = g.tagRuleIds.includes(tagRuleId);
        return {
          ...g,
          tagRuleIds: exists
            ? g.tagRuleIds.filter((id) => id !== tagRuleId)
            : [...g.tagRuleIds, tagRuleId],
        };
      }),
    });
  };

  const addSmartGroup = () => {
    if (!settings) return;
    const newGroup: SmartGroupRule = {
      id: `sg_${Date.now().toString(36)}`,
      name: '新分组',
      enabled: true,
      tagRuleIds: [],
    };
    changeSettings({
      ...settings,
      smartGroupRules: [...settings.smartGroupRules, newGroup],
    });
  };

  const deleteSmartGroup = (id: string) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      smartGroupRules: settings.smartGroupRules.filter((g) => g.id !== id),
    });
  };

  // ==================== Export / Import ====================

  const handleExport = async () => {
    try {
      await editor.current?.flush();
      const res = await sendMessage<{ ok: boolean; data: AppState }>({ type: 'EXPORT_STATE' });
      if (!res?.ok) throw new Error('无法读取工作区数据');
      const backup = await exportImageBackup(res.data);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tabspace-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      flashStatus('已导出备份文件（含暂存原图）');
    } catch (error) { flashStatus(`备份导出失败：${error instanceof Error ? error.message : '请重试'}`); }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const backup: unknown = JSON.parse(await file.text());
      if (!isStateBackup(backup)) throw new Error('无效的备份文件');
      const prepared = await prepareImageBackup(backup);
      await editor.current?.flush();
      const res = await sendMessage<{ ok: boolean; error?: string }>({ type: 'IMPORT_STATE', payload: prepared.payload });
      if (res?.ok) {
        const fresh = await fetchAppState();
        const retained = collectStashedImages(fresh);
        await deleteImageBlobs(prepared.stagedIds.filter(id => !retained.has(id)));
        editor.current?.replace(fresh.settings);
        flashStatus('备份导入成功');
      } else {
        flashStatus(res?.error || '备份文件格式无效');
      }
    } catch (error) {
      flashStatus(`备份导入失败：${error instanceof Error ? error.message : '请重试'}`);
    }
    e.target.value = '';
  };

  const openDemoPage = () => {
    const targetPath = 'demo.html';
    if (typeof chrome !== 'undefined' && chrome.tabs?.create && chrome.runtime?.getURL) {
      chrome.tabs.create({ url: chrome.runtime.getURL(targetPath) });
    } else {
      window.open(targetPath, '_blank', 'noopener');
    }
  };

  const openSidePanelSettings = async () => {
    setSidePanelSettingsError(false);
    try {
      await chrome.tabs.create({ url: 'chrome://settings/appearance' });
    } catch {
      setSidePanelSettingsError(true);
    }
  };

  if (!settings) return <div className="opt-shell" role="status">{status || '正在加载设置…'}</div>;

  return (
    <div className="opt-shell" onBlurCapture={() => editor.current?.breakGroup()}>
      <div className="opt-container">
        <StorageNotice />
        <header className="opt-header">
          <div>
            <h1 className="opt-title">TabSpace 设置</h1>
            <p className="opt-subtitle">自动标签、智能分组、重复链接拦截与本地备份</p>
          </div>
          <div className="opt-history" hidden={activeTab !== 'settings'}>
            <a className="btn-secondary" href="#snapshots">快照与恢复</a>
            <span className="opt-status" role="status" aria-live="polite">{status || '修改即时生效'}</span>
            <button
              type="button"
              className="btn-secondary"
              aria-label="撤销设置修改"
              title={`撤销设置修改（${undoShortcut}）`}
              disabled={!editor.current?.canUndo}
              onClick={() => editor.current?.undo()}
            >
              <Undo2 size={14} />
              撤销 <kbd>{undoShortcut}</kbd>
            </button>
            <button
              type="button"
              className="btn-secondary"
              aria-label="重做设置修改"
              title={`重做设置修改（${redoShortcut}）`}
              disabled={!editor.current?.canRedo}
              onClick={() => editor.current?.redo()}
            >
              <Redo2 size={14} />
              重做 <kbd>{redoShortcut}</kbd>
            </button>
          </div>
        </header>

        <nav className="opt-tabs" role="tablist" aria-label="设置与使用指南"
          onKeyDown={event => {
            const ids = ['settings', 'guide'];
            const index = ids.indexOf(activeTab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1
              : event.key === 'ArrowRight' ? (index + 1) % 2
              : event.key === 'ArrowLeft' ? (index + 1) % 2 : null;
            if (next === null) return;
            event.preventDefault();
            window.location.hash = ids[next];
            document.getElementById(`opt-tab-${ids[next]}`)?.focus();
          }}>
          <button type="button" role="tab" id="opt-tab-settings" aria-controls="opt-panel-settings"
            aria-selected={activeTab === 'settings'} tabIndex={activeTab === 'settings' ? 0 : -1}
            onClick={() => { window.location.hash = 'settings'; }}><SlidersHorizontal size={15} />设置</button>
          <button type="button" role="tab" id="opt-tab-guide" aria-controls="opt-panel-guide"
            aria-selected={activeTab === 'guide'} tabIndex={activeTab === 'guide' ? 0 : -1}
            onClick={() => { window.location.hash = 'guide'; }}><BookOpen size={15} />使用指南</button>
        </nav>

        <div className="opt-tab-panel" role="tabpanel" id="opt-panel-guide" aria-labelledby="opt-tab-guide"
          hidden={activeTab !== 'guide'} tabIndex={0}>
          <UsageGuide />
        </div>
        <div className="opt-settings-panel opt-tab-panel" role="tabpanel" id="opt-panel-settings"
          aria-labelledby="opt-tab-settings" hidden={activeTab !== 'settings'} tabIndex={0}>
        {/* 1. Appearance & Display */}
        <section className="opt-section" id="appearance">
          <div className="opt-section-title">外观与显示</div>
          <div className="opt-card">
            <div className="opt-row">
              <div>
                <div className="opt-row-title">主题模式</div>
                <div className="opt-row-desc">切换浅色、深色或自动跟随系统外观</div>
              </div>
              <div className="theme-segmented">
                {(
                  [
                    { id: 'system', label: '跟随系统', Icon: Monitor },
                    { id: 'light', label: '浅色', Icon: Sun },
                    { id: 'dark', label: '深色', Icon: Moon },
                  ] as Array<{ id: ThemeMode; label: string; Icon: typeof Monitor }>
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    className={`theme-seg-btn ${(settings.theme ?? 'system') === id ? 'active' : ''}`}
                    onClick={() => changeSettings({ ...settings, theme: id })}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="opt-row opt-side-panel-position">
              <div className="opt-side-panel-help">
                <div className="opt-row-title">侧边栏位置</div>
                <p className="opt-row-desc">
                  想在左侧显示？前往 Chrome「设置 → 外观 → 侧边栏」，选择左侧或右侧。
                  此设置由 Chrome 统一管理，也会影响其他侧边栏。
                </p>
                <code className="opt-settings-address">chrome://settings/appearance</code>
                {sidePanelSettingsError && (
                  <p className="opt-row-desc" role="alert">
                    未能打开设置，请复制上方地址到 Chrome 地址栏后按回车。
                  </p>
                )}
              </div>
              <button
                type="button"
                className="btn-secondary opt-open-browser-settings"
                onClick={openSidePanelSettings}
              >
                <ExternalLink size={13} aria-hidden="true" />
                打开 Chrome 外观设置
              </button>
            </div>

            <div className="opt-row">
              <div>
                <div className="opt-row-title">全屏时自动隐藏侧边栏</div>
                <div className="opt-row-desc">
                  观看视频或网页全屏演示时自动收起 TabSpace（不影响浏览器窗口全屏办公）
                </div>
              </div>
              <button
                className={`apple-switch ${settings.autoHideSidePanelOnFullscreen ? 'on' : ''}`}
                onClick={() =>
                  changeSettings({
                    ...settings,
                    autoHideSidePanelOnFullscreen: !settings.autoHideSidePanelOnFullscreen,
                  })
                }
              />
            </div>
          </div>
        </section>

        <DomainTagSettings />

        {/* 2. Auto Tagging Rules (Decoupled from Smart Grouping) */}
        <section className="opt-section" id="auto-tags">
          <div className="opt-section-head">
            <div className="opt-section-title">
              自动打标签规则
              <HelpTip
                text="按从上到下的顺序依次匹配，命中第一条后停止。拖动左侧把手可调整优先级；点击标签胶囊可直接切换同色系深浅样式（实际颜色会自动跟随所在工作区色系）。"
                example="越精细的规则（如 ones-缺陷）应排在越通用规则（如 ONES）上方"
              />
            </div>
            <span className="opt-section-hint">
              已启用 {settings.tagRules.filter((rule) => rule.enabled).length} / {settings.tagRules.length} 条 · 关闭的规则不参与匹配
            </span>
          </div>

          <div className="opt-card opt-card-visible" data-ws-color="blue">
            <div className="rule-list-header">
              <span className="rule-col-order">顺序</span>
              <span className="rule-col-preview">
                样式示例
                <HelpTip text="点击胶囊可直接预览并切换 4 种同色系深浅，渲染时会跟随所在工作区颜色。" />
              </span>
              <span className="rule-col-name">标签名</span>
              <span className="rule-col-url">
                URL / 域名正则
                <HelpTip
                  text="用正则表达式或关键词匹配网页地址，不区分大小写。"
                  example="例如：figma\\.com/(design|file)"
                />
              </span>
              <span className="rule-col-enabled">启用</span>
              <span className="rule-col-actions">操作</span>
            </div>

            {settings.tagRules.map((rule, idx) => {
              const hasDomConfig = Boolean(
                rule.domSelector?.trim() || rule.domTextPattern?.trim()
              );
              const isExpanded = expandedRuleIds.has(rule.id);
              const isPickerOpen = tonePickerRuleId === rule.id;
              const isDropBefore =
                dropTarget?.id === rule.id && dropTarget.position === 'before';
              const isDropAfter =
                dropTarget?.id === rule.id && dropTarget.position === 'after';

              return (
                <div
                  key={rule.id}
                  className={[
                    'rule-item',
                    !rule.enabled ? 'is-disabled' : '',
                    draggedRuleId === rule.id ? 'is-dragging' : '',
                    isDropBefore ? 'drop-before' : '',
                    isDropAfter ? 'drop-after' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', rule.id);
                    setDraggedRuleId(rule.id);
                  }}
                  onDragEnd={() => {
                    setDraggedRuleId(null);
                    setDropTarget(null);
                  }}
                  onDragOver={(e) => {
                    if (!draggedRuleId || draggedRuleId === rule.id) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position =
                      e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
                    setDropTarget({ id: rule.id, position });
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    if (dropTarget?.id === rule.id) setDropTarget(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const sourceId = draggedRuleId || e.dataTransfer.getData('text/plain');
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position =
                      e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
                    setDraggedRuleId(null);
                    setDropTarget(null);
                    if (sourceId) reorderRule(sourceId, rule.id, position);
                  }}
                >
                  <div className="rule-main-row">
                    {/* Order & Drag Handle */}
                    <div className="rule-order-cell">
                      <span className="rule-drag-handle" title="拖动调整匹配优先级">
                        <GripVertical size={14} />
                      </span>
                      <span className="rule-index">{idx + 1}</span>
                      <div className="rule-move-btns">
                        <button
                          className="mini-icon-btn"
                          title="上移一位"
                          disabled={idx === 0}
                          onClick={() => moveRuleByDelta(idx, -1)}
                        >
                          <ArrowUp size={11} />
                        </button>
                        <button
                          className="mini-icon-btn"
                          title="下移一位"
                          disabled={idx === settings.tagRules.length - 1}
                          onClick={() => moveRuleByDelta(idx, 1)}
                        >
                          <ArrowDown size={11} />
                        </button>
                      </div>
                    </div>

                    {/* Visual Tone Preview Picker */}
                    <div
                      className="tone-preview-cell"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="tone-preview-trigger"
                        title="点击切换标签深浅样式"
                        onClick={() =>
                          setTonePickerRuleId(isPickerOpen ? null : rule.id)
                        }
                      >
                        <span className="tag-pill" data-tone={rule.tone}>
                          {rule.name.trim() || '标签'}
                        </span>
                      </button>

                      {isPickerOpen && (
                        <div className="tone-popover">
                          <div className="tone-popover-title">选择同色系深浅</div>
                          <div className="tone-popover-grid">
                            {TONE_LIST.map((t) => (
                              <button
                                key={t.value}
                                type="button"
                                className={`tone-option-card ${
                                  rule.tone === t.value ? 'selected' : ''
                                }`}
                                onClick={() => {
                                  updateRule(rule.id, { tone: t.value });
                                  setTonePickerRuleId(null);
                                }}
                              >
                                <span className="tag-pill" data-tone={t.value}>
                                  {rule.name.trim() || '标签'}
                                </span>
                                <span className="tone-option-hint">{t.hint}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Tag Name */}
                    <input
                      className="rule-input"
                      placeholder="标签名"
                      value={rule.name}
                      onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                    />

                    {/* URL Regex */}
                    <input
                      className="rule-input rule-input-mono"
                      placeholder="例如 figma\.com/design"
                      value={rule.urlPattern}
                      onChange={(e) => updateRule(rule.id, { urlPattern: e.target.value })}
                    />

                    <div className="rule-enabled-cell">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        aria-label={`${rule.name || '新标签'}规则`}
                        className={`apple-switch apple-switch-sm ${rule.enabled ? 'on' : ''}`}
                        title={rule.enabled ? '关闭规则' : '启用规则'}
                        onClick={() => updateRule(rule.id, { enabled: !rule.enabled })}
                      />
                      <span>{rule.enabled ? '已启用' : '已关闭'}</span>
                    </div>

                    {/* Row Actions */}
                    <div className="rule-actions-cell">
                      <button
                        type="button"
                        className={`rule-adv-btn ${isExpanded ? 'active' : ''} ${
                          hasDomConfig ? 'configured' : ''
                        }`}
                        title="页面内容细分（DOM 匹配）"
                        onClick={() => toggleRuleExpanded(rule.id)}
                      >
                        <SlidersHorizontal size={13} />
                        {hasDomConfig && <span className="rule-adv-dot" />}
                      </button>
                      <button
                        type="button"
                        className="btn-danger-icon"
                        title="删除规则"
                        onClick={() => deleteRule(rule.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Collapsible Advanced DOM Matching */}
                  {isExpanded && (
                    <div className="rule-advanced-panel">
                      <div className="field">
                        <label className="field-label-row">
                          DOM 选择器（可选）
                          <HelpTip
                            text="仅提取该 CSS 选择器命中元素的文本进行判断；留空则扫描页面正文。适合同一域名下按页面元素细分类型。"
                            example='.base-task-detail-form a[href*="issueTypeUUID="]'
                          />
                        </label>
                        <input
                          className="rule-input-mono"
                          placeholder="留空则扫描页面全文"
                          value={rule.domSelector ?? ''}
                          onChange={(e) => updateRule(rule.id, { domSelector: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label-row">
                          页面内容特征正则（可选）
                          <HelpTip
                            text="在 DOM 选择器（或全文）提取的文本中匹配此正则，命中后才打上该标签。"
                            example="(缺陷|Bug|BUG)"
                          />
                        </label>
                        <input
                          className="rule-input-mono"
                          placeholder="例如 (缺陷|Bug)"
                          value={rule.domTextPattern ?? ''}
                          onChange={(e) =>
                            updateRule(rule.id, { domTextPattern: e.target.value })
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            <p className="rule-preset-hint">
              新增预设和 ONES 规则默认关闭，按需开启后即时生效。标签开关与智能分组分别设置。
            </p>
            <div className="opt-toolbar">
              <button className="btn-secondary" onClick={addRule}>
                <Plus size={14} />
                新增标签规则
              </button>
              <button
                className="btn-secondary"
                onClick={() => changeSettings({ ...settings, tagRules: DEFAULT_TAG_RULES.map((rule) => ({ ...rule })) })}
              >
                <RotateCcw size={13} />
                恢复默认标签
              </button>
            </div>
          </div>
        </section>

        {/* 3. Workspace Organize, Noise Cleanup & AI Organize */}
        <section className="opt-section" id="organize-rules">
          <div className="opt-section-title">
            工作区整理、清理与 AI 规则
            <HelpTip
              text="清晰展示工作区内整理、噪音清理与 DeepSeek AI 整理的生效规则，并支持自定义常用分组映射。"
            />
          </div>

          <div className="opt-card opt-card-visible madlibs-card" data-ws-color="blue">
            {/* 3.1 Workspace Organize Rules (Fill-in-the-blank prose) */}
            <div className="madlibs-block">
              <div className="madlibs-block-title">工作区内部整理规则</div>
              <p className="madlibs-prose">
                点击工作区整理时，默认依次按
                <span className="inline-blank">自定义分组规则</span>
                →
                <span className="inline-blank">单个标签</span>
                →
                <span className="inline-blank">站点与仓库路径</span>
                归组，并自动生成带标题的分隔线。遇到你手动命名过的分隔线时
                <span className="inline-blank is-safe">保留区块边界</span>
                ，父子标签树
                <span className="inline-blank is-safe">整棵移动不拆散</span>
                ；也可在整理菜单中临时切换「按标签」「按域名」或「按最近活跃」。
              </p>
            </div>

            <div className="madlibs-divider" />

            {/* 3.2 Noise Cleanup Rules (Interactive Fill-in-the-blank) */}
            <div className="madlibs-block">
              <div className="madlibs-block-title">噪音清理规则（独立功能）</div>
              <p className="madlibs-prose">
                点击工作区「清理」按钮时，会先列出候选清单供你确认关闭（支持撤销）。
                <strong>重复链接</strong>与<strong>空白 / 报错 / 登录回调页</strong>默认
                <span className="inline-blank is-checked">勾选关闭</span>
                ；<strong>搜索结果页</strong>与超过
                <select
                  className="inline-blank-select"
                  aria-label="长期未访问天数阈值"
                  value={settings.cleanupStaleDays}
                  onChange={(e) =>
                    changeSettings({
                      ...settings,
                      cleanupStaleDays: Number(e.target.value) || 7,
                    })
                  }
                >
                  <option value={3}>3 天</option>
                  <option value={7}>7 天</option>
                  <option value={14}>14 天</option>
                  <option value={30}>30 天</option>
                </select>
                未访问的页面默认
                <span className="inline-blank">不勾选</span>
                。以下标签自动受保护，绝不会列入清理：
                <span className="inline-blank is-safe">当前活跃</span>
                <span className="inline-blank is-safe">播放声音中</span>
                <span className="inline-blank is-safe">已手动打标签</span>
                <span className="inline-blank is-safe">含有子标签的父页</span>
                。
              </p>
            </div>

            <div className="madlibs-divider" />

            {/* 3.3 DeepSeek AI Organize (Interactive Fill-in-the-blank) */}
            <div
              id="ai-organize"
              className={`madlibs-block ${highlightAiSection ? 'is-highlighted' : ''}`}
            >
              <div className="madlibs-block-title">
                <Sparkles size={13} />
                DeepSeek AI 语义整理
              </div>
              <p className="madlibs-prose">
                填入你的 DeepSeek API Key
                <span className="inline-blank-input-wrap">
                  <input
                    className="inline-blank-input"
                    type={showDeepSeekKey ? 'text' : 'password'}
                    placeholder="sk-..."
                    autoComplete="off"
                    spellCheck={false}
                    value={settings.deepseekApiKey ?? ''}
                    onChange={(e) => {
                      setDeepseekTestResult(null);
                      changeSettings(
                        { ...settings, deepseekApiKey: e.target.value },
                        'deepseekApiKey'
                      );
                    }}
                  />
                  <button
                    type="button"
                    className="inline-blank-icon-btn"
                    title={showDeepSeekKey ? '隐藏 Key' : '显示 Key'}
                    onClick={() => setShowDeepSeekKey((v) => !v)}
                  >
                    {showDeepSeekKey ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                </span>
                <button
                  type="button"
                  className="inline-blank-action"
                  disabled={deepseekTesting || !(settings.deepseekApiKey ?? '').trim()}
                  onClick={handleTestDeepSeek}
                >
                  {deepseekTesting ? '测试中…' : '测试连接'}
                </button>
                后，即可在工作区整理菜单中使用 <strong>AI 语义整理</strong>（固定模型{' '}
                <span className="inline-blank">deepseek-chat</span>
                ）。请求时<strong>仅发送</strong>当前工作区根标签的
                <span className="inline-blank">标题</span>
                <span className="inline-blank">精简站点与路由</span>
                <span className="inline-blank">已有标签</span>
                <span className="inline-blank">子树摘要</span>
                以及工作区的
                <span className="inline-blank">待办与分组锚点</span>
                ，并
                <select
                  className="inline-blank-select"
                  aria-label="是否读取未休眠页面主标题辅助 AI 识别"
                  value={settings.aiReadPageHeading !== false ? 'on' : 'off'}
                  onChange={(e) =>
                    changeSettings({
                      ...settings,
                      aiReadPageHeading: e.target.value === 'on',
                    })
                  }
                >
                  <option value="on">开启</option>
                  <option value="off">关闭</option>
                </select>
                读取未休眠页面的主标题（<code>h1</code> / 描述，最多 80 字）辅助识别；
                <strong>绝不读取网页正文，自动剔除 URL 参数与 Token</strong>。生成方案后会先弹窗预览，支持直接改名或挪组后再应用。
              </p>
              {deepseekTestResult && (
                <div
                  className={`deepseek-test-status ${deepseekTestResult.ok ? 'is-ok' : 'is-err'}`}
                >
                  {deepseekTestResult.text}
                </div>
              )}
            </div>
          </div>

          <div className="opt-card opt-card-visible" data-ws-color="blue" style={{ marginTop: 12 }}>
            {/* Smart Group Mappings */}
            <div className="sg-subhead">
              <span className="field-label-row">
                自定义分组映射规则
                <HelpTip
                  text="同一套规则同时用于两处：在「未分组」智能整理时新建同名工作区；在「工作区内」整理时合并为同名分组区块。"
                  example="例如：「需求研发」勾选 ONES/设计稿 标签，或直接填域名 figma.com, github.com"
                />
              </span>
              <span className="opt-section-hint">
                同时生效于「未分组智能整理」与「工作区内整理」，可勾选标签或直接补充域名关键词
              </span>
            </div>

            {settings.smartGroupRules.map((group) => (
              <div
                key={group.id}
                className={`sg-item ${!group.enabled ? 'is-disabled' : ''}`}
              >
                <div className="sg-item-top">
                  <input
                    className="rule-input sg-name-input"
                    placeholder="分组 / 工作区名称"
                    value={group.name}
                    onChange={(e) => updateSmartGroup(group.id, { name: e.target.value })}
                  />
                  <div className="sg-item-actions">
                    <button
                      type="button"
                      className={`apple-switch apple-switch-sm ${group.enabled ? 'on' : ''}`}
                      title={group.enabled ? '已启用' : '已停用'}
                      onClick={() => updateSmartGroup(group.id, { enabled: !group.enabled })}
                    />
                    <button
                      type="button"
                      className="btn-danger-icon"
                      title="删除分组规则"
                      onClick={() => deleteSmartGroup(group.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <div className="sg-tags-pool">
                  {settings.tagRules.length === 0 ? (
                    <span className="sg-empty-hint">请先在上方添加至少一条标签规则，或在下方直接填域名关键词</span>
                  ) : (
                    settings.tagRules.map((tr) => {
                      const selected = group.tagRuleIds.includes(tr.id);
                      return (
                        <button
                          key={tr.id}
                          type="button"
                          className={`sg-tag-chip ${selected ? 'is-selected' : ''}`}
                          onClick={() => toggleSmartGroupTag(group.id, tr.id)}
                        >
                          {selected && <Check size={11} />}
                          <span>{tr.name.trim() || '未命名标签'}</span>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="sg-domains-row">
                  <span className="sg-domains-label">域名关键词（可选，逗号分隔）：</span>
                  <DomainKeywordsInput
                    keywords={group.domainKeywords}
                    onCommit={(domainKeywords) => updateSmartGroup(group.id, { domainKeywords })}
                  />
                </div>
              </div>
            ))}

            <div className="opt-toolbar">
              <button className="btn-secondary" onClick={addSmartGroup}>
                <Plus size={14} />
                新增分组规则
              </button>
              <button
                className="btn-secondary"
                onClick={() =>
                  changeSettings({ ...settings, smartGroupRules: DEFAULT_SMART_GROUP_RULES })
                }
              >
                <RotateCcw size={13} />
                恢复默认分组
              </button>
            </div>
          </div>
        </section>

        {/* 4. Deduplication & Reminders */}
        <section className="opt-section" id="links-reminders">
          <div className="opt-section-title">
            重复链接与提醒
            <HelpTip text="控制重复打开相同网页时的自动跳转去重行为，以及工作区待办到期前的系统桌面提醒。" />
          </div>
          <div className="opt-card opt-card-visible">
            <div className="opt-row">
              <div>
                <div className="opt-row-title" id="dedup-label">重复链接自动定位</div>
                <div className="opt-row-desc" id="dedup-description">
                  默认关闭。开启后，在同一窗口、同一工作区打开重复链接时，关闭新标签并跳转到已有页面
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.dedupEnabled}
                aria-labelledby="dedup-label"
                aria-describedby="dedup-description"
                className={`apple-switch ${settings.dedupEnabled ? 'on' : ''}`}
                onClick={() => changeSettings({ ...settings, dedupEnabled: !settings.dedupEnabled })}
              />
            </div>

            <div className="opt-row">
              <div>
                <div className="opt-row-title field-label-row">
                  智能规范化 URL 匹配
                  <HelpTip
                    text="忽略 utm_*、spm 等追踪参数；并将不同视图下打开的同一 ONES 单号、同一 Figma 节点识别为同一个页面。"
                    example="如不同列表打开的 .../issue/ZT-18772 视为同一链接"
                  />
                </div>
                <div className="opt-row-desc">
                  忽略追踪参数并智能合并同单号 / 同设计稿链接
                </div>
              </div>
              <button
                className={`apple-switch ${settings.dedupNormalizeUrl ? 'on' : ''}`}
                onClick={() =>
                  changeSettings({ ...settings, dedupNormalizeUrl: !settings.dedupNormalizeUrl })
                }
              />
            </div>

            <div className="opt-row">
              <div>
                <div className="opt-row-title">待办到期前系统通知</div>
                <div className="opt-row-desc">在工作区待办截止时间前发送桌面提醒</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="number"
                  min={1}
                  max={120}
                  className="num-input"
                  title="提前提醒分钟数"
                  value={settings.todoReminderLeadMinutes}
                  onChange={(e) =>
                    changeSettings({
                      ...settings,
                      todoReminderLeadMinutes: Math.max(1, Number(e.target.value) || 15),
                    }, 'reminder-minutes')
                  }
                />
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>分钟前</span>
                <button
                  className={`apple-switch ${settings.todoReminderEnabled ? 'on' : ''}`}
                  onClick={() =>
                    changeSettings({ ...settings, todoReminderEnabled: !settings.todoReminderEnabled })
                  }
                />
              </div>
            </div>
          </div>
        </section>

        <SnapshotSettings />

        {/* 5. Backup */}
        <section className="opt-section" id="backup">
          <div className="opt-section-title">本地数据备份</div>
          <div className="opt-card">
            <div className="opt-row">
              <div>
                <div className="opt-row-title">导出 / 导入 JSON</div>
                <div className="opt-row-desc">
                  所有工作区、待办、归档与规则仅保存在本地浏览器，可随时导出备份
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-secondary" onClick={handleExport}>
                  <Download size={14} />
                  导出 JSON
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={14} />
                  导入 JSON
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  style={{ display: 'none' }}
                  onChange={handleImport}
                />
              </div>
            </div>
          </div>
        </section>

        <footer
          style={{
            marginTop: 8,
            paddingBottom: 12,
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <button
            type="button"
            onClick={openDemoPage}
            style={{
              fontSize: 12,
              color: 'var(--text-tertiary)',
              background: 'transparent',
              border: 'none',
              padding: '4px 6px',
              cursor: 'pointer',
              opacity: 0.72,
            }}
          >
            演示示例
          </button>
        </footer>
        </div>
      </div>
    </div>
  );
};
