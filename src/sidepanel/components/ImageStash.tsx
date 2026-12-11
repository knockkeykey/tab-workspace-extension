import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Copy, Download, ImagePlus, Images, Trash2, X } from 'lucide-react';
import { deleteImageBlobs, getStashedImage, stageImage } from '../../shared/imageStash';
import { sendMessage } from '../../shared/runtime';
import type { StashedImage } from '../../shared/types';

const EMPTY_IMAGES: StashedImage[] = [];
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试';

function useImageUrls(images: StashedImage[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const ids = images.map(image => image.id).join(',');
  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    const next: Record<string, string> = {};
    const failed: string[] = [];
    setUrls({});
    setMissing([]);
    void Promise.all(images.map(async image => {
      try {
        const blob = await getStashedImage(image.id);
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        created.push(url);
        next[image.id] = url;
      } catch { failed.push(image.id); }
    })).then(() => { if (!cancelled) { setUrls(next); setMissing(failed); } });
    return () => { cancelled = true; created.forEach(url => URL.revokeObjectURL(url)); };
  }, [ids]);
  return { urls, missing };
}

async function validateImageFile(file: File) {
  if (!file.type.startsWith('image/')) throw new Error(`“${file.name}”不是图片文件`);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
  } catch { throw new Error(`无法读取“${file.name}”，请使用浏览器支持的图片格式`); }
  finally { URL.revokeObjectURL(url); }
}

