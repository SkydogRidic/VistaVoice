import { useEffect, useMemo, useRef, useState } from 'react';
import { adminApi } from '../api/endpoints';
import type {
  AdminArea, ImportDraft, ImportMeta, ImportTask,
} from '../api/types';
import { useToast } from '../components/Toast';
import { formatBytes, formatDate } from '../lib/format';

const TASK_STATUS: Record<string, string> = {
  queued: '排队中',
  parsing: '解析中',
  extracting: '生成草稿中',
  draft_ready: '待审核',
  published: '已发布',
  discarded: '已丢弃',
  failed: '失败',
};

const DRAFT_KIND: Record<string, string> = {
  knowledge: '知识块',
  attraction: '景点',
  performance: '演出场次',
};

const DRAFT_STATUS: Record<string, string> = {
  pending: '待审核',
  published: '已发布',
  discarded: '已丢弃',
};

interface EditState {
  title: string;
  content: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fields: Record<string, any>;
}

function buildEdits(drafts: ImportDraft[]): Record<number, EditState> {
  return Object.fromEntries(drafts.map((draft) => [
    draft.id,
    { title: draft.title, content: draft.content, fields: { ...(draft.fields ?? {}) } },
  ]));
}

function fieldValue(fields: Record<string, unknown>, key: string): string {
  const value = fields[key];
  return value === null || value === undefined ? '' : String(value);
}

