# 第四阶段 Android 真机 + Windows 管理端联调记录

> 日期：2026-12-31（Asia/Shanghai）
> 设备：HONOR 70（型号 `FNE-AN00`，Android 14，WebView `Chrome/99.0.4844.88`，序列号 `AVKY022922012881`）
> 电脑：Windows 11 服务端（API `0.0.0.0:8765`、Vite `0.0.0.0:5174`、本机 F5 worker `127.0.0.1:8770`）
> 网络：手机 Wi-Fi `192.168.68.138` → 电脑 WLAN `192.168.68.150:8765`（电脑用手机热点，测试期间保持开启）
> 安装包：`release/VistaVoice-1.0.0-debug.apk`（通过 `adb install -r` 覆盖安装，随后 `pm clear` 清数据，从首次配置页开始）
> 服务端数据：现有演示库的隔离副本（`.runtime-temp/e2e/server.db`、`uploads`、`runtime_settings.json` 副本）；
> 原演示库未改动；真实 LLM/豆包配置、真实 F5 worker 与 faster-whisper 模型均可用。

## 1. 首次启动与局域网连接

- 首次启动显示“连接 VistaVoice 服务器”页；输入 `http://192.168.68.150:8765`，点「检测连通性」显示
  **“连接成功 · API 0.5.0 · sqlite”**；保存后进入游客端首页。
- 首页显示灵山胜境背景、默认 Haru Live2D、默认“专业讲解员”和 4 个精选景点；
  浏览器冒烟之外的手机端首次配置路径通过。
- 截图：[e2e-android-first-run-server.png](./e2e-android-first-run-server.png)。

## 2. 匿名浏览、试聊额度与注册登录

- 未登录对话页显示“今日匿名试聊剩余 3/3 条”。
- 连续发送 3 条文字（“你好”“谢谢”“再见”）均收到真实 LLM 回答，剩余额度依次变为 2/3、1/3、0/3。
- 第 4 条发送被拒绝，弹出“登录游客账号”弹窗；未产生第 4 条用户消息。
  截图：[e2e-android-quota-blocked.png](./e2e-android-quota-blocked.png)。
- 在弹窗中切到注册，新建游客 `honor70e2e`（id=6，邮箱 `honor70e2e@example.test`）成功并自动登录；
  登录后匿名额度行消失，4 条匿名消息未并入账号历史（重开后在“历史”中只有登录后的问答）。

## 3. 我的导游、Live2D 与声线试听（豆包）

- 进入「我的 → 配置我的导游」：4 款官方形象、X-Juan（豆包）与 3 个性格可选。
- 选择 **Hiyori + X-Juan + 活泼小伙伴**，点「保存我的导游」；按钮变为「已保存」，页面状态显示当前搭配。
  服务端 `GET /api/public/areas/lingshan/guide-config` 返回 `source=account, avatar=Hiyori, voice=X-Juan,
  provider=doubao, persona=活泼小伙伴, saved=true`。
- 页面中的 Hiyori Live2D 正常渲染（截图 [e2e-android-guide-hiyori.png](./e2e-android-guide-hiyori.png)）。
- 点「试听」：后端 `POST /api/public/voice/sample` 返回 200，按钮变为“停止”，为真实豆包合成。
- 首屏 Haru 与切换后的 Hiyori 均在同一台真机 WebView 渲染成功；低端机降帧/静态降级未在本机复验。

## 4. 文本对话、回答语音与重启恢复

- 登录后提问“灵山大佛有多高？”：真实 LLM 返回含 88m/79m/9m/101.5m 的答案与引用；自动调用
  `POST /api/public/voice/answer` 返回 200（豆包 X-Juan），页面状态变为「讲解中」，显示「停止讲解」；
  截图 [e2e-android-chat-tts.png](./e2e-android-chat-tts.png)。
- 强制停止并重开 APP（`am force-stop` → `am start`）：仍保持登录；首页问候变为
  **Hiyori + 活泼小伙伴**；对话页自动恢复刚才“灵山大佛有多高？”的问答与引用；`vv.visitor.*` 令牌仍在。
- 切换到拈花湾禅意小镇：默认声线为“小娟 · F5 原声克隆”（`local_f5`），提问
  “五灯湖的夜景有什么特色？”得到真实 LLM 回答与引用，`/api/public/voice/answer` 返回 200，
  页面状态「讲解中」——**本机 F5-TTS 真机路径通过**。

