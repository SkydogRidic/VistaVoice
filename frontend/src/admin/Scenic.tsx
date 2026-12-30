import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { adminApi } from '../api/endpoints';
import { mediaUrl } from '../api/http';
import type { GuideAvatar, GuideComboInput, GuidePersona, VoiceInfo } from '../api/types';
import { EmptyState, ErrorState, Loading } from '../components/States';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/hooks';

type Tab = 'scenic' | 'materials' | 'avatars' | 'personas';

interface AreaForm {
  name: string; tag: string; level: string; intro: string; theme_color: string;
}

interface MaterialsDraft {
  avatar_ids: string[];
  voice_ids: string[];
  persona_ids: string[];
  default: GuideComboInput;
}

const EMPTY_AREA: AreaForm = { name: '', tag: '', level: '', intro: '', theme_color: '' };
const EMPTY_PERSONA = {
  name: '', description: '', tags: '', system_prompt: '', sort_order: 0,
};

export function Scenic() {
  const { toast } = useToast();
  const areas = useApi(() => adminApi.areas(), []);
  const catalog = useApi(() => adminApi.avatarCatalog(), []);
  const personas = useApi(() => adminApi.personas(), []);
  const [tab, setTab] = useState<Tab>('scenic');
  const [areaId, setAreaId] = useState('');
  const [areaForm, setAreaForm] = useState<AreaForm>(EMPTY_AREA);
  const [newAreaName, setNewAreaName] = useState('');
  const [busy, setBusy] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaList = areas.data ?? [];
  const area = areaList.find((item) => item.id === areaId) ?? null;

  const [avatarDrafts, setAvatarDrafts] = useState<GuideAvatar[]>([]);
  const [personaDrafts, setPersonaDrafts] = useState<GuidePersona[]>([]);
  const [newPersona, setNewPersona] = useState({ ...EMPTY_PERSONA });
  const [materialsVersion, setMaterialsVersion] = useState(0);
  const materials = useApi(
    () => (areaId ? adminApi.areaMaterials(areaId) : Promise.resolve(null)),
    [areaId, materialsVersion],
  );
  const [draft, setDraft] = useState<MaterialsDraft>({
    avatar_ids: [], voice_ids: [], persona_ids: [],
    default: { avatar_id: '', voice_id: '', persona_id: '' },
  });

  useEffect(() => {
    if (!areaId && areaList.length) setAreaId(areaList[0].id);
  }, [areaList, areaId]);

  useEffect(() => {
    if (!area) return;
    setAreaForm({
      name: area.name ?? '', tag: area.tag ?? '', level: area.level ?? '',
      intro: area.intro ?? '', theme_color: area.theme_color ?? '',
    });
  }, [area?.id, area?.name, area?.tag, area?.level, area?.intro, area?.theme_color]);

  useEffect(() => {
    setAvatarDrafts(catalog.data?.items ?? []);
  }, [catalog.data]);

  useEffect(() => {
    setPersonaDrafts(personas.data?.items ?? []);
  }, [personas.data]);

  useEffect(() => {
    const data = materials.data;
    if (!data) return;
    setDraft({
      avatar_ids: data.avatars.filter((item) => item.selected).map((item) => item.id),
      voice_ids: data.voices.filter((item) => item.selected).map((item) => item.id),
      persona_ids: data.personas.filter((item) => item.selected).map((item) => item.id),
      default: { ...data.default },
    });
  }, [materials.data]);

  const reloadAll = () => {
    areas.reload();
    materials.reload();
  };

  const saveArea = async () => {
    if (!areaId) return;
    setBusy('area');
    try {
      await adminApi.updateArea(areaId, areaForm);
      toast('景区信息已保存');
      areas.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const createArea = async () => {
    const name = newAreaName.trim();
    if (!name) return;
    setBusy('new-area');
    try {
      const created = await adminApi.createArea({ name });
      setNewAreaName('');
      areas.reload();
      setAreaId(created.id);
      toast(`已创建景区「${created.name}」`);
    } catch (err) {
      toast(err instanceof Error ? err.message : '创建景区失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const uploadBackground = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !areaId) return;
    setUploading(true);
    try {
      await adminApi.uploadAreaBackground(areaId, file);
      toast('背景图已更新');
      areas.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '背景图上传失败', 'error');
    } finally {
      setUploading(false);
    }
  };

  const removeBackground = async () => {
    if (!areaId || !window.confirm('删除当前景区背景图？删除后会回退到通用背景。')) return;
    setUploading(true);
    try {
      await adminApi.deleteAreaBackground(areaId);
      toast('背景图已删除，游客端回退到通用背景');
      areas.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除背景图失败', 'error');
    } finally {
      setUploading(false);
    }
  };

  const saveAvatar = async (item: GuideAvatar) => {
    setBusy(item.id);
    try {
      await adminApi.patchAvatarCatalog(item.id, {
        name: item.name, description: item.description, gender: item.gender,
        style: item.style, preview_url: item.preview_url || '', enabled: item.enabled,
        sort_order: Number(item.sort_order) || 0,
      });
      toast(`形象「${item.name}」已保存`);
      catalog.reload();
      materials.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存形象失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const savePersona = async (item: GuidePersona) => {
    setBusy(item.id);
    try {
      await adminApi.patchPersona(item.id, {
        name: item.name, description: item.description, system_prompt: item.system_prompt ?? '',
        tags: item.tags, enabled: item.enabled, sort_order: Number(item.sort_order) || 0,
      });
      toast(`性格「${item.name}」已保存`);
      personas.reload();
      materials.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存性格失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const createPersona = async () => {
    if (!newPersona.name.trim() || !newPersona.system_prompt.trim()) {
      toast('请填写性格名称和系统提示词', 'error');
      return;
    }
    setBusy('new-persona');
    try {
      await adminApi.createPersona({
        ...newPersona,
        sort_order: Number(newPersona.sort_order) || 0,
      });
      setNewPersona({ ...EMPTY_PERSONA });
      toast('性格已创建；可在“景区可用范围”中勾选给景区使用');
      personas.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '创建性格失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const removePersona = async (item: GuidePersona) => {
    if (!window.confirm(`删除性格「${item.name}」？已使用它的景区默认组合会自动切换。`)) return;
    setBusy(item.id);
    try {
      await adminApi.deletePersona(item.id);
      toast('性格已删除');
      personas.reload();
      materials.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除性格失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const setAvatarField = (id: string, key: keyof GuideAvatar, value: string | boolean | number) => {
    setAvatarDrafts((prev) => prev.map((item) => (item.id === id ? { ...item, [key]: value } : item)));
  };

  const setPersonaField = (id: string, key: keyof GuidePersona, value: string | boolean | number) => {
    setPersonaDrafts((prev) => prev.map((item) => (item.id === id ? { ...item, [key]: value } : item)));
  };

  const toggleMaterial = (kind: 'avatar' | 'voice' | 'persona', id: string) => {
    setDraft((prev) => {
      const key = kind === 'avatar' ? 'avatar_ids' : kind === 'voice' ? 'voice_ids' : 'persona_ids';
      const defaultKey = kind === 'avatar' ? 'avatar_id' : kind === 'voice' ? 'voice_id' : 'persona_id';
      const ids = prev[key];
      const nextIds = ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
      const nextDefault = { ...prev.default };
      if (!nextIds.includes(nextDefault[defaultKey])) {
        nextDefault[defaultKey] = nextIds[0] ?? '';
      }
      return { ...prev, [key]: nextIds, default: nextDefault };
    });
  };

  const saveMaterials = async () => {
    if (!areaId) return;
    setBusy('materials');
    try {
      await adminApi.saveAreaMaterials(areaId, {
        avatar_ids: draft.avatar_ids,
        voice_ids: draft.voice_ids,
        persona_ids: draft.persona_ids,
        default: draft.default,
      });
      toast('景区可用范围与默认组合已保存');
      materials.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setBusy('');
    }
  };

  const selectedVoices = useMemo(
    () => (materials.data?.voices ?? []).filter((item) => draft.voice_ids.includes(item.id)),
    [materials.data, draft.voice_ids],
  );

  if (areas.loading && !areas.data) return <Loading />;
  if (areas.error && !areas.data) {
    return <ErrorState message={areas.error} onRetry={areas.reload} />;
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="tabs">
        <button type="button" className={tab === 'scenic' ? 'active' : ''} onClick={() => setTab('scenic')}>景区背景与主题</button>
        <button type="button" className={tab === 'materials' ? 'active' : ''} onClick={() => setTab('materials')}>景区可用范围与默认组合</button>
        <button type="button" className={tab === 'avatars' ? 'active' : ''} onClick={() => setTab('avatars')}>形象目录</button>
        <button type="button" className={tab === 'personas' ? 'active' : ''} onClick={() => setTab('personas')}>性格目录</button>
      </div>

      {tab === 'scenic' && (
        <>
          <section className="admin-card">
            <div className="toolbar" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div>
                <h2>景区</h2>
                <p className="sub" style={{ margin: '6px 0 0' }}>编辑景区信息、上传背景图与设置主题色；游客端重新拉取即可看到。</p>
              </div>
              <span className="grow" />
              <div>
                <label className="admin-label">当前景区</label>
                <select className="admin-select" style={{ minWidth: 190 }} value={areaId}
                  onChange={(event) => setAreaId(event.target.value)}>
                  {areaList.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </div>
            </div>
            <div className="toolbar" style={{ marginTop: 14 }}>
              <input className="admin-input" style={{ maxWidth: 240 }} placeholder="新景区名称"
                value={newAreaName} onChange={(event) => setNewAreaName(event.target.value)} />
              <button type="button" className="admin-btn" disabled={busy === 'new-area' || !newAreaName.trim()}
                onClick={() => void createArea()}>{busy === 'new-area' ? '创建中…' : '新增景区'}</button>
            </div>
          </section>

          {area && (
            <section className="admin-card">
              <h3 style={{ margin: '0 0 12px' }}>{area.name} <span className="chip muted">{area.id}</span></h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                <div><label className="admin-label">名称</label>
                  <input className="admin-input" value={areaForm.name}
                    onChange={(event) => setAreaForm({ ...areaForm, name: event.target.value })} /></div>
                <div><label className="admin-label">标签</label>
                  <input className="admin-input" value={areaForm.tag}
                    onChange={(event) => setAreaForm({ ...areaForm, tag: event.target.value })} /></div>
                <div><label className="admin-label">等级</label>
                  <input className="admin-input" value={areaForm.level}
                    onChange={(event) => setAreaForm({ ...areaForm, level: event.target.value })} /></div>
                <div><label className="admin-label">主题色</label>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input type="color" aria-label="选择主题色"
                      value={/^#[0-9a-f]{6}$/i.test(areaForm.theme_color) ? areaForm.theme_color : '#2f6b5e'}
                      onChange={(event) => setAreaForm({ ...areaForm, theme_color: event.target.value })} />
                    <input className="admin-input" placeholder="#RRGGBB，留空用内置主题" value={areaForm.theme_color}
                      onChange={(event) => setAreaForm({ ...areaForm, theme_color: event.target.value })} />
                    <button type="button" className="admin-btn admin-btn-sm"
                      onClick={() => setAreaForm({ ...areaForm, theme_color: '' })}>清空</button>
                  </div>
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <label className="admin-label">简介</label>
                <textarea className="admin-input" rows={3} value={areaForm.intro}
                  onChange={(event) => setAreaForm({ ...areaForm, intro: event.target.value })} />
              </div>
              <div className="toolbar" style={{ marginTop: 14 }}>
                <button type="button" className="admin-btn primary" disabled={busy === 'area'}
                  onClick={() => void saveArea()}>{busy === 'area' ? '保存中…' : '保存景区信息'}</button>
                <span className="sub">游客端背景图通过当前服务器地址提供，并带缓存头。</span>
              </div>

              <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--line, #e5e7eb)' }}>
                <h4 style={{ margin: '0 0 8px' }}>景区背景图</h4>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  <div style={{
                    width: 260, maxWidth: '100%', aspectRatio: '16 / 9', borderRadius: 12, overflow: 'hidden',
                    background: 'linear-gradient(135deg, #e8f1ec, #d7e6df)', display: 'grid', placeItems: 'center',
                  }}>
                    {area.background_url ? (
                      <img src={mediaUrl(area.background_url)} alt="景区背景预览"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : <span className="sub">未设置，使用通用背景</span>}
                  </div>
                  <div style={{ display: 'grid', gap: 8 }}>
                    <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
                      onChange={(event) => void uploadBackground(event)} />
                    <button type="button" className="admin-btn primary" disabled={uploading}
                      onClick={() => fileRef.current?.click()}>
                      {uploading ? '处理中…' : area.background_url ? '替换背景图' : '上传背景图'}
                    </button>
                    {area.background_url && (
                      <button type="button" className="admin-btn danger" disabled={uploading}
                        onClick={() => void removeBackground()}>删除背景图</button>
                    )}
                    <span className="sub">PNG / JPEG / WebP，最大 5 MB</span>
                  </div>
                </div>
              </div>
            </section>
          )}
        </>
      )}

      {tab === 'avatars' && (
        <section className="admin-card">
          <div className="toolbar" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div>
              <h2>数字人形象目录（4 款官方 Live2D）</h2>
              <p className="sub" style={{ margin: '6px 0 0' }}>
                仅可启停、排序与维护名称/描述/缩略图元数据；不支持上传自定义模型。停用后游客端不可见，相关景区默认组合自动切换。
              </p>
            </div>
            <span className="grow" />
            <button type="button" className="admin-btn" onClick={catalog.reload}>刷新</button>
          </div>
          {catalog.loading && !catalog.data ? <Loading /> : (
            <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
              {avatarDrafts.map((item) => (
                <div key={item.id} className="admin-card" style={{ margin: 0 }}>
                  <div className="toolbar" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <div style={{ width: 74, height: 88, borderRadius: 12, overflow: 'hidden', background: '#eef4f0', flex: 'none' }}>
                      {item.preview_url ? (
                        <img src={mediaUrl(item.preview_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      ) : null}
                    </div>
                    <div style={{ flex: 1, minWidth: 220 }}>
                      <div className="toolbar" style={{ flexWrap: 'wrap' }}>
                        <span className="chip muted">{item.id}</span>
                        <span className="chip">{item.enabled ? '已启用' : '已停用'}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginTop: 8 }}>
                        <div><label className="admin-label">名称</label>
                          <input className="admin-input" value={item.name}
                            onChange={(event) => setAvatarField(item.id, 'name', event.target.value)} /></div>
                        <div><label className="admin-label">风格</label>
                          <input className="admin-input" value={item.style}
                            onChange={(event) => setAvatarField(item.id, 'style', event.target.value)} /></div>
                        <div><label className="admin-label">性别</label>
                          <input className="admin-input" value={item.gender}
                            onChange={(event) => setAvatarField(item.id, 'gender', event.target.value)} /></div>
                        <div><label className="admin-label">排序</label>
                          <input className="admin-input" type="number" min={0} value={item.sort_order}
                            onChange={(event) => setAvatarField(item.id, 'sort_order', Number(event.target.value))} /></div>
                        <div style={{ gridColumn: 'span 2' }}><label className="admin-label">缩略图地址</label>
                          <input className="admin-input" value={item.preview_url}
                            onChange={(event) => setAvatarField(item.id, 'preview_url', event.target.value)} /></div>
                      </div>
                      <div style={{ marginTop: 8 }}><label className="admin-label">描述</label>
                        <textarea className="admin-input" rows={2} value={item.description}
                          onChange={(event) => setAvatarField(item.id, 'description', event.target.value)} /></div>
                      <div className="toolbar" style={{ marginTop: 10 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input type="checkbox" checked={item.enabled}
                            onChange={(event) => setAvatarField(item.id, 'enabled', event.target.checked)} /> 启用
                        </label>
                        <button type="button" className="admin-btn primary admin-btn-sm" disabled={busy === item.id}
                          onClick={() => void saveAvatar(item)}>{busy === item.id ? '保存中…' : '保存'}</button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'personas' && (
        <>
          <section className="admin-card">
            <h2>新增性格</h2>
            <p className="sub" style={{ margin: '6px 0 12px' }}>
              提示词由服务器读取并在对话时叠加全局讲解与安全规则；可用 {`{area}`} 占位景区名称。
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <div><label className="admin-label">名称</label>
                <input className="admin-input" value={newPersona.name}
                  onChange={(event) => setNewPersona({ ...newPersona, name: event.target.value })} /></div>
              <div><label className="admin-label">标签（逗号分隔）</label>
                <input className="admin-input" value={newPersona.tags}
                  onChange={(event) => setNewPersona({ ...newPersona, tags: event.target.value })} /></div>
              <div><label className="admin-label">排序</label>
                <input className="admin-input" type="number" min={0} value={newPersona.sort_order}
                  onChange={(event) => setNewPersona({ ...newPersona, sort_order: Number(event.target.value) })} /></div>
            </div>
            <div style={{ marginTop: 10 }}><label className="admin-label">描述</label>
              <input className="admin-input" value={newPersona.description}
                onChange={(event) => setNewPersona({ ...newPersona, description: event.target.value })} /></div>
            <div style={{ marginTop: 10 }}><label className="admin-label">系统提示词</label>
              <textarea className="admin-input" rows={4} value={newPersona.system_prompt}
                placeholder="例如：你是{area}的 AI 导游，说话活泼、口语化……"
                onChange={(event) => setNewPersona({ ...newPersona, system_prompt: event.target.value })} /></div>
            <div className="toolbar" style={{ marginTop: 12 }}>
              <button type="button" className="admin-btn primary" disabled={busy === 'new-persona'}
                onClick={() => void createPersona()}>{busy === 'new-persona' ? '创建中…' : '创建性格'}</button>
            </div>
          </section>

          <section className="admin-card">
            <div className="toolbar">
              <h2>性格目录</h2>
              <span className="grow" />
              <button type="button" className="admin-btn" onClick={personas.reload}>刷新</button>
            </div>
            {personas.loading && !personas.data ? <Loading /> : (
              <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
                {personaDrafts.map((item) => (
                  <div key={item.id} className="admin-card" style={{ margin: 0 }}>
                    <div className="toolbar" style={{ flexWrap: 'wrap' }}>
                      <span className="chip muted">{item.id}</span>
                      {item.is_preset ? <span className="chip">预置</span> : null}
                      <span className={`chip ${item.enabled ? '' : 'muted'}`}>{item.enabled ? '已启用' : '已停用'}</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, marginTop: 8 }}>
                      <div><label className="admin-label">名称</label>
                        <input className="admin-input" value={item.name}
                          onChange={(event) => setPersonaField(item.id, 'name', event.target.value)} /></div>
                      <div><label className="admin-label">标签</label>
                        <input className="admin-input" value={item.tags}
                          onChange={(event) => setPersonaField(item.id, 'tags', event.target.value)} /></div>
                      <div><label className="admin-label">排序</label>
                        <input className="admin-input" type="number" min={0} value={item.sort_order}
                          onChange={(event) => setPersonaField(item.id, 'sort_order', Number(event.target.value))} /></div>
                      <div><label className="admin-label">描述</label>
                        <input className="admin-input" value={item.description}
                          onChange={(event) => setPersonaField(item.id, 'description', event.target.value)} /></div>
                    </div>
                    <div style={{ marginTop: 8 }}><label className="admin-label">系统提示词</label>
                      <textarea className="admin-input" rows={5} value={item.system_prompt ?? ''}
                        onChange={(event) => setPersonaField(item.id, 'system_prompt', event.target.value)} /></div>
                    <div className="toolbar" style={{ marginTop: 10 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input type="checkbox" checked={item.enabled}
                          onChange={(event) => setPersonaField(item.id, 'enabled', event.target.checked)} /> 启用
                      </label>
                      <button type="button" className="admin-btn primary admin-btn-sm" disabled={busy === item.id}
                        onClick={() => void savePersona(item)}>{busy === item.id ? '保存中…' : '保存'}</button>
                      {!item.is_preset && (
                        <button type="button" className="admin-btn danger admin-btn-sm" disabled={busy === item.id}
                          onClick={() => void removePersona(item)}>删除</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'materials' && (
        <section className="admin-card">
          <div className="toolbar" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div>
              <h2>景区可用范围与默认组合</h2>
              <p className="sub" style={{ margin: '6px 0 0' }}>
                游客只能在本景区勾选且全局已启用的素材里自由搭配；默认组合必须属于这些素材。
              </p>
            </div>
            <span className="grow" />
            <div>
              <label className="admin-label">当前景区</label>
              <select className="admin-select" style={{ minWidth: 190 }} value={areaId}
                onChange={(event) => setAreaId(event.target.value)}>
                {areaList.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
          </div>

          {!areaList.length ? (
            <EmptyState title="还没有景区" hint="先在“景区背景与主题”中新增景区。" />
          ) : materials.loading && !materials.data ? <Loading /> : materials.error && !materials.data ? (
            <ErrorState message={materials.error} onRetry={materials.reload} />
          ) : materials.data ? (
            <div style={{ display: 'grid', gap: 18, marginTop: 14 }}>
              <div>
                <h3 style={{ margin: '0 0 8px' }}>可用形象</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {materials.data.avatars.map((item) => (
                    <label key={item.id} className={`chip ${draft.avatar_ids.includes(item.id) ? '' : 'muted'}`}
                      style={{ cursor: item.enabled ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input type="checkbox" disabled={!item.enabled}
                        checked={draft.avatar_ids.includes(item.id)}
                        onChange={() => toggleMaterial('avatar', item.id)} />
                      {item.name}{item.enabled ? '' : '（已停用）'}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <h3 style={{ margin: '0 0 8px' }}>可用声线</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {materials.data.voices.map((item, index) => {
                    const usable = item.enabled && item.status === 'ready';
                    return (
                      <label key={item.id} className={`chip ${draft.voice_ids.includes(item.id) ? '' : 'muted'}`}
                        style={{ cursor: usable ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <input type="checkbox" disabled={!usable}
                          checked={draft.voice_ids.includes(item.id)}
                          onChange={() => toggleMaterial('voice', item.id)} />
                        {item.name}{item.usage_label ? ` · ${item.usage_label}` : ''}
                        {!usable ? `（${item.status !== 'ready' ? '未就绪' : '已停用'}）` : ''}
                      </label>
                    );
                  })}
                  {materials.data.voices.length === 0 ? <span className="sub">声音库中还没有声线，先到「声音库」添加。</span> : null}
                </div>
              </div>
              <div>
                <h3 style={{ margin: '0 0 8px' }}>可用性格</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {materials.data.personas.map((item) => (
                    <label key={item.id} className={`chip ${draft.persona_ids.includes(item.id) ? '' : 'muted'}`}
                      style={{ cursor: item.enabled ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input type="checkbox" disabled={!item.enabled}
                        checked={draft.persona_ids.includes(item.id)}
                        onChange={() => toggleMaterial('persona', item.id)} />
                      {item.name}{item.enabled ? '' : '（已停用）'}
                    </label>
                  ))}
                </div>
              </div>

              <div style={{ paddingTop: 14, borderTop: '1px solid var(--line, #e5e7eb)' }}>
                <h3 style={{ margin: '0 0 8px' }}>默认组合</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                  <div><label className="admin-label">默认形象</label>
                    <select className="admin-select" value={draft.default.avatar_id}
                      onChange={(event) => setDraft({ ...draft, default: { ...draft.default, avatar_id: event.target.value } })}>
                      {draft.avatar_ids.length === 0 && <option value="">未选择可用形象</option>}
                      {materials.data.avatars.filter((item) => draft.avatar_ids.includes(item.id)).map((item) => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                    </select></div>
                  <div><label className="admin-label">默认声线</label>
                    <select className="admin-select" value={draft.default.voice_id}
                      onChange={(event) => setDraft({ ...draft, default: { ...draft.default, voice_id: event.target.value } })}>
                      {selectedVoices.length === 0 && <option value="">暂无可用声线</option>}
                      {selectedVoices.map((item: VoiceInfo) => (
                        <option key={item.id} value={item.id}>{item.name}{item.usage_label ? ` · ${item.usage_label}` : ''}</option>
                      ))}
                    </select></div>
                  <div><label className="admin-label">默认性格</label>
                    <select className="admin-select" value={draft.default.persona_id}
                      onChange={(event) => setDraft({ ...draft, default: { ...draft.default, persona_id: event.target.value } })}>
                      {draft.persona_ids.length === 0 && <option value="">未选择可用性格</option>}
                      {materials.data.personas.filter((item) => draft.persona_ids.includes(item.id)).map((item) => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                    </select></div>
                </div>
              </div>
              <div className="toolbar">
                <button type="button" className="admin-btn primary" disabled={busy === 'materials'}
                  onClick={() => void saveMaterials()}>{busy === 'materials' ? '保存中…' : '保存可用范围与默认组合'}</button>
                <button type="button" className="admin-btn" onClick={() => reloadAll()}>重新加载</button>
              </div>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
