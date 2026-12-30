# 第一阶段验收清单

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第 1–6 项。
> 每项给出可重复执行的命令/步骤，当前状态在“结果”列记录。

## 0. 自动化回归

```powershell
# 后端（含第一阶段新增测试）
cd backend
..\.venv\Scripts\python.exe -m pytest -q

# 前端
cd ..\frontend
npm run typecheck
npm test
npm run build
# 可选：后端与前端 preview 启动后，用 Edge 跑第一阶段 UI 冒烟（会创建测试景区/文档/游客）
node test\phase1-ui-check.mjs

# 可选 PostgreSQL 集成
cd ..\backend
$env:VV_TEST_PG_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice_test"
..\.venv\Scripts\python.exe -m pytest -q tests\test_postgres_integration.py
```

结果（本机验证）：

- SQLite：`173 passed, 2 skipped`（PostgreSQL 专属测试按环境变量跳过）；
- PostgreSQL：设置 `VV_TEST_PG_URL` 后 `175 passed`（含真实 PostgreSQL 的账号/并发/兼容层测试）；
- 前端：`typecheck` 通过，Vitest 27 项通过，Vite 构建通过；
- 浏览器 UI 冒烟：Edge headless 运行 `frontend/test/phase1-ui-check.mjs` 通过（430px 移动视口：
  页眉与悬浮标签隐藏、首页新问候文案、底部 5 项导航、「我的」页游客注册登录、景区头像与
  自行上传照片（压缩后刷新保持）、登录弹窗控件不重叠、匿名额度提示消失；另含原生壳模拟
  （360px 宽，可视高度 480/330px）下聊天保持单列、收起数字人/底栏，以及服务器健康检查、
  管理端游客账号搜索与试聊额度页），
  无 console/page error；
- APP 壳：Android debug APK 与 Tauri NSIS 调试安装包均实际构建成功（见
  [app-shells.md](./app-shells.md)）；
- Android 真机：HONOR 70（Android 14、Huawei WebView 14 / Chrome 99）完成局域网连接、
  匿名额度、注册登录、管理端禁用/重置密码、录音与 ASR 验证；结果与后续项见
  [android-test-report.md](./android-test-report.md)；
- Android 游客端改版真机复验（2026-12-30）：原生壳内页眉/logo/管理端与服务器入口隐藏，
  底部「我的」支持登录、查看账号信息与换头像（重启保持），登录弹窗字段/按钮间距 14–16px，
  数字人标签隐藏；横竖屏均保持底部导航；输入法弹起后保持单列并收起数字人/底栏
  （HONOR 70 真机复验：可视区 360×492，聊天面板 360×492，无横向溢出，键盘收起后恢复）；
  自行上传头像照片经系统相册选择、JPEG 压缩、强制停止应用后重启保持通过（Edge headless
  原生壳模拟亦通过）；
- 迁移演练：本地演示库 `xiaojuan.db` 迁移到 PostgreSQL，74 个抽样字段核对 0 不一致，
  重复执行插入 0 行；报告见 [migration-report.json](./migration-report.json)。

## 1. 数据与契约

- [ ] `docs/phase1/openapi.json` 保持第一阶段冻结基线（92 条路径）；第二阶段起 `backend/scripts/export_openapi.py` 导出当前契约到 `docs/phase2/openapi.json`；
- [ ] `frontend/src/api/schema.d.ts` 由 OpenAPI 生成且为最新；
- [ ] 新字段/枚举/错误码与 [contracts.md](./contracts.md) 一致；
- [ ] PostgreSQL 表约束与 [data-model.md](./data-model.md) 一致。

