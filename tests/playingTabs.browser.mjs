// With Vite on 5186: ego-browser nodejs < tests/playingTabs.browser.mjs
import assert from 'node:assert/strict';
const task = await taskSpace('TabSpace 一键静音验收');
console.log({ taskSpaceId: task.spaceId });
const page = task.page('p1');
await page.goto('http://127.0.0.1:5186/tests/fixtures/playingTabs.html');
await page.waitForSelector('button[title="定位当前标签所在工作区"]');
console.log(await page.snapshot());
const checks = [];
assert.equal(await page.evaluate(() => document.querySelector('.sp-playing-button')), null);
// Sample real rendered frames: both directions must interpolate, including
// when the disabled toolbar rule applies during exit.
const motionFrames = await page.evaluate(async () => {
  const sample = async ids => {
    window.playingReview.setPlaying(ids);
    const frames = [];
    for (let i = 0; i < 24; i++) {
      await new Promise(requestAnimationFrame);
      const button = document.querySelector('.sp-playing-button');
      if (!button) { frames.push(null); continue; }
      frames.push({
        opacity: Number(getComputedStyle(button).opacity),
        presence: button.dataset.presence,
        disabled: button.disabled,
        hidden: button.getAttribute('aria-hidden'),
        label: button.getAttribute('aria-label'),
      });
    }
    return frames;
  };
  return { enter: await sample([10]), exit: await sample([]) };
});
assert(motionFrames.enter.some(frame => frame && frame.opacity > 0 && frame.opacity < 1), 'entrance fades between frames');
assert(motionFrames.exit.some(frame => frame?.presence === 'exiting' && frame.opacity < 0.05), 'exit fades all the way out');
assert(motionFrames.exit.filter(Boolean).every(frame => frame.disabled && frame.hidden === 'true'
  && frame.label === '静音 1 个正在出声的标签页'), 'exit is inert and preserves the previous icon state');
assert.equal(motionFrames.exit.at(-1), null);
checks.push('140ms entrance/exit interpolate opacity; exit reaches zero and remains inert');

await page.evaluate(async () => {
  window.playingReview.setPlaying([10]);
  await new Promise(resolve => setTimeout(resolve, 60));
  window.playingReview.setPlaying([]);
  await new Promise(resolve => setTimeout(resolve, 60));
  window.playingReview.setPlaying([10]);
});
await page.waitForFunction(() => document.querySelector('.sp-playing-button')?.dataset.presence === 'open');
assert.equal(await page.evaluate(() => document.querySelectorAll('.sp-playing-button').length), 1);
await page.evaluate(() => window.playingReview.setPlaying([]));
await page.waitForFunction(() => !document.querySelector('.sp-playing-button'));
await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await page.evaluate(() => window.playingReview.setPlaying([10]));
await page.waitForSelector('.sp-playing-button');
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.sp-playing-button')).transform), 'none');
assert(await page.evaluate(() => [...document.querySelectorAll('[data-toolbar-key]')]
  .every(button => getComputedStyle(button).transform === 'none')), 'reduced motion disables neighbouring movement');
await page.evaluate(() => window.playingReview.setPlaying([]));
await page.waitForFunction(() => !document.querySelector('.sp-playing-button'));
await page.cdp('Emulation.setEmulatedMedia', { features: [] });
checks.push('rapid reversal keeps one working button; reduced motion removes scaling');

for (const width of [220, 320, 420]) {
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: 1, mobile: false });
  await page.evaluate(width => { document.getElementById('root').style.width = `${width}px`; }, width);
  const layout = await page.evaluate(async () => {
    const frame = () => new Promise(requestAnimationFrame);
    const positions = () => Object.fromEntries([...document.querySelectorAll('[data-toolbar-key]')].map(button => {
      const rect = button.getBoundingClientRect();
      return [button.dataset.toolbarKey, { x: rect.x, y: rect.y }];
    }));
    await frame(); await frame();
    const idle = positions();
    const sample = async ids => {
      window.playingReview.setPlaying(ids);
      const frames = [];
      for (let i = 0; i < 30; i++) { await frame(); frames.push(positions()); }
      return frames;
    };
    return { idle, enter: await sample([10]), exit: await sample([]) };
  });
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const playing = layout.enter.at(-1);
  const moved = Object.keys(layout.idle).filter(key => distance(layout.idle[key], playing[key]) > 1);
  assert(moved.length > 0, `toolbar has displaced neighbours at ${width}px`);
  for (const key of moved) {
    const travel = distance(layout.idle[key], playing[key]);
    assert(layout.enter.some(frame => distance(frame[key], layout.idle[key]) > 0.5
      && distance(frame[key], playing[key]) > 0.5), `${key} moves between positions on insertion at ${width}px`);
    assert(layout.exit.some(frame => distance(frame[key], layout.idle[key]) > 0.5
      && distance(frame[key], playing[key]) > 0.5), `${key} moves between positions on removal at ${width}px`);
    for (const frames of [layout.enter, layout.exit]) {
      const steps = frames.slice(1).map((frame, i) => distance(frame[key], frames[i][key]));
      assert(Math.max(...steps) < travel * 0.8, `${key} does not jump to its final position at ${width}px`);
    }
    assert(distance(layout.exit.at(-1)[key], layout.idle[key]) < 0.5, `${key} returns to its initial position`);
  }
}
checks.push('220/320/420px: every displaced toolbar neighbour glides on insertion/removal and returns to its original position');

