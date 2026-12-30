import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4174';
const API = process.env.API_URL ?? 'http://127.0.0.1:8765';
const SHOT = 'test-output/phase1-ui';
mkdirSync(SHOT, { recursive: true });
const errors = [];
const failures = [];

async function main() {
  // 准备一个景区和一条已审核知识块，保证游客端页面可渲染
  const login = await fetch(`${API}/api/admin/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' }),
  });
  if (!login.ok) throw new Error(`admin login failed: ${login.status} ${await login.text()}`);
  const adminToken = (await login.json()).access_token;
  const auth = { Authorization: `Bearer ${adminToken}` };
  const areaRes = await fetch(`${API}/api/admin/areas`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `E2E试聊景区-${Date.now()}`, tag: 'e2e' }),
  });
  const area = await areaRes.json();
  if (!areaRes.ok) throw new Error(`create area failed: ${JSON.stringify(area)}`);
  const form = new FormData();
  form.append('area_id', area.id);
  form.append('name', 'E2E资料.txt');
  form.append('doc_type', 'long_doc');
  form.append('file', new Blob(['门票价格为 80 元，开放时间为 8:30 到 17:30。'], { type: 'text/plain' }), 'E2E资料.txt');
  const docRes = await fetch(`${API}/api/admin/docs`, { method: 'POST', headers: auth, body: form });
  const doc = await docRes.json();
  if (docRes.ok && doc.id) {
    const chunks = await (await fetch(`${API}/api/admin/docs/${doc.id}/chunks`, { headers: auth })).json();
    for (const chunk of chunks) {
      await fetch(`${API}/api/admin/chunks/${chunk.id}`, {
        method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'approved' }),
      });
    }
  }

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 430, height: 900 } });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().includes('/api/public/ask')) {
      errors.push(`HTTP ${response.status()} ${response.request().method()} ${response.url()}`);
    }
  });
  const expectText = async (text, where) => {
    const count = await page.getByText(text, { exact: false }).count();
    if (!count) failures.push(`[${where}] missing text: ${text}`);
  };

  // 首页：页眉隐藏、专属讲解员文案、底部 5 个导航项
  await page.goto(`${BASE}/visitor/welcome`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.welcome-hero', { timeout: 20000 });
  await expectText('你好，我是你的专属讲解员', 'home greeting');
  if (await page.locator('.visitor-header .brand').isVisible()) failures.push('mobile welcome header/logo should be hidden');
  if ((await page.locator('.visitor-nav a').count()) !== 5) failures.push('bottom navigation should contain 5 items');
  await page.screenshot({ path: `${SHOT}/00-home-mobile.png` });

  await page.goto(`${BASE}/visitor/chat`, { waitUntil: 'networkidle' });
  await page.waitForSelector('textarea[placeholder*="想问"]', { timeout: 20000 });
  await expectText('今日匿名试聊剩余', 'anonymous quota display');
  if (await page.locator('.visitor-header .brand').isVisible()) failures.push('mobile visitor header/logo should be hidden');
  if (await page.locator('.visitor-header .header-actions').isVisible()) failures.push('mobile header actions should be hidden');
  if (!(await page.locator('.visitor-nav a').filter({ hasText: '我的' }).count())) failures.push('bottom navigation missing 我的');
  await page.screenshot({ path: `${SHOT}/01-chat-anonymous.png` });

  // 从底部导航进入「我的」，先检查登录弹窗字段与按钮不重叠
  await page.getByRole('link', { name: '我的', exact: true }).click();
  await page.waitForURL('**/visitor/me', { timeout: 10000 });
  await expectText('上传自己的头像照片', 'me guest page');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForSelector('.visitor-auth-form', { timeout: 10000 });
  const loginLayout = await page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
    };
    return {
      password: box('#guest-password'),
      submit: box('.visitor-auth-form .auth-submit'),
      toggle: box('.visitor-auth-form .auth-switch .btn'),
      modal: box('.modal'),
    };
  });
  if (!loginLayout.password || !loginLayout.submit || !loginLayout.toggle || !loginLayout.modal) {
    failures.push('login dialog controls missing');
  } else {
    if (loginLayout.submit.top < loginLayout.password.bottom + 6) failures.push('login submit overlaps the last input');
    if (loginLayout.toggle.top < loginLayout.submit.bottom + 6) failures.push('login/register switch overlaps the submit button');
    if (loginLayout.modal.left < 0 || loginLayout.modal.right > 430) failures.push('login dialog is clipped horizontally');
  }
  await page.screenshot({ path: `${SHOT}/02-me-login-dialog.png` });

  // 注册游客账号
  await page.getByRole('button', { name: '没有账号？立即注册' }).click();
  const suffix = Date.now().toString().slice(-8);
  const username = `e2e_${suffix}`;
  await page.fill('#guest-username', username);
  await page.fill('#guest-email', `${username}@example.com`);
  await page.fill('#guest-password', 'e2epass123');
  await page.fill('#guest-confirm', 'e2epass123');
  const registerLayout = await page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    };
    return {
      confirm: box('#guest-confirm'),
      submit: box('.visitor-auth-form .auth-submit'),
      toggle: box('.visitor-auth-form .auth-switch .btn'),
    };
  });
  if (registerLayout.confirm && registerLayout.submit && registerLayout.toggle) {
    if (registerLayout.submit.top < registerLayout.confirm.bottom + 6) failures.push('register submit overlaps the confirm input');
    if (registerLayout.toggle.top < registerLayout.submit.bottom + 6) failures.push('register/login switch overlaps the submit button');
  } else {
    failures.push('register dialog controls missing');
  }
  await page.getByRole('button', { name: '注册并登录' }).click();
  await page.waitForFunction((name) => document.body.innerText.includes(name), username, { timeout: 15000 });
  await expectText('账号信息', 'me account info');
  await expectText(`${username}@example.com`, 'me account email');
  await expectText('注册时间', 'me account register time');
  await page.screenshot({ path: `${SHOT}/03-me-logged-in.png` });

  // 换头像后刷新页面仍保留
  await page.getByRole('button', { name: '选择太湖头像' }).click();
  if (!(await page.locator('.me-avatar').getAttribute('src'))?.includes('/art/bay.webp')) {
    failures.push('avatar did not switch to 太湖');
  }
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction((name) => document.body.innerText.includes(name), username, { timeout: 15000 });
  if (!(await page.locator('.me-avatar').getAttribute('src'))?.includes('/art/bay.webp')) {
    failures.push('avatar choice not persisted after reload');
  }

  // 自行上传头像照片：压缩后保存，刷新仍保留；可恢复为景区头像
  const uploadedPhoto = readFileSync(new URL('../public/art/ling.webp', import.meta.url));
  await page.setInputFiles('.me-avatar-file', {
    name: 'my-avatar.webp',
    mimeType: 'image/webp',
    buffer: uploadedPhoto,
  });
  await page.waitForFunction(() => (
    document.querySelector('.me-avatar')?.getAttribute('src')?.startsWith('data:image/jpeg;base64,')
  ), null, { timeout: 15000 });
  const storedAvatar = await page.evaluate(() => {
    const user = JSON.parse(localStorage.getItem('vv.visitor.user') || '{}');
    return localStorage.getItem(`vv.visitor.avatar.${user.id}`);
  });
  if (!storedAvatar?.includes('"kind":"custom"') || !storedAvatar.includes('data:image/jpeg')) {
    failures.push('uploaded avatar was not persisted as a custom image');
  }
  if (await page.locator('.me-avatar-option.active').count()) {
    failures.push('preset avatar should not stay selected after uploading a photo');
  }
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction((name) => document.body.innerText.includes(name), username, { timeout: 15000 });
  if (!(await page.locator('.me-avatar').getAttribute('src'))?.startsWith('data:image/jpeg;base64,')) {
    failures.push('uploaded avatar did not persist after reload');
  }
  await expectText('正在使用我的照片', 'custom avatar state');
  await page.screenshot({ path: `${SHOT}/03b-me-avatar-uploaded.png` });
  await page.getByRole('button', { name: '选择灵山头像' }).click();
  if (!(await page.locator('.me-avatar').getAttribute('src'))?.includes('/art/ling.webp')) {
    failures.push('could not switch back from uploaded photo to a preset avatar');
  }

  // 登录后进入对话，不再显示匿名额度
  await page.getByRole('link', { name: '智能对话', exact: true }).click();
  await page.waitForSelector('textarea[placeholder*="想问"]', { timeout: 15000 });
  await page.screenshot({ path: `${SHOT}/04-chat-logged-in.png` });
  if (await page.getByText('今日匿名试聊剩余', { exact: false }).count()) {
    failures.push('logged-in chat still shows anonymous quota');
  }

  // 服务器设置页：检测连通性（不保存，避免影响后续）
  await page.goto(`${BASE}/settings/server`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '检测连通性' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('连接成功'), null, { timeout: 15000 });
  await page.screenshot({ path: `${SHOT}/05-server-settings.png` });

  // 管理端登录并检查游客账号/试聊额度页
  await page.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin');
  await page.getByRole('button', { name: '进入后台' }).click();
  await page.waitForURL('**/admin/dashboard', { timeout: 15000 });
  await page.goto(`${BASE}/admin/system`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '游客账号' }).click();
  await page.waitForFunction((name) => document.body.innerText.includes(name), username, { timeout: 15000 });
  await page.screenshot({ path: `${SHOT}/06-admin-guests.png` });
  await page.getByRole('button', { name: '试聊额度' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('每日额度'), null, { timeout: 15000 });
  await page.screenshot({ path: `${SHOT}/07-admin-trial.png` });

  // 原生壳 + 输入法弹出：可视高度从 770px 降到 480px / 330px 时仍保持单列聊天并隐藏底部导航
  const nativeContext = await browser.newContext({
    viewport: { width: 360, height: 770 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
  });
  await nativeContext.addInitScript((apiBase) => {
    window.Capacitor = { isNativePlatform: () => true };
    try { localStorage.setItem('vv.api.base', apiBase); } catch {}
  }, API);
  const nativePage = await nativeContext.newPage();
  nativePage.on('pageerror', (err) => errors.push(`native pageerror: ${err.message}`));
  nativePage.on('console', (msg) => { if (msg.type() === 'error') errors.push(`native console: ${msg.text()}`); });
  await nativePage.goto(`${BASE}/visitor/chat`, { waitUntil: 'networkidle' });
  await nativePage.waitForSelector('textarea[aria-label="输入问题"]', { timeout: 20000 });
  if ((await nativePage.locator('.visitor-shell').getAttribute('data-native')) !== 'true') {
    failures.push('native shell did not mark data-native');
  }
  await nativePage.locator('textarea[aria-label="输入问题"]').focus();
  for (const height of [480, 330]) {
    await nativePage.setViewportSize({ width: 360, height });
    await nativePage.waitForFunction(() => (
      document.querySelector('.visitor-shell')?.getAttribute('data-keyboard-open') === 'true'
    ), null, { timeout: 5000 });
    const compact = await nativePage.evaluate(() => {
      const grid = document.querySelector('.chat-grid');
      const panel = document.querySelector('.chat-panel')?.getBoundingClientRect();
      const composer = document.querySelector('.composer')?.getBoundingClientRect();
      const nav = document.querySelector('.visitor-nav');
      return {
        columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
        rows: grid ? getComputedStyle(grid).gridTemplateRows.split(' ').length : 0,
        panelLeft: panel?.left ?? -1,
        panelRight: panel?.right ?? -1,
        panelWidth: panel?.width ?? 0,
        composerBottom: composer?.bottom ?? 0,
        navDisplay: nav ? getComputedStyle(nav).display : 'missing',
        innerWidth,
        innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    if (compact.columns !== 1) failures.push(`keyboard ${height}px: chat grid should stay single-column, got ${compact.columns}`);
    if (compact.rows !== 1) failures.push(`keyboard ${height}px: chat panel should take the full grid row, got ${compact.rows}`);
    if (compact.panelWidth < 350 || compact.panelLeft > 2 || compact.panelRight > 361) {
      failures.push(`keyboard ${height}px: chat panel geometry is broken: ${JSON.stringify(compact)}`);
    }
    if (compact.composerBottom > height + 1) failures.push(`keyboard ${height}px: composer is below the viewport`);
    if (compact.navDisplay !== 'none') failures.push(`keyboard ${height}px: bottom nav should be hidden`);
    if (compact.scrollWidth > compact.innerWidth + 1) failures.push(`keyboard ${height}px: horizontal overflow detected`);
    if (height === 480) await nativePage.screenshot({ path: `${SHOT}/08-chat-keyboard-480.png` });
  }
  await nativePage.setViewportSize({ width: 360, height: 770 });
  await nativePage.waitForFunction(() => (
    document.querySelector('.visitor-shell')?.getAttribute('data-keyboard-open') === null
  ), null, { timeout: 5000 });
  if ((await nativePage.locator('.visitor-shell').getAttribute('data-native')) !== 'true') {
    failures.push('native shell lost data-native after closing the keyboard');
  }
  if (await nativePage.locator('.visitor-nav').evaluate((el) => getComputedStyle(el).display === 'none')) {
    failures.push('bottom nav did not return after the keyboard closed');
  }
  await nativeContext.close();

  await browser.close();
  console.log(JSON.stringify({ failures, errors }, null, 2));
  if (failures.length || errors.length) process.exitCode = 1;
}

main().catch((err) => { console.error(err); process.exit(1); });
