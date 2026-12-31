// 第四阶段浏览器冒烟：
//   1) 游客端在线缓存 → 断网仍可浏览景区/景点详情/背景 → AI 对话提示“需要联网” → 恢复网络；
//   2) 管理端在 100%/125%/150% DPI 对应视口下无横向溢出；断网提示可读、保留会话、恢复后重载。
//
// 运行前需启动：
//   backend/scripts/phase3_smoke_server.py（真实 FastAPI + 临时 SQLite，LLM/ASR/TTS 测试替身）
//   frontend preview（npm run build && npm run preview -- --port 4174）
// 然后：API_URL=http://127.0.0.1:8799 BASE_URL=http://127.0.0.1:4174 node test/phase4-ui-check.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.API_URL ?? 'http://127.0.0.1:8799';
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4174';
const OUT = path.resolve('test-output');
fs.mkdirSync(OUT, { recursive: true });
const tmpDir = path.resolve('..', '.runtime-temp', 'phase4-smoke');
fs.mkdirSync(tmpDir, { recursive: true });
const shotDir = path.resolve('..', 'docs', 'phase4');
fs.mkdirSync(shotDir, { recursive: true });

// 1x1 绿色 PNG：用于测试景区背景图缓存（浏览器按 cover 铺满，颜色足够验证 blob 缓存）
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function raw(pathname, options = {}) {
  return fetch(`${API}${pathname}`, options);
}

