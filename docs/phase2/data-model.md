# 第二阶段数据模型与迁移说明

> 第一阶段基线见 [../phase1/data-model.md](../phase1/data-model.md)。
> PostgreSQL 变更由 Alembic `0002_phase2_guide` 执行；SQLite 老库由
> `backend/app/db.py:migrate()` 增量补齐（`ADDED_COLUMNS` / `ADDED_INDEXES`），
> 新库建表语句在 `backend/app/schema.sql`。

## 1. 新增/变更表

### 1.1 `scenic_area`（新增列）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `background_url` | `TEXT NOT NULL DEFAULT ''` | 景区背景图。上传后保存 `/media/areas/<area_id>/bg-*.{png,jpg,webp}` 相对路径；配置 `public_base_url` 时接口返回绝对地址 |
| `theme_color` | `TEXT NOT NULL DEFAULT ''` | 主题色 `#RRGGBB`；空串使用内置主题 |

### 1.2 `voice_profile`（新增列）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `enabled` | `INTEGER NOT NULL DEFAULT 1` | 声线启停；停用后游客目录/景区默认均不可用。用途由 `provider` 推导：`local_f5`=本机测试，`doubao`=对外/手动验证 |

### 1.3 `qa_log`（新增列）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `guest_user_id` | `INTEGER`（可空） | 登录游客 id；匿名问答保持 NULL（匿名记录不并入账号历史） |
| `avatar_id` / `voice_id` / `persona_id` | `TEXT NOT NULL DEFAULT ''` | 该轮问答使用的搭配（便于核对性格/声线影响） |

新增索引：`idx_qa_guest_area ON qa_log(guest_user_id, area_id, session_id)`。

### 1.4 `guest_guide_config`（新表）

| 列 | 约束 |
| --- | --- |
| `guest_user_id` | `INTEGER NOT NULL REFERENCES guest_user(id) ON DELETE CASCADE` |
| `area_id` | `TEXT NOT NULL REFERENCES scenic_area(id) ON DELETE CASCADE` |
| `avatar_id` / `persona_id` | `TEXT NOT NULL` |
| `voice_id` | `TEXT NOT NULL DEFAULT ''`（景区无可用声线时允许空串） |
| `created_at` / `updated_at` | `TEXT` 本地时间 |
| 主键 | `(guest_user_id, area_id)` |

索引：`idx_guest_guide_area ON guest_guide_config(area_id)`。

## 2. 种子与默认值

- `avatar_catalog` 仍为 4 款官方形象 `builtin://haru/hiyori/natori/mark`。
- `persona` 预置三条：`guide-persona`（现有 SKILL.md）、`persona-lively`、`persona-scholar`；
  `ON CONFLICT DO NOTHING`，不覆盖后台修改。
- 旧数据映射（`services/catalog.py:map_legacy_materials`）保持第一阶段行为；启动时
  `services/guide.py:reconcile_defaults` 再兜底一次，保证有可用素材的景区默认组合合法。
- 新建景区自动勾选当前已启用形象/性格、已就绪且启用的声线，并写入默认组合。

### 默认组合维护规则

1. 管理端保存可用范围时必须通过 `validate_combo`（默认项已勾选、全局启用、声线 ready），
   否则整体回滚并返回 422。
2. 形象/性格/声线停用、性格删除、声线删除后自动 `reconcile_defaults`：
   逐景区把失效的默认项换成可用项；景区没有可用素材时，优先从全局启用目录中补一个；
   没有任何可用声线时默认声线为空串。
3. 游客已保存配置读取时逐字段校验并回退默认，同时把修复后的合法配置写回账号。

## 3. 迁移与回滚

### 3.1 PostgreSQL

```powershell
# 迁移前备份（示例；按实际容器/实例调整）
docker exec vistavoice-pg pg_dump -U vistavoice -Fc vistavoice > backup-before-phase2.dump

cd backend
$env:VV_DATABASE_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice"
..\.venv\Scripts\python.exe -m alembic upgrade head
# 启动 uvicorn 时 init_db() 也会自动执行 upgrade head
```

迁移 `0002_phase2_guide` 只做增量：`ADD COLUMN IF NOT EXISTS`、`CREATE TABLE IF NOT EXISTS`、
`CREATE INDEX IF NOT EXISTS`，可重复执行。

回滚：

```powershell
# 仅回滚数据库到第一阶段结构（会删除第二阶段列/表，先确认已备份）
..\.venv\Scripts\python.exe -m alembic downgrade 0001_initial_schema

# 或从备份恢复
docker exec -i vistavoice-pg pg_restore -U vistavoice -d vistavoice --clean --if-exists < backup-before-phase2.dump
```

代码回滚时先回退应用版本，再用上面的 Alembic downgrade/备份恢复数据库；第一阶段代码
不读取第二阶段列/表，因此旧代码仍可运行（新增列/表会被保留在最坏情况下）。

### 3.2 SQLite

- 启动 `init_db()` 时 `migrate()` 自动补列 `ADDED_COLUMNS` 与索引；`schema.sql` 中包含
  `guest_guide_config`。迁移前建议复制 `backend/data/xiaojuan.db` 为备份。
- 回滚代码后第一阶段代码忽略新增列/表即可继续运行；如需物理清理，可用备份恢复或手工
  `DROP TABLE guest_guide_config` 并删除新增列（SQLite 3.35+ 支持 `ALTER TABLE DROP COLUMN`）。
- 背景图文件位于 `VV_UPLOAD_DIR/areas/<area_id>/`，删除景区/背景时清理由管理接口完成；
  回滚数据库不会自动删除这些文件，可按需手工清理。
