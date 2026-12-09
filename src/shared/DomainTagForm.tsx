import React, { useState } from 'react';
import { sendMessage } from './runtime';
import type { TagBadge } from './types';
import './domainTagging.css';

export const DomainTagForm: React.FC<{
  host: string;
  tag?: TagBadge;
  onDone: () => void;
  onCancel: () => void;
}> = ({ host, tag, onDone, onCancel }) => {
  const [label, setLabel] = useState(tag?.label ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="domain-tag-form" onSubmit={async event => {
    event.preventDefault();
    if (busy || !label.trim()) return;
    setBusy(true); setError('');
    try {
      const response = await sendMessage<{ ok: boolean; error?: string }>({
        type: 'SET_DOMAIN_TAG', host, tag: { label: label.trim(), tone: tag?.tone ?? 'medium' },
      });
      if (!response?.ok) throw new Error(response?.error || '标签保存失败，请重试');
      onDone();
    } catch (error) { setError(error instanceof Error ? error.message : '标签保存失败，请重试'); }
    finally { setBusy(false); }
  }}>
    <label>
      <span>标签名称</span>
      <input autoFocus required maxLength={80} value={label} disabled={busy}
        placeholder="例如：Hapi生产客户端" onChange={event => setLabel(event.target.value)} />
    </label>
    <p className="domain-tag-hint">保存后，{host} 下的页面都自动沿用。</p>
    {error && <p className="domain-tag-error" role="alert">{error}</p>}
    <div className="domain-tag-actions">
      <button type="submit" disabled={busy || !label.trim()}>{busy ? '正在保存…' : '保存标签'}</button>
      <button type="button" disabled={busy} onClick={onCancel}>取消</button>
    </div>
  </form>;
};
