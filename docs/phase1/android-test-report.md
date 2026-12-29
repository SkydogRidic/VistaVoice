# 第一阶段 Android 真机测试报告

> 测试时间：2026-12-29 23:00 – 2026-12-30 00:25（Asia/Shanghai）
> 测试人：DSH Agent（通过 `dsh-mobile-use@1.4.43` + ADB 操作真机）
> 对应验收项：[feature-roadmap.md](../feature-roadmap.md) 第 4 项真机验证、第 5/6 项游客账号与试聊额度。
>
> 后续变更：游客端在 2026-12-30 改版，Android 原生壳已移除整个访客页眉，登录/注册、账号信息和换头像
> 统一到下方“我的”；本报告中关于旧顶栏的修复仅作为历史记录，当前布局与复验结果见
> [app-shells.md](./app-shells.md) 与 [acceptance.md](./acceptance.md)。

## 1. 测试环境

| 项目 | 值 |
| --- | --- |
| 手机 | HONOR 70（FNE-AN00），Android 14，MagicOS |
| 屏幕/分辨率 | 1080×2400，`screen.width=360` CSS，DPR 3 |
| 系统 WebView | `com.huawei.webview` 14.0.0.370，UA 为 Chrome/99.0.4844.88（不支持 `dvh`、`:has()`） |
| ADB 序列号 | `AVKY022922012881` |
| 电脑 | Windows 10.0.26300，WLAN 连接手机热点 `HONOR 70` |
| 网络 | 电脑 `192.168.68.150/24`，手机热点接口 `192.168.68.138/24` |
| 服务端 | VistaVoice 0.3.0，临时 PostgreSQL 测试库（由 SQLite 演示库迁移），端口 8765 |
| 运行时设置 | 隔离到 `VV_RUNTIME_DIR=.runtime-temp/android-runtime`，未使用真实 LLM 密钥 |
| APK | 最终 debug APK（约 21 MB），包名 `com.vistavoice.guide` |

## 2. 连接准备与系统侧处理

1. 电脑和手机通过手机热点处于同一 `/24` 网段；移除早期 USB `adb reverse`，改用局域网地址 `http://192.168.68.150:8765`。
2. Windows 防火墙添加仅允许**本地子网**访问 TCP 8765 的入站规则 `VistaVoice LAN 8765`（热点网络为“公用”）。
3. HONOR 的 ADB Interface（WinUSB）只登记了厂商 GUID `{8a4d20a8-…}`，而 adb 只查询 Google GUID `{f72fe0d4-cbcb-407d-8814-9ed673d0dd6b}`。补登记 Google GUID 并重启该 USB 接口后，`adb devices` 识别到手机（修复前 `ADB Interface` 正常但 adb 静默为空）。
4. 手机端“USB 调试”开关开启、解锁并允许本机调试后，ADB 状态为 `device`。
5. DSH 插件：`plugin_manager install_bundle target=dsh-mobile-use@1.4.43`，状态 `enabled=true`、`application=applied`；插件使用工作区 SDK（通过 `%LOCALAPPDATA%\Android\Sdk` 目录联接暴露标准路径）。

## 3. 验收结果

