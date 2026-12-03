import { domToCanvas } from 'modern-screenshot';

/** Supersample internally; store uploads always keep the selected pixel dimensions. */
export async function capturePromoPng(node: HTMLElement, width: number, height: number): Promise<string> {
  const rendered = await domToCanvas(node, {
    width,
    height,
    scale: 3,
    style: { transform: 'none', transformOrigin: 'top left' },
  });
  const output = document.createElement('canvas');
  output.width = width;
  output.height = height;
  const context = output.getContext('2d');
  if (!context) throw new Error('浏览器无法创建 PNG 画布');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(rendered, 0, 0, width, height);
  return output.toDataURL('image/png');
}