export function Imports() {
  const { toast } = useToast();
  const [areas, setAreas] = useState<AdminArea[]>([]);
  const [meta, setMeta] = useState<ImportMeta | null>(null);
  const [areaId, setAreaId] = useState('');
  const [filterArea, setFilterArea] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [tasks, setTasks] = useState<ImportTask[]>([]);
  const [detail, setDetail] = useState<ImportTask | null>(null);
  const [edits, setEdits] = useState<Record<number, EditState>>({});
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [version, setVersion] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = () => setVersion((value) => value + 1);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [areaList, metaInfo] = await Promise.all([adminApi.areas(), adminApi.importMeta()]);
        if (!alive) return;
        setAreas(areaList);
        setMeta(metaInfo);
        setAreaId((current) => current || areaList[0]?.id || '');
      } catch (err) {
        if (alive) toast(err instanceof Error ? err.message : '加载导入配置失败', 'error');
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await adminApi.imports({
          area_id: filterArea || undefined, status: statusFilter || undefined, limit: 100,
        });
        if (alive) setTasks(res.items);
      } catch (err) {
        if (alive) toast(err instanceof Error ? err.message : '加载导入任务失败', 'error');
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterArea, statusFilter, version]);

  const detailId = detail?.id ?? null;
  useEffect(() => {
    if (!detailId) return;
    let alive = true;
    void (async () => {
      try {
        const data = await adminApi.importTask(detailId);
        if (!alive) return;
        setDetail(data);
        setEdits(buildEdits(data.drafts ?? []));
      } catch (err) {
        if (alive) toast(err instanceof Error ? err.message : '加载任务详情失败', 'error');
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId, version]);

  const running = tasks.some((task) => task.is_running) || Boolean(detail?.is_running);
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(reload, 1500);
    return () => window.clearInterval(timer);
  }, [running]);

  const drafts = detail?.drafts ?? [];
  const pendingDrafts = useMemo(() => drafts.filter((draft) => draft.status === 'pending'), [drafts]);
  const pendingKnowledgeIds = useMemo(
    () => new Set(pendingDrafts.filter((draft) => draft.kind === 'knowledge').map((draft) => draft.id)),
    [pendingDrafts],
  );

  const openTask = (task: ImportTask) => {
    setSelectedIds([]);
    setEdits(buildEdits(task.drafts ?? []));
    setDetail(task);
    reload();
  };

  const closeTask = () => {
    setDetail(null);
    setEdits({});
    setSelectedIds([]);
  };

  const upload = async () => {
    const file = fileRef.current?.files?.[0] ?? null;
    if (!areaId || !file) {
      toast('请选择目标景区和资料文件', 'error');
      return;
    }
    setUploading(true);
    try {
      const task = await adminApi.uploadImport(areaId, file);
      toast(task.reused
        ? `相同资料已有任务 #${task.id}，已直接打开`
        : `已创建导入任务 #${task.id}，正在解析并生成草稿`);
      if (fileRef.current) fileRef.current.value = '';
      setSelectedIds([]);
      setDetail(task);
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '上传失败', 'error');
    } finally {
      setUploading(false);
    }
  };

  const updateEdit = (draftId: number, patch: Partial<EditState>) => {
    setEdits((prev) => ({ ...prev, [draftId]: { ...prev[draftId], ...patch } }));
  };

  const updateField = (draftId: number, key: string, value: string) => {
    setEdits((prev) => ({
      ...prev,
      [draftId]: { ...prev[draftId], fields: { ...prev[draftId].fields, [key]: value } },
    }));
  };

  const saveDraft = async (draft: ImportDraft) => {
    const edit = edits[draft.id];
    if (!edit) return;
    setBusy(`draft-${draft.id}`);
    try {
      const body = draft.kind === 'knowledge'
        ? { title: edit.title, content: edit.content }
        : { fields: edit.fields };
      const updated = await adminApi.patchImportDraft(draft.id, body);
      const errors = updated.issues.filter((issue) => issue.level === 'error').length;
      toast(errors ? `已保存，但仍有 ${errors} 个错误需要修正` : '草稿已保存', errors ? 'error' : 'info');
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存草稿失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const splitDraft = async (draft: ImportDraft) => {
    const edit = edits[draft.id];
    if (!edit) return;
    const content = edit.content;
    if (content.length < 2) {
      toast('正文太短，无法拆分', 'error');
      return;
    }
    const middle = Math.max(1, Math.floor(content.length / 2));
    const raw = window.prompt(
      `在第几个字符处拆分成两条草稿？（1–${content.length - 1}）`, String(middle),
    );
    if (!raw) return;
    const at = Number(raw);
    if (!Number.isInteger(at) || at <= 0 || at >= content.length) {
      toast(`拆分位置需在 1–${content.length - 1} 之间`, 'error');
      return;
    }
    setBusy(`draft-${draft.id}`);
    try {
      await adminApi.patchImportDraft(draft.id, { title: edit.title, content });
      await adminApi.splitImportDraft(draft.id, at);
      toast('已拆分为两条知识块草稿');
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '拆分失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const discardDraft = async (draft: ImportDraft) => {
    setBusy(`draft-${draft.id}`);
    try {
      await adminApi.discardImportDraft(draft.id);
      setSelectedIds((prev) => prev.filter((id) => id !== draft.id));
      toast('草稿已丢弃，不会参与发布');
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '丢弃失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const restoreDraft = async (draft: ImportDraft) => {
    setBusy(`draft-${draft.id}`);
    try {
      await adminApi.restoreImportDraft(draft.id);
      toast('草稿已恢复为待审核');
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '恢复失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const mergeSelected = async () => {
    const ids = selectedIds.filter((id) => pendingKnowledgeIds.has(id));
    if (ids.length < 2) {
      toast('请至少勾选两条待审核的知识块草稿', 'error');
      return;
    }
    const first = drafts.find((draft) => draft.id === ids[0]);
    const title = window.prompt('合并后的标题', first?.title ?? '');
    if (title === null) return;
    setBusy('merge');
    try {
      await adminApi.mergeImportDrafts(ids, title.trim() || undefined);
      setSelectedIds([]);
      toast('已合并所选知识块草稿');
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '合并失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const publish = async (ids?: number[]) => {
    if (!detail) return;
    const chosen = ids?.length ? ids : pendingDrafts.map((draft) => draft.id);
    if (!chosen.length) {
      toast('当前任务没有待审核草稿可发布', 'error');
      return;
    }
    const text = ids?.length
      ? `确认发布所选 ${chosen.length} 条草稿？发布后会写入知识库/景点/演出并触发向量化。`
      : `确认发布全部 ${chosen.length} 条待审核草稿？发布后会写入知识库/景点/演出并触发向量化。`;
    if (!window.confirm(text)) return;
    setBusy('publish');
    try {
      const result = await adminApi.publishImport(detail.id, ids?.length ? ids : undefined);
      if (result.already_published) {
        toast('所选草稿已发布过，本次没有重复写入');
      } else {
        const parts = [
          result.knowledge_chunks ? `知识块 ${result.knowledge_chunks} 条` : '',
          result.knowledge_skipped ? `跳过重复知识块 ${result.knowledge_skipped} 条` : '',
          result.attractions_created ? `新增景点 ${result.attractions_created} 个` : '',
          result.attractions_updated ? `补全景点 ${result.attractions_updated} 个` : '',
          result.performances ? `演出场次 ${result.performances} 条` : '',
          result.performances_skipped ? `跳过重复场次 ${result.performances_skipped} 条` : '',
        ].filter(Boolean);
        toast(`发布完成：${parts.join('，') || '无变更'}`);
      }
      setSelectedIds([]);
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '发布失败，已回滚', 'error');
    } finally {
      setBusy('');
    }
  };

  const retryTask = async (task: ImportTask) => {
    setBusy(`task-${task.id}`);
    try {
      await adminApi.retryImport(task.id);
      toast(`任务 #${task.id} 已重新排队生成草稿`);
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '重试失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const discardTask = async (task: ImportTask) => {
    if (!window.confirm('丢弃该任务全部待审核草稿？已发布的资料不受影响。')) return;
    setBusy(`task-${task.id}`);
    try {
      await adminApi.discardImport(task.id);
      toast('待审核草稿已全部丢弃');
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '丢弃失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const toggleSelected = (draftId: number) => {
    setSelectedIds((prev) => (
      prev.includes(draftId) ? prev.filter((id) => id !== draftId) : [...prev, draftId]
    ));
  };

  const renderEditable = (draft: ImportDraft, edit: EditState) => {
    if (draft.kind === 'knowledge') {
      return (
        <>
          <div className="field">
            <label>知识块标题</label>
            <input
              className="admin-input"
              value={edit.title}
              maxLength={120}
              onChange={(event) => updateEdit(draft.id, { title: event.target.value })}
            />
          </div>
          <div className="field">
            <label>知识块正文</label>
            <textarea
              className="admin-textarea"
              rows={6}
              value={edit.content}
              onChange={(event) => updateEdit(draft.id, { content: event.target.value })}
            />
            <span className="field-hint">当前 {edit.content.length} 字；关联景点：{fieldValue(edit.fields, 'attraction_name') || '未关联'}</span>
          </div>
        </>
      );
    }
    if (draft.kind === 'attraction') {
      const textFields: [string, string, boolean][] = [
        ['name', '景点名称', false],
        ['location', '具体位置', false],
        ['core_function', '核心功能', false],
        ['culture', '文化内涵', false],
        ['highlights', '游玩亮点', false],
        ['performance_info', '演艺/开放信息', false],
        ['remark', '备注', false],
        ['params', '建筑/景观参数', false],
        ['detail', '详细介绍', true],
      ];
      return (
        <div style={{ display: 'grid', gap: 10 }}>
          {textFields.map(([key, label, multiline]) => (
            <div className="field" key={key}>
              <label>{label}</label>
              {multiline ? (
                <textarea
                  className="admin-textarea"
                  rows={4}
                  value={fieldValue(edit.fields, key)}
                  onChange={(event) => updateField(draft.id, key, event.target.value)}
                />
              ) : (
                <input
                  className="admin-input"
                  value={fieldValue(edit.fields, key)}
                  onChange={(event) => updateField(draft.id, key, event.target.value)}
                />
              )}
            </div>
          ))}
        </div>
      );
    }
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <div className="field">
          <label>关联景点名</label>
          <input
            className="admin-input"
            value={fieldValue(edit.fields, 'attraction_name')}
            onChange={(event) => updateField(draft.id, 'attraction_name', event.target.value)}
          />
          <span className="field-hint">景点需已存在，或在本任务中与景点草稿一起发布。</span>
        </div>
        <div className="grid-2">
          <div className="field">
            <label>场次时间（HH:MM）</label>
            <input
              className="admin-input"
              value={fieldValue(edit.fields, 'show_time')}
              placeholder="10:00"
              onChange={(event) => updateField(draft.id, 'show_time', event.target.value)}
            />
          </div>
          <div className="field">
            <label>时长（分钟）</label>
            <input
              className="admin-input"
              type="number"
              min={1}
              max={600}
              value={fieldValue(edit.fields, 'duration_min')}
              onChange={(event) => updateField(draft.id, 'duration_min', event.target.value)}
            />
          </div>
        </div>
        <div className="field">
          <label>场次说明</label>
          <textarea
            className="admin-textarea"
            rows={3}
            value={fieldValue(edit.fields, 'note')}
            onChange={(event) => updateField(draft.id, 'note', event.target.value)}
          />
        </div>
      </div>
    );
  };

  const renderReadonly = (draft: ImportDraft) => {
    if (draft.kind === 'knowledge') {
      return (
        <>
          <p style={{ fontWeight: 600 }}>{draft.title}</p>
          <p style={{ whiteSpace: 'pre-wrap', marginTop: 6, fontSize: 13.5, lineHeight: 1.7 }}>{draft.content || '（无正文）'}</p>
        </>
      );
    }
    const entries = Object.entries(draft.fields ?? {}).filter(([, value]) => (
      value !== null && value !== undefined && String(value).trim() !== ''
    ));
    if (!entries.length) return <p style={{ color: 'var(--muted)' }}>（无字段内容）</p>;
    return (
      <div style={{ display: 'grid', gap: 4, fontSize: 13.5 }}>
        {entries.map(([key, value]) => (
          <p key={key}><b>{key}</b>：{String(value)}</p>
        ))}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="admin-card">
        <h2>上传资料，生成待审核草稿</h2>
        <p className="sub">
          先选目标景区再上传：支持 .docx / .xlsx / .csv / .md / .txt 与带文本层 .pdf（单个不超过 {meta ? formatBytes(meta.max_bytes) : '20 MB'}）。
          系统自动识别资料类型并解析，再由服务器大模型生成知识块、景点与演出场次草稿；不会自动发布。
          游客行为 Excel 请继续使用「知识库 → 上传明细表」专用入口。
        </p>
        {meta && !meta.llm_configured ? (
          <p className="sub" style={{ color: 'var(--bad)' }}>
            当前大模型未配置：{meta.llm_message}。上传后任务会在生成草稿阶段失败并给出原因，配置后可重试。
          </p>
        ) : null}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }}>
          <div className="field" style={{ minWidth: 220, marginBottom: 0 }}>
            <label>目标景区</label>
            <select className="admin-select" value={areaId} onChange={(event) => setAreaId(event.target.value)}>
              <option value="">请选择景区…</option>
              {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ minWidth: 280, marginBottom: 0 }}>
            <label>资料文件</label>
            <input ref={fileRef} className="admin-input" type="file" accept=".docx,.xlsx,.csv,.md,.txt,.pdf" />
          </div>
          <button type="button" className="admin-btn primary" disabled={uploading || !areaId} onClick={() => void upload()}>
            {uploading ? '上传中…' : '上传并生成草稿'}
          </button>
        </div>
      </div>

      <div className="admin-card">
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <h2>导入任务</h2>
            <p className="sub">任务由后台 worker 依次解析与抽取；状态和进度会自动刷新。</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select className="admin-select" value={filterArea} onChange={(event) => setFilterArea(event.target.value)}>
              <option value="">全部景区</option>
              {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
            </select>
            <select className="admin-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">全部状态</option>
              {Object.entries(TASK_STATUS).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
            <button type="button" className="admin-btn" onClick={reload}>刷新</button>
          </div>
        </div>
        {tasks.length === 0 ? (
          <p className="sub" style={{ marginTop: 14 }}>还没有导入任务。选择景区并上传一份资料开始。</p>
        ) : (
          <div style={{ overflowX: 'auto', marginTop: 12 }}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>文件</th>
                  <th>景区</th>
                  <th>状态</th>
                  <th>进度 / 原因</th>
                  <th>草稿</th>
                  <th>时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td>
                      <b>#{task.id}</b> {task.filename}
                      <div className="sub" style={{ fontSize: 12 }}>{formatBytes(task.file_size)}</div>
                    </td>
                    <td>{task.area_name || task.area_id}</td>
                    <td>{TASK_STATUS[task.status] ?? task.status}</td>
                    <td style={{ maxWidth: 260 }}>
                      {task.error ? (
                        <span style={{ color: 'var(--bad)' }}>{task.error}</span>
                      ) : task.is_running ? (
                        <div>
                          <div>{task.progress}%</div>
                          <div style={{ height: 6, background: 'var(--line, #e5e7eb)', borderRadius: 4 }}>
                            <div style={{ width: `${task.progress}%`, height: '100%', background: 'var(--pine, #2f5d50)', borderRadius: 4 }} />
                          </div>
                        </div>
                      ) : (
                        <span className="sub">
                          {task.meta?.doc_kind_label || task.doc_kind} · {task.parsed_chars} 字
                        </span>
                      )}
                    </td>
                    <td>
                      {(task.counts?.pending ?? 0) > 0 ? `待审 ${task.counts?.pending}` : ''}
                      {(task.counts?.published ?? 0) > 0 ? ` 已发布 ${task.counts?.published}` : ''}
                      {(task.counts?.discarded ?? 0) > 0 ? ` 已丢弃 ${task.counts?.discarded}` : ''}
                      {task.draft_count === 0 && !task.is_running && task.status !== 'failed' ? '—' : ''}
                    </td>
                    <td>{formatDate(task.created_at)}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" className="admin-btn admin-btn-sm" onClick={() => openTask(task)}>
                          {task.status === 'draft_ready' ? '审核草稿' : '查看'}
                        </button>
                        {!task.is_running && task.status !== 'queued' ? (
                          <button
                            type="button"
                            className="admin-btn admin-btn-sm"
                            disabled={busy === `task-${task.id}`}
                            onClick={() => void retryTask(task)}
                          >
                            重新生成
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {detail ? (
        <div className="admin-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <h2>
                任务 #{detail.id} · {detail.filename}
                <span className="chip" style={{ marginLeft: 8 }}>{TASK_STATUS[detail.status] ?? detail.status}</span>
              </h2>
              <p className="sub">
                {detail.area_name || detail.area_id} · {detail.meta?.doc_kind_label || detail.doc_kind || '资料'}
                {' '}· {detail.parsed_chars || 0} 字 · 上传于 {formatDate(detail.created_at)}
                {detail.published_at ? ` · 发布于 ${formatDate(detail.published_at)}（${detail.published_by || '管理员'}）` : ''}
                {detail.knowledge_doc_id ? ` · 知识文档 #${detail.knowledge_doc_id}` : ''}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <button type="button" className="admin-btn admin-btn-sm" onClick={closeTask}>关闭</button>
            </div>
          </div>

          {detail.is_running ? (
            <p style={{ marginTop: 14 }}>
              正在{detail.status === 'parsing' ? '解析资料' : detail.status === 'queued' ? '排队' : '调用大模型生成草稿'}…
              {' '}{detail.progress}%，页面会自动刷新。
            </p>
          ) : null}
          {detail.error ? (
            <p role="alert" style={{ marginTop: 12, color: 'var(--bad)' }}>
              失败原因：{detail.error}
            </p>
          ) : null}
          {detail.meta?.segments ? (
            <p className="sub" style={{ marginTop: 8 }}>
              模型 {detail.meta.model || '—'} · 文本分 {detail.meta.segments} 段抽取，成功 {detail.meta.segments_ok ?? '—'} 段
              {detail.meta.segments_truncated ? ' · 资料过长，仅处理了前几段' : ''}
              {Array.isArray(detail.meta.segment_errors) && detail.meta.segment_errors.length
                ? ` · 部分失败：${detail.meta.segment_errors.join('；')}` : ''}
            </p>
          ) : null}

          {!detail.is_running && detail.status !== 'failed' ? (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 14, paddingTop: 12, borderTop: '1px dashed var(--line, #e5e7eb)' }}>
              <b>草稿 {drafts.length} 条</b>
              <span className="chip">待审 {detail.counts?.pending ?? 0}</span>
              <span className="chip">已发布 {detail.counts?.published ?? 0}</span>
              <span className="chip muted">已丢弃 {detail.counts?.discarded ?? 0}</span>
              <span className="grow" style={{ flex: 1 }} />
              <button
                type="button"
                className="admin-btn admin-btn-sm"
                disabled={busy === 'merge' || selectedIds.filter((id) => pendingKnowledgeIds.has(id)).length < 2}
                onClick={() => void mergeSelected()}
              >
                合并所选知识块
              </button>
              <button
                type="button"
                className="admin-btn admin-btn-sm"
                disabled={!!busy || pendingDrafts.length === 0}
                onClick={() => void publish(selectedIds.filter((id) => pendingDrafts.some((draft) => draft.id === id)))}
              >
                发布所选（{selectedIds.filter((id) => pendingDrafts.some((draft) => draft.id === id)).length}）
              </button>
              <button
                type="button"
                className="admin-btn admin-btn-sm primary"
                disabled={!!busy || pendingDrafts.length === 0}
                onClick={() => void publish()}
              >
                {busy === 'publish' ? '发布中…' : `发布全部待审草稿（${pendingDrafts.length}）`}
              </button>
              <button
                type="button"
                className="admin-btn admin-btn-sm"
                disabled={!!busy || pendingDrafts.length === 0}
                onClick={() => void discardTask(detail)}
              >
                丢弃全部待审
              </button>
            </div>
          ) : null}

          <div style={{ display: 'grid', gap: 14, marginTop: 16 }}>
            {drafts.length === 0 && !detail.is_running && detail.status !== 'failed' ? (
              <p className="sub">暂无草稿。</p>
            ) : null}
            {drafts.map((draft) => {
              const edit = edits[draft.id] ?? {
                title: draft.title, content: draft.content, fields: { ...(draft.fields ?? {}) },
              };
              const pending = draft.status === 'pending';
              const processing = busy === `draft-${draft.id}`;
              return (
                <div key={draft.id} style={{ border: '1px solid var(--line, #e5e7eb)', borderRadius: 10, padding: 14 }}>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    {pending && draft.kind === 'knowledge' ? (
                      <input
                        type="checkbox"
                        aria-label={`选择草稿 ${draft.id}`}
                        checked={selectedIds.includes(draft.id)}
                        onChange={() => toggleSelected(draft.id)}
                      />
                    ) : null}
                    <span className="chip dark">{DRAFT_KIND[draft.kind] ?? draft.kind}</span>
                    <span className="chip">{DRAFT_STATUS[draft.status] ?? draft.status}</span>
                    <b style={{ flex: 1, minWidth: 160 }}>#{draft.id} {draft.title || '（无标题）'}</b>
                    {pending ? (
                      <>
                        <button
                          type="button"
                          className="admin-btn admin-btn-sm primary"
                          disabled={processing}
                          onClick={() => void saveDraft(draft)}
                        >
                          {processing ? '处理中…' : '保存修改'}
                        </button>
                        {draft.kind === 'knowledge' ? (
                          <button
                            type="button"
                            className="admin-btn admin-btn-sm"
                            disabled={processing}
                            onClick={() => void splitDraft(draft)}
                          >
                            拆分
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="admin-btn admin-btn-sm"
                          disabled={processing}
                          onClick={() => void discardDraft(draft)}
                        >
                          丢弃
                        </button>
                      </>
                    ) : null}
                    {draft.status === 'discarded' ? (
                      <button
                        type="button"
                        className="admin-btn admin-btn-sm"
                        disabled={processing}
                        onClick={() => void restoreDraft(draft)}
                      >
                        恢复为待审核
                      </button>
                    ) : null}
                  </div>

                  {draft.issues.length > 0 ? (
                    <ul style={{ margin: '8px 0 0', paddingLeft: 20, fontSize: 12.5 }}>
                      {draft.issues.map((issue, index) => (
                        <li
                          key={`${issue.code}-${index}`}
                          style={{ color: issue.level === 'error' ? 'var(--bad)' : '#a16207' }}
                        >
                          {issue.level === 'error' ? '错误' : '提示'}：{issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <div style={{ marginTop: 10 }}>
                    {pending ? renderEditable(draft, edit) : renderReadonly(draft)}
                  </div>
                  {draft.status === 'published' ? (
                    <p className="sub" style={{ marginTop: 8, fontSize: 12 }}>
                      发布于 {formatDate(draft.published_at)} · {draft.published_by || '管理员'}
                      {draft.published_ref ? ` · 关联记录 ${draft.published_ref}` : ''}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
