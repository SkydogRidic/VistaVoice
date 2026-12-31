// 模拟 Android 原生壳的启动入口（window.Capacitor.isNativePlatform = true），验证：
// 未登录每次打开（即使 onboarded=1）都进入 /visitor/setup；已登录直接进入 /visitor/welcome。
// 运行前需启动后端与前端（BASE_URL 默认 http://127.0.0.1:5174，API_BASE 默认 http://127.0.0.1:8765）。
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5174';
const API = process.env.API_BASE ?? 'http://127.0.0.1:8765';

const login = await (await fetch(`${API}/api/admin/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin' }),
})).json();
assert.ok(login.access_token, 'admin login failed');
const area = await (await fetch(`${API}/api/admin/areas`, {
  headers: { Authorization: `Bearer ${login.access_token}` },
})).json();
assert.ok(Array.isArray(area) && area.length > 0, 'demo areas missing');

const suffix = Date.now().toString(36);
const username = `native_${suffix}`;
const password = 'NativePass2026';
const bundle = await (await fetch(`${API}/api/auth/guest/register`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username, password }),
})).json();
assert.ok(bundle.access_token && bundle.user?.id, 'guest register failed');

const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  // 1) 未登录：/ 进配置页；即使本机曾配置过（onboarded=1 + 已选景区），再次打开仍进配置页
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await anon.addInitScript(({ api }) => {
    localStorage.setItem('vv.api.base', api);
    window.Capacitor = { isNativePlatform: () => true };
  }, { api: API });
  const p1 = await anon.newPage();
  await p1.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await p1.waitForURL('**/visitor/setup', { timeout: 15000 });
  await p1.waitForSelector('[data-testid="visitor-setup"]', { timeout: 15000 });
  assert.equal(await p1.locator('.visitor-nav').evaluate((el) => getComputedStyle(el).display), 'none');
  assert.equal(await p1.locator('[data-testid="visitor-setup"]').getByText('已有账号？登录后下次打开可直接进入景区。').count(), 1);

  await p1.evaluate(() => {
    localStorage.setItem('vv.visitor.onboarded', '1');
    localStorage.setItem('vv.scene.selected', 'lingshan');
  });
  await p1.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await p1.waitForURL('**/visitor/setup', { timeout: 15000 });
  await p1.waitForSelector('[data-testid="visitor-setup"]');
  await anon.close();

  // 2) 已登录：/ 直接进入游客端，不再出现配置页
  const logged = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await logged.addInitScript(({ api, b }) => {
    localStorage.setItem('vv.api.base', api);
    localStorage.setItem('vv.visitor.access', b.access_token);
    localStorage.setItem('vv.visitor.refresh', b.refresh_token);
    localStorage.setItem('vv.visitor.user', JSON.stringify(b.user));
    localStorage.setItem('vv.scene.selected', 'lingshan');
    window.Capacitor = { isNativePlatform: () => true };
  }, { api: API, b: bundle });
  const p2 = await logged.newPage();
  await p2.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await p2.waitForURL('**/visitor/welcome', { timeout: 15000 });
  await p2.waitForSelector('.welcome-hero', { timeout: 15000 });
  assert.equal(await p2.locator('[data-testid="visitor-setup"]').count(), 0);
  assert.equal(await p2.locator('.visitor-nav a').count(), 5);
  await logged.close();

  console.log('Native start guard passed: anonymous always /visitor/setup; logged-in /visitor/welcome.');
} finally {
  await browser.close();
}
