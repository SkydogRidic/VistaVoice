# 第三阶段验收清单

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第 15–21 项。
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

- 后端（SQLite）：`189 passed, 2 skipped`（2 项为 PostgreSQL 专属测试，未设置
  `VV_TEST_PG_URL` 时跳过；较第二阶段新增 9 项，见 `backend/tests/test_phase3_voice_import.py`）；
- 前端：`typecheck` 通过；Vitest 6 个文件 30 项全部通过；Vite 生产构建通过；
- OpenAPI：`backend/scripts/export_openapi.py` 重新导出
  [openapi.json](./openapi.json)（118 条路径，第二阶段 103 条）；
  `frontend` 的 `npm run generate:api` 重新生成 `src/api/schema.d.ts`；
- 新增后端测试（9 项）覆盖：
  1. 登录游客/匿名设备的路线与手动/按路线定位记录归属、`routes/mine` 与
     `locate/history` 隔离、登录后选定匿名路线归属账号；
  2. ASR 必须登录、魔数识别（WAV/WebM 等）、非法格式、超时长、成功返回 `text/format/bytes`；
  3. 回答语音使用“我的导游”所选声线（而非旧形象绑定声线）、超长句末截断响应头、
     景区外声线拒绝、停用声线自动回退并拒绝显式使用、供应商失败返回可读错误 + `Retry-After`；
  4. 文本限长、瞬时 502 重试、F5 并发队列超时 503、豆包读取超时 504；
  5. `.docx/.xlsx/.csv/.md/.txt` 与文本层 `.pdf` 上传解析与类型识别；`.doc/.xls`、
     不支持类型、空文件、伪造 Office、二进制文本、扫描版 PDF、行为 Excel 在上传阶段被拒且
     不产生任务/草稿；同内容重复上传复用任务；
  6. LLM 草稿生成（知识块/景点/演出）与校验（缺字段、非法时间、未知景点、同任务重名）、
     发布前阻断、编辑修正、发布写入知识文档/知识块/景点/演出并向量化、
     公开检索与路线能用到新资料、重复发布幂等、发布时间/发布人记录；
  7. 知识块拆分/合并/丢弃/恢复、失败任务（未配置大模型）可读原因与重试；
  8. 发布中途失败（景点编号冲突）整体回滚，草稿仍待审；改名后可正常发布；
- 浏览器 UI 冒烟（真实 FastAPI + 临时 SQLite + 前端 preview；LLM/ASR/TTS 用测试替身）：
  执行 `node test/phase3-ui-check.mjs` 通过：
  - 管理端 `/admin/imports`：选景区上传 `.txt` → 后台 worker 生成 3 条草稿（知识块/景点/演出）
    → 点击“发布全部待审草稿”确认 → 页面显示已发布；接口核对任务已发布、无待审草稿、
    公开检索命中新知识块；
  - 游客端（430px 移动视口）：`/visitor/route` 登录态生成路线、选择路线、从“最近路线”
    恢复并播放服务器回答语音接口；`/visitor/locate` 选择最近路线按路线定位成功并显示
    “最近定位”；`/visitor/chat` 发送文字问题收到回答；回答语音接口返回 `audio/*`，
    ASR 接口收到 WAV 返回识别文字；无 console/page error；
  - 截图见 [phase3-admin-imports.png](./phase3-admin-imports.png)、
    [phase3-visitor-route.png](./phase3-visitor-route.png)、
    [phase3-visitor-locate.png](./phase3-visitor-locate.png)、
    [phase3-visitor-chat.png](./phase3-visitor-chat.png)。
    复跑方式（替身后端固定返回“冒烟大佛”草稿/识别文字/WAV 音频，便于断言）：

    ```powershell
    # 终端 1（项目根目录）
    .venv\Scripts\python.exe backend\scripts\phase3_smoke_server.py
    # 终端 2（先构建）
    cd frontend ; npm run build ; npm run preview -- --port 4174
    # 终端 3
    cd frontend
    $env:API_URL='http://127.0.0.1:8799'; $env:BASE_URL='http://127.0.0.1:4174'
    node test/phase3-ui-check.mjs
    ```

    脚本只会替身 LLM/ASR/TTS 三个外部依赖；FastAPI 路由、SQLite、后台 worker、
    发布事务与前端页面均为真实实现。

