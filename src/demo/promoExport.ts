import { domToCanvas } from 'modern-screenshot';

/** Supersample internally, then resize to the selected export resolution. */
export async function capturePromoPng(node: HTMLElement, width: number, height: number, scale: 1 | 2 = 1): Promise<string> {
  const rendered = await domToCanvas(node, {
    width,
    height,
    scale: 3,
    style: { transform: 'none', transformOrigin: 'top left' },
  });
  const output = document.createElement('canvas');
  output.width = width * scale;
  output.height = height * scale;
  const context = output.getContext('2d');
  if (!context) throw new Error('浏览器无法创建 PNG 画布');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(rendered, 0, 0, output.width, output.height);
  return output.toDataURL('image/png');
}
