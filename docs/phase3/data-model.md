# 第三阶段数据模型与迁移说明

> 前两阶段基线见 [../phase1/data-model.md](../phase1/data-model.md) 与
> [../phase2/data-model.md](../phase2/data-model.md)。
> PostgreSQL 变更由 Alembic `0003_phase3_voice_import` 执行；SQLite 老库由
> `backend/app/db.py:migrate()` 增量补列（`ADDED_COLUMNS`），新表由
> `backend/app/schema.sql` 的 `CREATE TABLE IF NOT EXISTS` 在启动时自动补齐；
> 新库建表语句同样在 `schema.sql`。

## 1. 新增/变更表

### 1.1 `route_plan`（新增列）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `guest_user_id` | `INTEGER`（可空） | 生成/选定路线时的登录游客 id；匿名为 NULL |
| `device_id` | `TEXT NOT NULL DEFAULT ''` | 设备标识（`X-Device-Id`）；匿名按设备找回 |

### 1.2 `locate_log`（新表）

| 列 | 说明 |
| --- | --- |
| `id` | 自增主键 |
| `area_id` | `TEXT NOT NULL REFERENCES scenic_area(id) ON DELETE CASCADE` |
| `guest_user_id` | 可选游客 id |
| `device_id` | `TEXT NOT NULL DEFAULT ''` |
| `mode` | `auto / qr / manual / route / blind` |
| `attraction_id` / `route_id` | 定位到的景点与使用的路线（可空/空串） |
| `code` | 扫码内容（最多 200 字） |
| `confidence` | 置信度 |
| `message` | 可读提示 |
| `created_at` | 本地时间文本 |

索引：`idx_locate_guest(guest_user_id, created_at)`、`idx_locate_device(device_id, created_at)`。

### 1.3 `import_task`（新表）

| 列 | 说明 |
| --- | --- |
| `id` | 自增主键 |
| `area_id` | `TEXT NOT NULL REFERENCES scenic_area(id) ON DELETE CASCADE` |
| `filename` / `file_ext` / `file_size` / `file_sha256` | 原始文件元数据 |
| `source_path` | 相对 `upload_dir` 的存储路径 `imports/<id>/<filename>` |
| `doc_kind` | 自动识别：`structured` / `long_doc` |
| `status` | `queued / parsing / extracting / draft_ready / published / discarded / failed` |
| `progress` | 0–100 |
| `error` | 可读失败原因 |
| `parsed_chars` / `parsed_blocks` | 解析统计 |
| `draft_count` / `published_count` | 草稿数与已发布草稿数 |
| `knowledge_doc_id` | 发布时创建的知识文档 id（可空） |
| `meta_json` | 格式、模型、分段数、分段失败信息等 JSON |
| `created_by` / `published_by` / `published_at` | 操作人/发布时间（文本） |
| `created_at` / `updated_at` | 本地时间文本 |

索引：`idx_import_task_area(area_id, created_at)`、`idx_import_task_status(status)`。

### 1.4 `import_draft`（新表）

| 列 | 说明 |
| --- | --- |
| `id` | 自增主键 |
| `task_id` | `INTEGER NOT NULL REFERENCES import_task(id) ON DELETE CASCADE` |
| `area_id` | `TEXT NOT NULL REFERENCES scenic_area(id) ON DELETE CASCADE` |
| `kind` | `knowledge / attraction / performance` |
| `title` / `content` | 知识块标题/正文；景点名称/摘要；场次标题/说明 |
| `fields_json` | 各类型结构化字段（见接口契约 4.2） |
| `issues_json` | 校验问题列表 `[{level, code, field, message}]` |
| `fingerprint` | 内容/名称指纹（去重与追溯） |
| `status` | `pending / published / discarded` |
| `seq` | 同任务内顺序 |
| `published_ref` | 发布后的 chunk id / 景点 id / `attr:HH:MM` |
| `published_at` / `published_by` | 发布记录 |
| `created_at` / `updated_at` | 本地时间文本 |