## 5. 路线与手动定位

- 在拈花湾生成推荐路线：出现“3 小时 · 经典必看（5 站）”“3 小时 · 轻松半日（4 站）”；选择第一条后
  进入讲解播放器；点「开始讲解」后触发 F5 语音合成（200）并进入「讲解中」；
  「最近路线」列表保留两条，点选可恢复并显示“已恢复「3 小时 · 经典必看」”。
- 探索景点：手动选择“五灯湖”定位 → “手动 · 置信度 100% · 五灯湖”，最近定位出现该记录；
  按路线定位 → “按路线 · 置信度 70% · 拈花广场”，最近定位再增加一条按路线记录。
- 全局定位/扫码定位本次未在真机逐一点击（前阶段自动化/浏览器测试覆盖）；未申请任何定位权限。

## 6. 管理端浏览器操作、导入发布与手机检索

- Edge 浏览器登录管理端（`http://127.0.0.1:5174`，服务器 `http://192.168.68.150:8765`）：
  运营总览、景区与素材、资料导入、系统管理等页面可正常打开。
- 景区与素材页确认主题色输入框为 `#336699`（通过管理端 API 设置的景区主题/背景）；
  手机重开 APP 后首页 `--pine=#336699`，`--landscape` 为 Cache Storage 的 `blob:` 地址；
  截图 [e2e-android-home-theme-bg.png](./e2e-android-home-theme-bg.png)。
- 资料导入：在 `/admin/imports` 选择灵山胜境，上传 `.md` 样本（星海亭），真实 LLM 生成 3 条草稿
  （知识块“星海亭概况”、景点“星海亭”、演出“星海亭 · 10:30”）；页面等待后显示“待审核”，
  点击“发布全部待审草稿”并确认，页面显示已发布。
  截图：[e2e-admin-imports-review.png](./e2e-admin-imports-review.png)、
  [e2e-admin-imports-published.png](./e2e-admin-imports-published.png)。
- 数据库核对：任务 `published`，3 条草稿均为 `published`；新知识块 `knowledge_chunk#212` 为
  `approved`、有点向量、文档“星海亭”；景点/演出写入成功。
- 手机端提问“星海亭有多高？”：真实 LLM 回答“星海亭高约三十六米……每日 10:30 祈福仪式”，附“星海亭概况”引用，
  并触发回答语音（`voice/answer` 200、状态「讲解中」）。**导入→审核发布→游客检索回答→语音链路闭环**。
- 管理端服务器地址切换（浏览器，独立上下文）：在 `/settings/server` 把地址从
  `http://192.168.68.150:8765` 改为 `http://127.0.0.1:8765`，保存后 `localStorage['vv.api.base']` 生效；
  再改回局域网地址成功。

## 7. 账号禁用/启用、重置密码与手机登录

- 手机登录后在「我的」点“退出登录”，确认 `vv.visitor.access` 清除、页面回到未登录状态。
- 管理端禁用账号 `honor70e2e`（PATCH `/api/admin/guest-users/6 {"status":"disabled"}`），
  手机登录弹窗输入旧密码：显示“账号已停用”，未保存令牌。
- 管理端重新启用并重置密码为 `NewE2ePass2026`：
  - 手机输旧密码：显示“账号或密码错误”；
  - 输新密码：登录成功（id=6，状态 active，`last_login_at` 更新，页面显示已登录）。

## 8. 离线与弱网（不改手机系统网络）

说明：本次验收**没有**关闭手机 Wi-Fi/移动数据/热点，也没有开飞行模式。离线通过两种只影响 App 的方式模拟：
1. 在 WebView 内派发 `offline`/`online` 事件（或 CDP 单独拦截后端 URL / 暂停本机后端进程），手机状态栏仍显示 Wi-Fi、4G/5G 与热点连接；
2. 停止本机后端进程模拟服务器停机（不改手机网络）。

验证结果：

- 阻断 WebView 对后端的请求后：顶部出现**“离线模式：可查看已缓存的景区、素材与资料；AI 对话、语音和账号功能需要联网”**横幅与「重试连接」；
  探索景点页面仍显示缓存的 16 个灵山景点图鉴；首页、我的导游、我的页可打开；
- `window.dispatchEvent(new Event('offline'))` 后：`data-online=false`、横幅出现、背景仍是 Cache Storage 的
  `blob:` 地址；我的页显示“离线缓存 8 项资料 · 1 张图片”；
  截图 [e2e-android-offline-banner.png](./e2e-android-offline-banner.png)（状态栏 Wi-Fi/4G 仍开启）。
