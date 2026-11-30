import React, { useEffect, useRef, useState } from 'react';
import { Download, Monitor, Moon, Plus, RotateCcw, Save, Sun, Trash2, Upload } from 'lucide-react';
import { fetchAppState, sendMessage } from '../shared/runtime';
import { DEFAULT_TAG_RULES } from '../shared/tagEngine';
import { applyTheme } from '../shared/theme';
import type { Settings, TagRule, TagTone, ThemeMode } from '../shared/types';
import './options.css';

const TONE_OPTIONS: Array<{ value: TagTone; label: string }> = [
  { value: 'deep', label: '深色（高醒目）' },
  { value: 'medium', label: '中色' },
  { value: 'soft', label: '浅色' },
  { value: 'subtle', label: '极浅描边' },
];

export const App: React.FC = () => {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchAppState()
      .then((s) => {
        setSettings(s.settings);
        applyTheme(s.settings.theme);
      })
      .catch(() => {});
  }, []);

  const flashStatus = (msg: string) => {
    setStatus(msg);
    window.setTimeout(() => setStatus(''), 2400);
  };

  const save = async (next: Settings) => {
    setSettings(next);
    applyTheme(next.theme);
    await sendMessage({ type: 'UPDATE_SETTINGS', settings: next });
    flashStatus('已保存设置');
  };

  const updateRule = (id: string, patch: Partial<TagRule>) => {
    if (!settings) return;
    setSettings({
      ...settings,
      tagRules: settings.tagRules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const addRule = () => {
    if (!settings) return;
    const newRule: TagRule = {
      id: `rule_${Date.now().toString(36)}`,
      name: '新标签',
      tone: 'medium',
      enabled: true,
      urlPattern: '',
      titlePattern: '',
      domSelector: '',
      domTextPattern: '',
      enableSmartGroup: true,
      smartGroupName: '',
    };
    setSettings({ ...settings, tagRules: [...settings.tagRules, newRule] });
  };

  const deleteRule = (id: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      tagRules: settings.tagRules.filter((r) => r.id !== id),
    });
  };

  const handleExport = async () => {
    const res = await sendMessage<{ ok: boolean; data: unknown }>({ type: 'EXPORT_STATE' });
    if (!res?.ok) return;
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tabspace-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    flashStatus('已导出备份文件');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const res = await sendMessage<{ ok: boolean }>({ type: 'IMPORT_STATE', payload });
      if (res?.ok) {
        const fresh = await fetchAppState();
        setSettings(fresh.settings);
        flashStatus('备份导入成功');
      } else {
        flashStatus('备份文件格式无效');
      }
    } catch {
      flashStatus('解析备份文件失败');
    }
    e.target.value = '';
  };

  if (!settings) return null;

  return (
    <div className="opt-shell">
      <div className="opt-container">
        <header className="opt-header">
          <div>
            <h1 className="opt-title">TabSpace 设置</h1>
            <p className="opt-subtitle">配置自动标签规则、智能分组、重复链接拦截与本地备份</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {status && <span className="opt-status">{status}</span>}
            <button className="btn-primary" onClick={() => save(settings)}>
              <Save size={14} />
              保存更改
            </button>
          </div>
        </header>

        {/* Appearance */}
        <section className="opt-section">
          <div className="opt-section-title">外观</div>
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
                    onClick={() => save({ ...settings, theme: id })}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* General & Smart Grouping */}
        <section className="opt-section">
          <div className="opt-section-title">智能分组与去重</div>
          <div className="opt-card">
            <div className="opt-row">
              <div>
                <div className="opt-row-title">外部散落链接自动智能分组</div>
                <div className="opt-row-desc">
                  仅针对外部打开的未分组链接生效（不拆走已有工作区内的子链接，也不自动插入已有工作区）
                </div>
              </div>
              <button
                className={`apple-switch ${settings.smartGroupEnabled ? 'on' : ''}`}
                onClick={() =>
                  save({ ...settings, smartGroupEnabled: !settings.smartGroupEnabled })
                }
              />
            </div>

            <div className="opt-row">
              <div>
                <div className="opt-row-title">自动成组阈值</div>
                <div className="opt-row-desc">
                  未分组中达到几个同类标签时自动创建新工作区（设为 1 即开即组）
                </div>
              </div>
              <input
                type="number"
                min={1}
                max={10}
                className="num-input"
                value={settings.smartGroupThreshold}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    smartGroupThreshold: Math.max(1, Number(e.target.value) || 1),
                  })
                }
              />
            </div>

            <div className="opt-row">
              <div>
                <div className="opt-row-title">重复链接自动定位</div>
                <div className="opt-row-desc">
                  打开已存在的链接时，自动关闭重复标签并跳转到原标签位置
                </div>
              </div>
              <button
                className={`apple-switch ${settings.dedupEnabled ? 'on' : ''}`}
                onClick={() => save({ ...settings, dedupEnabled: !settings.dedupEnabled })}
              />
            </div>

            <div className="opt-row">
              <div>
                <div className="opt-row-title">智能规范化 URL 匹配</div>
                <div className="opt-row-desc">
                  忽略 utm 等追踪参数，并将同一 ONES 单号或同一 Figma 节点识别为同一链接
                </div>
              </div>
              <button
                className={`apple-switch ${settings.dedupNormalizeUrl ? 'on' : ''}`}
                onClick={() =>
                  save({ ...settings, dedupNormalizeUrl: !settings.dedupNormalizeUrl })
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
                    setSettings({
                      ...settings,
                      todoReminderLeadMinutes: Math.max(1, Number(e.target.value) || 15),
                    })
                  }
                />
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>分钟前</span>
                <button
                  className={`apple-switch ${settings.todoReminderEnabled ? 'on' : ''}`}
                  onClick={() =>
                    save({ ...settings, todoReminderEnabled: !settings.todoReminderEnabled })
                  }
                />
              </div>
            </div>
          </div>
        </section>

        {/* Tagging Rules */}
        <section className="opt-section">
          <div className="opt-section-title">自动打标签与智能分组规则（按顺序优先匹配）</div>
          <div className="opt-card">
            {settings.tagRules.map((rule) => (
              <div className="rule-item" key={rule.id}>
                <div className="rule-grid">
                  <div className="field">
                    <label>标签名</label>
                    <input
                      value={rule.name}
                      onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>同色系深浅</label>
                    <select
                      value={rule.tone}
                      onChange={(e) => updateRule(rule.id, { tone: e.target.value as TagTone })}
                    >
                      {TONE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>URL / 域名正则</label>
                    <input
                      placeholder="例如 figma\.com/design"
                      value={rule.urlPattern}
                      onChange={(e) => updateRule(rule.id, { urlPattern: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>页面标题正则（可选）</label>
                    <input
                      placeholder="留空不限"
                      value={rule.titlePattern ?? ''}
                      onChange={(e) => updateRule(rule.id, { titlePattern: e.target.value })}
                    />
                  </div>
                </div>

                <div className="rule-grid-2">
                  <div className="field">
                    <label>DOM 选择器（可选，留空扫全文）</label>
                    <input
                      placeholder="例如 .issue-type-badge"
                      value={rule.domSelector ?? ''}
                      onChange={(e) => updateRule(rule.id, { domSelector: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>页面内容特征正则（同域名细分，可选）</label>
                    <input
                      placeholder="例如 (缺陷|Bug)"
                      value={rule.domTextPattern ?? ''}
                      onChange={(e) => updateRule(rule.id, { domTextPattern: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>智能分组名（勾选参与分组时生效）</label>
                    <input
                      placeholder="默认同标签名"
                      value={rule.smartGroupName ?? ''}
                      onChange={(e) => updateRule(rule.id, { smartGroupName: e.target.value })}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 14 }}>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={rule.enableSmartGroup}
                        onChange={(e) =>
                          updateRule(rule.id, { enableSmartGroup: e.target.checked })
                        }
                      />
                      智能分组
                    </label>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                      />
                      启用
                    </label>
                    <button
                      className="btn-danger-icon"
                      title="删除规则"
                      onClick={() => deleteRule(rule.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ))}

            <div className="opt-toolbar">
              <button className="btn-secondary" onClick={addRule}>
                <Plus size={14} />
                新增规则
              </button>
              <button
                className="btn-secondary"
                onClick={() => save({ ...settings, tagRules: DEFAULT_TAG_RULES })}
              >
                <RotateCcw size={13} />
                恢复默认规则
              </button>
            </div>
          </div>
        </section>

        {/* Backup */}
        <section className="opt-section">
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
      </div>
    </div>
  );
};
