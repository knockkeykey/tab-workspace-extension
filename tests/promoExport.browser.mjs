// Run after promoLayout.browser.mjs, with the dev server on port 5186.
const entry = (await listTaskSpaces()).find((space) => space.name === 'TabSpace 清晰度选项验收');
const task = await taskSpace(entry.id);
const page = (await task.pages())[0];
const fs = await import('node:fs/promises');
const root = '/Users/keyknock/Downloads/SpreadFun/辅助/tab-workspace-extension/outputs';
await page.reload();
for (const scale of [1, 2]) {
  await page.click(`loc=role:button[name="${scale}x"]`);
  for (const size of ['440×280', '1280×800', '1400×560']) {
    await page.click(`loc=role:button[name="${size}"]`);
    await page.evaluate(() => {
      window.__promoDownloads = [];
      HTMLAnchorElement.prototype.click = function () {
        if (!this.download || !this.href.startsWith('data:image/png')) return;
        const canvas = document.querySelector('.promo-canvas');
        const bounds = canvas.getBoundingClientRect();
        const scale = bounds.width / canvas.offsetWidth;
        for (const arrow of canvas.querySelectorAll('[data-promo-arrow]')) {
          const target = canvas.querySelector(arrow.dataset.promoTarget);
          if (!target) throw new Error(`Missing export target: ${arrow.dataset.promoArrow}`);
          const path = arrow.querySelector('path');
          const point = path.getPointAtLength(path.getTotalLength());
          const x = bounds.left + point.x * scale;
          const y = bounds.top + point.y * scale;
          const rect = target.getBoundingClientRect();
          const distance = Math.hypot(Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom)) / scale;
          if (distance > 20) throw new Error(`Export arrow off target: ${arrow.dataset.promoArrow} (${distance.toFixed(1)}px)`);
        }
        window.__promoDownloads.push({ name: this.download, data: this.href });
      };
    });
    await page.click('loc=role:button[name="一键导出 6 张"]');
    await page.waitForFunction(() => !document.querySelector('.promo-export-all-btn').disabled, undefined, { timeout: 120000 });
    const files = await page.evaluate(() => window.__promoDownloads);
    if (files.length !== 6) throw new Error(`Expected 6 PNGs at ${size}, got ${files.length}`);
    const [width, height] = size.split('×').map(Number);
    const directory = `${root}/promo-${width}x${height}${scale === 2 ? '@2x' : ''}`;
    await fs.mkdir(directory, { recursive: true });
    for (const file of files) {
      const bytes = Buffer.from(file.data.split(',')[1], 'base64');
      if (bytes.readUInt32BE(16) !== width * scale || bytes.readUInt32BE(20) !== height * scale || file.name.includes('@2x') !== (scale === 2)) throw new Error(`Incorrect PNG size: ${file.name}`);
      await fs.writeFile(`${directory}/${file.name}`, bytes);
      console.log('PASS', file.name, `${width * scale}×${height * scale}`);
    }
  }
}
await page.reload();
