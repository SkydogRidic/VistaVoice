# VistaVoice 第二阶段接口契约（景区素材、我的导游、Live2D 与文本对话）

> 机器可读契约：[openapi.json](./openapi.json)（103 条路径，由
> `backend/scripts/export_openapi.py` 从 FastAPI 导出；第一阶段冻结基线保留在
> [../phase1/openapi.json](../phase1/openapi.json)）。
> 生成类型：[schema.d.ts](../../frontend/src/api/schema.d.ts)
> （`cd frontend && npm run generate:api`）。
> 第一阶段契约仍然有效，本文件只记录第二阶段新增/变更的接口与字段。

## 1. 基础约定补充

- 上传媒体统一通过 `GET /media/<相对路径>` 提供（目录由 `VV_UPLOAD_DIR` 配置），
  响应带 `Cache-Control: public, max-age=86400`。景区背景图保存为
  `/media/areas/<area_id>/bg-*.png|jpg|webp` 相对地址；配置了
  `VV_PUBLIC_BASE_URL` / `public_base_url` 时，接口返回的绝对地址为该前缀 + 相对路径。
- 背景图仅支持 PNG / JPEG / WebP，服务端按文件魔数识别，单文件 ≤ 5 MiB。
- 主题色为 `#RRGGBB`，空串表示使用客户端内置主题。
- 错误响应继续使用 `{"detail": "中文错误信息"}`；素材不存在/停用/未就绪导致的非法配置返回 `422`。

## 2. 素材目录与景区配置（管理端）

### 2.1 景区

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| PATCH | `/api/admin/areas/{area_id}` | 编辑 `name/tag/level/intro/theme_color`；名称冲突 `409`，主题色格式错误 `400` |
| POST | `/api/admin/areas/{area_id}/background` | `multipart/form-data`，字段 `file`；替换背景图并删除旧文件，返回 `{area_id, background_url, stored_url, bytes}` |
| DELETE | `/api/admin/areas/{area_id}/background` | 删除背景图并清理文件，返回 `{area_id, background_url: ""}` |

`POST /api/admin/areas` 新建景区时自动勾选当前所有已启用形象/性格/已就绪声线，并生成合法默认组合。

### 2.2 形象目录（4 款官方 Live2D，不支持上传新模型）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/avatar-catalog` | 返回 `{items}`，含停用项；字段 `id,name,description,gender,style,model_url,preview_url,enabled,sort_order` |
| PATCH | `/api/admin/avatar-catalog/{avatar_id}` | 修改名称/描述/性别/风格/缩略图/启停/排序；`avatar_id` 形如 `builtin://haru`（URL 编码后传） |

启停规则：至少保留一款启用的官方形象（否则 `409`）；停用或移出景区范围后，
游客目录立即不可见，相关景区的默认形象自动切换到下一个合法可用项。

### 2.3 性格目录（Persona）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/personas` | 返回 `{items}`，含 `system_prompt`、`enabled`、`is_preset`、`tags`、`sort_order` |
| POST | `/api/admin/personas` | `{name, description?, system_prompt, tags?, enabled?, sort_order?}`，返回 201 |
| PATCH | `/api/admin/personas/{persona_id}` | 编辑名称/描述/提示词/标签/启停/排序 |
| DELETE | `/api/admin/personas/{persona_id}` | 删除非预置性格；预置性格 `409`（可停用）；删除后自动修复景区默认组合 |

预置性格：`guide-persona`（现有讲解员人设，提示词来自 `backend/skills/guide-persona/SKILL.md`）、
`persona-lively`（活泼小伙伴）、`persona-scholar`（博学考据派）。提示词由服务器保存与读取，
客户端只拿到名称/描述/标签。至少保留一条启用性格（否则 `409`）。

