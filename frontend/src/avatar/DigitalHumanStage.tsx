import { XIAOJUAN } from './xiaojuan';
import { useEffect, useRef } from 'react';
import { createDigitalHuman, digitalHumanKindLabel, resolveDigitalHumanKind } from './registry';
import { speakLocal, speakScene, type Guide } from '../visitor/guide';
import { resolveAvatarPreset } from './presets';
import type { AvatarSceneContext, AvatarState, DigitalHumanAdapter, Emotion } from './types';

const STATE_LABELS: Record<AvatarState, string> = {
  idle: '待机',
  listening: '聆听中',
  thinking: '思考中',
  rendering: '正在渲染声音',
  speaking: '讲解中',
};

export interface SpeakRequest {
  id: number;
  text: string;
  speed?: number;
}

export interface DigitalHumanStageProps {
  scene: AvatarSceneContext | null;
  state: AvatarState;
  emotion: Emotion;
  speakRequest: SpeakRequest | null;
  onSpeakEnd?: () => void;
  onSpeakStart?: () => void;
  onSpeakError?: (message: string) => void;
  volume?: number;
  caption?: string;
  badge?: string;
  className?: string;
  showState?: boolean;
  /** 指定渲染器，缺省按 运行时切换 → VITE_DIGITAL_HUMAN → placeholder 解析 */
  kind?: string;
  guide?: Guide;
}

/**
 * 数字人舞台：业务方唯一接触数字人的组件。
 * 渲染器通过 `createDigitalHuman` 从注册表获取，默认 placeholder。
 */
export function DigitalHumanStage({
  scene,
  state,
  emotion,
  speakRequest,
  onSpeakEnd,
  onSpeakStart,
  onSpeakError,
  volume = 1,
  caption,
  badge,
  className,
  showState = true,
  guide,
  kind = guide?.kind === 'xiaojuan' ? 'live2d' : guide?.kind,
}: DigitalHumanStageProps) {
  const isXiaojuan = guide?.kind === 'xiaojuan';
  const hostRef = useRef<HTMLDivElement | null>(null);
  const adapterRef = useRef<DigitalHumanAdapter | null>(null);
  const lastSpeakRef = useRef(0);
  const speakTokenRef = useRef(0);

  useEffect(() => {
    if (!scene || !hostRef.current) return;
    const preset = resolveAvatarPreset(scene.appearance);
    const adapter = createDigitalHuman(kind, { speed: 1, modelUrl: isXiaojuan ? XIAOJUAN : preset.modelUrl });
    adapterRef.current = adapter;
    let disposed = false;
    adapter
      .mount(hostRef.current, scene)
      .then(() => {
        if (disposed) return;
        adapter.setState(state);
        adapter.setEmotion(emotion);
      })
      .catch(() => {
        /* 占位实现不会失败；真实方案失败时保留空舞台，不阻塞文字问答 */
      });
    return () => {
      disposed = true;
      speakTokenRef.current++;
      adapter.destroy();
      adapterRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene?.areaId, scene?.avatarName, scene?.appearance, scene?.voice?.id, scene?.voice?.provider, scene?.voice?.speaker_id, kind, isXiaojuan]);

  useEffect(() => {
    adapterRef.current?.setState(state);
  }, [state]);

  useEffect(() => {
    adapterRef.current?.setEmotion(emotion);
  }, [emotion]);

  useEffect(() => {
    adapterRef.current?.setVolume?.(volume);
  }, [volume, scene?.areaId, scene?.avatarName, scene?.appearance, scene?.voice?.id, scene?.voice?.provider, scene?.voice?.speaker_id, kind, isXiaojuan]);

  useEffect(() => {
    if (!speakRequest) {
      if (lastSpeakRef.current) {
        speakTokenRef.current++;
        lastSpeakRef.current = 0;
        adapterRef.current?.stopSpeaking();
      }
      return;
    }
    if (speakRequest.id === lastSpeakRef.current) return;
    lastSpeakRef.current = speakRequest.id;
    const adapter = adapterRef.current;
    if (!adapter) return;
    const token = ++speakTokenRef.current;
    let started = false;
    const markStarted = () => {
      if (started || token !== speakTokenRef.current) return;
      started = true;
      adapter.setState('speaking');
      onSpeakStart?.();
    };
    const isCurrent = () => token === speakTokenRef.current;
    const controller = new AbortController();
    const opts = { text: speakRequest.text, speed: speakRequest.speed, volume, voice: guide?.voice ?? '',
      onStart: markStarted, signal: controller.signal };
    const playback = opts.voice ? speakLocal(opts)
      : guide?.kind === 'placeholder' && scene ? speakScene(scene.areaId, opts)
      : adapter.speak({ text: speakRequest.text, speed: speakRequest.speed, onPlaybackStart: markStarted });
    playback
      .then(() => {
        if (!isCurrent()) return;
        markStarted();
        onSpeakEnd?.();
      })
      .catch((error: unknown) => {
        if (!isCurrent()) return;
        onSpeakError?.(error instanceof Error ? error.message : String(error));
        onSpeakEnd?.();
      });
    return () => {
      speakTokenRef.current++;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speakRequest?.id]);

  useEffect(() => () => adapterRef.current?.stopSpeaking(), []);

  const activeKind = resolveDigitalHumanKind(kind);
  const preset = resolveAvatarPreset(scene?.appearance);
  const badgeText =
    badge ?? (isXiaojuan ? 'Live2D · 山水小娟' : activeKind === 'placeholder'
      ? '数字人接入预留位 · placeholder'
      : activeKind === 'live2d' ? `Live2D · ${preset.title}` : `渲染器 · ${digitalHumanKindLabel(activeKind)}`);

  return (
    <div className={`stage-card ${className ?? ''}`} data-dh-kind={activeKind}>
      <div className="stage-frame">
        <div ref={hostRef} className="dh-host" style={{ position: 'absolute', inset: 0 }} />
        <span className="stage-badge">◉ {badgeText}</span>
        {showState && <span className="stage-state">{STATE_LABELS[state]}</span>}
        {caption && <div className="stage-caption">{caption}</div>}
      </div>
    </div>
  );
}
