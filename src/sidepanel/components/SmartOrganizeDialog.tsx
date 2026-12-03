import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export function SmartOrganizeDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => { dialog.current?.close(); previous?.focus(); };
  }, []);
  return (
    <dialog ref={dialog} className="smart-dialog" aria-labelledby="smart-dialog-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="smart-dialog-header">
        <h2 id="smart-dialog-title">如何分配工作区</h2>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="smart-dialog-body">
        <ol className="smart-help-list">
          <li>只整理当前窗口的未分组标签，已有工作区不受影响。</li>
          <li>优先按标签和已启用的智能分组规则分配，使用规则中的名称新建工作区；同一标签命中多条分组规则时，采用靠前的规则。</li>
          <li>未匹配规则的标签，若有至少两个来自同一域名，会按域名新建工作区；其余标签保留在未分组中。</li>
          <li>点击智能整理图标后，会直接创建工作区并移入对应标签。可在设置中调整标签规则与智能分组规则。</li>
        </ol>
      </div>
      <div className="smart-dialog-footer">
        <button className="smart-dialog-button" autoFocus onClick={onClose}>知道了</button>
      </div>
    </dialog>
  );
}
