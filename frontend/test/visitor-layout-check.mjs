import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

// Uses the local public scenes, attractions and route planner. No model or voice service required.
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // Voice playback is available to signed-in visitors. Mock only the visitor session and audio.
  await page.route('**/api/auth/guest/login', route => route.fulfill({
    json: { user: { id: 1, username: 'preview' }, access_token: 'test-only' },
  }));
  const errors = [];
  const questions = [];
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/public/ask/stream', async route => {
    questions.push(route.request().postDataJSON().q);
    const done = { answer: '这里是景点的测试讲解。', citations: [], sources: [] };
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: done\ndata: ' + JSON.stringify(done) + '\n\n',
    });
  });
  await page.route('**/api/public/voice/audio', async route => {
    // Exercise cancellation before audio starts, then the text-only fallback.
    await new Promise(resolve => setTimeout(resolve, 800));
    await route.fulfill({ status: 503, json: { detail: '测试音频不可用' } });
  });
  const button = name => page.getByRole('button', { name });
  const layout = async (width, height) => {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), 'overflow at ' + width);
  };

  await page.goto(process.env.BASE_URL ?? 'http://127.0.0.1:5174');
  await page.locator('#cover-lingshan').click();
  await button('开启导览').click();
  await page.locator('.scene-picker select').waitFor();
  for (const width of [1024, 1180, 1280, 1440]) {
    await layout(width, 800);
    const actions = await page.locator('.header-actions').boundingBox();
    assert.ok(actions && actions.x + actions.width <= width, 'header overflow at ' + width);
  }
  await button('登录 / 注册').click();
  await page.fill('#guest-account', 'preview');
  await page.fill('#guest-password', 'test-only');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.locator('.user-chip').waitFor();
  await page.locator('.gallery-list a').first().click();
  const title = await page.locator('.page-head h1').innerText();
  await button(/听.*讲解/).click();
  await button('停止讲解').click();
  assert.equal(questions.length, 1);
  assert.ok(questions[0].includes(title));
  await page.getByText('这里是景点的测试讲解。').waitFor();
  await button('再听一遍').click();
  await page.getByText('暂时无法播放语音，可以先看文字讲解。').waitFor();

  for (const [w,h] of [[320,568], [390,844], [768,1024], [1024,768], [1440,900]]) {
    await layout(w,h);
    const box = await page.locator('.composer').boundingBox();
    const nav = await page.locator('.visitor-nav').boundingBox();
    assert.ok(box && nav && box.y >= 0 && box.y + box.height <= (nav.y > 0 ? nav.y : h));
  }
  await page.locator('.visitor-nav a[href$="/route"]').click();
  await button('生成推荐路线').click();
  await page.locator('.route-diagram').first().waitFor();
  await layout(390,844);
  assert.equal(await page.locator('.stop-index').first().innerText(), '1');
  await button('选择这条').first().click();
  await page.locator('.player').waitFor();
  await layout(320,568);
  assert.deepEqual(errors, []);
  console.log('Visitor layout, guide handoff, stop/replay, audio fallback and route selection passed.');
} finally {
  await browser.close();
}
