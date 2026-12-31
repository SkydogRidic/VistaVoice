# 第四阶段 · 离线与弱网体验（第 22 项）

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第 22 项。
> 实现位置：`frontend/src/lib/netState.ts`、`frontend/src/lib/offline.ts`、
> `frontend/src/api/http.ts`、`frontend/src/api/sse.ts`、`frontend/src/api/endpoints.ts`、`frontend/src/lib/hooks.ts`。

## 1. 设计原则

- **在线优先**：所有资料先走网络；网络成功就刷新本地缓存，网络失败/超时才读取最近一次成功缓存。
- **只缓存公共只读资料**：景区与目录、景点列表与详情、我的导游可选素材、账号已保存的导游搭配（按游客 id + 景区隔离）、
  知识块文本、景区背景图。AI 对话、ASR、TTS、登录、聊天历史、路线/定位记录等实时动作**不缓存、不伪造**。
- **不退回本地模型**：客户端仍然不包含任何本地 LLM/ASR/TTS；断网时相关入口直接提示“需要联网”，可重试。
- **透明**：离线时顶部出现横幅说明哪些内容可看、哪些功能需要联网；「我的」页可查看缓存统计并一键清除。

## 2. 缓存内容与存储

| 资源 | 缓存 key（localStorage 前缀 `vv.cache.v1.`） | 说明 |
| --- | --- | --- |
| 景区列表（含背景地址、默认形象/主题） | `scenes` | `GET /api/public/scenes` |
| 景区目录（旧接口） | `areas` | `GET /api/public/areas` |
| 景区景点列表 | `attractions:<areaId>` | `GET /api/public/areas/{id}/attractions` |
| 景点详情/讲解资料 | `attraction:<attractionId>` | `GET /api/public/attractions/{id}` |
| 我的导游可选素材与默认组合 | `guideOptions:<areaId>` | `GET /api/public/areas/{id}/guide-options` |
| 登录游客已保存的导游配置 | `guideConfig:<guestUserId>:<areaId>` | `GET/PUT /api/public/areas/{id}/guide-config`；按账号隔离 |
| 知识块文本 | `chunk:<chunkId>` | `GET /api/public/chunks/{id}`，在对话引用中打开后缓存 |
| 景区背景图 | Cache Storage `vv-media-v1` | 拉取场景/导游素材时预缓存 `background_url`，离线用 blob URL 渲染 |

- 每条结构化缓存为 `{ schema: 1, savedAt, data }`；损坏或版本不符的条目按未命中处理。
- 最多保留 120 条结构化条目；localStorage 配额不足时按 `savedAt` 从旧到新淘汰其它条目后重试。
- 账号导游配置缓存按游客 id 隔离；退出登录不会清缓存（再次登录同账号仍可用），但其他账号读不到前一位游客的配置。
- 清除离线缓存（「我的 → 离线缓存 → 清除离线缓存」）只删除 `vv.cache.v1.*` 与 `vv-media-v1`，
  **不影响**登录令牌、本机头像、匿名临时导游选择（`xj.guide.*`）等。

## 3. 弱网状态与自动恢复

- `netState.ts` 维护全局 `{ online, lastOnlineAt, lastOfflineAt, epoch }`：
  - 浏览器 `online/offline` 事件更新状态；
  - `api()`、`visitorFetch()`、`streamAsk()` 在 fetch 真正失败（断网/服务器停机/超时）时调用
    `markNetworkFailure()`，收到任意 HTTP 响应（包括 4xx/5xx）时调用 `markNetworkSuccess()`；
  - 网络错误统一转换为 `ApiError(status=0)`，消息明确写“需要联网”或“当前网络不可用”，不暴露底层异常；
  - `epoch` 仅在“离线 → 在线”时递增，`useApi` 把它加入依赖，恢复网络后自动重新拉取数据，无需手动刷新。
- `cachedGet(key, loader)`：成功即写缓存；仅对连接类错误（status 0 / TypeError / AbortError）回退缓存；
  HTTP 4xx/5xx 仍把服务器给出的可读原因抛给页面，不掩盖真实错误。

## 4. 页面行为

