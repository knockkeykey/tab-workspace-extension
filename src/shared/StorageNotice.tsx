import React, { useEffect, useState } from 'react';
import { fetchAppState, sendMessage, subscribeEvents } from './runtime';
import type { AppState } from './types';

/** Remains visible across pages until the latest state has actually been saved. */
export const StorageNotice: React.FC = () => {
  const [state, setState] = useState<AppState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true, updated = false;
    const unsubscribe = subscribeEvents(event => {
      if (event.type === 'STATE_UPDATED') { updated = true; setState(event.state); }
    });
    fetchAppState().then(next => { if (active && !updated) setState(next); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);
  const perform = async (type: 'RETRY_SAVE' | 'RECOVER_UNGROUPED_TABS') => {
    setBusy(true); setError('');
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>({ type });
      if (!result.ok) setError(result.error || '操作未完成，请重试');
      setState(await fetchAppState());
    } catch (err) { setError(err instanceof Error ? err.message : '操作未完成，请重试'); }
    finally { setBusy(false); }
  };
  const count = state?.ungroupedRecoveryTabs?.length ?? 0;
  const failure = state?.persistenceError;
  if (!failure && !count && !error) return null;
  return <div className="storage-notice" style={{ margin: '8px 12px', padding: 12, border: '1px solid var(--border-color, #8886)', borderRadius: 10, fontSize: 12 }}>
    {failure && <div role="alert" style={{ marginBottom: count ? 8 : 0 }}>
      <span>{failure} </span>
      <button className="btn-secondary" disabled={busy} onClick={() => void perform('RETRY_SAVE')}>重试保存</button>
    </div>}
    {count > 0 && <div role="status">
      <span>已保存 {count} 个未分组标签，等待恢复。 </span>
      <button className="btn-secondary" disabled={busy} onClick={() => void perform('RECOVER_UNGROUPED_TABS')}>恢复标签</button>
    </div>}
    {error && error !== failure && <div role="alert">{error}</div>}
  </div>;
};
