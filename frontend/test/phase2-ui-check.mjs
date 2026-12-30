import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.API_URL ?? 'http://127.0.0.1:8765';
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4173';
const OUT = path.resolve('test-output');
fs.mkdirSync(OUT, { recursive: true });
const tmpDir = path.resolve('..', '.runtime-temp', 'phase2-smoke');
fs.mkdirSync(tmpDir, { recursive: true });
const bgFile = path.join(tmpDir, 'bg-smoke.png');
// 1x1 PNG
fs.writeFileSync(bgFile, Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9ZsAAAAASUVORK5CYII=',
  'base64'));

async function api(pathname, options = {}) {
  const res = await fetch(`${API}${pathname}`, options);
  const text = await res.text();
  if (!res.ok) throw new Error(`${options.method ?? 'GET'} ${pathname} -> ${res.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const adminBundle = await api('/api/admin/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin' }),
});
const adminHeaders = { Authorization: `Bearer ${adminBundle.access_token}`, 'Content-Type': 'application/json' };
const areaName = `阶段二验收-${Date.now()}`;
const guestName = `p2_${Date.now()}`;
const guestBundle = await api('/api/auth/guest/register', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: guestName, password: 'guestpass123' }),
});
const guestHeaders = { Authorization: `Bearer ${guestBundle.access_token}`, 'Content-Type': 'application/json' };

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];
try {
  // ---------- 管理端：景区与素材 ----------
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 960 } });
  const adminPage = await adminCtx.newPage();
  adminPage.on('pageerror', (error) => errors.push(`admin pageerror: ${error.message}`));
  adminPage.on('console', (msg) => { if (msg.type() === 'error') errors.push(`admin console: ${msg.text()}`); });
  await adminPage.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' });
  await adminPage.fill('#username', 'admin');
  await adminPage.fill('#password', 'admin');
  await adminPage.click('button[type=submit]');
  await adminPage.waitForURL('**/admin/dashboard', { timeout: 15000 });
  await adminPage.goto(`${BASE}/admin/scenic`, { waitUntil: 'networkidle' });
  await adminPage.waitForSelector('text=景区背景与主题');
  await adminPage.fill('input[placeholder="新景区名称"]', areaName);
  await adminPage.click('button:has-text("新增景区")');
  await adminPage.waitForSelector(`h3:has-text("${areaName}")`, { timeout: 15000 });
  const areas = await api('/api/admin/areas', { headers: { Authorization: `Bearer ${adminBundle.access_token}` } });
  const area = areas.find((item) => item.name === areaName);
  if (!area) throw new Error('新景区没有出现在列表中');

  await adminPage.fill('input[placeholder^="#RRGGBB"]', '#336699');
  await adminPage.click('button:has-text("保存景区信息")');
  await adminPage.waitForSelector('text=景区信息已保存');
  await adminPage.setInputFiles('input[type=file]', bgFile);
  await adminPage.waitForSelector('img[alt="景区背景预览"]', { timeout: 15000 });
  const bgSrc = await adminPage.getAttribute('img[alt="景区背景预览"]', 'src');
  if (!bgSrc?.includes('/media/areas/')) throw new Error(`背景图预览地址不对：${bgSrc}`);
  await adminPage.screenshot({ path: path.join(OUT, 'phase2-admin-scenic.png'), fullPage: true });

  await adminPage.click('button:has-text("形象目录")');
  await adminPage.waitForSelector('text=数字人形象目录');
  for (const name of ['Haru', 'Hiyori', 'Natori', 'Mark']) {
    await adminPage.waitForSelector(`input[value="${name}"]`, { timeout: 10000 });
  }
  await adminPage.click('button:has-text("性格目录")');
  await adminPage.waitForSelector('text=新增性格');
  await adminPage.waitForSelector('input[value="活泼小伙伴"]');
  await adminPage.click('button:has-text("景区可用范围与默认组合")');
  await adminPage.waitForSelector('text=默认组合');
  await adminPage.waitForSelector('text=可用声线');
  await adminPage.screenshot({ path: path.join(OUT, 'phase2-admin-materials.png'), fullPage: true });

  // ---------- 游客端：我的导游 / 背景主题 / 对话历史 ----------
  const visitorCtx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  await visitorCtx.addInitScript(({ access, refresh, user, areaId }) => {
    localStorage.setItem('vv.visitor.access', access);
    localStorage.setItem('vv.visitor.refresh', refresh);
    localStorage.setItem('vv.visitor.user', JSON.stringify(user));
    sessionStorage.setItem('xj.scene', areaId);
  }, {
    access: guestBundle.access_token, refresh: guestBundle.refresh_token, user: guestBundle.user,
    areaId: area.id,
  });
  const page = await visitorCtx.newPage();
  page.on('pageerror', (error) => errors.push(`visitor pageerror: ${error.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`visitor console: ${msg.text()}`); });

  await page.goto(`${BASE}/visitor/guide`, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=自由搭配你的专属讲解员', { timeout: 20000 });
  await page.click('.guide-avatar-option:has-text("Mark")');
  await page.click('.guide-persona-option:has-text("活泼小伙伴")');
  await page.click('button:has-text("保存我的导游")');
  await page.waitForSelector('button:has-text("已保存")', { timeout: 15000 });
  const saved = await api(`/api/public/areas/${area.id}/guide-config`, { headers: guestHeaders });
  if (saved.avatar_id !== 'builtin://mark' || saved.persona_id !== 'persona-lively') {
    throw new Error(`账号导游配置不对：${JSON.stringify(saved)}`);
  }
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.guide-stage-copy', { timeout: 20000 });
  const summary = await page.locator('.guide-stage-copy').innerText();
  if (!summary.includes('Mark') || !summary.includes('活泼小伙伴')) {
    throw new Error(`刷新后未恢复配置：${summary}`);
  }
  await page.screenshot({ path: path.join(OUT, 'phase2-visitor-guide.png'), fullPage: true });

  await page.goto(`${BASE}/visitor/welcome`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.visitor-shell', { timeout: 20000 });
  await page.waitForFunction((theme) => {
    const el = document.querySelector('.visitor-shell');
    return el && getComputedStyle(el).getPropertyValue('--pine').trim().toLowerCase() === theme;
  }, '#336699', { timeout: 15000 });
  const landscape = await page.evaluate(() => {
    const el = document.querySelector('.visitor-shell');
    return el ? getComputedStyle(el).getPropertyValue('--landscape') : '';
  });
  if (!landscape.includes('/media/areas/')) throw new Error(`背景变量未应用：${landscape}`);

  await page.goto(`${BASE}/visitor/chat`, { waitUntil: 'networkidle' });
  await page.waitForSelector('textarea[aria-label="输入问题"]', { timeout: 20000 });
  await page.fill('textarea[aria-label="输入问题"]', '你好');
  await page.click('button[aria-label="发送"]');
  await page.waitForFunction(() => {
    const bubbles = [...document.querySelectorAll('.msg.assistant .bubble')];
    const last = bubbles[bubbles.length - 1];
    const text = last?.textContent || '';
    return bubbles.length > 1 && !text.includes('正在思考') && !text.includes('正在渲染')
      && !last?.classList.contains('streaming') && text.trim().length > 0;
  }, null, { timeout: 45000 });
  const history = await api(`/api/public/chat/history?area_id=${area.id}`, { headers: guestHeaders });
  if (!history.items.length) throw new Error('登录用户聊天历史为空');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    return [...document.querySelectorAll('.msg.user .bubble')].some((node) => (node.textContent || '').includes('你好'));
  }, null, { timeout: 25000 });
  await page.screenshot({ path: path.join(OUT, 'phase2-visitor-chat-history.png'), fullPage: true });
  console.log('phase2 UI smoke passed:', JSON.stringify({ areaId: area.id, bgSrc, summary: summary.split('\n').slice(0, 4).join(' | '), history: history.items.length }));
} finally {
  await browser.close();
}
if (errors.length) {
  console.error('browser errors:\n' + errors.join('\n'));
  process.exit(1);
}
