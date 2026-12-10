import React, { useEffect, useRef, useState } from 'react';
import { Camera, History, RotateCcw, X } from 'lucide-react';
import { sendMessage } from '../shared/runtime';
import { snapshotTabs, type Snapshot, type SnapshotList } from '../shared/snapshots';
import { buildWorkspaceRootRows, type TreeTabItem } from '../shared/tree';

const time = (value: number) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
interface Result { ok: boolean; error?: string; workspaceIds?: string[] }

export const SnapshotSettings: React.FC = () => {
  const [list, setList] = useState<SnapshotList | null>(null);
  const [preview, setPreview] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [ungrouped, setUngrouped] = useState(false);
  const [extras, setExtras] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [restoredIds, setRestoredIds] = useState<string[] | null>(null);
  const [done, setDone] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  const refresh = async () => {
    const result = await sendMessage<SnapshotList & Result>({ type: 'LIST_SNAPSHOTS' });
    if (!result.ok) throw new Error(result.error || '无法读取快照');
    setList(result);
  };
  useEffect(() => { refresh().catch(err => setError(errorText(err))); }, []);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
    return () => dialog.current?.close();
  }, [preview]);
  useEffect(() => {
    if (list && window.location.hash === '#snapshots') document.getElementById('snapshots')?.scrollIntoView();
  }, [Boolean(list)]);

  const perform = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  };
  const create = () => perform(async () => {
    const result = await sendMessage<Result>({ type: 'CREATE_SNAPSHOT' });
    if (!result.ok) throw new Error(result.error || '快照保存失败');
    await refresh(); setNotice('快照已保存');
  });
  const showPreview = (snapshotId: string) => perform(async () => {
    const result = await sendMessage<Result & { snapshot: Snapshot }>({ type: 'GET_SNAPSHOT', snapshotId });
    if (!result.ok) throw new Error(result.error || '快照读取失败');
    setSelected(new Set(result.snapshot.data.workspaces.map(ws => ws.id)));
    setUngrouped(snapshotTabs(result.snapshot.data, null).length > 0);
    setExtras(false); setRestoredIds(null); setDone(false); setPreview(result.snapshot);
  });
  const restore = () => perform(async () => {
    if (!preview) return;
    if (restoredIds) {
      for (const workspaceId of restoredIds) {
        const result = await sendMessage<Result>({ type: 'RECOVER_WORKSPACE_TABS', workspaceId });
        if (!result.ok) throw new Error(result.error || '部分链接仍未恢复，请稍后继续');
      }
    } else {
      const result = await sendMessage<Result>({ type: 'RESTORE_SNAPSHOT', snapshotId: preview.id,
        workspaceIds: [...selected], includeUngrouped: ungrouped, includeExtras: extras });
      if (result.workspaceIds) setRestoredIds(result.workspaceIds);
      if (!result.ok) throw new Error(result.error || '恢复失败');
    }
    setDone(true); setNotice('已创建恢复副本，可在侧栏查看'); await refresh();
  });
  const count = preview ? preview.data.workspaces.filter(ws => selected.has(ws.id))
    .reduce((n, ws) => n + snapshotTabs(preview.data, ws.id).length, ungrouped ? snapshotTabs(preview.data, null).length : 0) : 0;
  const renderBranch = (item: TreeTabItem, depth = 0): React.ReactNode => (
    <React.Fragment key={item.node.tabId}>
      <div className="snapshot-link" style={{ paddingLeft: 12 + depth * 16 }} title={item.node.url}>
        <span aria-hidden="true">{depth ? '↳' : '·'}</span><span>{item.node.title || item.node.url || '新标签页'}</span>
      </div>
      {item.children.map(child => renderBranch(child, depth + 1))}
    </React.Fragment>
  );

  return <section className="opt-section" id="snapshots">
    <div className="opt-section-title"><History size={14} /> 自动快照与恢复</div>
    <div className="opt-card">
      <div className="opt-row snapshot-controls">
        <div>
          <div className="opt-row-title">为工作区保留恢复点</div>
          <div className="opt-row-desc">内容变化时新增定时快照，并保留每日恢复点；启动同步、整理、清理和删除等重要操作前也会保存。</div>
        </div>
        <div className="snapshot-actions">
          <select aria-label="定时快照频率" className="rule-input" value={list?.intervalMinutes ?? 15}
            disabled={busy || !list} onChange={event => {
              const intervalMinutes = Number(event.target.value);
              void perform(async () => {
                const result = await sendMessage<Result>({ type: 'CONFIGURE_SNAPSHOTS', intervalMinutes });
                if (!result.ok) throw new Error(result.error || '定时设置失败');
                await refresh(); setNotice('定时快照设置已更新');
              });
            }}>
            <option value={5}>每 5 分钟</option><option value={15}>每 15 分钟</option>
            <option value={30}>每 30 分钟</option><option value={60}>每小时</option><option value={0}>关闭定时</option>
          </select>
          <button className="btn-secondary" disabled={busy || !list} onClick={() => void create()}><Camera size={14} />立即快照</button>
        </div>
      </div>
      <p className="snapshot-help">保留最近记录与每日恢复点，最多 50 份、14 天；空间不足时会提前清理旧快照。快照仅存于当前浏览器，包含链接树、分隔线、待办、归档和小组件。</p>
      {(error || list?.error) && !preview && <p className="snapshot-error" role="alert">{error || list?.error}</p>}
      {notice && !preview && <p className="snapshot-notice" role="status">{notice}</p>}
      <div className="snapshot-list" aria-label="已保存快照">
        {!list && !error ? <p className="snapshot-help">正在读取快照…</p> : list?.snapshots.length === 0 ?
          <p className="snapshot-help">还没有快照，点击「立即快照」保存第一份。</p> : list?.snapshots.map(item =>
            <div className="snapshot-row" key={item.id}>
              <div><time dateTime={new Date(item.createdAt).toISOString()}>{time(item.createdAt)}</time>
                <div className="opt-row-desc">{item.label} · {item.workspaceCount} 个工作区 · {item.tabCount} 个链接 · {item.todoCount} 个待办</div></div>
              <button className="btn-secondary" disabled={busy} onClick={() => void showPreview(item.id)}>预览与恢复</button>
            </div>)}
      </div>
    </div>
    {preview && <dialog ref={dialog} className="snapshot-dialog" aria-labelledby="snapshot-preview-title"
      onCancel={event => { if (busy) event.preventDefault(); else setPreview(null); }}>
      <header className="snapshot-dialog-head">
        <div><h2 id="snapshot-preview-title">恢复快照</h2><p className="opt-row-desc">{time(preview.createdAt)} · {preview.label}</p></div>
        <button className="btn-secondary" aria-label="关闭快照预览" disabled={busy} onClick={() => setPreview(null)}><X size={16} /></button>
      </header>
      <p className="snapshot-help">选择要恢复的内容，将新建带「恢复副本」标记的工作区。当前工作区会保留；恢复会重新打开网址，网页表单和登录状态不在快照中。</p>
      <div className="snapshot-preview-body">
        {preview.data.workspaces.map(ws => <div className="snapshot-preview-workspace" key={ws.id}>
          <label className="snapshot-choice"><input type="checkbox" checked={selected.has(ws.id)} disabled={busy || restoredIds !== null}
            onChange={event => setSelected(previous => { const next = new Set(previous); if (event.target.checked) next.add(ws.id); else next.delete(ws.id); return next; })} />
            <strong>{ws.name}</strong><span>{snapshotTabs(preview.data, ws.id).length} 个链接 · {ws.dividers.length} 条分隔线 · {ws.todos.length} 个待办</span></label>
          <details><summary>查看链接树与待办</summary>
            {buildWorkspaceRootRows(snapshotTabs(preview.data, ws.id), ws.dividers, ws.rootOrder).map(row => row.kind === 'divider'
              ? <div className="snapshot-divider" key={row.divider.id}>{row.divider.label || '分隔线'}</div> : renderBranch(row.item))}
            {ws.todos.map(todo => <div className="snapshot-link" key={todo.id}><span>{todo.completed ? '☑' : '☐'}</span><span>{todo.title}</span></div>)}
          </details>
        </div>)}
        {snapshotTabs(preview.data, null).length > 0 && <label className="snapshot-choice"><input type="checkbox" checked={ungrouped} disabled={busy || restoredIds !== null} onChange={e => setUngrouped(e.target.checked)} />
          未分组链接（{snapshotTabs(preview.data, null).length}）</label>}
        {(preview.data.widgets.length > 0 || preview.data.archives.length > 0) && <label className="snapshot-choice"><input type="checkbox" checked={extras} disabled={busy || restoredIds !== null} onChange={e => setExtras(e.target.checked)} />
          同时恢复 {preview.data.widgets.length} 个小组件和 {preview.data.archives.length} 个归档的副本</label>}
      </div>
      {error && <p className="snapshot-error" role="alert">{error}</p>}
      {notice && <p className="snapshot-notice" role="status">{notice}</p>}
      <footer className="snapshot-dialog-foot"><span>{count} 个链接 · 恢复前会保存当前数据快照</span>
        <button className="btn-secondary" disabled={busy || done || (!selected.size && !ungrouped && !extras)} onClick={() => void restore()}>
          <RotateCcw size={14} />{busy ? '处理中…' : done ? '已恢复为副本' : restoredIds ? '继续恢复剩余链接' : '恢复为副本'}
        </button></footer>
    </dialog>}
  </section>;
};