## 1. 路线推荐与手动“我在哪个景点”（第 15 项）

- [x] 无地图/GPS：不新增地图页面、坐标、定位权限申请或地图 SDK；
- [x] 路线推荐、选择、讲解、状态接口保持可用（既有测试继续通过）；
- [x] 手动选择、扫码内容、按路线顺序三种定位方式可用；不可用时盲导回退第一站；
- [x] 路线 `route_plan` 记录写入 `guest_user_id`/`device_id`；定位记录写入 `locate_log`；
- [x] 登录游客跨设备用 `GET /api/public/routes/mine`、`GET /api/public/locate/history` 找回；
  匿名按 `X-Device-Id` 找回；不同账号/设备互不可见；
- [x] 游客端路线页显示“最近路线”并可恢复上次讲解进度；探索页“按路线定位”改为选择最近路线。

## 2. 服务器端语音识别 ASR（第 16 项）

- [x] `faster-whisper` 在服务器转写；客户端不执行本地识别；
- [x] 接受 WAV/WebM/OGG/MP4/M4A/MP3（魔数识别）；≤ 20 MiB；≤ 30 秒（配置可调）；
- [x] 仅登录游客可调用；未登录 401；非法格式/超限/超时长 422 可读错误；
- [x] 模型未启用/未找到返回 503 可读错误；成功返回 `text/language/duration_sec/took_ms/format/bytes`。

## 3. 服务器端语音合成与回答语音（第 17 项）

- [x] `POST /api/public/voice/answer` 按游客当前声线（账号配置 > 景区默认）合成；
- [x] 按声线 provider 分发本机 F5-TTS（本机测试，audio/wav）与豆包（对外/手动验证，audio/mpeg）；
- [x] 文本长度上限（默认 600 字，超长句末截断并返回 `X-VistaVoice-Truncated`）；
- [x] 超时（豆包 60s / F5 180s 可配）、瞬时错误重试（默认 1 次）、F5 并发队列与等待超时 503；
- [x] 供应商失败返回可读 JSON 错误与 `Retry-After`，不返回伪造/空音频；密钥只保存在服务器；
- [x] 声线试听接口复用同一套超时/重试/队列，既有 `/voice/audio` 保留兼容。
- [ ] 真实 F5 worker 与豆包凭证的手动验证（本机有真实 worker/凭证时按 3.2 步骤复验；
      本次自动化用测试替身验证协议、错误映射与队列/重试逻辑）。

## 4. 游客语音输入、播放与口型（第 18 项）

- [x] 按键说话：录音 → 上传服务器 ASR → 可编辑识别文本 → 发送提问 → SSE 回答 →
      服务器回答语音 → 播放并驱动 Live2D 口型（沿用音频能量驱动 `ParamMouthOpenY`）；
- [x] 未登录不能录音/播放语音（客户端提示登录，服务端 401）；
- [x] 录音取消、重试、权限拒绝、无设备/占用、30 秒上限、识别/合成失败都有中文提示；
- [x] 回答文字与语音同步：音频真正开始播放时才揭开答案文本；合成失败仍显示文字并可重播；
- [x] 首次自动播放被浏览器拦截时提示点击“再听一遍”；
- [x] 路线讲解播放器改用 `/voice/answer` 并携带当前所选声线；
- [ ] 目标 Android 真机完整语音链路复验（构建/连接沿用 [../phase1/app-shells.md](../phase1/app-shells.md)；
      本次未连接真机）。

## 5. 资料上传、解析与类型识别（第 19 项）