- 离线对话发送“离线还能回答吗？”：提示
  **“需要联网才能使用 AI 对话，当前为离线模式；已缓存的景区资料仍可查看。”**，输入框文字保留、未产生消息。
- 恢复后端并点「重试连接」：出现“已恢复连接，正在刷新资料”，横幅消失，`data-online=true`，页面数据恢复。
- 断网重开 APP 后浏览缓存不在本次真机执行（离线模拟期间未重启进程）；浏览器冒烟已覆盖“恢复网络自动刷新”。

## 9. 语音输入与服务器 ASR

- 已授予 `RECORD_AUDIO`；对话页点语音按钮打开“语音提问”面板，选择默认麦克风，点「开始录音」可录到 23.5 秒音频，
  上传 `POST /api/public/asr/transcribe` 返回 200；服务器 faster-whisper 返回了真实的中文识别文本（约 97 字），
  面板显示“识别完成，可在下方修改文字后发送”。
- 本次录音期间电脑周围有环境语音，识别结果主要是环境讲话；我们另生成的“请问灵山大佛有多高？”测试音频
  没有被单独识别为目标句子（因此**不能**据此评价目标句的识别准确率，但“手机录音 → 上传 → 服务器 ASR →
  返回可读文本 → 可编辑”链路已实际跑通）。
- 把识别文本改为“灵山大佛有多高？”后点「作为问题发送」：真实 LLM 回答 + TTS 200 + 状态「讲解中」，
  验证了语音面板编辑后再发送的路径。

## 10. Windows 管理端安装包（用户桌面确认）

- 第一版 NSIS `currentUser` 安装包在用户桌面安装时报错：无法写入
  `C:\Users\skydo\AppData\Local\VistaVoice Admin\vistavoice-admin.exe`。
  排查：同一路径手工复制 exe 成功、`%LOCALAPPDATA%` 可写，排除目录权限；改为 `installMode: perMachine`
  （生成脚本确认 `INSTALLMODE "perMachine"`、`RequestExecutionLevel admin`），重建安装包（新 SHA-256 见
  [packaging.md](./packaging.md)）。
- 用户在真实 Windows 桌面确认：新安装包（UAC 提权、安装到 Program Files）安装/启动成功，
  首次配置服务器 `http://192.168.68.150:8765`、管理员 `admin/admin` 登录、运营总览/景区与素材/资料导入/
  系统管理页面可用，并在「服务器设置」切换到 `http://127.0.0.1:8765` 再切回成功。
- 卸载流程、系统 150% 缩放下的真实窗口观感未单独复验（布局由 Edge 同内核等价视口检查）。

## 11. 本次真机结论与未覆盖项

**已在该真机 + 本机服务端上实际通过**：首次配置/局域网连接、匿名浏览与 3 条试聊额度/第 4 条登录引导、
注册登录、我的导游保存与跨重启恢复、Live2D 渲染、豆包与 F5 真实试听/回答语音、真实 LLM 文本问答与引用、
重启后登录与历史恢复、景区切换、路线生成/选择/播放/最近路线恢复、手动与按路线定位、
管理端主题/背景修改在手机生效且背景缓存、管理端资料导入/发布后手机检索并语音回答、账号禁用/启用/重置密码、
离线横幅/缓存页面/AI 对话拦截/恢复连接、录音上传真机 ASR 与编辑后发送。

**未覆盖/限制**：
- Android release 包真实 HTTPS 联网（无公网域名/受信任证书，未做）；
- 飞行模式/系统真实断网下的离线体验（按用户要求未再改动手机网络；离线为 WebView/服务器层模拟）；
- 低端机降帧/WebGL 失败降级、不同屏幕比例/安全区的完整矩阵；
- 目标语音句的 ASR 识别准确率（环境噪声干扰；识别链路已通）；
- Tauri 安装包卸载流程与真实系统 DPI 观感（安装/运行/登录/页面/地址切换已由用户在桌面确认）。

## 12. 2026-12-31 用户反馈的 4 项手机端问题修复复验

### 12.1 启动页 logo 的 V 看不见

