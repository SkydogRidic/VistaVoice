# 第一阶段 Android 真机手动验收

> 对应路线图第 4 项真机验证与第 1–6 项综合验收。
> 产物：[app-debug.apk](../../apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk)
> （包名 `com.vistavoice.guide`，约 21 MB，已包含 4 款 Live2D 模型、Cubism Core 与预览图）。

## 1. 准备服务端（电脑）

### 1.1 启动 API

在项目根目录的 PowerShell 中：

> 最快方式：双击项目根目录的 `start-local-test.bat`（或运行
> `powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1`）。它会同时启动后端和 Vite 前端，
> 等待健康检查通过后打印带网卡名的局域网地址；默认复用现有 SQLite 演示库，已在 `backend/.env`
> 或环境变量配置 PostgreSQL 时自动使用 PostgreSQL。停止用 `start-local-test.bat -Stop`。

```powershell
# 确认当前局域网 IP（不要选 127.* / 169.254.*）
Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -notlike '0.*' } |
  Format-Table InterfaceAlias,IPAddress

# 方式 A：直接启动后端（监听 0.0.0.0，手机可访问）
cd backend
..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8765
```

如果要验证第一阶段最终形态（PostgreSQL），先在 `backend\.env` 配置
`VV_DATABASE_URL`，再按 [postgres.md](./postgres.md) 执行迁移；`/health` 中
`database` 应为 `postgresql`。仅做 Android 功能冒烟时可用 SQLite（`database` 为
`sqlite`），功能相同。

也可以运行 `start-demo.ps1`，它默认监听 `0.0.0.0`，同时启动 Vite 前端与本机 F5 worker；
仅验证 Android 时无需启动 F5 worker。

### 1.2 放行 Windows 防火墙

以管理员 PowerShell 执行一次（按需调整网络配置文件）：

```powershell
New-NetFirewallRule -DisplayName "VistaVoice LAN 8765" `
  -Direction Inbound -Protocol TCP -LocalPort 8765 -Action Allow -Profile Any
```

确保电脑 Wi-Fi/有线网络不是“公用且禁止入站”的策略；也可以把当前网络切换为“专用网络”。

### 1.3 先让手机浏览器确认网络

手机与电脑接同一个 Wi-Fi（不要用访客网络/AP 隔离）。在手机浏览器打开：

```text
http://<电脑局域网IP>:8765/health
```

应返回 `{"ok":true,...,"database":"sqlite"/"postgresql",...}`。浏览器打不开就先不要装
APP，按第 5 节排查；浏览器能打开而 APP 不行，问题通常在 APP 内地址或防火墙配置。

## 2. 安装 APK（手机）

USB 调试方式（`adb` 不在 PATH 时用本机 SDK 里的路径）：

```powershell
# 若 adb 不在 PATH，把下面的 ANDROID_HOME 替换成本机 Android SDK 路径
$adb = "$env:ANDROID_HOME\platform-tools\adb.exe"
& $adb devices
& $adb install -r "apps\mobile\android\app\build\outputs\apk\debug\app-debug.apk"
```

也可以把 APK 发到手机（微信文件传输/数据线拷贝），允许“安装未知应用”后直接点击安装。
首次安装按 Android 版本要求允许该来源安装。应用权限只有网络、录音以及录音路由所需的普通权限
`MODIFY_AUDIO_SETTINGS`，**不会申请定位权限**。

## 3. APP 内连接服务器

1. 打开 **VistaVoice**。
2. 原生壳首次启动不会默认连 `127.0.0.1`，而是先显示 **“连接 VistaVoice 服务器”** 页面。
3. 填写 `http://<电脑局域网IP>:8765`。
4. 点 **“检测连通性”**，应显示“连接成功 · API 0.3.0 · sqlite/postgresql”。
5. 点 **“保存并进入”**。
6. 保存后直接进入游客端首页；Android 原生访客界面不显示服务器设置和管理端入口。

之后要换服务器：清除应用数据后重启 APP，回到首次配置页重新填写。浏览器端仍可在入口页、
管理登录页或管理后台侧栏打开“服务器设置”。

若之前已经配置过，可到 Android 设置 → 应用 → VistaVoice → 存储 → **清除数据**，
重新回到首次配置页（同时清空登录态、设备号与匿名额度计数）。

## 4. 按顺序验收（建议记录在表格中）

