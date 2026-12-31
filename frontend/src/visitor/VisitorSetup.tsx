import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Art';
import { mediaUrl } from '../api/http';
import { DigitalHumanStage } from '../avatar/DigitalHumanStage';
import { useVisitorAuth } from '../auth/VisitorAuthContext';
import { useVisitor } from './VisitorContext';
import { markOnboarded, writeSelectedScene } from './onboarding';
import { VisitorAuthDialog } from './VisitorAuthDialog';

const EMPTY = { avatar_id: '', voice_id: '', persona_id: '' };

/**
 * 原生 APP 首次启动配置页：先选景区，再选导游形象 / 声线 / 性格。
 * 完成后写入 onboarded + 上次景区，之后启动直接进入该景区；修改入口在「我的」。
 */
export function VisitorSetup() {
  const { scenes, scene, setSceneId, guide, guideOptions, applyGuide, guideBusy } = useVisitor();
  const { user } = useVisitorAuth();
  const navigate = useNavigate();
  const [combo, setCombo] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [brokenPreview, setBrokenPreview] = useState<Record<string, boolean>>({});
  const [authOpen, setAuthOpen] = useState(false);

  const enabledScenes = useMemo(() => scenes.filter((item) => item.enabled), [scenes]);
  // 切换景区后旧 options 仍会在 useApi 的 state 中短暂保留，必须确认属于当前景区才渲染。
  const options = guideOptions && scene && guideOptions.area?.id === scene.id ? guideOptions : null;

  useEffect(() => {
    if (!guide || !scene || guide.area_id !== scene.id) return;
    setCombo({
      avatar_id: guide.avatar_id,
      voice_id: guide.voice_id,
      persona_id: guide.persona_id,
    });
    setError('');
  }, [scene?.id, guide?.area_id, guide?.avatar_id, guide?.voice_id, guide?.persona_id]);

  // 从配置页直接登录/注册后，已登录用户直接进入景区，不再要求完成匿名配置。
  useEffect(() => {
    if (user) navigate('/visitor/welcome', { replace: true });
  }, [user, navigate]);

  const avatar = useMemo(
    () => (options ? options.avatars.find((item) => item.id === combo.avatar_id) ?? options.default.avatar ?? null : null),
    [options, combo.avatar_id],
  );
  const voice = useMemo(
    () => (options ? options.voices.find((item) => item.id === combo.voice_id) ?? options.default.voice ?? null : null),
    [options, combo.voice_id],
  );
  const persona = useMemo(
    () => (options ? options.personas.find((item) => item.id === combo.persona_id) ?? options.default.persona ?? null : null),
    [options, combo.persona_id],
  );

  const chooseScene = (toAreaId: string) => {
    setError('');
    if (toAreaId === scene?.id) return;
    setCombo(EMPTY);
    setSceneId(toAreaId);
  };

  const finish = async () => {
    if (!scene || !options || !avatar || !persona) {
      setError('请先选择景区并完成导游形象/声线/性格配置');
      return;
    }
    const next = {
      avatar_id: avatar.id,
      voice_id: voice?.id || options.default.voice_id || options.voices[0]?.id || '',
      persona_id: persona.id,
    };
    setSaving(true);
    setError('');
    const ok = await applyGuide(next);
    setSaving(false);
    if (!ok) {
      setError('保存失败，请检查网络后重试');
      return;
    }
    writeSelectedScene(scene.id);
    markOnboarded();
    navigate('/visitor/welcome', { replace: true });
  };

  if (!scene) return null;
  if (!options || !avatar || !persona) {
    return (
      <div className="setup-page" data-testid="visitor-setup">
        <section className="me-card" style={{ padding: 32 }}>
          <div className="skeleton" style={{ height: 20, width: '38%', marginBottom: 12 }} />
          <div className="skeleton" style={{ height: 14, width: '62%' }} />
        </section>
      </div>
    );
  }

  const busy = saving || guideBusy;
  return (
    <div className="setup-page" data-testid="visitor-setup">
      <section className="me-card setup-head">
        <span className="me-kicker">欢迎使用 VistaVoice</span>
        <h1>先选景区，再搭配你的专属导游</h1>
        <p className="me-note">
          完成后会直接进入你选择的景区；之后可在「我的」里修改导游形象、声线与性格。
          {user ? ' 当前配置会保存到你的账号。' : ' 当前未登录，配置会保存在本机，登录后可同步到账号。'}
        </p>
        {!user ? (
          <div className="setup-login-row">
            <span className="me-note">已有账号？登录后下次打开可直接进入景区。</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAuthOpen(true)}>
              登录 / 注册
            </button>
          </div>
        ) : null}
      </section>

      <section className="me-card">
        <div className="me-card-head">
          <h2>1. 选择景区<span className="guide-count">{enabledScenes.length}</span></h2>
          <span className="me-note">选一个景区开始导览</span>
        </div>
        <div className="setup-scene-grid" role="radiogroup" aria-label="选择景区">
          {enabledScenes.map((item) => {
            const active = item.id === scene.id;
            return (
              <button key={item.id} type="button" role="radio" aria-checked={active}
                className={`setup-scene-option ${active ? 'active' : ''}`}
                onClick={() => chooseScene(item.id)}>
                <span className="guide-radio" aria-hidden="true" />
                <b>{item.name}</b>
                {item.tag ? <em>{item.tag}</em> : null}
                {item.intro ? <p>{item.intro}</p> : null}
              </button>
            );
          })}
        </div>
      </section>

      <section className="guide-stage-card me-card">
        <div className="guide-stage-copy">
          <span className="me-kicker">当前搭配 · {scene.name}</span>
          <h2>{avatar.name}</h2>
          <p>{persona.name}{voice ? ` · ${voice.name}` : ''}</p>
          <p className="me-note">{avatar.description}</p>
        </div>
        <div className="guide-stage-box">
          <DigitalHumanStage
            scene={{
              areaId: scene.id,
              areaName: scene.name,
              avatarName: avatar.name,
              welcomeText: '',
              appearance: avatar.id,
              outfit: '',
              modelUrl: avatar.model_url,
              previewUrl: avatar.preview_url,
              voice: voice ? {
                id: voice.id, name: voice.name, provider: voice.provider, model: voice.model,
                speaker_id: voice.speaker_id, status: voice.status,
              } : null,
            }}
            state="idle"
            emotion="happy"
            speakRequest={null}
            showState={false}
            className="stage-frame guide-stage"
          />
        </div>
      </section>

      <section className="me-card">
        <div className="me-card-head">
          <h2>2. 选择形象<span className="guide-count">{options.avatars.length}</span></h2>
          <span className="me-note">本景区可用的官方 Live2D 形象</span>
        </div>
        <div className="guide-avatar-grid" role="radiogroup" aria-label="选择形象">
          {options.avatars.map((item) => {
            const active = item.id === avatar.id;
            return (
              <button key={item.id} type="button" role="radio" aria-checked={active}
                className={`guide-avatar-option ${active ? 'active' : ''}`}
                onClick={() => setCombo((prev) => ({ ...prev, avatar_id: item.id }))}>
                <span className="guide-avatar-thumb">
                  {brokenPreview[item.id] || !item.preview_url
                    ? <Icon name="user" size={26} />
                    : (
                      <img src={mediaUrl(item.preview_url)} alt="" loading="lazy"
                        onError={() => setBrokenPreview((prev) => ({ ...prev, [item.id]: true }))} />
                    )}
                </span>
                <span className="guide-avatar-copy">
                  <b>{item.name}</b>
                  <em>{item.style}</em>
                  <small>{item.description}</small>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="me-card">
        <div className="me-card-head">
          <h2>3. 选择声线<span className="guide-count">{options.voices.length}</span></h2>
          <span className="me-note">F5 为本机测试声线，豆包为对外/手动验证声线</span>
        </div>
        {options.voices.length === 0 ? (
          <p className="me-note">本景区暂无可用的已就绪声线；可先完成形象与性格配置，语音功能之后可在「我的」里调整。</p>
        ) : (
          <div className="guide-choice-list" role="radiogroup" aria-label="选择声线">
            {options.voices.map((item) => {
              const active = item.id === voice?.id;
              return (
                <div key={item.id} className={`guide-choice ${active ? 'active' : ''}`}>
                  <button type="button" role="radio" aria-checked={active}
                    className="guide-choice-main"
                    onClick={() => setCombo((prev) => ({ ...prev, voice_id: item.id }))}>
                    <span className="guide-radio" aria-hidden="true" />
                    <span>
                      <b>{item.name}</b>
                      <em>{item.usage_label} · {item.provider === 'local_f5' ? '本机 F5-TTS' : '豆包语音'}</em>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="me-card">
        <div className="me-card-head">
          <h2>4. 选择性格<span className="guide-count">{options.personas.length}</span></h2>
          <span className="me-note">提示词由服务器读取，并与全局讲解/安全规则叠加</span>
        </div>
        <div className="guide-persona-grid" role="radiogroup" aria-label="选择性格">
          {options.personas.map((item) => {
            const active = item.id === persona.id;
            return (
              <button key={item.id} type="button" role="radio" aria-checked={active}
                className={`guide-persona-option ${active ? 'active' : ''}`}
                onClick={() => setCombo((prev) => ({ ...prev, persona_id: item.id }))}>
                <span className="guide-radio" aria-hidden="true" />
                <b>{item.name}</b>
                <p>{item.description}</p>
                {item.tags ? (
                  <span className="guide-tags">
                    {item.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean).map((tag) => (
                      <em key={tag}>#{tag}</em>
                    ))}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      <div className="setup-actions">
        <button type="button" className="btn btn-primary setup-finish" disabled={busy}
          onClick={() => { void finish(); }}>
          {busy ? '保存中…' : `完成配置，进入${scene.name}`}
        </button>
        {error ? <p role="alert" className="login-err" style={{ margin: 0 }}>{error}</p> : null}
      </div>
      <VisitorAuthDialog open={authOpen} onClose={() => setAuthOpen(false)} />
    </div>
  );
}
