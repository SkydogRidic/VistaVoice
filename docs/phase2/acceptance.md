# 第二阶段验收清单

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第 7–14 项。
> 自动化结果为本机 2026-12-30 验证记录；PostgreSQL 专属用例需设置 `VV_TEST_PG_URL`。

## 0. 自动化回归

```powershell
cd backend
..\.venv\Scripts\python.exe -m pytest -q

cd ..\frontend
cmd /c "npm run typecheck"
cmd /c "npm test"
$env:TEMP = (Resolve-Path ..\.runtime-temp).Path; $env:TMP = $env:TEMP
cmd /c "npm run build"
```

结果：

- 后端（SQLite）：`180 passed, 2 skipped`（2 项为 PostgreSQL 专属测试，未设置 `VV_TEST_PG_URL` 时跳过）；
- 后端（PostgreSQL 16，测试用容器由 WSL Docker 提供，项目服务端仍按 Linux 部署设计）：
  设置 `VV_TEST_PG_URL=postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice_test` 后
  `182 passed`；
- Alembic 真实库演练：在 `vistavoice` 库执行 `upgrade head` → `downgrade 0001_initial_schema`
  → `upgrade head` 成功；当前 `alembic_version=0002_phase2_guide`，
  `guest_guide_config` 与 `idx_guest_guide_area`/`idx_qa_guest_area` 均存在；
- 前端：`typecheck` 通过；Vitest 6 个文件 30 项全部通过（含“我的导游”本机选择/失效回退测试）；Vite 生产构建通过
  （本机系统 TEMP 不可写时需把 `TEMP/TMP` 指到项目内可写目录，属已知环境问题）；
- OpenAPI：`backend/scripts/export_openapi.py` 重新导出 `docs/phase2/openapi.json`（103 条路径），
  `frontend` 的 `npm run generate:api` 重新生成 `src/api/schema.d.ts`；
- 新增第二阶段测试 `backend/tests/test_phase2_guide.py`（7 项）覆盖：景区背景/主题与媒体缓存头、
  目录启停与默认组合校验/自动修复、性格 CRUD 与对话提示词叠加、游客配置跨设备恢复与非法组合拒绝、
  声线用途/启停/试听与 TTS Provider、账号历史隔离与匿名不并入、公开选项不泄露密钥/样本。
- 浏览器 UI 冒烟：后端（临时 SQLite）+ 前端 preview 启动后执行
  `node test/phase2-ui-check.mjs`（430px 移动视口）通过：管理端创建景区、保存主题色、上传并预览背景、
  查看形象/性格/可用范围；游客端登录后进入“我的导游”选择 Mark + 活泼小伙伴并保存，刷新后恢复；
  首页 CSS 变量应用 `--pine=#336699` 与 `/media/areas/...` 背景；对话发送“你好”后历史接口有记录，
  刷新页面自动恢复该轮对话；无 console/page error；
- 旧库迁移演练：复制本机演示库 `backend/data/xiaojuan.db` 为临时库后启动 `init_db()`，新增列/表补齐，
  4 款形象与 3 条预置性格均在，已有景区可用形象完整（不触碰原演示库）。
- Android 真机（HONOR 70 / Android 14 / WebView 14.0.0.370）：安装最新 debug APK 后完成
  “登录 → 我的导游选择 Mark + 活泼小伙伴 + F5 声线 → 保存 → 重开 APP 恢复 → 背景/主题与 Live2D →
  F5 声线试听 → 文本 SSE 问答 → 重开 APP 自动恢复账号历史”全路径；另验证匿名只存本机、
  登录后自动同步到无配置账号、豆包声线较长文本返回 `audio/mpeg`。记录见
  [android-test-report.md](./android-test-report.md)，截图见 `docs/phase2/android-phase2-*.png`。

## 1. 景区背景、主题与游客端展示（第 7 项）

- [ ] 管理端「景区与素材 → 景区背景与主题」可新增景区、编辑名称/标签/等级/简介；
- [ ] 上传/替换背景图后预览立即更新；删除后游客端回退通用背景；
- [ ] 主题色保存为 `#RRGGBB`，游客端首页底色/主色随景区变化；清空后使用内置主题；
- [ ] 背景图 URL 为 `/media/...` 或 `VV_PUBLIC_BASE_URL` 前缀，不含本机文件路径/`127.0.0.1`；
- [ ] `GET /api/public/scenes` 的 `background_url/theme_color` 与管理端一致。

## 2. 形象目录（第 8 项）

- [ ] 管理端「形象目录」展示 4 款官方形象，可启停、排序、改名称/描述/缩略图；
- [ ] 无上传自定义模型入口；
- [ ] 停用形象后 `guide-options.avatars` 不再包含它，相关景区默认形象自动切换；
- [ ] 至少保留一款启用形象（停用最后一款返回 409）。

