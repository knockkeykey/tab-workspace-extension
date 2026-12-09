import React, { useEffect, useState } from 'react';
import { DomainTagForm } from '../shared/DomainTagForm';
import { fetchAppState, sendMessage, subscribeEvents } from '../shared/runtime';
import type { DomainTaggingState, RuntimeMessage } from '../shared/types';

export const DomainTagSettings: React.FC = () => {
  const [data, setData] = useState<DomainTaggingState | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    let cancelled = false;
    const update = (state: Awaited<ReturnType<typeof fetchAppState>>) => {
      if (!cancelled) setData(state.domainTagging ?? { enabled: true, hosts: {} });
    };
    const unsubscribe = subscribeEvents(event => { if (event.type === 'STATE_UPDATED') update(event.state); });
    fetchAppState().then(update).catch(() => { if (!cancelled) setStatus('未能加载域名标签，请刷新重试'); });
    return () => { cancelled = true; unsubscribe(); };
  }, []);
  const act = async (message: RuntimeMessage, success: string) => {
    setBusy(true); setStatus('');
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>(message);
      if (!result?.ok) throw new Error(result?.error || '未能保存，请重试');
      setStatus(success);
    } catch (error) { setStatus(error instanceof Error ? error.message : '未能保存，请重试'); }
    finally { setBusy(false); }
  };
  const saved = Object.entries(data?.hosts ?? {}).filter(([, record]) => record.tag).sort(([a], [b]) => a.localeCompare(b));
  const paused = Object.entries(data?.hosts ?? {}).filter(([, record]) => !record.tag &&
    (record.ignored || (record.snoozedUntil ?? 0) > Date.now())).sort(([a], [b]) => a.localeCompare(b));

  return <section className="opt-section" id="domain-tags" aria-labelledby="domain-tags-title">
    <h2 className="opt-section-title" id="domain-tags-title">常用网站标签提醒</h2>
    <div className="opt-card">
      <div className="opt-row">
        <div>
          <div className="opt-row-title" id="domain-reminders-label">发现常用网站时提醒我打标签</div>
          <div className="opt-row-desc" id="domain-reminders-description">默认开启。只在 TabSpace 内提醒，标签名称由你填写，无需 AI。</div>
        </div>
        <button type="button" role="switch" aria-checked={data?.enabled ?? true}
          aria-labelledby="domain-reminders-label" aria-describedby="domain-reminders-description"
          className={`apple-switch ${data?.enabled !== false ? 'on' : ''}`} disabled={!data || busy}
          onClick={() => act({ type: 'SET_DOMAIN_TAG_REMINDERS_ENABLED', enabled: !data?.enabled }, '提醒设置已保存')} />
      </div>
      <dl className="domain-tag-rules">
        <div><dt>何时提醒</dt><dd>从开启功能后开始统计。最近 7 天内，在至少 2 个不同日期主动打开同一域名，累计至少 3 次。</dd></div>
        <div><dt>哪些不计数</dt><dd>刷新、切换标签页、前进后退、浏览器恢复页面及页面自动跳转不计数；网页内的业务路由切换也不计数。</dd></div>
        <div><dt>标签适用范围</dt><dd>按完整主机名匹配，忽略路径、参数和 # 路由。比如 hub.ihapilive.com 的标签适用于它下面所有页面，其他子域名单独处理。</dd></div>
        <div><dt>你的三个选择</dt><dd>「添加标签」由你命名并保存；「暂不添加」暂停 7 天；「不再提醒此域名」持续停止提醒，可在下方恢复。</dd></div>
        <div><dt>保存与优先级</dt><dd>关闭页面或重启浏览器后仍保留。单页手动标签优先，其次是域名标签，再是自动规则。关闭提醒后停止新增访问统计，已保存标签继续生效。</dd></div>
        <div><dt>本地记录</dt><dd>只在本机保存域名、最近 7 天用于判断是否常用的访问时间和你的选择，不读取历史浏览记录，不发送给 AI。已命名或不再提醒的域名停止统计。</dd></div>
      </dl>
      <div className="domain-tag-management">
        <h3>已保存的域名标签</h3>
        {!data && <p className="domain-tag-hint">正在加载域名标签…</p>}
        {data && !saved.length && <p className="domain-tag-hint">还没有域名标签。常用网站达到提醒条件后，可在侧边栏为它命名。</p>}
        {saved.map(([host, record]) => <div className="domain-tag-setting-row" key={host}>
          <div className="domain-tag-setting-summary"><span className="domain-tag-host">{host}</span><span>{record.tag!.label}</span></div>
          {editing === host ? <DomainTagForm key={host} host={host} tag={record.tag}
            onDone={() => { setEditing(null); setStatus('域名标签已保存'); }} onCancel={() => setEditing(null)} /> :
            <div className="domain-tag-actions">
              <button disabled={busy} onClick={() => setEditing(host)}>修改标签</button>
              <button disabled={busy} onClick={() => act({ type: 'SET_DOMAIN_TAG', host, tag: null }, '域名标签已移除，7 天内不会再提醒')}>移除标签</button>
            </div>}
        </div>)}
        <h3>暂停或不再提醒的域名</h3>
        {data && !paused.length && <p className="domain-tag-hint">目前没有暂停或不再提醒的域名。</p>}
        {paused.map(([host, record]) => <div className="domain-tag-setting-row" key={host}>
          <div className="domain-tag-setting-summary"><span className="domain-tag-host">{host}</span>
            <span>{record.ignored ? '不再提醒' : `暂停至 ${new Date(record.snoozedUntil!).toLocaleDateString()}`}</span></div>
          <div className="domain-tag-actions"><button disabled={busy}
            onClick={() => act({ type: 'DOMAIN_TAG_REMINDER_ACTION', host, action: 'restore' }, '已恢复提醒，将从后续访问重新统计')}>恢复提醒</button></div>
        </div>)}
        <p className="domain-tag-hint">恢复提醒后从后续访问重新统计；移除标签后暂停提醒 7 天。</p>
        {status && <p className="domain-tag-status" role="status">{status}</p>}
      </div>
    </div>
  </section>;
};