## 2. PostgreSQL 与迁移

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\dev\postgres-compose.ps1
cd backend
$env:VV_DATABASE_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice"
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py --dry-run
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py --report migration-report.json
```

- [ ] `GET /health` → `database: "postgresql"`；
- [ ] 旧管理员可登录，知识库/检索/路线/上传媒体可用；
- [ ] 迁移报告无抽样不一致，行数核对通过；
- [ ] 重复执行迁移不重复写入；
- [ ] 已有源 SQLite 备份与目标 `pg_dump` 备份；按 [postgres.md](./postgres.md) 可回滚。

## 3. 配置与局域网

- [ ] `VV_HOST=0.0.0.0` 或 `config.yaml` 默认监听，改用 `VV_PORT/VV_HOST/VV_DATABASE_URL/...` 不需要改代码；
- [ ] 另一台局域网设备 `curl http://<LAN-IP>:8765/health` 成功；
- [ ] 响应中的资源/媒体地址为 `VV_PUBLIC_BASE_URL` 前缀或相对路径，无 `127.0.0.1` 硬编码；
- [ ] `VV_CORS_ORIGINS` 改为具体来源并重启后只允许该来源。

## 4. APP 壳

- [ ] `apps/mobile` 可构建 debug APK（或至少 `npm run sync:android` 成功）；
- [ ] 安装后首次打开出现服务器设置页，填入 `http://<LAN-IP>:8765` 检查连通性并保存；
- [ ] 重启 APP 后服务器地址、游客登录态、设备号仍在；
- [ ] Tauri 管理端启动后能登录、打开知识库/声音库/模型设置/系统管理等原页面；
- [ ] CORS 预检与鉴权头正常；管理端不在本机启动 API/数据库。

## 5. 游客账号与隔离

```powershell
$base = "http://<LAN-IP>:8765"
Invoke-RestMethod "$base/api/auth/guest/register" -Method Post -ContentType 'application/json' `
  -Body '{"username":"accept01","email":"accept01@example.com","password":"acceptpass1"}'
```

- [ ] 注册 → 登录 → `/me` → 刷新（旧刷新令牌失效）→ 登出（旧访问令牌失效）全链路通过；
- [ ] 连续 5 次错误密码锁定 15 分钟；禁用账号不能登录且旧令牌失效；
- [ ] 管理员重置密码后旧密码失败、新密码成功、旧令牌失效；
- [ ] 游客令牌访问 `/api/admin/*` 返回 401；管理员令牌访问 `/api/auth/guest/me` 返回 401；
- [ ] 管理端“系统管理 → 游客账号”可搜索、禁用/启用、重置密码。

## 6. 匿名浏览与试聊额度

- [ ] 未登录访问 `/api/public/areas`、景点、知识块、搜索可正常返回；
- [ ] 管理端“系统管理 → 试聊额度”设置 3；同一设备/IP 第 1–3 次 `/api/public/ask` 成功，第 4 次返回 429 且提示登录；
- [ ] `GET /api/public/trial/quota` 剩余数随请求递减，APP/Chat 页显示“今日匿名试聊剩余 X/3 条”与登录按钮；
- [ ] 重启 APP/重新打开浏览器计数不重置；并发 12 个请求只成功 5 个（额度 5 的自动化测试）；
- [ ] 后台把额度改为 5 后新请求立即按 5 判断；
- [ ] 登录游客不受额度限制；
- [ ] 未登录请求 `/api/public/asr/transcribe`、`/voice/audio`、`/voice/preview` 返回 401；登录后可调用；
- [ ] 匿名试聊问答不写入游客账号历史（当前 `qa_log` 不写 `guest_user_id`，第二阶段再接入账号历史）。

## 7. 真机验证（待有 Android 设备时补做）

详细操作步骤、命令、验收清单与记录模板见
[android-manual-check.md](./android-manual-check.md)。

2026-12-30 已在 HONOR 70（Android 14，Huawei WebView 14 / Chrome 99）上完成一轮真机验证，
结果、暴露并修复的问题以及仍需补做的 TTS 播放/帧率项见
[android-test-report.md](./android-test-report.md)。

- [ ] Android WebView WebGL2/Live2D 显示 4 款形象，切后台恢复，低端机降级策略在第二阶段实现；
- [ ] 录音权限弹窗、录音格式、上传识别、音频播放、首次交互解锁；
- [ ] 有线/无线局域网下 `10.0.2.2`（模拟器）与真实 LAN IP（真机）连通；
- [ ] Tauri WebView2 访问远程 API 的 CORS 预检与登录态；
- [ ] 记录设备型号、Android 版本、WebView 版本、帧率与格式结论。
