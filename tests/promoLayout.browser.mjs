// Run with the dev server on port 5186: ego-browser nodejs < tests/promoLayout.browser.mjs
const spaceName = 'TabSpace 清晰度选项验收';
const entry = (await listTaskSpaces()).find((space) => space.name === spaceName);
const task = !entry ? await taskSpace(spaceName) : entry.ownership === 'user' ? await claimTaskSpace(entry.id) : await taskSpace(entry.id);
const page = (await task.pages())[0] ?? await task.adopt((await task.tabs())[0].page);
await page.goto('http://127.0.0.1:5186/demo.html');
const failures = [];
if (await page.evaluate(() => document.querySelectorAll('[aria-label="导出清晰度"] button').length !== 2)) throw new Error('Expected 1x and 2x export controls');
for (const size of ['440×280', '1280×800', '1400×560']) {
  await page.click(`loc=role:button[name="${size}"]`);
  for (const name of ['01 树形与标签', '02 分组与工作区', '03 快捷操作与归档', '04 效率小组件', '05 工作区待办与双主题', '06 快速拖入工作区']) {
    await page.click(`loc=role:button[name="${name}"]`);
    await page.evaluate(async () => { await document.fonts.ready; });
    // Anchor measurement runs after the scene's real components have committed.
    await page.waitForTimeout(300);
    const errors = await page.evaluate(() => {
      const errors = [];
      const canvas = document.querySelector('.promo-canvas');
      const bounds = canvas.getBoundingClientRect();
      const scale = bounds.width / canvas.offsetWidth;
      if (canvas.classList.contains('scene-widgets')) {
        const cards = [...canvas.querySelectorAll('.widget-card, .ws-card')];
        if (cards.length !== 3 || !cards[2]?.matches('#ws-card-ws_dev')) errors.push('Widgets must be followed by a workspace');
        const frame = canvas.querySelector('.promo-device-frame').getBoundingClientRect();
        for (const card of cards) {
          const rect = card.getBoundingClientRect();
          if (rect.top < frame.top || rect.bottom > frame.bottom - 1) errors.push('Clipped widget or workspace');
        }
        if (canvas.querySelectorAll('#ws-card-ws_dev .tab-row').length !== 2) errors.push('Workspace must show two tabs');
      }
      if (canvas.classList.contains('scene-workspace-actions')) {
        const actions = [...canvas.querySelectorAll('#tab-row-1001 .tab-hover-actions button')];
        const expected = ['新建同级标签页', '复制副本', '手动打标签', '关闭标签'];
        if (actions.map(button => button.getAttribute('aria-label')).join() !== expected.join()) errors.push('Missing inline tab actions');
        const row = canvas.querySelector('#tab-row-1001').getBoundingClientRect();
        for (const button of actions) {
          const style = getComputedStyle(button);
          const rect = button.getBoundingClientRect();
          if (style.visibility !== 'visible' || rect.width === 0 || rect.left < row.left || rect.right > row.right) errors.push(`Hidden or clipped action: ${button.getAttribute('aria-label')}`);
        }
      }
      if (canvas.classList.contains('size-1280x800')) {
        const subject = canvas.querySelector('.center-single-panel,.center-chrome-window,.center-dual-todos');
        const subjectRect = subject.getBoundingClientRect();
        const width = subjectRect.width / scale;
        if (subjectRect.left < bounds.left || subjectRect.right > bounds.right || subjectRect.top < bounds.top || subjectRect.bottom > bounds.bottom) errors.push('Clipped subject');
        for (const note of canvas.querySelectorAll('.doodle-note-title')) {
          const r = note.getBoundingClientRect();
          if (r.left < subjectRect.right && r.right > subjectRect.left && r.top < subjectRect.bottom && r.bottom > subjectRect.top) errors.push(`Title overlaps subject: ${note.textContent}`);
        }
        const expectedWidth = canvas.classList.contains('scene-todos-themes') ? 783.2
          : canvas.classList.contains('scene-browser-groups') ? 825.6
          : canvas.classList.contains('scene-quick-drop') ? 655.2 : 491.52;
        if (Math.abs(width - expectedWidth) > 2) errors.push(`Unexpected subject width: ${width.toFixed(1)}`);
      }
      for (const title of canvas.querySelectorAll('.doodle-note-title')) {
        const text = title.textContent;
        const fontSize = parseFloat(getComputedStyle(title).fontSize);
        if (title.offsetHeight > fontSize * 1.8) errors.push(`Wrapped title: ${text}`);
        if (title.scrollWidth > title.clientWidth + 1) errors.push(`Overflowing title: ${text}`);
        const rect = title.getBoundingClientRect();
        if (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom) errors.push(`Clipped title: ${text}`);
      }
      for (const arrow of canvas.querySelectorAll('[data-promo-arrow]')) {
        const target = canvas.querySelector(arrow.dataset.promoTarget);
        if (!target) { errors.push(`Missing target: ${arrow.dataset.promoArrow}`); continue; }
        const path = arrow.querySelector('path');
        const point = path.getPointAtLength(path.getTotalLength());
        const x = bounds.left + point.x * scale;
        const y = bounds.top + point.y * scale;
        const rect = target.getBoundingClientRect();
        const distance = Math.hypot(Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom)) / scale;
        if (distance > 20) errors.push(`Arrow off target: ${arrow.dataset.promoArrow} (${distance.toFixed(1)}px)`);
      }
      if (canvas.classList.contains('size-440x280')) {
        const headline = canvas.querySelector('.promo-compact-copy h1');
        if (!headline || headline.children.length !== 2) errors.push('Compact tile needs a readable headline');
        for (const el of canvas.querySelectorAll('.promo-compact-copy, .center-single-panel, .center-chrome-window, .center-dual-todos')) {
          const rect = el.getBoundingClientRect();
          if (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom) errors.push('Clipped compact tile content');
        }
        if (canvas.querySelector('.promo-doodle-layer')) errors.push('Compact tile must not shrink large-canvas annotations');
        if (canvas.classList.contains('scene-tree-tags')) {
          if (canvas.querySelectorAll('.ws-card').length !== 1 || !canvas.querySelector('#ws-card-ws_dev')) errors.push('Compact tree must show only the product workspace');
          if (canvas.querySelectorAll('.tab-row').length !== 8) errors.push('Compact tree must show eight tabs');
          if (canvas.querySelectorAll('.tree-list > .tree-branch').length !== 4) errors.push('Compact tree must show four top-level tabs');
          const frame = canvas.querySelector('.promo-device-frame').getBoundingClientRect();
          for (const tab of canvas.querySelectorAll('.tab-row')) {
            const rect = tab.getBoundingClientRect();
            if (rect.bottom > frame.bottom - 2 || rect.top < frame.top) errors.push(`Clipped compact tab: ${tab.textContent}`);
          }
        }
      }
      if (canvas.classList.contains('scene-todos-themes') && !canvas.classList.contains('size-440x280')) {
        for (const [id, text] of [['c5_due', '工作区专属待办'], ['c5_quick', '快捷倒计时']]) {
          if (canvas.querySelector(`[data-promo-note="${id}"] .doodle-note-title`)?.textContent !== text) errors.push(`Incorrect copy: ${id}`);
        }
        const quick = canvas.querySelector('[data-promo-arrow="c5_quick"]');
        if (!canvas.querySelector(quick?.dataset.promoTarget)?.matches('.todo-quick-times .time-chip')) errors.push('Quick countdown arrow must point to a preset button');
      }
      return errors;
    });
    console.log(size, name, errors.length ? errors : 'PASS');
    failures.push(...errors.map((error) => `${size} ${name}: ${error}`));
  }
}
if (failures.length) throw new Error(failures.join('\n'));
