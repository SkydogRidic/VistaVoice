# 第一阶段数据模型（PostgreSQL 权威定义）

> 权威 DDL：[backend/alembic/schema_pg.sql](../../backend/alembic/schema_pg.sql)，
> 由 Alembic 版本 `0001_initial_schema` 执行。SQLite 兼容 schema 见
> [backend/app/schema.sql](../../backend/app/schema.sql)，SQLite 老库仍由 `db.migrate()` 增量补齐。

## 1. 实体关系概览

```mermaid
erDiagram
  scenic_area ||--o{ attraction : has
  attraction ||--o{ performance : has
  scenic_area ||--o{ knowledge_doc : owns
  knowledge_doc ||--o{ knowledge_chunk : contains
  qa_log ||--o{ qa_log_chunk : cites
  knowledge_chunk ||--o{ qa_log_chunk : cited
  qa_log ||--o{ feedback : receives
  qa_log ||--o{ emotion_log : expresses
  guest_user ||--o{ guest_refresh_token : owns
  scenic_area ||--o{ avatar_config : legacy_config
  scenic_area ||--o{ area_material : enables
  scenic_area ||--|| area_default_guide : defaults
  avatar_catalog ||--o{ area_material : avatar
  persona ||--o{ area_material : persona
  voice_profile ||--o{ area_material : voice
```

## 2. 表分组与关键约束

### 2.1 知识/导览基线（沿用旧数据）

| 表 | 主键/唯一约束 | 关键字段 | 说明 |
| --- | --- | --- | --- |
| `scenic_area` | `id` PK；`name` UNIQUE | `tag, level, intro, created_at` | 景区 |
| `attraction` | `id` PK | `area_id FK CASCADE`, `name, location, params, core_function, culture, detail, highlights, performance_info, remark, sort_order` | 景点（无坐标字段） |
| `performance` | `id` SERIAL PK | `attraction_id FK CASCADE`, `show_time, duration_min, note` | 演出场次 |
| `knowledge_doc` | `id` SERIAL PK；`(area_id,name)` UNIQUE | `doc_type, status, chunk_count, chunking_version, source_file, file_size` | 文档 |
| `knowledge_chunk` | `id` SERIAL PK | `doc_id FK`, `area_id FK`, `attraction_id FK SET NULL`, `seq, title, content, parent_text, vector BYTEA, embed_model, embed_text, strategy, chunking_version, char_count, status` | 检索最小单元 |
| `tourist`/`visit_record` | `id` TEXT/SERIAL | 行为统计 | 旧游客行为数据，独立于 `guest_user` |
| `qa_log` | `id` SERIAL PK | `area_id, source, ip, session_id, question, answer, model, latency_ms, satisfied` | 问答日志 |
| `qa_log_chunk` | `id` SERIAL PK；`(qa_id,chunk_id)` UNIQUE | `rank, score` | 引用命中 |
| `feedback` | `id` SERIAL PK | `qa_id SET NULL, content, status, note` | 纠错反馈 |

### 2.2 既有管理/运营扩展

`api_key`、`api_key_usage`、`admin_user`、`audit_log`、`avatar_config`、`route_plan`、
`emotion_log`、`proactive_log`、`visitor_pref`、`clone_task`、`report_snapshot`、
`scene_setting`、`scene_switch_log`、`voice_profile`、`skill_setting`：字段与旧 SQLite
完全一致（类型 `TEXT` 时间、整数布尔、`SERIAL` 自增），保持旧管理后台兼容。

### 2.3 第一阶段新增：游客账号 / 试聊 / 设置

| 表 | 字段与约束 |
| --- | --- |
| `guest_user` | `id SERIAL PK`；`username TEXT NOT NULL`；`username_norm TEXT NOT NULL UNIQUE`；`email TEXT`；`email_norm TEXT UNIQUE`；`password_hash, salt NOT NULL`；`status TEXT DEFAULT 'active'`；`token_version INTEGER DEFAULT 0`；`failed_attempts INTEGER DEFAULT 0`；`locked_until TEXT`；`created_at/updated_at/last_login_at TEXT` |
| `guest_refresh_token` | `jti TEXT PK`；`user_id INTEGER NOT NULL FK guest_user(id) ON DELETE CASCADE`；`expires_at TEXT NOT NULL`；`revoked_at TEXT`；`replaced_by TEXT`；`created_at TEXT`；索引 `(user_id, expires_at)` |
| `trial_usage` | 复合主键 `(device_id, ip, day)`；`used INTEGER NOT NULL DEFAULT 0`；`created_at/updated_at TEXT`；索引 `day` |
| `system_setting` | `key TEXT PK`；`value TEXT NOT NULL DEFAULT ''`；`updated_by TEXT`；`updated_at TEXT` |

枚举约定：`guest_user.status ∈ {active, disabled}`；`system_setting['trial.daily_limit']` 为非负整数
（缺省读配置 `trial.daily_limit=3`）；`token_version` 单调递增，JWT `ver` 必须相等。

### 2.4 第一阶段冻结、第二阶段开放 API 的素材目录

| 表 | 字段与约束 | 第一阶段用途 |
| --- | --- | --- |
| `avatar_catalog` | `id TEXT PK`（`builtin://haru/hiyori/natori/mark`）、`name, description, gender, style, model_url, preview_url, enabled INTEGER, sort_order` | 4 款官方 Live2D 形象种子 |
| `persona` | `id TEXT PK`、`name, description, system_prompt, tags, enabled, is_preset, sort_order` | 初始化 `guide-persona` |
| `area_material` | `PK(area_id, kind, material_id)`，`kind ∈ {avatar,voice,persona}`，`enabled, sort_order`，`area_id FK CASCADE` | 景区可用范围 |
| `area_default_guide` | `area_id TEXT PK FK CASCADE`，`avatar_id, voice_id, persona_id NOT NULL` | 每个景区一组默认组合 |

旧数据映射规则（`app/services/catalog.py: map_legacy_materials`）：

- `avatar_config.appearance` 的旧别名（如 `builtin://chan-yi-guide`）统一映射到
  `builtin://haru/hiyori/natori/mark`；4 款形象默认对已有景区启用；
- `avatar_config.voice_id` 若存在于 `voice_profile`，写入该景区 `area_material(kind='voice')`；
- `skill_setting` 中启用的基础人设映射为 `persona(id='guide-persona')`，其
  `system_prompt` 来自 `backend/skills/guide-persona/SKILL.md`，并默认对每个景区启用；
- 每个景区取 `avatar_config` 中 `status='active'` 的记录（无 active 时取 id 最小配置）
  生成 `area_default_guide`；默认声线缺失时回退到任一 `voice_profile.status='ready'`。
- 所有映射写入均为 `ON CONFLICT DO NOTHING`，重复执行/重启不会覆盖后台以后的修改。

## 3. PostgreSQL 与 SQLite 的差异处理

- PostgreSQL 真类型由 Alembic 管理；业务代码继续用参数化 `?` 写法，由
  `app/pg_compat.py` 翻译 `INSERT OR IGNORE`、`datetime('now','localtime')`、`date(...)`
  并映射 `IntegrityError/OperationalError`。
- 每条业务 SQL 在 SAVEPOINT 内执行，捕获约束错误后连接仍可继续使用；会话级事务由
  `db.session()` 统一提交/回滚。
- 时间列以本地时间文本保存，避免旧 API/测试的文本格式变化；`date(text)` 在 PG
  端翻译为 `CAST(text AS DATE)`，语义与 SQLite 一致。
- 向量列 `BYTEA` 与旧 `BLOB` 值直接互转，空间向量检索仍在应用层完成。
