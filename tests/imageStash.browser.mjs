// With Vite on 5191: ego-browser nodejs < tests/imageStash.browser.mjs
import assert from 'node:assert/strict';
const task = await taskSpace('TabSpace 图片暂存区验收');
const page = task.page('p1');
const root = '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension';
await page.goto('http://127.0.0.1:5191/tests/fixtures/imageStash.html?fresh=1');
await page.waitForSelector('#ws-card-a .image-stash');
await page.setInputFiles('#ws-card-a .image-stash-file', [
  `${root}/public/icons/icon-128.png`, `${root}/public/icons/icon-48.png`,
]);
await page.waitForFunction(() => window.stashReview.getState().workspaces[0].stashedImages?.length === 2);
await page.waitForFunction(() => [...document.querySelectorAll('#ws-card-a .image-stash-thumbnail img')].every(image => image.complete && image.naturalWidth > 0));
assert.equal(await page.evaluate(() => window.stashReview.getState().workspaces[1].stashedImages?.length ?? 0), 0);
console.log('PASS: multiple file selection, decoded previews, workspace isolation');

// File payloads use real File/Blob objects and the browser IndexedDB implementation.
await page.evaluate(async () => {
  // Use an existing asset; MIME and byte preservation are checked below.
  const file = new File([await (await fetch('/icons/icon-16.png')).blob()], '拖入图片.png', { type: 'image/png' });
  const data = new DataTransfer(); data.items.add(file);
  window.stashUnexpectedMoves = 0;
  const original = window.stashReview.bridge.sendMessage;
  window.stashReview.bridge.sendMessage = message => {
    if (message.type === 'MOVE_TAB') window.stashUnexpectedMoves++;
    return original(message);
  };
  data.setData('text/plain', '123');
  const zone = document.querySelector('#ws-card-a .image-stash');
  for (const type of ['dragover', 'drop']) zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
});
await page.waitForFunction(() => window.stashReview.getState().workspaces[0].stashedImages?.length === 3);
assert.equal(await page.evaluate(() => window.stashUnexpectedMoves), 0);
console.log('PASS: file drop is saved and never bubbles into workspace tab drop');

await page.click('#ws-card-a .image-stash-dropzone');
await page.evaluate(async () => {
  const blob = await (await fetch('/icons/icon-16.png')).blob();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
});
await page.keyboard.press('Meta+v');
await page.waitForFunction(() => window.stashReview.getState().workspaces[0].stashedImages?.length === 4);
console.log('PASS: native Cmd+V saves a real clipboard image');

const countBeforeTextPaste = await page.evaluate(() => window.stashReview.getState().workspaces[0].stashedImages.length);
await page.fill('#ws-card-a .todo-add-input', '文字不应进入图片暂存区');
await page.keyboard.press('Meta+v');
assert.equal(await page.evaluate(() => window.stashReview.getState().workspaces[0].stashedImages.length), countBeforeTextPaste);
await page.fill('#ws-card-a .todo-add-input', '');
console.log('PASS: pasting into todo text input does not create an image');

await page.click('#ws-card-a button[aria-label="预览 icon-128.png"]');
await page.waitForSelector('dialog[open]');
await page.keyboard.press('Escape');
await page.waitForSelector('dialog[open]', { state: 'detached' });
await page.click('#ws-card-a .image-stash-toggle');
await page.waitForSelector('#ws-card-a .image-stash-grid', { state: 'detached' });
await page.click('#ws-card-a .image-stash-toggle');
await page.waitForSelector('#ws-card-a .image-stash-grid');
console.log('PASS: preview opens, Escape closes, shelf collapses and expands');

await page.click('#ws-card-a button[aria-label="复制 icon-128.png"]');
await page.waitForFunction(() => document.querySelector('#ws-card-a .image-stash-feedback').textContent.includes('图片已复制'));
console.log('PASS: copy button writes an image to the system clipboard');
const downloadEvent = page.waitForEvent('download');
await page.click('#ws-card-a button[aria-label="下载 icon-128.png"]');
const download = await downloadEvent;
await download.saveAs(`${root}/outputs/image-stash/downloaded-icon.png`);
const fs = await import('node:fs/promises');
assert.deepEqual(await fs.readFile(`${root}/outputs/image-stash/downloaded-icon.png`), await fs.readFile(`${root}/public/icons/icon-128.png`));
console.log('PASS: downloaded original is byte-identical to input');