const interrupted = await page.evaluate(async () => {
  const frame = () => new Promise(requestAnimationFrame);
  const positions = () => [...document.querySelectorAll('[data-toolbar-key]')].map(button => ({
    key: button.dataset.toolbarKey, x: button.getBoundingClientRect().x,
  }));
  window.playingReview.setPlaying([10]);
  for (let i = 0; i < 24; i++) await frame();
  window.playingReview.setPlaying([]);
  while (document.querySelector('.sp-playing-button')) await frame();
  await frame(); await frame();
  const before = positions();
  window.playingReview.setPlaying([10]);
  await frame();
  const after = positions();
  for (let i = 0; i < 24; i++) await frame();
  window.playingReview.setPlaying([]);
  return { before, after };
});
assert(interrupted.before.every((position, i) => Math.abs(position.x - interrupted.after[i].x) < 4),
  'reinsertion during closing movement continues from the current visual position');
await page.waitForFunction(() => !document.querySelector('.sp-playing-button'));
checks.push('interrupted neighbour movement resumes without jumping');

await page.evaluate(() => window.playingReview.setPlaying([10]));
await page.waitForSelector('.sp-playing-button');
assert.equal(await page.evaluate(() => document.querySelector('.sp-playing-count')), null);
assert(await page.evaluate(() => document.querySelector('.sp-playing-button').nextElementSibling.title === '定位当前标签所在工作区'));
await page.click('.sp-playing-button');
await page.waitForFunction(() => document.querySelector('.sp-playing-button')?.getAttribute('aria-pressed') === 'true');
assert(await page.evaluate(() => {
  const tabs = window.playingReview.controller.getState().tabs;
  return tabs[10].muted && tabs[10].mutedByExtension && tabs[20].active
    && !window.playingReview.messages.some(m => m.type === 'ACTIVATE_TAB');
}));
checks.push('zero hidden; single other-window tab muted without navigation or menu');

// Muted tabs can stop producing audio, but the restore button must remain.
await page.evaluate(() => window.playingReview.setPlaying([]));
await page.waitForSelector('button[title="恢复 1 个标签页的声音"]');
await page.evaluate(() => window.playingReview.reopenPanel());
await page.waitForSelector('button[title="恢复 1 个标签页的声音"]');
await page.focus('.sp-playing-button');
await page.keyboard.press('Enter');
await page.waitForFunction(() => !document.querySelector('.sp-playing-button'));
assert.equal(await page.evaluate(() => window.playingReview.controller.getState().tabs[10].muted), false);
checks.push('restore survives silence and reopening; keyboard Enter restores; idle button hides');

await page.evaluate(() => window.playingReview.setPlaying([10, 20, 30]));
await page.waitForFunction(() => document.querySelector('.sp-playing-count')?.textContent.trim() === '2');
await page.click('.sp-playing-button');
await page.waitForSelector('button[title="恢复 2 个标签页的声音"]');
assert(await page.evaluate(() => {
  const tabs = window.playingReview.controller.getState().tabs;
  return tabs[10].muted && tabs[20].muted && tabs[30].muted && !tabs[30].mutedByExtension
    && !document.querySelector('.sp-playing-menu');
}));
await page.click('.sp-playing-button');
await page.waitForSelector('button[title="静音 2 个正在出声的标签页"]');
assert(await page.evaluate(() => {
  const tabs = window.playingReview.controller.getState().tabs;
  return !tabs[10].muted && !tabs[20].muted && tabs[30].muted;
}));
checks.push('multiple tabs across windows mute/restore together; previously muted tab preserved');

await page.evaluate(() => { window.playingReview.failMute = true; });
await page.click('.sp-playing-button');
await page.waitForFunction(() => document.querySelector('.sp-toast')?.textContent.includes('静音失败'));
assert.equal(await page.evaluate(() => document.querySelector('.sp-playing-button').disabled), false);
await page.evaluate(() => { window.playingReview.failMute = false; });
await page.click('.sp-playing-button');
await page.waitForSelector('button[title="恢复 2 个标签页的声音"]');
checks.push('failed mute reports feedback; retry succeeds');

for (const width of [220, 320, 420]) {
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: 1, mobile: false });
  await page.evaluate(width => { document.getElementById('root').style.width = `${width}px`; }, width);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    assert(await page.evaluate(() => {
      const r = document.querySelector('.sp-playing-button').getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
    }), `Fits ${width}px / ${theme}`);
  }
}
checks.push('220/320/420px, light/dark: toolbar fits without horizontal overflow');
await page.evaluate(() => { window.playingReview.remove(10); window.playingReview.remove(20); });
await page.waitForFunction(() => !document.querySelector('.sp-playing-button'));
await page.click('button[title="定位当前标签所在工作区"]');
await page.waitForFunction(() => window.playingReview.messages.some(m => m.type === 'LOCATE_ACTIVE_TAB' && m.windowId === 2));
checks.push('closing owned muted tabs clears button; original locate action preserved');
console.log(JSON.stringify({ passed: checks }, null, 2));
console.log(await page.snapshot());