async function api(pathname, options = {}) {
  const res = await raw(pathname, options);
  const text = await res.text();
  if (!res.ok) throw new Error(`${options.method ?? 'GET'} ${pathname} -> ${res.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const health = await api('/health');
if (!health.ok) throw new Error('后端健康检查失败');
if (health.version !== '0.5.0') throw new Error(`API 版本应为 0.5.0，实际 ${health.version}`);

// ---------- 准备：管理员、声线、景区素材、导入发布（产生景点与知识块） ----------
const adminBundle = await api('/api/admin/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin' }),
});
const adminHeaders = { Authorization: `Bearer ${adminBundle.access_token}`, 'Content-Type': 'application/json' };

const voice = await api('/api/admin/voices/import', {
  method: 'POST', headers: adminHeaders,
  body: JSON.stringify({
    name: `离线验收声线-${Date.now()}`, speaker_id: `S_P4_${Date.now()}`,
    speaker_kind: 'slot', authorized: true,
  }),
});
const areaName = `阶段四验收-${Date.now()}`;
const area = await api('/api/admin/areas', {
  method: 'POST', headers: adminHeaders, body: JSON.stringify({ name: areaName }),
});
const areaId = area.id;
const materials = await api(`/api/admin/areas/${areaId}/materials`, { headers: adminHeaders });
await api(`/api/admin/areas/${areaId}/materials`, {
  method: 'PUT', headers: adminHeaders,
  body: JSON.stringify({
    avatar_ids: materials.avatars.filter((item) => item.selected).map((item) => item.id),
    voice_ids: [voice.id],
    persona_ids: materials.personas.filter((item) => item.selected).map((item) => item.id),
    default: { ...materials.default, voice_id: voice.id },
  }),
});
// 背景图（走 /media 静态资源，用于验证 Cache Storage 缓存）
const bgForm = new FormData();
bgForm.append('file', new Blob([PNG_1X1], { type: 'image/png' }), 'phase4-bg.png');
await api(`/api/admin/areas/${encodeURIComponent(areaId)}/background`, {
  method: 'POST', headers: { Authorization: `Bearer ${adminBundle.access_token}` }, body: bgForm,
});

// 导入一份资料并发布：生成景点「冒烟大佛」
const sampleText = `冒烟大佛高约八十八米，每日 10:00 有祈福仪式。\n\n第四阶段离线验收样本 ${Date.now()}。`;
const importForm = new FormData();
importForm.append('area_id', areaId);
importForm.append('file', new Blob([Buffer.from(sampleText, 'utf8')], { type: 'text/plain' }), 'phase4-offline-sample.txt');
const task = await api('/api/admin/imports', {
  method: 'POST', headers: { Authorization: `Bearer ${adminBundle.access_token}` }, body: importForm,
});
let taskDetail = null;
for (let i = 0; i < 60; i += 1) {
  taskDetail = await api(`/api/admin/imports/${task.id}`, { headers: adminHeaders });
  if (['draft_ready', 'published', 'failed'].includes(taskDetail.status)) break;
  await sleep(500);
}
if (!taskDetail || !['draft_ready', 'published'].includes(taskDetail.status)) {
  throw new Error(`导入任务未就绪：${JSON.stringify(taskDetail)}`);
}
if (taskDetail.status !== 'published') {
  await api(`/api/admin/imports/${task.id}/publish`, {
    method: 'POST', headers: adminHeaders, body: JSON.stringify({}),
  });
}
const attractions = await api(`/api/public/areas/${encodeURIComponent(areaId)}/attractions`);
const attr = attractions.find((item) => item.name === '冒烟大佛');
if (!attr) throw new Error('发布后没有找到景点「冒烟大佛」');

const guest = await api('/api/auth/guest/register', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: `p4_${Date.now()}`, password: 'guestpass123' }),
});

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const pageErrors = [];
const consoleErrors = [];
const layout = [];
try {
  // ---------- 游客端：在线预加载 → 断网浏览 → 守卫提示 → 恢复 ----------
  const visitorCtx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  await visitorCtx.addInitScript(({ apiBase, bundle, deviceId, areaId: id }) => {
    localStorage.setItem('vv.api.base', apiBase);
    localStorage.setItem('vv.visitor.access', bundle.access_token);
    localStorage.setItem('vv.visitor.refresh', bundle.refresh_token);
    localStorage.setItem('vv.visitor.user', JSON.stringify(bundle.user));
    localStorage.setItem('vv.device.id', deviceId);
    sessionStorage.setItem('xj.scene', id);
  }, { apiBase: API, bundle: guest, deviceId: `p4-device-${Date.now()}`, areaId });
  const page = await visitorCtx.newPage();
  page.on('pageerror', (error) => pageErrors.push(`visitor: ${error.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(`visitor: ${msg.text()}`); });
  page.on('dialog', (dialog) => { void dialog.accept(); });

  await page.goto(`${BASE}/visitor/welcome`, { waitUntil: 'networkidle' });
  await page.waitForSelector(`h1:has-text("${areaName}")`, { timeout: 20000 });
  await page.waitForSelector('.gallery-list >> text=冒烟大佛', { timeout: 15000 });
  // 等背景图进入 Cache Storage 且实际应用到 --landscape
  await page.waitForFunction(async ({ id }) => {
    const cached = await caches.open('vv-media-v1');
    const keys = await cached.keys();
    const style = getComputedStyle(document.querySelector('.visitor-shell')).getPropertyValue('--landscape');
    return keys.length >= 1 && style.includes('blob:');
  }, { id: areaId }, { timeout: 15000 }).catch(async () => {
    // 正常路径：先等缓存条目，再等 blob 样式
    await page.waitForFunction(async () => {
      const cached = await caches.open('vv-media-v1');
      return (await cached.keys()).length >= 1;
    }, null, { timeout: 15000 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.visitor-shell'))
      .getPropertyValue('--landscape').includes('blob:'), null, { timeout: 15000 });
  });

  // 在线打开探索景点与景点详情，让列表与详情都进缓存
  await page.click('.visitor-nav a:has-text("探索景点")');
  await page.waitForSelector(`.page-head p:has-text("${areaName}")`, { timeout: 10000 });
  await page.waitForSelector('text=冒烟大佛', { timeout: 10000 });
  await page.click('a[href*="/visitor/poi/"]:has-text("冒烟大佛")');
  await page.waitForSelector('.attraction-detail', { timeout: 15000 });
  await page.waitForSelector('text=景区中心', { timeout: 10000 });
  const cachedKeys = await page.evaluate((id) => {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith('vv.cache.v1.'));
    return { keys, hasScenes: keys.includes('vv.cache.v1.scenes'), id };
  }, areaId);
  for (const expected of [
    'vv.cache.v1.scenes',
    `vv.cache.v1.attractions:${areaId}`, `vv.cache.v1.attraction:${attr.id}`,
    `vv.cache.v1.guideOptions:${areaId}`,
  ]) {
    if (!cachedKeys.keys.includes(expected)) throw new Error(`缺少离线缓存：${expected}（现有 ${cachedKeys.keys.join(', ')}）`);
  }

  // 断网（SPA 页面已加载，不需要重新下载脚本）
  await visitorCtx.setOffline(true);
  await page.waitForSelector('[data-testid="offline-banner"]', { timeout: 10000 });
  await page.click('.visitor-nav a:has-text("首页")');
  await page.waitForSelector(`h1:has-text("${areaName}")`, { timeout: 10000 });
  await page.waitForSelector('.gallery-list >> text=冒烟大佛', { timeout: 10000 });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.visitor-shell'))
    .getPropertyValue('--landscape').includes('blob:'), null, { timeout: 10000 });
  const offlineLandscape = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.visitor-shell')).getPropertyValue('--landscape'));
  if (!offlineLandscape.includes('blob:')) throw new Error(`离线背景未使用缓存：${offlineLandscape}`);
  await page.screenshot({ path: path.join(OUT, 'phase4-offline-welcome.png'), fullPage: true });

  await page.click('.visitor-nav a:has-text("探索景点")');
  await page.waitForSelector('text=冒烟大佛', { timeout: 10000 });
  await page.click('a[href*="/visitor/poi/"]:has-text("冒烟大佛")');
  await page.waitForSelector('text=景区中心', { timeout: 10000 });
  await page.screenshot({ path: path.join(OUT, 'phase4-offline-attraction.png'), fullPage: true });

  // AI 对话必须明确提示需要联网
  await page.click('.visitor-nav a:has-text("智能对话")');
  await page.waitForSelector('textarea[aria-label="输入问题"]', { timeout: 10000 });
  await page.fill('textarea[aria-label="输入问题"]', '离线还能回答吗？');
  await page.click('button[aria-label="发送"]');
  await page.waitForSelector('text=需要联网才能使用 AI 对话', { timeout: 8000 });
  await page.screenshot({ path: path.join(OUT, 'phase4-offline-chat-guard.png'), fullPage: true });

  // 恢复网络：自动刷新，离线横幅消失；不偷偷调用本地模型
  await visitorCtx.setOffline(false);
  await page.waitForSelector('[data-testid="offline-banner"]', { state: 'detached', timeout: 15000 });
  await page.click('.visitor-nav a:has-text("探索景点")');
  await page.waitForSelector('text=冒烟大佛', { timeout: 10000 });
  if (await page.locator('.visitor-shell[data-online="false"]').count()) {
    throw new Error('恢复网络后仍标记为离线');
  }

  // ---------- 管理端：DPI/窗口尺寸适配 + 弱网提示 ----------
  const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  await adminCtx.addInitScript(({ apiBase }) => {
    localStorage.setItem('vv.api.base', apiBase);
  }, { apiBase: API });
  const adminPage = await adminCtx.newPage();
  adminPage.on('pageerror', (error) => pageErrors.push(`admin: ${error.message}`));
  adminPage.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(`admin: ${msg.text()}`); });
  adminPage.on('dialog', (dialog) => { void dialog.accept(); });

  await adminPage.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' });
  await adminPage.fill('#username', 'admin');
  await adminPage.fill('#password', 'admin');
  await adminPage.click('button[type=submit]');
  await adminPage.waitForURL('**/admin/dashboard', { timeout: 15000 });

  // 100% (1360×860)、125% (1088×688)、150% (907×573) 与最小窗口 880×560
  const viewports = [
    { width: 1360, height: 860, label: '100%' },
    { width: 1088, height: 688, label: '125%' },
    { width: 907, height: 573, label: '150%' },
    { width: 880, height: 560, label: 'min' },
  ];
  const adminPaths = [
    ['/admin/dashboard', '运营总览'],
    ['/admin/knowledge', '知识库管理'],
    ['/admin/imports', '资料导入与审核'],
    ['/admin/scenic', '景区与素材'],
    ['/admin/models', '大模型设置'],
    ['/admin/system', '系统管理'],
  ];
  for (const vp of viewports) {
    await adminPage.setViewportSize({ width: vp.width, height: vp.height });
    for (const [route, title] of adminPaths) {
      await adminPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
      await adminPage.waitForSelector(`.admin-topbar h1:has-text("${title}")`, { timeout: 15000 });
      await sleep(250);
      const metrics = await adminPage.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        sidebarVisible: (() => {
          const el = document.querySelector('.admin-sidebar');
          if (!el) return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && getComputedStyle(el).display !== 'none';
        })(),
        topbarHeight: document.querySelector('.admin-topbar')?.getBoundingClientRect().height ?? 0,
      }));
      layout.push({ viewport: vp.label, route, ...metrics });
      if (metrics.overflowX > 1) {
        throw new Error(`管理端 ${route} 在 ${vp.label} (${vp.width}×${vp.height}) 出现横向溢出 ${metrics.overflowX}px`);
      }
      if (!metrics.sidebarVisible) {
        throw new Error(`管理端 ${route} 在 ${vp.label} 丢失侧栏`);
      }
      if (vp.label === '150%' && (route === '/admin/dashboard' || route === '/admin/imports')) {
        await adminPage.screenshot({
          path: path.join(shotDir, `phase4-admin-${route.split('/').pop()}-150.png`),
          fullPage: true,
        });
      }
    }
  }
  await adminPage.setViewportSize({ width: 1088, height: 688 });
  await adminPage.goto(`${BASE}/admin/dashboard`, { waitUntil: 'networkidle' });
  await adminPage.waitForSelector('.admin-topbar h1:has-text("运营总览")', { timeout: 15000 });
  await adminPage.screenshot({ path: path.join(shotDir, 'phase4-admin-dashboard-125.png'), fullPage: true });

  // 服务器不可达（浏览器仍“在线”）：页面内刷新数据应显示可读网络提示且不退出登录
  await adminPage.route(`${API}/**`, (route) => route.abort('failed'));
  // 已加载页面内触发一次数据刷新（切换统计周期），不依赖浏览器缓存中的懒加载 chunk
  const period = adminPage.locator('select[aria-label="周期"]');
  const currentPeriod = await period.inputValue();
  const optionValues = await period.locator('option').evaluateAll((options) => options.map((o) => o.value));
  const nextValue = optionValues.find((value) => value !== currentPeriod) ?? currentPeriod;
  await period.selectOption(nextValue);
  await adminPage.waitForSelector('[data-testid="admin-offline-banner"]', { timeout: 10000 });
  if (!adminPage.url().endsWith('/admin/dashboard')) throw new Error('断网时管理端被错误重定向');
  const bannerText = await adminPage.locator('[data-testid="admin-offline-banner"]').innerText();
  if (!bannerText.includes('无法连接服务器')) throw new Error(`管理端弱网提示不可读：${bannerText}`);
  await adminPage.screenshot({ path: path.join(OUT, 'phase4-admin-offline.png'), fullPage: true });

  await adminPage.unroute(`${API}/**`);
  await Promise.all([
    adminPage.waitForNavigation({ waitUntil: 'networkidle', timeout: 20000 }).catch(() => null),
    adminPage.click('[data-testid="admin-offline-banner"] button:has-text("重试连接")'),
  ]);
  await adminPage.waitForSelector('[data-testid="admin-offline-banner"]', { state: 'detached', timeout: 15000 });
  await adminPage.waitForSelector('.admin-topbar h1:has-text("运营总览")', { timeout: 15000 });

  // 只把网络断开造成的 console 噪声排除（离线期间 fetch 失败是预期行为）
  const unexpectedConsole = consoleErrors.filter((line) => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to fetch|net::ERR/i.test(line));
  if (pageErrors.length) throw new Error(`页面未捕获错误：\n${pageErrors.join('\n')}`);
  if (unexpectedConsole.length) throw new Error(`浏览器控制台错误：\n${unexpectedConsole.join('\n')}`);

  console.log(JSON.stringify({
    ok: true,
    areaId,
    attractionId: attr.id,
    at: new Date().toISOString(),
    offline: {
      cachedKeys: cachedKeys.keys,
      background: 'blob URL from Cache Storage',
      chatGuard: '需要联网才能使用 AI 对话',
      recovered: true,
    },
    adminLayout: layout,
    screenshots: [
      'phase4-offline-welcome.png', 'phase4-offline-attraction.png', 'phase4-offline-chat-guard.png',
      'phase4-admin-offline.png', 'phase4-admin-dashboard-125.png',
    ],
  }, null, 2));
} finally {
  await browser.close();
}
