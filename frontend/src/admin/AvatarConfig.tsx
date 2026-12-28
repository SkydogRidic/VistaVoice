import { useEffect, useMemo, useState } from 'react';
import { adminApi } from '../api/endpoints';
import type { AvatarInfo } from '../api/types';
import { AVATAR_PRESETS, resolveAvatarPreset, type AvatarPreset } from '../avatar/presets';
import { EmptyState, ErrorState, Loading } from '../components/States';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/hooks';

interface AvatarForm {
  name: string;
  welcome_text: string;
  speed: number;
}

const EMPTY_FORM: AvatarForm = { name: '', welcome_text: '', speed: 1 };

export function AvatarConfig() {
  const { toast } = useToast();
  const areas = useApi(() => adminApi.areas(), []);
  const avatars = useApi(() => adminApi.avatars(), []);
  const [areaId, setAreaId] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState(AVATAR_PRESETS[0].id);
  const [form, setForm] = useState<AvatarForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [modelReady, setModelReady] = useState<Record<string, boolean>>({});
  const [previewFailed, setPreviewFailed] = useState<Record<string, boolean>>({});

  const areaList = areas.data ?? [];
  const area = areaList.find((item) => item.id === areaId) ?? null;
  const areaName = area?.name ?? '景区';
  const activeAvatar = useMemo<AvatarInfo | null>(() => {
    const rows = (avatars.data ?? [])
      .filter((item) => item.area_id === areaId && item.status === 'active')
      .sort((a, b) => b.id - a.id);
    return rows[0] ?? null;
  }, [avatars.data, areaId]);
  const activePreset = resolveAvatarPreset(activeAvatar?.appearance);
  const selectedPreset = AVATAR_PRESETS.find((item) => item.id === selectedPresetId) ?? AVATAR_PRESETS[0];

  useEffect(() => {
    if (!areaId && areaList.length) setAreaId(areaList[0].id);
  }, [areaList, areaId]);

  useEffect(() => {
    if (!areaId) return;
    const preset = resolveAvatarPreset(activeAvatar?.appearance);
    setSelectedPresetId(preset.id);
    setForm({
      name: activeAvatar?.name?.trim() || preset.defaultName,
      welcome_text: activeAvatar?.welcome_text || preset.welcomeText(areaName),
      speed: activeAvatar?.speed ?? preset.speed,
    });
    setDirty(false);
    // 仅景区切换或保存后重新加载时回填；编辑输入不会触发这个 effect。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaId, activeAvatar?.id, activeAvatar?.updated_at, areaName]);

  useEffect(() => {
    let cancelled = false;
    for (const preset of AVATAR_PRESETS) {
      fetch(preset.modelUrl)
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.json();
        })
        .then(() => {
          if (!cancelled) setModelReady((prev) => ({ ...prev, [preset.id]: true }));
        })
        .catch(() => {
          if (!cancelled) setModelReady((prev) => ({ ...prev, [preset.id]: false }));
        });
    }
    return () => { cancelled = true; };
  }, []);

  const notifyDirty = () => setDirty(true);

  const changeArea = (nextAreaId: string) => {
    if (nextAreaId === areaId) return;
    if (dirty && !window.confirm('当前修改还没有保存，切换景区会丢弃修改。继续吗？')) return;
    setAreaId(nextAreaId);
  };

  const selectPreset = (preset: AvatarPreset) => {
    if (preset.id === selectedPresetId) return;
    if (modelReady[preset.id] === false) {
      toast(`「${preset.title}」模型文件还没下载，请先运行 download-avatar-models.ps1`, 'error');
      return;
    }
    setSelectedPresetId(preset.id);
    setDirty(true);
    if (activeAvatar && preset.id === activePreset.id) {
      setForm({
        name: activeAvatar.name?.trim() || preset.defaultName,
        welcome_text: activeAvatar.welcome_text || preset.welcomeText(areaName),
        speed: activeAvatar.speed ?? preset.speed,
      });
    } else {
      setForm({
        name: preset.defaultName,
        welcome_text: preset.welcomeText(areaName),
        speed: preset.speed,
      });
    }
  };

  const save = async () => {
    if (!areaId || !selectedPreset) return;
    const name = form.name.trim();
    if (!name) {
      toast('请填写形象名称', 'error');
      return;
    }
    if (modelReady[selectedPreset.id] === false) {
      toast(`「${selectedPreset.title}」模型文件还没下载，请先运行 download-avatar-models.ps1`, 'error');
      return;
    }
    const speed = Math.min(1.5, Math.max(0.8, Number(form.speed) || selectedPreset.speed));
    setBusy(true);
    try {
      const payload = {
        name,
        welcome_text: form.welcome_text.trim(),
        speed,
        appearance: selectedPreset.id,
        outfit: selectedPreset.outfit,
      };
      if (activeAvatar) {
        await adminApi.patchAvatar(activeAvatar.id, payload);
      } else {
        const created = await adminApi.createAvatar({ area_id: areaId, ...payload });
        await adminApi.activateAvatar(created.id);
      }
      setDirty(false);
      toast(`已为「${areaName}」保存数字人形象：${selectedPreset.title}`);
      avatars.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (areas.loading || avatars.loading) return <Loading />;
  if (areas.error || avatars.error) {
    return (
      <ErrorState
        message={areas.error ?? avatars.error ?? '加载失败'}
        onRetry={() => { areas.reload(); avatars.reload(); }}
      />
    );
  }
  if (!areaList.length) return <EmptyState title="还没有景区" hint="先在系统里创建景区，再选择数字人形象。" />;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section className="admin-card">
        <div className="toolbar" style={{ alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 220 }}>
            <h2>数字人形象</h2>
            <p className="sub" style={{ margin: '6px 0 0' }}>
              为每个景区选择一套 Live2D 讲解员形象。模型文件不随程序分发，首次使用请运行根目录的 <code>download-avatar-models.ps1</code>。
            </p>
          </div>
          <span className="grow" />
          <div>
            <label className="admin-label">当前景区</label>
            <select className="admin-select" style={{ minWidth: 180 }} value={areaId} onChange={(event) => changeArea(event.target.value)}>
              {areaList.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="avatar-gallery">
          {AVATAR_PRESETS.map((preset) => {
            const selected = preset.id === selectedPresetId;
            const current = preset.id === activePreset.id;
            const missing = modelReady[preset.id] === false;
            return (
              <button
                type="button"
                key={preset.id}
                className={`avatar-card ${selected ? 'is-selected' : ''}`}
                aria-pressed={selected}
                disabled={missing}
                title={missing ? `模型未下载：请先运行 download-avatar-models.ps1` : undefined}
                onClick={() => selectPreset(preset)}
              >
                <div className="avatar-card-media">
                  {!previewFailed[preset.id] ? (
                    <img
                      src={preset.previewUrl}
                      alt={`${preset.title} 数字人预览`}
                      loading="lazy"
                      onError={() => setPreviewFailed((prev) => ({ ...prev, [preset.id]: true }))}
                    />
                  ) : (
                    <span className="avatar-card-fallback">{preset.title}</span>
                  )}
                  <div className="avatar-card-badges">
                    {current ? <span className="avatar-badge-current">当前使用</span> : null}
                    {selected && !current ? <span className="avatar-badge-selected">待保存</span> : null}
                    {missing ? <span className="avatar-badge-missing">模型未下载</span> : null}
                  </div>
                </div>
                <div className="avatar-card-body">
                  <div className="avatar-card-title">
                    <b>{preset.title}</b>
                    <span className="chip">{preset.gender}</span>
                    <span className="chip muted">{preset.style}</span>
                  </div>
                  <p>{preset.description}</p>
                  <small>推荐名称：{preset.defaultName}</small>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="admin-card">
        <div className="toolbar" style={{ alignItems: 'baseline' }}>
          <h2>当前景区形象设置</h2>
          <span className="chip">{selectedPreset.title}</span>
          {dirty ? <span className="chip gold">有未保存修改</span> : null}
          <span className="grow" />
          <span className="sub">{activeAvatar ? `当前使用：${activeAvatar.name}` : '还没有启用形象'}</span>
        </div>
        <div className="avatar-settings-grid">
          <div>
            <label className="admin-label">名称</label>
            <input
              className="admin-input"
              value={form.name}
              onChange={(event) => { setForm((prev) => ({ ...prev, name: event.target.value })); notifyDirty(); }}
              placeholder={selectedPreset.defaultName}
            />
          </div>
          <div>
            <label className="admin-label">语速（0.8–1.5）</label>
            <input
              className="admin-input"
              type="number"
              step={0.05}
              min={0.8}
              max={1.5}
              value={form.speed}
              onChange={(event) => { setForm((prev) => ({ ...prev, speed: Number(event.target.value) })); notifyDirty(); }}
            />
          </div>
          <div className="avatar-settings-wide">
            <label className="admin-label">开场白</label>
            <textarea
              className="admin-textarea"
              style={{ minHeight: 84 }}
              value={form.welcome_text}
              onChange={(event) => { setForm((prev) => ({ ...prev, welcome_text: event.target.value })); notifyDirty(); }}
            />
          </div>
        </div>
        <div className="toolbar" style={{ marginTop: 14 }}>
          <span className="sub" style={{ fontSize: 12, color: 'var(--muted)' }}>
            保存后立即用于「{areaName}」的游客端；声线仍由声音库统一负责，本页不修改声线。
          </span>
          <span className="grow" />
          <button
            type="button"
            className="admin-btn primary"
            disabled={busy || modelReady[selectedPreset.id] === false}
            onClick={() => void save()}
          >
            {busy ? '保存中…' : '保存当前形象'}
          </button>
        </div>
      </section>
    </div>
  );
}