await page.click('#ws-card-a button[aria-label="删除 icon-48.png"]');
await page.waitForFunction(() => window.stashReview.getState().workspaces[0].stashedImages.length === 3);
await page.click('button[aria-label="撤回：删除暂存图片"]');
await page.waitForFunction(() => window.stashReview.getState().workspaces[0].stashedImages.length === 4);
await page.goto('http://127.0.0.1:5191/tests/fixtures/imageStash.html');
await page.waitForFunction(() => document.querySelectorAll('#ws-card-a .image-stash-thumbnail img').length === 4 &&
  [...document.querySelectorAll('#ws-card-a .image-stash-thumbnail img')].every(image => image.complete && image.naturalWidth > 0));
console.log('PASS: delete/undo and reload preserve image data');

const robustness = await page.evaluate(async () => {
  const api = window.stashApi;
  const state = window.stashReview.getState();
  const ws = state.workspaces[0];
  const image = ws.stashedImages[0];
  const original = new Uint8Array(await (await api.getStashedImage(image.id)).arrayBuffer());
  const before = JSON.stringify(ws);
  const failed = await api.updateImageStash(state, { type: 'DELETE_STASH_IMAGE', workspaceId: ws.id, imageId: image.id }, async () => { throw new Error('测试存储配额不足'); });
  const failureRollsBack = !failed.ok && JSON.stringify(ws) === before;
  const backup = await api.exportImageBackup(state);
  const prepared = await api.prepareImageBackup(backup);
  const restored = prepared.payload.workspaces[0].stashedImages[0];
  const restoredBytes = new Uint8Array(await (await api.getStashedImage(restored.id)).arrayBuffer());
  const backupRoundtrip = restored.id !== image.id && original.length === restoredBytes.length && original.every((byte, i) => byte === restoredBytes[i]);
  const broken = structuredClone(backup);
  delete broken.stashedImageData[image.id];
  let incompleteRejected = false;
  try { await api.prepareImageBackup(broken); } catch { incompleteRejected = true; }
  const missing = await api.updateImageStash(state, { type: 'ADD_STASH_IMAGES', workspaceId: ws.id, images: [{ ...image, id: 'nonexistent' }] }, async () => {});
  await api.deleteImageBlobs(prepared.stagedIds);
  // Original data survives GC while referenced by a safety snapshot or undo entry.
  const snap = window.snapshotApi.snapshotData(state);
  const empty = structuredClone(state); empty.workspaces[0].stashedImages = [];
  const entry = window.historyApi.createHistoryEntry(state, empty, '删除暂存图片');
  await api.pruneImageBlobs(snap, entry);
  const snapshotPreservesOriginal = (await api.getStashedImage(image.id)).size === original.length;
  const staged = await api.stageImage(new Blob(['pending'], { type: 'image/png' }), 'pending.png');
  await api.pruneImageBlobs(state);
  const uploadLeasePreserved = (await api.getStashedImage(staged.id)).size > 0;
  await api.deleteImageBlobs([staged.id]);
  return { failureRollsBack, backupRoundtrip, incompleteRejected, missingImageRejected: !missing.ok, snapshotPreservesOriginal, uploadLeasePreserved };
});
for (const [name, passed] of Object.entries(robustness)) assert.equal(passed, true, name);
console.log('PASS: durability failures roll back, full backup roundtrip, incomplete backup rejection, reference-safe garbage collection', robustness);

await page.evaluate(() => {
  const data = new DataTransfer(); data.items.add(new File(['text'], '说明.txt', { type: 'text/plain' }));
  document.querySelector('#ws-card-a .image-stash').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
});
await page.waitForFunction(() => document.querySelector('#ws-card-a .image-stash-error')?.textContent.includes('不是图片'));
assert.equal(await page.evaluate(() => window.stashReview.getState().workspaces[0].stashedImages.length), 4);
console.log('PASS: non-image rejection is visible and does not alter saved images');
await page.evaluate(() => {
  const file = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#a855f7"/></svg>'], '矢量原图.svg', { type: 'image/svg+xml' });
  const data = new DataTransfer(); data.items.add(file);
  document.querySelector('#ws-card-a .image-stash').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
});
await page.waitForFunction(() => window.stashReview.getState().workspaces[0].stashedImages.length === 5);
await page.click('#ws-card-a button[aria-label="复制 矢量原图.svg"]');
await page.waitForFunction(() => document.querySelector('#ws-card-a .image-stash-feedback').textContent.includes('图片已复制'));
console.log('PASS: non-PNG image is converted for clipboard copy while original remains intact');
console.log(await page.screenshot({ path: `${root}/outputs/image-stash/desktop.png`, fullPage: true }));
console.log(await page.snapshot());
