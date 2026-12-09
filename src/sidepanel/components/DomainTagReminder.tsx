import React, { useEffect, useState } from 'react';
import { DomainTagForm } from '../../shared/DomainTagForm';
import { getDomainReminder } from '../../shared/domainTagging';
import { sendMessage } from '../../shared/runtime';
import type { AppState } from '../../shared/types';

const Reminder: React.FC<{ host: string; onSaved: () => void }> = ({ host, onSaved }) => {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const respond = async (action: 'snooze' | 'ignore') => {
    setBusy(true); setError('');
    try {
      const result = await sendMessage<{ ok: boolean }>({ type: 'DOMAIN_TAG_REMINDER_ACTION', host, action });
      if (!result?.ok) throw new Error();
    } catch { setError('未能更新提醒，请重试'); }
    finally { setBusy(false); }
  };
  return <section className="domain-tag-reminder" aria-label="常用网站标签提醒">
    <h2>给常用网站起个标签？</h2>
    <p className="domain-tag-host">{host}</p>
    {editing ? <DomainTagForm host={host} onDone={onSaved} onCancel={() => setEditing(false)} /> : <>
      <p className="domain-tag-hint">最近 7 天内，你已在至少 2 天主动打开它，累计至少 3 次。标签名称由你填写。</p>
      <div className="domain-tag-actions">
        <button disabled={busy} onClick={() => setEditing(true)}>添加标签</button>
        <button disabled={busy} onClick={() => respond('snooze')}>暂不添加</button>
        <button disabled={busy} onClick={() => respond('ignore')}>不再提醒此域名</button>
      </div>
      {error && <p className="domain-tag-error" role="alert">{error}</p>}
    </>}
  </section>;
};

export const DomainTagReminder: React.FC<{ state: AppState; windowId: number | null; onSaved: () => void }> = props => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const host = getDomainReminder(props.state, props.windowId, Math.max(now, Date.now()));
  return host ? <Reminder key={host} host={host} onSaved={props.onSaved} /> : null;
};