- 根因：Android 12+ SplashScreen 主题的 `windowSplashScreenAnimatedIcon` 使用了透明底的
  `@mipmap/ic_launcher_foreground`（米白色 V + 金点），而 `windowSplashScreenBackground` 是米白 `#F6F1E4`，
  米白 V 落在米白底上看不见。早先生成的 `drawable*/splash.png`（绿底图标）本身没有问题。
- 修复：`generate_assets.py` 新增生成 `drawable-nodpi/splash_logo.png`（米白画布内 360px 的
  **深绿圆角方块 + 米白 V + 金点** 完整 logo），`styles.xml` 的 `windowSplashScreenAnimatedIcon` 改指向它。
- 真机复验：冷启动抓屏（[e2e-android-splash-logo.png](./e2e-android-splash-logo.png)）可见米白底上的
  绿色 logo 与清晰的米白 V；启动完成进入首页。

### 12.2 首次启动改为景区选择 + 导游配置，之后记住选择

- 新增 `frontend/src/visitor/VisitorSetup.tsx`（路由 `/visitor/setup`）：
  同一页内按顺序选择 **景区** → **形象** → **声线** → **性格**（含 Live2D 预览），底部
  「完成配置，进入<景区>」。配置页隐藏底部导航，未完成前原生 APP 不能绕过进入主界面。
- 新增 `frontend/src/visitor/onboarding.ts`：`vv.visitor.onboarded` 与 `vv.scene.selected` 持久化；
  `App.tsx` 的 `RootEntry` 与 `VisitorShell` 对原生壳做首开守卫；完成配置后写入并跳到 `/visitor/welcome`。
  当时实现为“完成配置后下次启动直接进入所选景区”；**随后按用户新要求改为“未登录每次启动都进入配置页”**，见第 13 节。
- 真机复验（新 APK + `pm clear`，通过 `adb reverse` 连接干净演示副本）：
  1) 首次配置服务器 `http://127.0.0.1:8765` 后进入 `/visitor/setup`（非灵山首页），底部导航隐藏；
     页面文案/控件见截图 [e2e-android-first-run-setup.png](./e2e-android-first-run-setup.png)；
  2) 选 **拈花湾禅意小镇 + Mark + 博学考据派 + 小娟 F5** → 完成 → 欢迎页显示拈花湾/Mark/博学考据派，
     `vv.visitor.onboarded=1`、`vv.scene.selected=nianhuawan`、`xj.guide.nianhuawan` 已写入；
  3) 强制停止并重开 APP：直接进入 `/visitor/welcome`，仍为拈花湾 + Mark，**没有再次出现配置页**；
  4) 在「我的」切到灵山胜境后重开：直接进入灵山胜境，确认记住的是所选景区而非写死灵山。

### 12.3 清除缓存后灵山背景异常

- 排查结论：原演示库 `backend/data/xiaojuan.db`（SHA-256 `8DD9F32B…DF8085`，本轮未修改）的灵山
  `background_url` 为空，正常应回退到内置 `/art/ling.webp`。手机缓存的 `vv.cache.v1.scenes` 与
  Cache Storage 中残留的是上一轮**隔离测试服**里为验证而设置的主题 `#336699` 与测试背景
  `/media/areas/lingshan/bg-adeea44f2c43.png`（源于 `.runtime-temp/e2e` 副本，不在原库/原 uploads）。
  旧版本清除离线缓存后当前页的 React 状态仍保留旧背景 blob；且系统“清除缓存”不会清 localStorage。
- 修复/清理：
  - 新 APK 安装时 `pm clear` 清除了手机上的旧测试缓存与配置；
  - `Me` 页「清除离线缓存」在线时清除后自动 `location.reload()`（重新向当前服务器拉取 scenes/导游素材并重建背景），
    离线时提示恢复联网后重新加载；
  - 真机在干净演示副本上切到灵山后执行清除缓存：后端收到新的 `GET /api/public/scenes`，页面重载后
    `--landscape = url(/art/ling.webp)`、`--pine = #28594f`（内置默认），缓存重建为 scenes/guideOptions，
    不再是 blob 或测试背景；首页截图见 [e2e-android-home-clean-lingshan.png](./e2e-android-home-clean-lingshan.png)。
- 说明：验证时手机 Wi‑Fi 未连接到原 192.168.68.x 局域网（PC 侧 WLAN 也已变为 10.30.175.21），
  按此前约定回退到 `adb reverse tcp:8765 tcp:8765` + `http://127.0.0.1:8765`；**未改动手机网络/热点/数据开关**。
  验证服务端使用原演示库的干净副本（`.runtime-temp/verify`），原库哈希仍为 `8DD9F32B…DF8085`。

