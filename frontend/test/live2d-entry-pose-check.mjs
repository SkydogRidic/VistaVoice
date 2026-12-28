import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

// 检查每次挂载的第一次实际绘制，等到 rendererReady 再截图会漏掉短暂的平伸姿势。
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Use Haru for both scenes without changing any saved avatar selection.
  await page.route('**/api/public/scenes', async route => {
    const response = await route.fetch();
    const scenes = await response.json();
    for (const scene of scenes) scene.avatar = { ...scene.avatar, appearance: 'builtin://haru' };
    await route.fulfill({ response, json: scenes });
  });
  await page.route('**/haru_g_idle.motion3.json', async route => {
    await new Promise(resolve => setTimeout(resolve, 350));
    await route.continue();
  });
  await page.goto(process.env.BASE_URL ?? 'http://127.0.0.1:5174');
  await page.locator('.entry-choice.visitor').waitFor();
  await page.evaluate(async () => {
    // 在 Vite 开发服务器加载的同一个模块上观察绘制，不修改模型或动作参数。
    const resource = performance.getEntriesByType('resource').find(r => r.name.includes('pixi-live2d-display_cubism4.js'));
    if (!resource) throw new Error('请使用 Vite 开发服务器运行本测试');
    const { Cubism4InternalModel } = await import(resource.name);
    const draw = Cubism4InternalModel.prototype.draw;
    const entries = new WeakMap();
    window.entries = [];
    Cubism4InternalModel.prototype.draw = function (...args) {
      if (!entries.has(this)) {
        const entry = { frames: 0, invalid: 0, idle: false };
        entries.set(this, entry);
        window.entries.push(entry);
      }
      const entry = entries.get(this);
      entry.frames++;
      entry.idle ||= this.motionManager.state.currentIndex === 0;
      for (const side of ['L', 'R']) {
        const core = this.coreModel;
        if (core.getPartOpacityById('Part01Arm' + side + 'A001') < 0.99 ||
            core.getPartOpacityById('Part01Arm' + side + 'B001') > 0.01 ||
            core.getParameterValueById('ParamArm' + side + 'A') < 0.99) {
          entry.invalid++;
          break;
        }
      }
      return draw.apply(this, args);
    };
  });

  const checkEntry = async (name, action) => {
    const index = await page.evaluate(() => window.entries.length);
    await action();
    await page.waitForFunction(i => window.entries[i]?.idle, index, { timeout: 15000 });
    await page.waitForTimeout(550);
    const entry = await page.evaluate(i => window.entries[i], index);
    console.log(name, entry);
    assert.ok(entry.frames > 1);
    assert.equal(entry.invalid, 0, name + ' 出现非待机手臂姿势');
  };
  await checkEntry('进入首页', () => page.locator('.entry-choice.visitor').click());
  await checkEntry('切换对话', () => page.locator('.visitor-nav a[href$="/chat"]').click());
  await page.setViewportSize({ width: 390, height: 844 });
  await checkEntry('切换景区', () => page.locator('.scene-picker select').selectOption('nianhuawan'));
  await checkEntry('返回首页', () => page.locator('.visitor-nav a[href$="/welcome"]').click());
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