| 步骤 | 操作 | 预期结果 |
| --- | --- | --- |
| 1 | 首次打开 APP，配置 `http://<电脑IP>:8765` 并检测连通性 | 显示连接成功；保存后直接进入游客端首页 |
| 2 | 强制停止 APP 后重新打开 | 服务器地址、游客登录态、设备号仍保留，不需要重新填写地址 |
| 3 | 不登录进入游客端，浏览首页、对话、路线、景点 | 景区/景点/资料正常加载；不登录也能看 |
| 4 | 打开“智能对话”，看输入框下方 | 显示“今日匿名试聊剩余 3/3 条”（以后台当前额度为准） |
| 5 | 不登录发送 3 条文字问题，再发第 4 条 | 前 3 条成功；第 4 条被拒绝并弹出/提示登录，额度显示 0/3 |
| 6 | 强制停止 APP 再打开，仍未登录 | 剩余仍为 0/3，计数没有因重启重置 |
| 7 | 电脑管理端“系统管理 → 试聊额度”改成 5 条 | 手机上再发一条立即成功，剩余按 `2/5` 重新计算（已用 3 条） |
| 8 | 底部导航“我的”→“注册”，注册新游客账号（密码 ≥8 位） | 注册成功自动登录；“我的”显示用户名、账号信息和换头像入口，匿名额度提示消失 |
| 9 | 登录后连续发 3 条以上文字问题 | 全部成功，不受匿名 3 条限制 |
| 10 | 登录状态下强制停止 APP 再打开 | 仍保持登录；退出后匿名额度提示恢复 |
| 11 | 未登录时点对话框的麦克风，或在路线页点讲解播放 | 不录音、不发动请求，弹出“登录后才能使用语音提问/播放讲解语音” |
| 12 | 登录后点麦克风，允许录音权限，录 3–5 秒并停止 | 出现识别文字；录音≤30 秒。识别模型未配置时显示可读错误而不是崩溃 |
| 13 | 登录后在对话页发文字问题，等待语音播放 | 如声线/供应商已配置：播放服务器音频，Live2D 口型随声音动；未配置时文字仍显示，并有可读语音失败提示 |
| 14 | 打开游客端对话/欢迎页 | Live2D 模型可见（当前景区生效形象），切换前台/后台后返回仍可用；顶部页眉和数字人悬浮标签不显示 |
| 15 | 电脑管理端“系统管理 → 游客账号”搜索第 8 步账号 | 能查到；禁用后手机重启 APP 应退出登录，重新登录提示账号已停用 |
| 16 | 管理端重置该游客密码，再在手机用旧/新密码登录 | 旧密码和旧登录态失效；新密码可登录 |
| 17 | 电脑访问管理后台（Vite `5174` 或 Tauri 管理端）并访问知识库、声音库、模型设置 | 旧管理页面仍可用；确认管理端没有在本机启动 API/数据库 |

> 第 6 步请用系统“强行停止”，不要“清除数据”；清除数据会生成新设备号，额度重新开始。
> 第 15 步如果手机只是杀进程，APP 会在下次启动调用 `/api/auth/guest/me` 时发现账号已停用并清除登录态。

## 5. 常见问题与诊断

- **手机浏览器 `/health` 打不开**：确认用了 `http://<局域网IP>:8765`、后端确实用
  `--host 0.0.0.0` 启动、防火墙规则已生效；同一 Wi-Fi 可能启用了 AP 隔离。USB 调试时可用
  `adb reverse tcp:8765 tcp:8765` 作为临时回退（服务器地址填 `http://127.0.0.1:8765`），
  但局域网验收仍应使用真实局域网 IP。
- **APP 提示“无法连接服务器”**：清除应用数据后在首次配置页核对地址没有多余空格/路径；确认
  `VV_CORS_ORIGINS` 没有把手机的来源排除（默认 `*` 允许）。
- **登录/注册报 401/403**：检查密码、账号是否被管理端禁用；重置密码或禁用会使用旧令牌失效。
- **语音接口 401**：未登录或登录已过期；游客语音入口要求登录。
- **语音 503**：服务端未启用/未配置 faster-whisper 或 TTS 声线；文字问答不受影响。
- **Live2D 白屏**：本 APK 已打包 4 款模型；若自行重新打包，先运行
  `download-avatar-models.ps1` 再 `cap sync android`。
- **Android 版本过低**：APK 最低 `minSdk 26`（Android 8.0）。
- **查看真实录音格式/网络错误**：手机开启 USB 调试，在电脑 Edge/Chrome 打开
  `chrome://inspect`，找到 VistaVoice 的 WebView；Network 面板看
  `/api/public/asr/transcribe` 上传文件的 Content-Type（WebM/OGG/MP4-M4A/WAV 均可被服务端按内容识别），
  Console 看 WebView 报错。服务端日志就是启动 uvicorn 的终端。
- **重置某个设备的匿名额度**：管理端把额度调大即可立即验证；要重新从 3 条开始，可清除 APP
  数据（换设备号）或次日自然日过期。

## 6. 记录模板

```text
设备型号：            Android 版本：        WebView 版本：
APK 构建时间：        APK 版本：1.0
服务器地址：http://____:8765        database：sqlite / postgresql
结果 1–17：通过 / 失败（失败项编号与现象）：
录音上传格式（chrome://inspect 看到）：webm / ogg / mp4 / wav
Live2D 当前形象：     平均流畅度（高/中/低）：     切后台恢复：通过/失败
语音回答播放：通过/失败（F5 本地 / 豆包 / 未配置）
备注/截图：
```
