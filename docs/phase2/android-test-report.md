# 第二阶段 Android 真机验证记录

> 日期：2026-12-30
> 设备：HONOR 70（FNE-AN00），Android 14（SDK 34），`com.huawei.webview 14.0.0.370`
> 应用：`com.vistavoice.guide` debug APK（由 `apps/mobile` + 最新 `frontend/dist` 构建）
> 服务端：Windows 本机运行 FastAPI，连接 Docker 中的 PostgreSQL 16；数据库为
> `postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice`，
> `PUBLIC_BASE_URL=http://192.168.68.150:8765`，手机与电脑同一局域网。
> 说明：Docker 只是本机测试环境（WSL Ubuntu 中已有 Docker Engine 29.1.3，补充安装 compose 插件），
> 未改变项目“服务端部署在 Linux、管理端在 Windows”的设计；WSL 中仅运行 PostgreSQL 容器。

## 1. 连接与驱动

- 初始 Windows 只识别手机为 WPD/MTP，`HDB Interface` 为黄色感叹号，`adb devices` 为空。
- 下载官方 Honor Suite 11.0.0.736，提取 `driver/new/Driver/X64` 下的
  `hn_gohdb.inf`、`hn_usbccgpfilter.inf` 并用 `pnputil /add-driver ... /install` 安装；
  重启 USB 复合设备后 `Honor HDB Interface` 正常。
- 手机开启 USB 调试并重新插拔/授权后出现 `ADB Interface`，设备序列号 `AVKY022922012881` 上线。
- ADB 使用 `.runtime-temp/android-sdk/platform-tools/adb.exe`；因系统 TEMP 不可写，
  启动 adb server 时把 `TEMP/TMP` 指到项目内 `.runtime-temp`。

## 2. 验证结果

| 项目 | 结果 |
| --- | --- |
| 安装 APK | `adb install -r` 成功，首屏正常进入游客端 |
| App 内服务器地址 | 沿用本机保存的 `http://192.168.68.150:8765`，连到 PostgreSQL 后端；`/health` 返回 `database=postgresql` |
| 景区背景/主题 | 管理端为 `lingshan` 上传 `ling.webp` 并设置主题色 `#2f6b5e`，手机首屏与对话页显示该背景与主色 |
| 4 款形象目录 / 我的导游 | 进入 `/visitor/guide`，展示 Haru/Hiyori/Natori/Mark、3 条性格与可用声线；选择 Mark + 活泼小伙伴 + 小娟 F5 声线保存 |
| 账号配置 | 保存后服务端 `GET /api/public/areas/lingshan/guide-config` 返回 `source="account", saved=true`，三项与选择一致 |
| 重开 APP | `am force-stop` 后重新启动，登录态、我的导游组合、所选形象仍恢复（截图 `android-phase2-guide.png`） |
| Live2D | `canvas.live2d-canvas` 存在，`dataset.rendererReady=true`、`quality=high`，无静态回退；Mark/Hiyori 形象可见并切换 |
| 声线试听（F5） | 在“我的导游”点 F5 声线的“试听”，按钮变为“停止”；本机 worker 日志出现 `synth 19 chars -> 3.3s` 与 `POST /synthesize 200`，播放结束后按钮恢复“试听” |
| 声线试听（豆包） | 用游客令牌调用 `/api/public/voice/sample`（X-Juan，较长问候语）返回 `200 audio/mpeg 37293 bytes`；过短文本“你好”返回供应商可读错误 `502 No readable text!` |
| 文本对话 / SSE | 提问“灵山大佛有多高？”收到流式回答（88 米/主体 79 米/莲花瓣 9 米/总高 101.5 米等）及可点击引用来源 |
| 账号聊天历史 | `GET /api/public/chat/history?area_id=lingshan` 返回 1 轮；`am force-stop` 重启后进入对话页自动恢复该轮；历史弹窗显示“1 轮 · 当前对话 · 删除” |
| 欢迎语与所选导游一致 | 修复前对话欢迎语仍读旧 `avatar_config` 的“小娟”；修正为按当前导游组合生成后重打 APK，Mark + 活泼小伙伴时显示“AI 导游 Mark，今天由「活泼小伙伴」陪你聊” |
| 匿名临时选择 | 清除登录态后选择 Hiyori + 博学考据派保存：只写 `localStorage['xj.guide.lingshan']`，服务端匿名 `guide-config` 仍为 `source=default, saved=false` |
| 登录后同步临时选择 | 用一个没有该景区配置的账号登录后，本机临时选择自动 PUT 到账号；服务端返回 `source=account, saved=true`（Hiyori/博学考据派/F5），本机 `xj.guide.lingshan` 已清除 |

截图：

- [android-phase2-welcome.png](./android-phase2-welcome.png)：景区背景/主题、Haru Live2D、我的导游入口
- [android-phase2-guide.png](./android-phase2-guide.png)：我的导游保存结果与 Hiyori 形象
- [android-phase2-voice-audition.png](./android-phase2-voice-audition.png)：声线目录（Mr.White / X-Juan / 小娟 F5）与试听按钮
- [android-phase2-chat-history.png](./android-phase2-chat-history.png)：重开 APP 后自动恢复的账号对话与引用

## 3. 未在真机复验/已知事项

- 低端机降帧/降分辨率与 WebGL 失败静态回退逻辑已实现，但本机为高性能机型且 WebGL 正常，
  未在真实低端机/禁用 WebGL 场景复验；
- 对话页自动播放“回答语音”仍使用既有 `/voice/audio`（绑定旧形象配置），第二阶段
  我的导游的声线试听独立可用；按路线图回答语音合成与语音输入在第三阶段统一接入所选声线；
- 正式 release APK、签名、图标与 HTTPS 打包在第四阶段处理。