| 项目 | 结果 | 证据/说明 |
| --- | --- | --- |
| APK 安装与启动 | 通过 | `adb install` 成功；首次打开出现服务器设置页 |
| APP 内配置局域网地址 + 健康检查 | 通过 | 填 `http://192.168.68.150:8765`，显示“连接成功 · API 0.3.0 · postgresql”；保存后进入游客端 |
| 服务器地址重启保持 | 通过 | 强制停止并重开 APP 不再出现服务器设置页，直接进入入口页 |
| 未登录浏览与 Live2D | 通过 | 未登录可看欢迎页、聊天、景点；Haru Live2D 模型显示。对头像区域间隔 2 秒的两张截图做像素差，变化 14,161 / 450,000 像素（3.15%），确认模型在动 |
| 匿名试聊额度 | 通过 | 聊天页显示“今日匿名试聊剩余 3/3 条”；连续 3 条后为 `0/3`，出现“登录后继续”按钮；用当前 `vv.device.id` 从手机内请求第 4 条返回 `429 {"detail":"今日匿名试聊额度已用完，请登录后继续"}` |
| 重启后匿名计数保持 | 通过 | 用完 2 条后退出再打开、进入聊天，仍为 `1/3`（同一设备号）；最终第 3 条后 `0/3` |
| 自然日切换 | 通过（跨零点实测） | 12-29 用满 3 条；12-30 00:00 后新请求按新一天计数，显示 `1/3`。`trial_usage` 同时存在 `2026-12-29 used=3` 与 `2026-12-30 used=1` 两条记录 |
| 游客注册/登录 | 通过 | 通过 APP 内弹窗注册 `phone_e2e_1006` / `phone_e2e_1006@example.com`，注册成功自动登录；顶栏显示用户名，匿名额度提示消失 |
| 登录后不受匿名额度限制 | 通过 | 匿名额度 `0/3` 时仍可发送文字问题并得到回答；手机内带游客令牌请求 `/api/public/trial/quota` 返回 `logged_in:true, limited:false` |
| 登录态/服务器地址重启保持 | 通过 | 强停后重开，无需重新登录，顶栏仍显示用户名 |
| 未登录语音入口拦截 | 通过 | 未登录点麦克风弹出“登录游客账号”登录弹窗，不进入录音；未登录 `GET/POST` 语音接口由后端 401 兜底 |
| 管理端游客账号搜索 | 通过 | 管理员 API `GET /api/admin/guest-users?q=phone_e2e_1006` 返回该账号；Tauri/浏览器管理页面的“系统管理 → 游客账号”使用同一接口 |
| 管理端修改试聊额度即时生效 | 通过 | API 将每日额度改为 5 后，手机退出登录再进入聊天显示 `剩余 2/5 条`（此前当天已用 3 条，新额度立即按 5 计算） |
| 管理端禁用账号 | 通过 | 禁用后强停手机 APP 再打开自动回到未登录；用原密码登录提示“账号已停用” |
| 管理端启用并重置密码 | 通过 | 重新启用并重置密码后，旧密码登录提示“账号或密码错误”；新密码 `NewPhonePass123` 登录成功 |
| 登录后文字问答 | 通过 | 收到服务器抽取式回答（测试运行时未配置 LLM，不影响链路）；长时间未出现原生崩溃 |
| 麦克风权限与录音 | 通过（修复后） | 点击“开始录音”弹出系统麦克风授权；授权后成功录音（实测 12.3 秒 / 9.3 秒两段）；停止后调用 `/api/public/asr/transcribe` 返回 200 |
| 服务器 ASR 识别 | 通过 | 第一段录音识别出文本 `hello`（写入识别结果输入框）；第二段 9.3 秒静音返回“没有识别到清晰语音，请重新录音或直接用文字输入。”——可读错误，不崩溃 |
| 录音格式 | 通过 | 录音 `Blob` 实际类型为 `audio/webm`、约 60 KB；服务端按内容解码并完成转写 |
| TTS 回答语音播放 | 未验证 | 测试运行时隔离了语音供应商配置，`POST /api/public/voice/audio` 返回 503；前端保留文字回答并给出可读错误。真实声线播放需在管理端配置 F5 本地 worker 或豆包凭据后复测 |
| Live2D 流畅度/帧率 | 未量化 | 视觉与像素差确认模型渲染、持续动画；未做帧率仪器测量 |

## 4. 真机暴露并已修复的问题