async function clipboardPng(image: StashedImage): Promise<Blob> {
  const blob = await getStashedImage(image.id);
  if (blob.type === 'image/png') return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法复制图片，请下载原图');
    context.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      result => result ? resolve(result) : reject(new Error('无法复制图片，请下载原图')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

function ImagePreview({ image, url, onClose }: { image: StashedImage; url: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  return createPortal(
    <dialog ref={dialog} className="image-stash-preview" aria-label={`预览 ${image.name}`}
      onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="image-stash-preview-bar">
        <span>{image.name}</span>
        <button type="button" className="icon-btn" aria-label="关闭图片预览" onClick={onClose}><X size={18} /></button>
      </div>
      <img src={url} alt={image.name} />
    </dialog>, document.body,
  );
}

export const ImageStash: React.FC<{ workspaceId: string; images?: StashedImage[] }> = ({ workspaceId, images = EMPTY_IMAGES }) => {
  const [collapsed, setCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const uploads = useRef<Promise<void>>(Promise.resolve());
  const { urls, missing } = useImageUrls(images);
  const preview = images.find(image => image.id === previewId);

  const addFiles = (files: File[]) => {
    if (!files.length) return;
    setCollapsed(false);
    setPending(value => value + 1);
    uploads.current = uploads.current.then(async () => {
      setError('');
      setNotice('');
      const staged: StashedImage[] = [];
      let registrationStarted = false;
      try {
        for (const file of files) await validateImageFile(file);
        for (const file of files) staged.push(await stageImage(file, file.name || `粘贴图片-${Date.now()}.png`));
        registrationStarted = true;
        const result = await sendMessage<{ ok: boolean; error?: string }>({ type: 'ADD_STASH_IMAGES', workspaceId, images: staged });
        if (!result?.ok) {
          await deleteImageBlobs(staged.map(image => image.id));
          throw new Error(result?.error || '图片未保存，请重试');
        }
        setNotice(`已保存 ${staged.length} 张图片`);
      } catch (cause) {
        if (!registrationStarted) await deleteImageBlobs(staged.map(image => image.id)).catch(() => {});
        // A transport failure can occur after registration. Keep staged bytes for
        // reconciliation rather than deleting a potentially acknowledged image.
        setError(`保存失败：${errorText(cause)}`);
      } finally { setPending(value => value - 1); }
    }).catch(cause => { setError(`保存失败：${errorText(cause)}`); });
  };

  const copyImage = async (image: StashedImage) => {
    setError('');
    setNotice('');
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('当前环境不支持复制图片，请下载原图');
      // Start the clipboard operation in the click gesture; PNG conversion is deferred.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': clipboardPng(image) })]);
      setNotice(image.type === 'image/gif' ? '已复制当前画面；下载可保留原图动画' : '图片已复制');
    } catch (cause) { setError(`复制失败：${errorText(cause)}`); }
  };

  const downloadImage = async (image: StashedImage) => {
    setError('');
    try {
      const blob = await getStashedImage(image.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = image.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (cause) { setError(`下载失败：${errorText(cause)}`); }
  };

  const removeImage = async (imageId: string) => {
    setError('');
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>({ type: 'DELETE_STASH_IMAGE', workspaceId, imageId });
      if (!result?.ok) throw new Error(result?.error || '删除失败，请重试');
      setNotice('图片已删除，可通过撤回恢复');
      if (previewId === imageId) setPreviewId(null);
    } catch (cause) { setError(errorText(cause)); }
  };

  return (
    <div ref={region} className={`image-stash ${dragging ? 'is-dragging' : ''}`} tabIndex={0}
      role="region" aria-label="图片暂存区"
      onPointerDown={event => {
        if (!(event.target as HTMLElement).closest('button, input')) region.current?.focus({ preventScroll: true });
      }}
      onPaste={event => {
        const files = Array.from(event.clipboardData.files);
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        addFiles(files);
      }}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }}
      onDragLeave={event => {
        if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        addFiles(Array.from(event.dataTransfer.files));
      }}>
      <div className="image-stash-header">
        <button type="button" className="image-stash-toggle" aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <Images size={14} /><span>图片暂存</span>
          {images.length > 0 && <span className="image-stash-count">{images.length}</span>}
        </button>
        <button type="button" className="icon-btn icon-btn-sm" title="选择图片" aria-label="选择图片" onClick={() => input.current?.click()}><ImagePlus size={15} /></button>
        <input ref={input} className="image-stash-file" type="file" accept="image/*" multiple aria-label="添加图片文件"
          onChange={event => { addFiles(Array.from(event.target.files ?? [])); event.target.value = ''; region.current?.focus(); }} />
      </div>
      {!collapsed && <>
        <div className={`image-stash-dropzone ${images.length ? 'has-images' : ''}`}>
          {!images.length && <ImagePlus size={23} strokeWidth={1.5} />}
          <span>{dragging ? '松开即可保存图片' : images.length ? '点击此处 ⌘V，或继续拖入图片' : '点击此处 ⌘V，或拖入图片'}</span>
          {!images.length && <small>原图保存在本机 · 手动删除前一直保留</small>}
        </div>
        {images.length > 0 && <div className="image-stash-grid">
          {images.map(image => <div className="image-stash-card" key={image.id}>
            <button type="button" className="image-stash-thumbnail" disabled={!urls[image.id]} aria-label={`预览 ${image.name}`} onClick={() => setPreviewId(image.id)}>
              {urls[image.id] ? <img src={urls[image.id]} alt={image.name} loading="lazy" draggable={false} /> : <span>{missing.includes(image.id) ? '原图不可用' : '加载中…'}</span>}
            </button>
            <div className="image-stash-card-footer">
              <span className="image-stash-name" title={image.name}>{image.name}</span>
              <div className="image-stash-actions">
                <button type="button" className="icon-btn icon-btn-sm" aria-label={`复制 ${image.name}`} title="复制图片" onClick={() => void copyImage(image)}><Copy size={12} /></button>
                <button type="button" className="icon-btn icon-btn-sm" aria-label={`下载 ${image.name}`} title="下载原图" onClick={() => void downloadImage(image)}><Download size={12} /></button>
                <button type="button" className="icon-btn icon-btn-sm" aria-label={`删除 ${image.name}`} title="删除图片" onClick={() => void removeImage(image.id)}><Trash2 size={12} /></button>
              </div>
            </div>
          </div>)}
        </div>}
      </>}
      <div className="image-stash-feedback" aria-live="polite">
        {pending > 0 ? <span>正在保存图片…</span> : error ? <span className="image-stash-error" role="alert">{error}</span> : notice && <span><Check size={11} />{notice}</span>}
      </div>
      {preview && urls[preview.id] && <ImagePreview image={preview} url={urls[preview.id]} onClose={() => setPreviewId(null)} />}
    </div>
  );
};
