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
      if (!cancelled) setData(state.domainTagging ?? { hosts: {} });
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

  return <section className="opt-section" id="domain-tags" aria-labelledby="domain-tags-title">
    <h2 className="opt-section-title" id="domain-tags-title">域名标签</h2>
    <div className="opt-card">
      <div className="domain-tag-management">
        <h3>已保存的域名标签</h3>
        {!data && <p className="domain-tag-hint">正在加载域名标签…</p>}
        {data && !saved.length && <p className="domain-tag-hint">还没有保存的域名标签。</p>}
        {saved.map(([host, record]) => <div className="domain-tag-setting-row" key={host}>
          <div className="domain-tag-setting-summary"><span className="domain-tag-host">{host}</span><span>{record.tag!.label}</span></div>
          {editing === host ? <DomainTagForm key={host} host={host} tag={record.tag}
            onDone={() => { setEditing(null); setStatus('域名标签已保存'); }} onCancel={() => setEditing(null)} /> :
            <div className="domain-tag-actions">
              <button disabled={busy} onClick={() => setEditing(host)}>修改标签</button>
              <button disabled={busy} onClick={() => act({ type: 'SET_DOMAIN_TAG', host, tag: null }, '域名标签已移除')}>移除标签</button>
            </div>}
        </div>)}
        <p className="domain-tag-hint">域名标签适用于相同主机名下的所有页面。单页手动标签优先；移除域名标签后恢复自动规则。</p>
        {status && <p className="domain-tag-status" role="status">{status}</p>}
      </div>
    </div>
  </section>;
};