- [x] 管理端新增「资料导入」页（`/admin/imports`）：先选景区再上传；
- [x] 支持 `.docx/.xlsx/.csv/.md/.txt` 与带文本层 `.pdf`，自动识别资料类型
      （结构化/长文档）、保存原始文件与 SHA-256；
- [x] 校验文件类型与大小；旧 `.doc/.xls`、扫描版/加密 PDF、损坏文件、行为 Excel
      给出明确中文提示，且不产生脏任务/脏草稿；
- [x] 任务状态与进度可见（排队/解析/生成草稿/待审核/已发布/失败 + 百分比 + 失败原因）；
- [x] 游客行为 Excel 继续走现有知识库明细表专用入口，不进入自动导入。

## 6. LLM 抽取与草稿生成（第 20 项）

- [x] 服务器端配置的 LLM 从解析内容生成知识块、景点、演出场次草稿；
- [x] 字段校验（缺失/非法/超长/景点不存在/同任务重名）在草稿上标出；
- [x] 草稿保留来源任务/文件与所属景区；任务可重试，重试只清理旧待审草稿，不重复已发布数据；
- [x] LLM 未配置/失败/输出不合格时任务失败并写明原因；模型配置只在服务器；
- [x] 只生成草稿，没有自动入库/自动发布路径；
- [ ] 真实大模型对真实样例的抽取质量抽检（本次自动化用固定 JSON 测试替身；本机配置真实
      模型后可从 `/admin/imports` 上传 `backend/seed/` 下样例人工复核）。

## 7. 草稿审核与发布（第 21 项）

- [x] 管理端审核页可查看/编辑草稿字段与正文、丢弃/恢复、拆分知识块、合并知识块；
- [x] 后台 worker 执行导入任务；启动时重排被中断的解析/抽取任务；
- [x] 确认发布：单事务写入 `knowledge_doc` / `knowledge_chunk`（approved 并向量化）/
      `attraction` / `performance`，记录发布人与时间；
- [x] 含错误草稿时拒绝发布；中途失败整体回滚并返回可读错误；重复发布幂等；
      与已发布知识块重复时跳过；
- [x] 发布后游客问答检索与路线景点可用到新内容（自动测试已核对公开检索与路线）；
- [x] 原有手工知识库上传/重切/块审核与行为 Excel 明细表入口不受影响（既有测试通过）。

## 8. 完整路径验收（人工/演示）

1. 按 [data-model.md](./data-model.md) 安装依赖并迁移（SQLite 自动或 PostgreSQL `alembic upgrade head`）；
2. 启动后端与前端，管理端登录；
3. 「景区与素材」确认景区有可用形象/声线/性格与默认组合；
4. 游客端登录 → 选景区 → 文本提问，确认回答与语音播放/口型（服务器 F5 或豆包）；
5. 进入「路线」生成路线并选择 → 讲解播放；进入「探索景点」手动选择或按路线定位 → 最近定位可见；
6. 返回首页/重开浏览器（或另一设备登录同账号）→ 路线与定位记录仍在；
7. 管理端「资料导入」上传资料 → 等待草稿 → 修改/拆分/合并/丢弃 → 发布；
8. 游客端再次提问，确认检索到新发布的资料；路线也能看到新景点；
9. 可选：配置大模型后真实抽取 `backend/seed/` 样例；在 Android 真机复验语音链路。

## 9. 已知环境说明

- 新增依赖：`pypdf>=4.0` 已加入 `backend/requirements.txt` 并安装到本机 `.venv`。
- PostgreSQL 专属测试与 Alembic `0003` 演练需可用的 Docker/PostgreSQL（设置
  `VV_TEST_PG_URL`）；本次只执行了 SQLite 回归，迁移脚本按增量幂等编写。
- 浏览器冒烟为了不依赖真实模型/麦克风/GPU，在临时后端进程中用测试替身替换了
  `llm`、`asr.transcribe`、`voice.synthesize`；页面、HTTP 路由、数据库、后台 worker、
  发布事务均为真实实现。
