// 第三阶段浏览器冒烟：管理端资料导入审核发布 + 游客最近路线/定位 + 文本对话与回答语音接口。
// 运行前需启动后端（API_URL）与前端预览（BASE_URL）；后台的 LLM/ASR/TTS 可以是测试替身。
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.API_URL ?? 'http://127.0.0.1:8765';
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4173';
const OUT = path.resolve('test-output');
fs.mkdirSync(OUT, { recursive: true });
const tmpDir = path.resolve('..', '.runtime-temp', 'phase3-smoke');
fs.mkdirSync(tmpDir, { recursive: true });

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

const health = await api('/health');
if (!health.ok) throw new Error('后端健康检查失败');

const adminBundle = await api('/api/admin/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin' }),
});
const adminToken = adminBundle.access_token;
const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

const voice = await api('/api/admin/voices/import', {
  method: 'POST', headers: adminHeaders,
  body: JSON.stringify({
    name: `冒烟声线-${Date.now()}`, speaker_id: `S_SMOKE_${Date.now()}`,
    speaker_kind: 'slot', authorized: true,
  }),
});
const areaName = `阶段三验收-${Date.now()}`;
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

const guestName = `p3_${Date.now()}`;
const guest = await api('/api/auth/guest/register', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: guestName, password: 'guestpass123' }),
});
const guestHeaders = { Authorization: `Bearer ${guest.access_token}`, 'Content-Type': 'application/json' };

