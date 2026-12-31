import { chromium } from 'playwright-core';

/** 根入口、管理员登录、数字人页无 XMOV 入口、旧 /visitor/avatar-lab 重定向。 */
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5174';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 980 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
if (new URL(page.url()).pathname !== '/') throw new Error(`入口页被自动跳转了：${page.url()}`);
await page.locator('.portal-poster').first().waitFor();
const choices = await page.locator('.gallery-home header a').allInnerTexts();
if (!choices.some((text) => text.includes('服务器设置')) || !choices.some((text) => text.includes('管理员登录'))) {
  throw new Error(`入口选择不完整：${JSON.stringify(choices)}`);
}
await page.screenshot({ path: 'test-output/35-entry-page.png' });

await page.locator('.portal-poster').first().click();
await page.getByRole('button', { name: '开启导览' }).click();
await page.waitForURL('**/visitor/welcome');
if (await page.locator('.lab-entry').count()) throw new Error('游客端仍然暴露旧联调台入口');

await page.goto(`${BASE}/`);
await page.getByRole('link', { name: /管理员登录/ }).click();
await page.waitForURL('**/admin/login');
await page.fill('input[placeholder="admin"]', 'admin');
await page.fill('input[type="password"]', 'admin');
await page.getByRole('button', { name: /进入后台/ }).click();
await page.waitForURL('**/admin/dashboard', { timeout: 15000 });
await page.locator('.admin-nav a', { hasText: '数字人' }).click();
await page.waitForURL('**/admin/avatar', { timeout: 15000 });
await page.getByRole('heading', { name: '数字人形象' }).waitFor({ timeout: 15000 });
const pageText = await page.locator('body').innerText();
if (/XMOV|魔珐|3D 接入/i.test(pageText)) throw new Error('数字人页仍然出现 XMOV 入口');
await page.screenshot({ path: 'test-output/36-admin-avatar.png', fullPage: true });

await page.goto(`${BASE}/visitor/avatar-lab`, { waitUntil: 'networkidle' });
if (new URL(page.url()).pathname !== '/admin/avatar') throw new Error(`旧入口未重定向：${page.url()}`);
await page.getByRole('heading', { name: '数字人形象' }).waitFor();

console.log(JSON.stringify({
  entryChoices: choices.map((text) => text.replace(/\s+/g, ' ').slice(0, 80)),
  adminAvatarPage: true,
  xmovRemoved: true,
  oldLabRedirect: '/admin/avatar',
  errors,
}));
await browser.close();
process.exit(errors.length ? 1 : 0);
