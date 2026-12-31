import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { publicApi } from '../api/endpoints';
import { mediaUrl } from '../api/http';
import type { GuideComboInput } from '../api/types';
import { DigitalHumanStage } from '../avatar/DigitalHumanStage';
import { useVisitorAuth } from '../auth/VisitorAuthContext';
import { Icon } from '../components/Art';
import { useToast } from '../components/Toast';
import { useVisitor } from './VisitorContext';
import { VisitorAuthDialog } from './VisitorAuthDialog';
import { isOnline } from '../lib/netState';

const EMPTY: GuideComboInput = { avatar_id: '', voice_id: '', persona_id: '' };

export function Guide() {
  const { scene, guide, guideOptions, applyGuide, guideBusy } = useVisitor();
  const { user } = useVisitorAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [combo, setCombo] = useState<GuideComboInput>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [brokenPreview, setBrokenPreview] = useState<Record<string, boolean>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!guide) return;
    setCombo({
      avatar_id: guide.avatar_id,
      voice_id: guide.voice_id,
      persona_id: guide.persona_id,
    });
  }, [guide?.avatar_id, guide?.voice_id, guide?.persona_id, guide?.area_id]);

  useEffect(() => () => {
    audioRef.current?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
  }, []);

  const avatar = useMemo(
    () => guideOptions?.avatars.find((item) => item.id === combo.avatar_id)
      ?? guideOptions?.default.avatar ?? null,
    [guideOptions, combo.avatar_id],
  );
  const voice = useMemo(
    () => guideOptions?.voices.find((item) => item.id === combo.voice_id)
      ?? guideOptions?.default.voice ?? null,
    [guideOptions, combo.voice_id],
  );
  const persona = useMemo(
    () => guideOptions?.personas.find((item) => item.id === combo.persona_id)
      ?? guideOptions?.default.persona ?? null,
    [guideOptions, combo.persona_id],
  );

  const stopPreview = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPreviewing(null);
  };

  const switchPreview = () => {
    stopPreview();
  };

  const audition = async (voiceId: string, voiceName: string) => {
    if (!scene) return;
    if (!user) {
      setAuthOpen(true);
      toast('登录后可以试听声线', 'info');
      return;
    }
    if (!isOnline()) {
      toast('声线试听需要联网合成，离线时仍可查看已缓存的形象、声线与性格。', 'info');
      return;
    }
    if (previewing === voiceId) {
      stopPreview();
      return;
    }
    stopPreview();
    setPreviewing(voiceId);
    try {
      const blob = await publicApi.voiceSample({
        area_id: scene.id,
        voice_id: voiceId,
        text: `你好，我是${avatar?.name || '你的导游'}，欢迎来到${scene.name}。`,
      });
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        if (audioRef.current === audio) stopPreview();
      };
      audio.onerror = () => {
        if (audioRef.current === audio) stopPreview();
        toast(`「${voiceName}」试听播放失败`, 'error');
      };
      await audio.play();
    } catch (err) {
      stopPreview();
      toast(err instanceof Error ? err.message : '声线试听暂时不可用', 'error');
    }
  };

  const save = async () => {
    if (!scene || !guideOptions) return;
    const next: GuideComboInput = {
      avatar_id: combo.avatar_id || guideOptions.default.avatar_id,
      voice_id: guideOptions.voices.length
        ? (combo.voice_id || guideOptions.default.voice_id || guideOptions.voices[0].id)
        : '',
      persona_id: combo.persona_id || guideOptions.default.persona_id,
    };
    setSaving(true);
    try {
      await applyGuide(next);
    } finally {
      setSaving(false);
    }
  };

  if (!scene) return null;
  if (!guideOptions || !avatar || !persona) {
    return (
      <div className="card" style={{ padding: 32 }}>
        <div className="skeleton" style={{ height: 20, width: '38%', marginBottom: 12 }} />
        <div className="skeleton" style={{ height: 14, width: '62%' }} />
      </div>
    );
  }

  const changed = guide
    ? (combo.avatar_id !== guide.avatar_id || combo.persona_id !== guide.persona_id
      || (combo.voice_id || '') !== (guide.voice_id || ''))
    : true;
  const busy = saving || guideBusy;

  return (
    <div className="guide-page">
      <section className="guide-head me-card">
        <div>
          <span className="me-kicker">我的导游 · {scene.name}</span>
          <h1>自由搭配你的专属讲解员</h1>
          <p className="me-note">
            {user
              ? '配置按账号 + 景区保存，换设备登录也能恢复。回答会使用你挑选的性格。'
              : '未登录时搭配只保存在本机；登录后如果账号还没有该景区配置，会沿用你的临时选择。'}
          </p>
        </div>
        <div className="guide-head-actions">
          <button type="button" className="btn btn-primary" disabled={busy || !changed}
            onClick={() => void save()}>
            {busy ? '保存中…' : changed ? '保存我的导游' : '已保存'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => navigate('/visitor/chat')}>
            <Icon name="chat" />去对话
          </button>
        </div>
      </section>

      <section className="guide-stage-card me-card">
        <div className="guide-stage-copy">
          <span className="me-kicker">当前搭配</span>
          <h2>{avatar.name}</h2>
          <p>{avatar.style}{persona ? ` · ${persona.name}` : ''}{voice ? ` · ${voice.name}` : ''}</p>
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
          <h2>形象<span className="guide-count">{guideOptions.avatars.length}</span></h2>
          <span className="me-note">4 款官方 Live2D 示例形象中，本景区可用的都在这里</span>
        </div>
        <div className="guide-avatar-grid" role="radiogroup" aria-label="选择形象">
          {guideOptions.avatars.map((item) => {
            const active = item.id === combo.avatar_id;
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
          <h2>声线<span className="guide-count">{guideOptions.voices.length}</span></h2>
          <span className="me-note">F5 为本机测试声线，豆包为对外/手动验证声线</span>
        </div>
        {guideOptions.voices.length === 0 ? (
          <p className="me-note">本景区暂无可用的已就绪声线；仍可先保存形象与性格，语音功能将在下一阶段接入。</p>
        ) : (
          <div className="guide-choice-list" role="radiogroup" aria-label="选择声线">
            {guideOptions.voices.map((item) => {
              const active = item.id === combo.voice_id;
              const playing = previewing === item.id;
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
                  <button type="button" className="btn btn-ghost btn-sm guide-audition"
                    aria-label={`试听${item.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (playing) switchPreview();
                      else void audition(item.id, item.name);
                    }}>
                    <Icon name={playing ? 'stop' : 'sound'} size={16} />
                    {playing ? '停止' : '试听'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="me-card">
        <div className="me-card-head">
          <h2>性格<span className="guide-count">{guideOptions.personas.length}</span></h2>
          <span className="me-note">提示词由服务器读取，并与全局讲解/安全规则叠加</span>
        </div>
        <div className="guide-persona-grid" role="radiogroup" aria-label="选择性格">
          {guideOptions.personas.map((item) => {
            const active = item.id === combo.persona_id;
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

      <VisitorAuthDialog open={authOpen} onClose={() => setAuthOpen(false)} />
    </div>
  );
}