1. **旧版 WebView 不支持 `dvh`**：HONOR 系统 WebView 是 Chrome 99，`[data-page=chat]` 的 `height:100dvh` 被忽略，聊天面板在 DOM 中只剩 `2px` 高。已在所有 `dvh` 前增加 `vh` 回退（`frontend/src/visitor.css`、`frontend/src/styles.css`），并加静态回归测试 `frontend/src/viewport-css.test.ts`。
2. **固定底栏落在视觉视口外**：Chrome 99 的 fixed 定位基于 layout viewport（421 CSS），而视觉宽度为 360，导致底部导航不可见。移动端导航改用 `width:100vw; max-width:100vw`；对不支持 `dvh` 的浏览器用 `@supports not (height:100dvh)` 将底栏改为 `top: calc(100vh - var(--foot))`。
3. **弹窗遮罩过宽裁切右侧**：`.modal-backdrop` 的 `inset:0` 宽度为 layout viewport，弹窗右边被裁。改为 `width:100vw; max-width:100vw` 后弹窗宽度回到 320 CSS 并完整居中。
4. **登录后访客顶栏溢出**：新增用户名/退出后 header-actions 右边界到 494 CSS，景区选择被挤出屏幕。移动端收紧 actions、截断用户名、隐藏“管理后台”图标入口并保留服务器设置图标。修复后 `innerWidth=360`、`scale=1`，header 宽 360。
5. **录音权限桥被拒绝**：Capacitor `onPermissionRequest` 同时请求 `MODIFY_AUDIO_SETTINGS`（普通权限）与 `RECORD_AUDIO`；原 AndroidManifest 未声明前者，导致 `RECORD_AUDIO` 已授予但 getUserMedia 仍被拒绝。已在 `AndroidManifest.xml` 补齐 `MODIFY_AUDIO_SETTINGS`，并把面向桌面浏览器的错误文案改为通用说明。
6. **`VV_RUNTIME_DIR` 未覆盖 yaml**：`config.yaml` 的 `runtime_dir: data` 优先于环境变量，导致测试时误读正式 `runtime_settings.json`。已修正为环境变量优先，并增加单测。

## 5. 仍需补做的项

- 配置真实 F5-TTS worker 或豆包凭据后，复测“登录 → 提问 → 服务器合成 → 播放 → 口型”；本次仅验证了无供应商时的可读失败与文字降级。
- 录音回放在本机华为 WebView 中 `<audio>` 报“无法播放媒体”，但 `audio/webm` 上传后 ASR 能正确解码；如产品要求本地回放，应换用可播放容器或在客户端转码。
- 4 款 Live2D 全部切换与低端机帧率/发热测量尚未覆盖（本次只验证当前生效 Haru 模型渲染与动画）。
- 用新版本 Android System WebView 复测（推荐），确认回退样式不影响现代浏览器。

## 6. 截图

- [欢迎页与 Live2D](android-test-01-welcome.png)
- [修复后的匿名聊天与额度](android-test-04-chat-final.png)
- [登录后顶栏修复的聊天页](android-test-09-final-chat.png)
- [登录欢迎页](android-test-05-logged-in-welcome.png)
- [语音识别完成/失败状态](android-test-06-voice-recognized.png)（该截图为弹窗宽度修复前拍摄；最终样式见报告第 4 节）

## 7. 环境变更与清理

- 手机端：安装最终 debug APK（包名 `com.vistavoice.guide`）；保留测试账号 `phone_e2e_1006`（仅存在于临时 PostgreSQL 测试库）。
- DSH：安装并启用 `dsh-mobile-use@1.4.43`；`adb` 路径通过标准 SDK 目录联接解析。
- Windows：注册表为 HONOR ADB Interface 补登记 Google GUID（原值备份在 `.runtime-temp/adb-guid-backup.json`）；新增本地子网 TCP 8765 防火墙规则 `VistaVoice LAN 8765`。
- 临时 `verifier_verify_adb_installs` 已恢复为未设置（null）。
- 测试后端与临时 PostgreSQL 在测试结束后停止；不修改工作区 `backend/data/xiaojuan.db`。
