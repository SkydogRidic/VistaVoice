import { useEffect, useRef, useState } from 'react';
import type { Scene } from '../api/types';
import { DigitalHumanStage, type SpeakRequest } from '../avatar/DigitalHumanStage';
import { useVisitorAuth } from '../auth/VisitorAuthContext';
import { VisitorAuthDialog } from './VisitorAuthDialog';
import { Icon } from '../components/Art';
import { looks, voiceLabel, useLocalVoices, type Guide } from './portalGuide';

interface Props {
  scene: Scene;
  value: Guide;
  onClose: () => void;
  onApply: (guide: Guide) => void;
}

export function GuidePicker({ scene, value, onClose, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { user } = useVisitorAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const voices = useLocalVoices();
  const [draft, setDraft] = useState(value);
  const [request, setRequest] = useState<SpeakRequest | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState(false);
  const name = draft.kind === 'xiaojuan' ? '小娟' : scene.avatar?.name || '小娟';
  const sample = `你好，我是${name}，欢迎来到${scene.name}！`;
  const options = [
    { id: '', label: '景区原声', note: user ? '景区配置' : '登录后试听' },
    ...voices.map(v => ({ id: v.voiceURI, label: voiceLabel(v), note: '本机 · ' + (v.lang === 'zh-CN' ? '普通话' : v.lang) })),
  ];

  useEffect(() => {
    if (authOpen) return;
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, [authOpen]);

  function stop() {
    setSpeaking(false);
    setRequest(null);
  }

  function change(update: Partial<Guide>) {
    stop();
    setError(false);
    setDraft({ ...draft, ...update });
  }

  function listen() {
    if (request) return stop();
    if (!draft.voice && !user) return setAuthOpen(true);
    setError(false);
    setRequest({ id: Date.now(), text: sample, speed: scene.avatar?.speed });
  }

  if (authOpen) return <VisitorAuthDialog open onClose={() => setAuthOpen(false)} />;

  return (
    <dialog ref={dialog} className="guide-picker" aria-labelledby="guide-title" onCancel={onClose}
      onClick={e => { if (e.target === dialog.current) onClose(); }}>
      <div className="guide-panels">
        <section className="guide-preview" aria-label="讲解员预览">
          <div className="guide-preview-title"><Icon name="pin" size={17}/>{scene.name}</div>
          <DigitalHumanStage
            guide={draft}
            scene={{ areaId: scene.id, areaName: scene.name, avatarName: name, appearance: scene.avatar?.appearance, outfit: scene.avatar?.outfit, welcomeText: sample, voice: scene.avatar?.voice }}
            state={speaking ? 'speaking' : request ? 'rendering' : 'idle'}
            emotion="happy" showState={false} speakRequest={request}
            onSpeakStart={() => setSpeaking(true)} onSpeakEnd={stop} onSpeakError={() => setError(true)}
          />
          <div className="guide-sample">
            <p>{sample}</p>
            <button onClick={listen} className="guide-listen" aria-live="polite">
              <Icon name={request ? 'stop' : 'sound'} size={18}/>
              {speaking ? '停止试听' : request ? '准备中 · 取消' : !draft.voice && !user ? '登录后试听' : '试听音色'}
            </button>
          </div>
        </section>
        <section className="guide-options">
          <button className="guide-close" onClick={onClose} aria-label="关闭">×</button>
          <h2 id="guide-title">选择讲解员</h2>
          <p>为这次游览搭配喜欢的形象和音色。</p>
          <fieldset>
            <legend>讲解员形象</legend>
            <div className="guide-looks">
              {looks.map(item => (
                <label key={item.id}>
                  <input type="radio" name="look" checked={draft.kind === item.id} onChange={() => change({ kind: item.id })}/>
                  <span>{item.name}<small>{item.detail}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>讲解音色</legend>
            <div className="guide-voices">
              {options.map(item => (
                <label key={item.id}>
                  <input type="radio" name="voice" checked={draft.voice === item.id} onChange={() => change({ voice: item.id })}/>
                  <span>{item.label}</span><small>{item.note}</small>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="guide-message" role="status">
            {error ? '试听失败，请检查语音服务或更换音色。' : voices.length === 0 ? '未检测到本机中文语音，可使用景区原声。' : ''}
          </div>
          <div className="guide-buttons">
            <button className="btn btn-ghost" onClick={onClose}>取消</button>
            <button className="btn btn-primary" disabled={!options.some(x => x.id === draft.voice)} onClick={() => onApply(draft)}>应用选择</button>
          </div>
        </section>
      </div>
    </dialog>
  );
}