## 3. 性格目录（第 9 项）

- [ ] 管理端「性格目录」可新增/编辑/删除/启停/排序，预置性格不可删除但可停用；
- [ ] 游客端「我的导游」展示本景区可用性格卡片；
- [ ] 选择不同性格后对话：服务端读取该性格提示词并叠加全局讲解/安全规则；
  停用后不可选，提示词不出现在公开接口响应中。

## 4. 声线目录与 TTS Provider（第 10 项）

- [ ] 声音库既有创建/导入/克隆/检查/试听/激活/删除可用；新增启停与用途标识；
- [ ] 本机 F5 声线标「本机测试」，豆包标「对外/手动验证」；
- [ ] 停用声线不出现在 `guide-options.voices`，相关景区默认声线自动切换；
- [ ] 登录游客在「我的导游」可试听景区可用声线（`POST /api/public/voice/sample` 返回真实音频）；
- [ ] 响应/日志不包含供应商密钥、样本本地路径。

## 5. 景区可用范围与默认组合（第 11 项）

- [ ] 管理端「景区可用范围与默认组合」勾选形象/声线/性格并设置默认组合；
- [ ] 默认项未勾选、已停用、声线未就绪或请求体非法时保存失败并给出中文原因，原配置不变；
- [ ] 管理端修改后游客端重新进入/刷新即可见；
- [ ] 每个有可用素材的景区始终有合法默认组合（停用/删除后自动修复）。

## 6. 游客选景区与“我的导游”（第 12 项）

- [ ] 游客端首页/我的页可进入 `/visitor/guide`，页内切换景区后展示该景区可用素材；
- [ ] 任选合法形象+声线+性格 → 保存 → 首页/对话使用所选形象与性格；
- [ ] 未登录保存只写 `localStorage`（`xj.guide.<area>`），无服务器配置；
- [ ] 登录后若账号已有配置则沿用；账号无配置则本机临时选择自动同步到账号；
- [ ] 同一账号换设备登录，配置一致；非法组合服务端 `422`。

## 7. Live2D 数字人舞台（第 13 项）

- [ ] 4 款官方形象可在首页/对话/我的导游页显示与切换，切换时销毁旧渲染器；
- [ ] 竖屏/刘海/不同比例下舞台布局正常（沿用第一阶段安全区与竖屏适配）；
- [ ] 低端机（低核心数/低内存/减少动态效果）降低帧率与分辨率；不支持 WebGL 或加载失败回退静态预览图；
- [ ] 客户端不请求服务器渲染画面，不调用本地 LLM/ASR/TTS；
- [ ] 预留音频驱动口型接口（沿用 `SpeakPayload` 与 Live2D 音频能量驱动）。

## 8. 文本对话与聊天记录（第 14 项）

- [ ] 游客端文本提问 → SSE 流式回答 → 引用/来源展示正常；
- [ ] 修改所选性格/景区默认后，下一轮对话使用对应性格提示词与景区资料范围；
- [ ] 未登录第 4 条文字提问被拒并引导登录（额度规则仍生效）；
- [ ] 登录用户重开 APP/换设备后，聊天页自动恢复最近一段历史；「历史」弹窗可浏览/切换/删除会话；
- [ ] 匿名试聊不出现在任何账号历史；其他账号无法读取或删除该会话；
- [ ] `qa_log` 中登录问答记录 `guest_user_id` 与所选 `avatar_id/voice_id/persona_id`。

## 9. 完整路径验收（人工）

1. 启动后端（SQLite 或 PostgreSQL）与前端，管理端登录；
2. 「景区与素材」配置一个景区：背景、主题色、可用形象/声线/性格、默认组合；
3. 游客端注册/登录 → 选景区 → 进入「我的导游」→ 选形象/声线/性格 → 保存；
4. 首页确认背景/主题/所选 Live2D 形象；对话页发文字问题，确认流式回答、引用与所选性格；
5. 关闭并重开 APP/浏览器（或另一浏览器窗口登录同账号），确认角色配置与聊天历史仍在；
6. 退出登录，确认匿名浏览与每日试聊额度仍生效、匿名记录不进入账号历史；
7. 管理端再次修改背景/目录/默认值，游客端刷新后可见。

## 10. 已知环境说明

- PostgreSQL 专属测试与 Alembic 迁移演练需可用的 Docker/PostgreSQL；迁移/回滚步骤见
  [data-model.md](./data-model.md)。
- Android 真机上的 Live2D 降级与声线试听需要在设备上复验（构建与连接方式沿用第一阶段
  [app-shells.md](../phase1/app-shells.md)）。**已复验**：2026-12-30 完成声线试听/F5 合成、
  Live2D 显示切换、角色配置与账号历史真机路径（见 [android-test-report.md](./android-test-report.md)）；
  低端机降级与 WebGL 失败回退未在真实低端设备上复验。
