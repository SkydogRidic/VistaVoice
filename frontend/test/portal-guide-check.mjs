import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

// Run against the demo scenes. No cloud calls, billing, or changes to the admin voice library.
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5174';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  await page.route('**/api/auth/guest/login', route => route.fulfill({
    json: { user: { id: 1, username: 'preview' }, access_token: 'test-only' },
  }));
  page.on('pageerror', error => errors.push(error.message));
  const btn = name => page.getByRole('button', { name, exact: true });
  await page.addInitScript(() => {
    const voices = [{ voiceURI: 'device-1', name: '测试声线', lang: 'zh-CN', localService: true }];
    window.speechEvents = [];
    window.SpeechSynthesisUtterance = class {};
    Object.defineProperty(window, 'speechSynthesis', { value: Object.assign(new EventTarget(), {
      getVoices: () => voices,
      speak: utterance => {
        window.speechEvents.push(utterance.voice.voiceURI);
        utterance.onstart?.();
      },
      cancel: () => window.speechEvents.push('cancel'),
    }) });
  });
  await page.route('**/api/public/voice/audio', r => r.fulfill({ status: 503, json: { detail: '语音服务离线' } }));
  await page.goto(base);
  await page.getByRole('searchbox').fill('无锡');
  await page.locator('#cover-lingshan').click();
  await btn('选择讲解员').click();
  await page.waitForSelector('dialog canvas[data-renderer-ready=true]');
  await page.getByText('景区原声', { exact: true }).click();
  await btn('登录后试听').click();
  await page.fill('#guest-account', 'preview');
  await page.fill('#guest-password', 'test-only');
  await btn('登录').click();
  await btn('试听音色').click();
  await page.getByText(/试听失败/).waitFor();
  await page.getByText('测试声线').click();
  await btn('试听音色').click();
  await btn('停止试听').waitFor();
  await page.getByText('国风卡通').click();
  await page.locator('dialog .dh-canvas').waitFor();
  assert.deepEqual(await page.evaluate(() => window.speechEvents), ['device-1', 'cancel']);
  await btn('试听音色').click();
  await btn('停止试听').click();
  await btn('应用选择').click();
  await page.locator('.guide-current').filter({ hasText: '测试声线' }).waitFor();
  await btn('选择讲解员').click();
  await page.getByText('景区原声', { exact: true }).click();
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.match(await page.locator('.guide-current').innerText(), /测试声线/);
  await btn('下一个景区').click();
  await page.waitForURL('**/scene/nianhuawan*');
  assert.equal(await page.locator('.guide-current').count(), 0);
  await btn('返回景区列表').click();
  assert.equal(await page.getByRole('searchbox').inputValue(), '无锡');
  await page.locator('#cover-lingshan').click();
  await btn('开启导览').click();
  await page.waitForSelector('.home-stage .dh-canvas');
  await btn('开始对话').click();
  await btn('听问候').click();
  await btn('停止讲解').click();
  assert.deepEqual(await page.evaluate(() => window.speechEvents.slice(-2)), ['device-1', 'cancel']);
  await page.locator('.visitor-nav a[href$="/route"]').click();
  await btn('生成推荐路线').click();
  await btn('选择这条').first().click();
  await page.getByRole('button', { name: /开始讲解/ }).click();
  await page.waitForFunction(() => window.speechEvents.at(-1) === 'device-1');
  await page.getByRole('button', { name: /暂停/ }).click();
  await page.waitForFunction(() => window.speechEvents.at(-1) === 'cancel');
  assert.deepEqual(errors, []);
  console.log('Desktop portal, voice error, preview, cancellation, per-scene selection, chat and route checks passed.');
} finally {
  await browser.close();
}