### 12.4 “我的导游”入口移到「我的」

- `Welcome.tsx` 首页移除了「我的导游」按钮（首页动作只剩「开始对话」「规划路线」）；
  「我的」页保留/强化导游配置卡片，按钮改为 **「配置导游形象 / 声线 / 性格」**
  （`data-testid="guide-config-entry"`）。真机验证：首页无该按钮；「我的」可见入口，点击进入
  导游配置页并显示当前搭配（截图 [e2e-android-me-guide-entry.png](./e2e-android-me-guide-entry.png)）。
- 前端新增 `onboarding.test.ts` 4 项；`npm test` 现为 **8 个文件 44 项全部通过**，`typecheck` 通过。
  debug/release APK 与 Windows 安装包已用包含以上修复的前端重新构建（新哈希见
  [acceptance.md](./acceptance.md) 第 8 节与 [packaging.md](./packaging.md)）。

## 13. 2026-12-31 晚：合并 PR15、未登录每次启动进配置页

### 13.1 合并 PR15（`feat/desktop-guide-admin-light`）

- PR15 来自 fork，基线为 `c8a919b`（早于第二至第四阶段），相对 `main` 冲突文件 6 个：
  `DigitalHumanStage.tsx`、`live2d.ts`、`Chat.tsx`、`RoutePlan.tsx`、`VisitorContext.tsx`、`VisitorShell.tsx`。
- 冲突取舍（以 PR15 方案为主、保留第四阶段能力）：
  - 保留 PR15 桌面景区画廊 `/`（`Portal.tsx` + `portal.css`）、`/scene/:sceneId`、`/xiaojuan` 预览、
    管理端浅色主题（`styles.css` 与 8 个 admin 页面）、山水小娟 Live2D 资产与 `xiaojuan.ts` 绑定、
    `GuidePicker` 桌面讲解员选择、`speakLocal/speakScene` 本机/景区原声试听；
  - 保留第四阶段的服务器导游配置（账号/景区声线/性格）、`/voice/answer` 回答语音、离线缓存、
    未登录/弱网守卫、聊天历史与首开配置页；
  - 将 PR15 新加的 `frontend/src/visitor/guide.ts` 重命名为 `portalGuide.ts`，其 context 字段命名为
    `portalGuide`（`Guide` 类型），避开 Windows 大小写不敏感下与现有 `Guide.tsx`（我的导游页）的 TS1149 冲突；
    DigitalHumanStage 的 `guide?: Guide` 仍接收 `portalGuide`。
- 合并后验证：`npm run typecheck` 通过；`npm test` 8 文件 44 项通过（合并后新增一项启动规则测试后为 45 项）；
  `node test/portal-guide-check.mjs` 通过（桌面画廊、讲解员选择/试听/取消、景区切换、对话与路线讲解）；
  `npm run build` 通过。

### 13.2 新规则：只要未登录，每次打开 APP 都进入景区/导游选择页

- `App.tsx` 的 `RootEntry` 改为读取 `VisitorAuthContext`：未登录 → `/visitor/setup`，已登录 →
  `/visitor/welcome`；即使本机曾完成配置（`vv.visitor.onboarded=1`）且选了景区，未登录再次启动仍进入配置页。
- `VisitorShell` 的守卫仅在“未登录且未完成本次配置”时拦截；已登录用户不再因 `onboarded` 被送去配置页。
- 配置页新增「已有账号？登录后下次打开可直接进入景区」→「登录 / 注册」按钮（`VisitorAuthDialog`）；
  登录/注册成功后直接进入 `/visitor/welcome`，之后启动直接进入景区。
- 验证：新增 `frontend/test/native-start-check.mjs`（Playwright 注入 `Capacitor.isNativePlatform=true`
  模拟原生壳）：未登录即使 `onboarded=1` 仍进入 `/visitor/setup`；已登录进入 `/visitor/welcome`；
  配置页隐藏底部导航且显示登录入口。`onboarding.test.ts` 新增启动路由断言，`npm test` **8 文件 45 项通过**。
- 说明：本轮修改时 HONOR 70 已从 ADB 断开（`adb devices` 为空），因此上述新规则通过浏览器模拟原生壳验证，
  未在真机重新截图；新的 debug/release APK 已重新构建（含 PR15 山水小娟等资源，体积增大）。