### 2.4 景区可用范围与默认组合

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/areas/{area_id}/materials` | 返回全部形象/声线/性格（含 `selected`、`available`）与 `default` 组合 |
| PUT | `/api/admin/areas/{area_id}/materials` | `{avatar_ids, voice_ids, persona_ids, default:{avatar_id,voice_id,persona_id}}`，整体替换并校验 |

校验规则：默认组合的三项必须属于该景区已勾选且全局已启用的素材；声线还必须
`status='ready'`；如果该景区勾选了任意声线，默认声线不能为空。不合法时返回 `422`，
不修改原配置。可用范围变化后，所有景区默认组合保持合法。

### 2.5 声线目录补充

- `PATCH /api/admin/voices/{voice_id}`：`{name?, enabled?}`；停用后不出现在游客可选列表，
  也不可作为景区默认声线；相关景区默认声线自动切换/在无声线可用时置空。
- 声线对象新增 `enabled`、`usage`（`test` / `production`）、`usage_label`（本机测试 / 对外/手动验证）。
- 供应商抽象见 `backend/app/services/tts_providers.py`：`local_f5`（F5-TTS 本机 worker，仅本机测试）
  与 `doubao`（豆包语音，对外/手动验证）；密钥仍只保存在服务端。
- 既有管理端声线接口（创建/导入/训练/检查/试听/删除/激活）保持不变；管理端试听仍走
  `POST /api/admin/voices/{voice_id}/preview`。

## 3. 游客端（公开只读 / 游客配置）

### 3.1 景区与导游目录

- `GET /api/public/areas` 与 `GET /api/public/scenes` 新增 `background_url`、`theme_color`。
  `scenes` 每项新增 `guide`：景区默认（或当前生效）的 `{area_id, avatar_id, voice_id, persona_id,
  source, saved, avatar, voice, persona}`；没有背景图时 `background_url` 为空，客户端回退通用背景。
- `GET /api/public/areas/{area_id}/guide-options`：返回
  `{area, default, avatars, voices, personas}`，只包含该景区可用且已启用的素材；
  性格不含 `system_prompt`，声线不含样本文件/密钥等敏感字段。
- `GET /api/public/areas/{area_id}/guide-config`（可选游客令牌）：返回当前生效组合。
  登录游客已有保存配置时 `source="account", saved=true`；否则返回景区默认
  `source="default", saved=false`。已保存配置所引用的素材若被停用/移除，自动按字段回退默认并回写合法值。
- `PUT /api/public/areas/{area_id}/guide-config`（必须游客登录）：请求体
  `{avatar_id, voice_id, persona_id}`；保存按“账号 + 景区”生效（同一账号换设备一致）。
  非法组合 `422`；未登录 `401`；匿名临时选择由客户端保存在本机，不写入服务器。

### 3.2 声线试听（第二阶段）

- `POST /api/public/voice/sample`（必须游客登录）：
  `{area_id, voice_id, text?}`，`text` 默认一句问候，最长 120 字。
  只允许试听该景区可用且已启用的声线；成功返回音频字节流
  （`Content-Type` 以响应头为准，本机 F5 为 `audio/wav`，豆包为 `audio/mpeg`），
  `Cache-Control: no-store`；不可用声线 `422`，未登录 `401`。
- 既有 `POST /api/public/voice/preview`（返回声线参数与文本）保持兼容；
  回答语音合成与语音输入仍按路线图属于第三阶段。

### 3.3 对话与性格

- `POST /api/public/ask` 与 `POST /api/public/ask/stream` 请求体新增可选
  `persona_id`、`avatar_id`、`voice_id`：
  - 登录游客已有保存配置时优先使用账号配置；
  - 否则使用请求携带的组合（未登录游客的临时搭配），服务端校验三项必须在景区可用范围内，
    不合法返回 `422`；
  - 都未提供时使用景区默认组合。
- 性格解析：服务端把所选性格的 `system_prompt`（支持 `{area}` 占位）与全局讲解/安全规则
  （`skills/guide-persona` 的对话/单轮规则及启用技能）叠加后发给模型；
  停用/不可用性格不会被选中。`POST /ask/stream` 的 `done` 事件新增 `guide` 字段，
  `meta` 事件保持 `{qa_id, session_id}` 不变。
- 匿名试聊额度仍按设备 + IP + 自然日计数，登录用户不受限；未登录请求携带的性格同样经过校验。

### 3.4 按账号保存的聊天历史

- 登录游客的每一轮文字问答在 `qa_log` 中写入 `guest_user_id`、所选
  `avatar_id/voice_id/persona_id`；匿名记录不写 `guest_user_id`，不并入任何账号历史。
- `GET /api/public/chat/history?area_id=&limit=`（必须游客登录）：
  返回 `{items:[{session_id, area_id, area_name, last_id, turns, last_question, started_at, updated_at}]}`，
  按最近一轮倒序。
- `GET /api/public/chat/history/{session_id}?area_id=`（必须游客登录）：
  只返回该账号自己的会话轮次 `{session_id, area_id, turns}`，每轮含 `question, answer,
  qa_id, model, created_at, citations`；不属于当前账号返回 `404`。
- `DELETE /api/public/chat/history/{session_id}?area_id=`（必须游客登录）：
  删除该账号该会话，返回 `{deleted, session_id}`。
- 旧接口 `GET /api/public/sessions/{session_id}` 保留，但只返回匿名记录，不暴露登录账号历史。

## 4. 客户端配置

- 游客端“我的导游”页 `/visitor/guide`：选择形象/声线/性格并保存；匿名存
  `localStorage` 的 `xj.guide.<area>`，登录后若账号尚无该景区配置则自动同步。
- 游客端背景/主题：`scene.background_url` 与 `scene.theme_color` 通过 CSS 变量应用到
  `.visitor-shell`，未配置时沿用内置通用背景与默认主题。
- Live2D 舞台：目录中的 `model_url` 优先；低端机（低核心数/低内存或减少动态效果）降帧、降分辨率；
  不支持 WebGL 或模型加载失败时展示 `preview_url` 静态形象。