索引：`idx_import_draft_task(task_id, kind, seq)`。

### 1.5 既有业务表

- `knowledge_doc` / `knowledge_chunk` / `attraction` / `performance` **结构不变**；
  发布时按原有写入规则新增行（知识块 `status='approved'`，`chunking_version='import-<task_id>'`，
  由 `add_chunks` 同步计算向量）。
- 发布时活动与任务、草稿的对应关系通过 `import_draft.published_ref`、
  `import_task.knowledge_doc_id` 追溯，不改变旧表语义。

## 2. 文件存储

- 导入原始文件：`VV_UPLOAD_DIR/imports/<task_id>/<安全化文件名>`（保留原始字节；
  `file_sha256` 记录内容哈希）。
- 现有 `VV_UPLOAD_DIR/areas/...`、`voices/...` 与 `knowledge_doc` 源文件路径规则不变。

## 3. 迁移与回滚

### 3.1 PostgreSQL

```powershell
# 1) 迁移前备份（示例；按实际容器/实例调整）
docker exec vistavoice-pg pg_dump -U vistavoice -Fc vistavoice > backup-before-phase3.dump

# 2) 安装新依赖（新增 pypdf，用于文本层 PDF 解析）
cd backend
..\.venv\Scripts\python.exe -m pip install -r requirements.txt

# 3) 执行迁移（启动 uvicorn 时 init_db() 也会自动 upgrade head）
$env:VV_DATABASE_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice"
..\.venv\Scripts\python.exe -m alembic upgrade head
```

迁移 `0003_phase3_voice_import` 只做增量：`ADD COLUMN IF NOT EXISTS`、
`CREATE TABLE IF NOT EXISTS`、`CREATE INDEX IF NOT EXISTS`，可重复执行。
服务重启后 `imports.start_worker()` 会把停在 `parsing/extracting` 的任务重新排队。

回滚：

```powershell
# 仅回滚数据库到第二阶段结构（会删除第三阶段新增表/列，先确认已备份）
..\.venv\Scripts\python.exe -m alembic downgrade 0002_phase2_guide

# 或从备份恢复
docker exec -i vistavoice-pg pg_restore -U vistavoice -d vistavoice --clean --if-exists < backup-before-phase3.dump
```

代码回滚：先回退应用版本，再按需执行上述 downgrade/备份恢复；前两阶段代码忽略
第三阶段新增表/列即可继续运行（最坏情况新增表/列被保留）。已发布的资料写入了
`knowledge_doc/knowledge_chunk/attraction/performance`，如需撤销发布，请按任务
`knowledge_doc_id` 与 `import_draft.published_ref` 经知识库/景点管理下线或清理。
导入原始文件位于 `VV_UPLOAD_DIR/imports/`，回滚数据库不会自动删除，可按需手工清理。

### 3.2 SQLite

- 启动 `init_db()` 会自动补列 `route_plan.guest_user_id/device_id`，并按 `schema.sql`
  创建 `locate_log`、`import_task`、`import_draft` 及索引。迁移前建议复制
  `backend/data/xiaojuan.db` 为备份。
- 回滚代码后前两阶段代码忽略新增列/表即可运行；如需物理清理，可用备份恢复或手工
  `DROP TABLE import_draft; DROP TABLE import_task; DROP TABLE locate_log;` 并删除
  `route_plan` 新增列（SQLite 3.35+ 支持 `ALTER TABLE DROP COLUMN`）。

## 4. 迁移后核对

```sql
-- 表/列存在
SELECT version_num FROM alembic_version;                -- 0003_phase3_voice_import
SELECT column_name FROM information_schema.columns
 WHERE table_name='route_plan' AND column_name IN ('guest_user_id','device_id');

-- 新表计数
SELECT COUNT(*) FROM locate_log;
SELECT status, COUNT(*) FROM import_task GROUP BY status;
SELECT kind, status, COUNT(*) FROM import_draft GROUP BY kind, status;
```