const sampleFile = path.join(tmpDir, 'phase3-import-sample.txt');
fs.writeFileSync(sampleFile, '冒烟大佛高约八十八米，每日 10:00 有祈福仪式。\n\n这是一份第三阶段资料导入冒烟样本。', 'utf8');
const wavFile = path.join(tmpDir, 'phase3-speech.wav');
if (!fs.existsSync(wavFile)) {
  // 0.2s 静音 PCM WAV
  const samples = 3200;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + samples * 2, 4); buffer.write('WAVE', 8);
  buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(16000, 24); buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36);
  buffer.writeUInt32LE(samples * 2, 40);
  fs.writeFileSync(wavFile, buffer);
}

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];
const dialogs = [];
try {
  // ---------- 管理端：资料导入与审核发布 ----------
  const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  await adminCtx.addInitScript(({ apiBase }) => {
    localStorage.setItem('vv.api.base', apiBase);
  }, { apiBase: API });
  const adminPage = await adminCtx.newPage();
  adminPage.on('dialog', async (dialog) => { dialogs.push(dialog.message()); await dialog.accept(); });
  adminPage.on('pageerror', (error) => errors.push(`admin pageerror: ${error.message}`));
  adminPage.on('console', (msg) => { if (msg.type() === 'error') errors.push(`admin console: ${msg.text()}`); });
  await adminPage.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' });
  await adminPage.fill('#username', 'admin');
  await adminPage.fill('#password', 'admin');
  await adminPage.click('button[type=submit]');
  await adminPage.waitForURL('**/admin/dashboard', { timeout: 15000 });
  await adminPage.goto(`${BASE}/admin/imports`, { waitUntil: 'networkidle' });
  await adminPage.waitForSelector('text=上传资料，生成待审核草稿');
  await adminPage.waitForFunction(
    (id) => Array.from(document.querySelectorAll('select.admin-select option'))
      .some((option) => option.value === id),
    areaId, { timeout: 15000 },
  );
  await adminPage.locator('select.admin-select').first().selectOption(areaId);
  await adminPage.setInputFiles('input[type=file]', sampleFile);
  await adminPage.click('button:has-text("上传并生成草稿")');
  await adminPage.waitForSelector('text=待审核', { timeout: 30000 });
  await adminPage.waitForSelector('text=冒烟大佛', { timeout: 30000 });
  await adminPage.screenshot({ path: path.join(OUT, 'phase3-admin-imports-review.png'), fullPage: true });
  await adminPage.click('button:has-text("发布全部待审草稿")');
  await adminPage.waitForSelector('text=发布完成', { timeout: 20000 });
  await adminPage.waitForSelector('text=发布于', { timeout: 15000 });
  await adminPage.screenshot({ path: path.join(OUT, 'phase3-admin-imports-published.png'), fullPage: true });

  const tasks = await api(`/api/admin/imports?area_id=${areaId}`, { headers: adminHeaders });
  if (!tasks.items.length || tasks.items[0].status !== 'published') {
    throw new Error(`导入任务未发布：${JSON.stringify(tasks.items[0] ?? null)}`);
  }
  const taskDetail = await api(`/api/admin/imports/${tasks.items[0].id}`, { headers: adminHeaders });
  if (!taskDetail.drafts.every((d) => d.status !== 'pending')) throw new Error('仍有待审核草稿');
  const search = await api('/api/public/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ area_id: areaId, q: '冒烟大佛有多高' }),
  });
  if (!search.hits.some((hit) => hit.content.includes('冒烟大佛高约八十八米'))) {
    throw new Error('发布后公开检索没有命中新知识块');
  }

  // ---------- 游客端：最近路线 / 按路线定位 / 文本对话 ----------
  const visitorCtx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  await visitorCtx.addInitScript(({ apiBase, bundle, deviceId, area }) => {
    localStorage.setItem('vv.api.base', apiBase);
    localStorage.setItem('vv.visitor.access', bundle.access_token);
    localStorage.setItem('vv.visitor.refresh', bundle.refresh_token);
    localStorage.setItem('vv.visitor.user', JSON.stringify(bundle.user));
    localStorage.setItem('vv.device.id', deviceId);
    sessionStorage.setItem('xj.scene', area);
  }, { apiBase: API, bundle: guest, deviceId: `smoke-device-${Date.now()}`, area: areaId });
  const visitorPage = await visitorCtx.newPage();
  visitorPage.on('pageerror', (error) => errors.push(`visitor pageerror: ${error.message}`));
  visitorPage.on('console', (msg) => { if (msg.type() === 'error') errors.push(`visitor console: ${msg.text()}`); });

  await visitorPage.goto(`${BASE}/visitor/route`, { waitUntil: 'networkidle' });
  await visitorPage.waitForSelector('text=路线规划');
  await visitorPage.click('button:has-text("生成推荐路线")');
  await visitorPage.waitForSelector('.route-card', { timeout: 15000 });
  await visitorPage.click('.route-card button:has-text("选择这条")');
  await visitorPage.waitForSelector('text=讲解播放器', { timeout: 15000 });
  await visitorPage.waitForSelector('text=最近路线', { timeout: 10000 });
  await visitorPage.click('.form-card button:has-text("经典必看")');
  await visitorPage.waitForSelector('text=已恢复', { timeout: 10000 });
  await visitorPage.screenshot({ path: path.join(OUT, 'phase3-visitor-route.png'), fullPage: true });

  await visitorPage.goto(`${BASE}/visitor/locate`, { waitUntil: 'networkidle' });
  await visitorPage.waitForSelector('text=探索景点');
  await visitorPage.click('label:has-text("按路线定位")');
  await visitorPage.waitForSelector('select[aria-label="选择最近路线"]', { timeout: 10000 });
  await visitorPage.click('button:has-text("开始定位")');
  await visitorPage.waitForSelector('text=查看解说点', { timeout: 10000 });
  await visitorPage.waitForSelector('text=最近定位', { timeout: 10000 });
  await visitorPage.screenshot({ path: path.join(OUT, 'phase3-visitor-locate.png'), fullPage: true });

  await visitorPage.goto(`${BASE}/visitor/chat`, { waitUntil: 'networkidle' });
  await visitorPage.waitForSelector('textarea[aria-label="输入问题"]');
  await visitorPage.fill('textarea[aria-label="输入问题"]', '冒烟大佛有多高？');
  await visitorPage.click('button[aria-label="发送"]');
  await visitorPage.waitForSelector('text=冒烟大佛高约八十八米', { timeout: 30000 });
  await visitorPage.screenshot({ path: path.join(OUT, 'phase3-visitor-chat.png'), fullPage: true });

  // 回答语音接口（真实 HTTP；后端在冒烟环境里用测试替身返回 WAV）
  const voiceAnswer = await raw('/api/public/voice/answer', {
    method: 'POST', headers: guestHeaders,
    body: JSON.stringify({ area_id: areaId, text: '冒烟大佛高约八十八米。' }),
  });
  if (voiceAnswer.status !== 200 || !voiceAnswer.headers.get('content-type')?.startsWith('audio/')) {
    throw new Error(`回答语音接口异常：${voiceAnswer.status} ${await voiceAnswer.text()}`);
  }
  const asrForm = new FormData();
  asrForm.append('file', new Blob([fs.readFileSync(wavFile)], { type: 'audio/wav' }), 'question.wav');
  const asrRes = await raw('/api/public/asr/transcribe', {
    method: 'POST', headers: { Authorization: `Bearer ${guest.access_token}` }, body: asrForm,
  });
  if (asrRes.status !== 200) throw new Error(`ASR 接口异常：${asrRes.status} ${await asrRes.text()}`);
  const asrBody = await asrRes.json();
  if (!asrBody.text) throw new Error('ASR 没有返回文字');

  if (errors.length) throw new Error('浏览器控制台错误：\n' + errors.join('\n'));
  console.log(JSON.stringify({
    ok: true,
    areaId,
    taskId: taskDetail.id,
    drafts: taskDetail.drafts.length,
    dialogs,
    screenshots: [
      'phase3-admin-imports-review.png', 'phase3-admin-imports-published.png',
      'phase3-visitor-route.png', 'phase3-visitor-locate.png', 'phase3-visitor-chat.png',
    ],
  }, null, 2));
} finally {
  await browser.close();
}