| 位置 | 行为 |
| --- | --- |
| 游客端顶部横幅 | 离线时显示“离线模式：可查看已缓存的景区、素材与资料；AI 对话、语音和账号功能需要联网”，带「重试连接」（调用 `/health`，成功后刷新数据） |
| 首页 / 探索景点 / 景点详情 / 我的导游 | 在线加载过的内容断网后仍可浏览（含景区背景）；Live2D 模型随 Android 安装包本地打包，真机断网仍可渲染；浏览器预览断网时若模型未在内存中则回退静态形象 |
| 智能对话 | 断网时点击发送直接提示“需要联网才能使用 AI 对话……”并保留输入；服务器暂时不可达时 SSE 请求失败显示可读的网络错误 |
| 语音提问 / 试听 / 讲解播放 / 再听一遍 | 断网时提示需要联网（ASR/TTS 在服务器完成），不调用任何本地识别/合成 |
| 保存我的导游 | 匿名保存到本机仍可用；登录账号保存需要联网，离线时提示并保留原配置 |
| 登录 / 注册 | 需要联网；网络错误在弹窗内显示可读原因 |
| 启动时恢复登录态 | 断网导致 `/auth/guest/me` 不可达时**保留本机登录态**；只有服务器明确拒绝令牌（401/403）才清除 |
| 「我的」页 · 离线缓存卡片 | 显示结构化条目数、图片张数、最近更新时间；提供清除按钮与联网说明 |
| 管理端顶栏下方 | 服务器不可达时显示可读横幅并保留当前登录状态；「重试连接」成功后才重新加载页面；登录页本身也显示网络错误 |

## 5. 明确不做

- 不做 Service Worker 离线壳 / PWA 安装（Android APK 的 Web 资源本身随包本地化，不存在离线壳问题；浏览器端离线只保证已打开页面内的 SPA 浏览）。
- 不做离线 AI/语音、不缓存未查看过的知识块（不预下载全部知识库）、不把聊天记录/路线写回队列。
- 不修改后端的在线规则：未登录试聊额度、语音需登录、角色配置校验仍在服务器执行。

## 6. 自动化测试与复跑

单元测试：`frontend/src/lib/offline.test.ts`（10 项）

- 缓存读写/时间戳/按景区与账号隔离的 key；清除缓存保留登录态；容量不足淘汰旧条目；
- `cachedGet` 在线刷新、断网回退、无缓存抛错、HTTP 错误不吞；
- `api()` fetch 失败 → `ApiError(0)` 且消息含“需要联网”、标记离线；收到 401 视为服务器可达；
- `online` 事件恢复状态并递增 `epoch`。

```powershell
cd frontend
npm test
```

浏览器冒烟：`frontend/test/phase4-ui-check.mjs`（真实 FastAPI + 临时 SQLite + 前端 preview；LLM/ASR/TTS 用测试替身）

```powershell
# 终端 1（项目根目录）
.\.venv\Scripts\python.exe backend\scripts\phase3_smoke_server.py
# 终端 2（先构建 frontend）
cd frontend ; npm run build ; npm run preview -- --port 4174
# 终端 3
cd frontend
$env:API_URL='http://127.0.0.1:8799'; $env:BASE_URL='http://127.0.0.1:4174'
node test/phase4-ui-check.mjs
```

冒烟覆盖：管理端创建景区/声线/背景并导入发布景点 → 游客端在线加载首页/景点列表/景点详情 →
localStorage 与 Cache Storage 出现对应缓存 → 浏览器断网（`context.setOffline(true)`）→
离线横幅出现、首页与景点详情仍可看、背景来自 `blob:` 缓存 → 离线发消息提示“需要联网才能使用 AI 对话” →
恢复网络横幅消失、数据重新可用。结果与截图见 [acceptance.md](./acceptance.md)。

> 浏览器离线测试不刷新整页（preview 的静态脚本不在浏览器缓存策略内）；Android 真机中前端资源随 APK 本地加载，
> 断网重开 APP 仍能进入并使用本模块的缓存。本次没有连接真机，真机断网复验步骤见
> [e2e-checklist.md](./e2e-checklist.md)。
