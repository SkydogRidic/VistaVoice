import { bindXiaojuan, XIAOJUAN } from './xiaojuan';
import * as PIXI from 'pixi.js';
import { Live2DModel, type Cubism4InternalModel } from 'pixi-live2d-display/cubism4';
import { visitorFetch } from '../api/http';
import { DEFAULT_AVATAR_PRESET } from './presets';
import type {
  AvatarSceneContext, AvatarState, DigitalHumanAdapter, Emotion, SpeakPayload,
} from './types';

/**
 * Live2D 数字人渲染器：加载选定形象对应的官方示例模型，口型由后端 TTS 音频
 * 实时能量驱动，说话时从该模型可用的非待机动作中随机播放。
 *
 * 模型文件不随仓库分发，由根目录的 download-avatar-models.ps1 下载到本地忽略目录。
 * Live2D 示例模型由 Live2D Inc. 提供，使用需遵守 Free Material License 和 Sample Data Terms。
 */

Live2DModel.registerTicker(PIXI.Ticker);

const SILENCE_GATE = 0.018;
const MOUTH_RANGE = 0.065;

/** Haru 的 pose3 默认选中平伸的 B 组手臂，待机动作首帧使用收拢的 A 组。 */
function initializeHaruPose({ coreModel, pose }: Cubism4InternalModel) {
  // 提前完成 Cubism 首次更新的 reset，避免它在第一次绘制时覆盖待机姿势。
  pose?.updateParameters(coreModel, 0);
  for (const side of ['L', 'R']) {
    for (const group of ['A', 'B']) {
      const part = `Part01Arm${side}${group}001`;
      const value = group === 'A' ? 1 : 0;
      coreModel.setParameterValueById(`ParamArm${side}${group}`, value);
      coreModel.setParameterValueById(part, value);
      coreModel.setPartOpacityById(part, value);
    }
  }
  coreModel.setParameterValueById('ParamHandAngleL', 0.1);
  coreModel.setParameterValueById('ParamHandAngleR', -0.1);
  coreModel.saveParameters();
  coreModel.update();
}

interface MotionRef {
  group: string;
  index: number;
}

export function createLive2dAvatar(options: {
  modelUrl?: string; quality?: 'low' | 'high';
} = {}): DigitalHumanAdapter {
  const modelUrl = options.modelUrl || DEFAULT_AVATAR_PRESET.modelUrl;
  const lowQuality = options.quality === 'low';
  const isXiaojuan = modelUrl === XIAOJUAN;
  let host: HTMLElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let chip: HTMLDivElement | null = null;
  let app: PIXI.Application | null = null;
  let model: Live2DModel | null = null;
  let sceneContext: AvatarSceneContext | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let destroyed = false;
  let ready = false;
  let naturalWidth = 1;
  let naturalHeight = 1;
  let currentState: AvatarState = 'idle';
  let currentEmotion: Emotion = 'neutral';
  let energy = 0;
  let mouthValue = 0;
  let mouthState = 'closed';
  let lastMouthState = 'closed';
  let idleMotion: MotionRef = { group: '', index: 0 };
  let speakMotions: MotionRef[] = [];
  let currentMotion = 'idle';

  let audioContext: AudioContext | null = null;
  let volume = 1;
  let outputGain: GainNode | null = null;
  let activeSource: AudioBufferSourceNode | null = null;
  let activeAnalyser: AnalyserNode | null = null;
  let samples: Float32Array<ArrayBuffer> | null = null;
  let fetchAbort: AbortController | null = null;
  let speakSeq = 0;
  let settle: { resolve: () => void; reject: (error: Error) => void } | null = null;

  const setChip = (text: string, tone: 'busy' | 'online' | 'warn' = 'online') => {
    if (!chip) return;
    chip.textContent = text;
    chip.dataset.tone = tone;
  };

  const report = () => {
    if (!canvas) return;
    canvas.dataset.mouthState = mouthState;
    canvas.dataset.audioEnergy = energy.toFixed(4);
    canvas.dataset.mouth = mouthValue.toFixed(3);
    canvas.dataset.action = currentMotion;
    if (activeAnalyser) canvas.dataset.rendererReady = 'true';
  };

  const ensureAudioContext = (): AudioContext => {
    if (!audioContext) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error('浏览器不支持 Web Audio，无法驱动 Live2D 口型');
      audioContext = new Ctor();
    }
    return audioContext;
  };

  const setMouthParameter = (value: number) => {
    if (!model) return;
    const internal = model.internalModel as unknown as {
      lipSync: boolean;
      coreModel?: {
        setParameterValueById?: (id: string, value: number) => void;
        getParameterValueById?: (id: string) => number;
      };
    };
    internal.coreModel?.setParameterValueById?.('ParamMouthOpenY', value);
    const applied = internal.coreModel?.getParameterValueById?.('ParamMouthOpenY');
    if (canvas && typeof applied === 'number') canvas.dataset.mouthParam = applied.toFixed(3);
  };

  const startIdleMotion = () => {
    currentMotion = 'idle';
    if (!model) return;
    void model.motion(idleMotion.group, idleMotion.index, 1).catch(() => undefined);
  };

  const startSpeakingMotion = () => {
    if (!model || !speakMotions.length) return;
    const picked = speakMotions[Math.floor(Math.random() * speakMotions.length)];
    currentMotion = `motion:${picked.group || 'default'}:${picked.index}`;
    void model.motion(picked.group, picked.index, 2).catch(() => undefined);
  };

  const haltPlayback = () => {
    speakSeq += 1;
    fetchAbort?.abort();
    fetchAbort = null;
    outputGain?.disconnect();
    outputGain = null;
    activeAnalyser = null;
    if (activeSource) {
      activeSource.onended = null;
      try {
        activeSource.stop();
      } catch {
        /* already stopped */
      }
      activeSource = null;
    }
    const current = settle;
    settle = null;
    current?.resolve();
    energy = 0;
    mouthValue = 0;
    mouthState = 'closed';
    setMouthParameter(0);
    currentState = 'idle';
    report();
  };

  const finishSpeech = (seq: number) => {
    if (seq !== speakSeq) return;
    const current = settle;
    settle = null;
    activeSource = null;
    outputGain?.disconnect();
    outputGain = null;
    activeAnalyser = null;
    energy = 0;
    mouthValue = 0;
    mouthState = 'closed';
    setMouthParameter(0);
    currentState = 'idle';
    startIdleMotion();
    setChip('Live2D 讲解员在线', 'online');
    report();
    current?.resolve();
  };

  const layout = () => {
    if (!app || !model || !host) return;
    const width = Math.max(1, app.renderer.width / app.renderer.resolution);
    const height = Math.max(1, app.renderer.height / app.renderer.resolution);
    const focus = host.closest<HTMLElement>('[data-framing]')?.dataset.framing;
    const portrait = focus === 'portrait' || host.closest('.visitor-shell');
    model.anchor.set(0.5, portrait ? 0 : 1);
    const zoom = focus === 'portrait' ? 2.6 : portrait ? 1.65 : 0.98;
    const scale = Math.min((width * zoom) / naturalWidth, (height * zoom) / naturalHeight);
    model.scale.set(scale);
    model.position.set(width / 2, portrait ? 0 : height - 2);
  };

  const resize = () => {
    if (!host || !app || !model) return;
    const rect = host.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width || 1));
    const height = Math.max(1, Math.floor(rect.height || 1));
    app.renderer.resize(width, height);
    layout();
    report();
  };

  const tick = () => {
    if (!app || !model || destroyed) return;
    // 切到后台时不做口型计算与参数更新，回到前台自动恢复。
    if (typeof document !== 'undefined' && document.hidden) return;
    let raw = 0;
    if (activeAnalyser) {
      if (!samples || samples.length !== activeAnalyser.fftSize) samples = new Float32Array(activeAnalyser.fftSize);
      activeAnalyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index];
      raw = Math.sqrt(sum / samples.length);
    } else if (isXiaojuan && currentState === 'speaking') {
      // Browser speech synthesis has no PCM stream to analyse.
      raw = 0.04 * (1 + Math.sin(performance.now() / 58));
    }
    const target = raw < SILENCE_GATE ? 0 : raw;
    energy += (target - energy) * (target > energy ? 0.24 : 0.11);
    const nextMouth = isXiaojuan && activeAnalyser
      ? Math.min(1, Math.sqrt(Math.max(0, raw - 0.008) / 0.19))
      : Math.min(1, Math.max(0, (energy - SILENCE_GATE) / MOUTH_RANGE));
    mouthValue = isXiaojuan ? mouthValue * 0.42 + nextMouth * 0.58 : nextMouth;
    const nextState = energy < SILENCE_GATE ? 'closed' : energy < 0.045 ? 'small' : energy < 0.085 ? 'medium' : 'large';
    mouthState = nextState;
    if (nextState !== lastMouthState) lastMouthState = nextState;
    setMouthParameter(mouthValue);
    report();
  };

  return {
    kind: 'live2d',

    async mount(container: HTMLElement, scene: AvatarSceneContext): Promise<void> {
      destroyed = false;
      host = container;
      sceneContext = scene;
      container.classList.add('live2d-host', 'dh-host');
      container.innerHTML = '';
      canvas = document.createElement('canvas');
      canvas.className = 'live2d-canvas';
      canvas.setAttribute('aria-label', `${scene.avatarName} Live2D 数字人`);
      chip = document.createElement('div');
      chip.className = 'dh-chip';
      setChip('Live2D 形象加载中…', 'busy');
      container.append(canvas, chip);
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width || 1));
      const height = Math.max(1, Math.floor(rect.height || 1));
      const resolution = lowQuality ? 1 : Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      app = new PIXI.Application({
        view: canvas, width, height, backgroundAlpha: 0, antialias: !lowQuality,
        autoDensity: true, resolution, sharedTicker: true,
      });
      if (lowQuality) app.ticker.maxFPS = 20;
      canvas.dataset.quality = lowQuality ? 'low' : 'high';
      try {
        const loaded = await Live2DModel.from(modelUrl, { autoInteract: false });
        if (destroyed) {
          loaded.destroy();
          return;
        }
        model = loaded;
        const motionManager = model.internalModel.motionManager as unknown as {
          definitions?: Record<string, unknown[]>;
        };
        const definitions = motionManager.definitions ?? {};
        const allMotions: MotionRef[] = Object.entries(definitions).flatMap(([group, list]) =>
          (Array.isArray(list) ? list : []).map((_, index) => ({ group, index })));
        const idleGroup = Object.keys(definitions).find((group) => group === 'Idle' && definitions[group]?.length);
        if (idleGroup) {
          idleMotion = { group: idleGroup, index: 0 };
          speakMotions = allMotions.filter((item) => item.group !== idleGroup);
        } else if (allMotions.length) {
          idleMotion = allMotions[0];
          speakMotions = allMotions.slice(1);
        } else {
          idleMotion = { group: '', index: 0 };
          speakMotions = [];
        }
        // 口型完全由我们的 TTS 能量驱动，关闭库自带的随机口型/唇形参数。
        const internal = model.internalModel as Cubism4InternalModel;
        internal.lipSync = false;
        if (modelUrl.endsWith('/haru_greeter_t05.model3.json')) initializeHaruPose(internal);
        if (isXiaojuan) {
          bindXiaojuan(internal, canvas, () => ({ state: currentState, emotion: currentEmotion, mouth: mouthValue }));
        }
        app.stage.addChild(model);
        naturalWidth = Math.max(1, model.width);
        naturalHeight = Math.max(1, model.height);
        layout();
        startIdleMotion();
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(resize);
          resizeObserver.observe(container);
        }
        app.ticker.add(tick);
        ready = true;
        canvas.dataset.rendererReady = 'true';
        setChip('Live2D 讲解员在线', 'online');
        report();
        if (currentState === 'thinking') setMouthParameter(0);
      } catch (error) {
        setChip(`Live2D 加载失败：${error instanceof Error ? error.message.slice(0, 80) : '未知错误'}`, 'warn');
        if (canvas) canvas.dataset.rendererError = '1';
        throw error;
      }
    },

    setState(state: AvatarState): void {
      if (isXiaojuan && state === 'speaking' && !activeAnalyser && currentState !== 'speaking') startSpeakingMotion();
      currentState = state;
      if (state === 'idle' && !activeAnalyser && ready) startIdleMotion();
    },

    setEmotion(emotion: Emotion): void {
      currentEmotion = emotion;
    },

    async speak(payload: SpeakPayload): Promise<void> {
      const text = (payload.text ?? '').trim();
      if (!text || destroyed) return;
      haltPlayback();
      const seq = speakSeq;
      currentState = 'rendering';
      setChip('Live2D 声音渲染中…', 'busy');
      report();

      await new Promise<void>((resolve, reject) => {
        settle = { resolve, reject };
        void (async () => {
          try {
            const controller = new AbortController();
            fetchAbort = controller;
            const voiceId = payload.voiceId || sceneContext?.voice?.id || '';
            const response = payload.audioUrl
              ? await fetch(payload.audioUrl, { signal: controller.signal })
              : await visitorFetch('/api/public/voice/answer', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                area_id: payload.areaId || sceneContext?.areaId || '',
                text,
                ...(voiceId ? { voice_id: voiceId } : {}),
                speed: payload.speed && payload.speed > 0 ? payload.speed : 1,
              }),
              signal: controller.signal,
            });
            if (!response.ok) {
              let detail = `声音合成失败（HTTP ${response.status}）`;
              try {
                const body = (await response.json()) as { detail?: string };
                if (body.detail) detail = body.detail;
              } catch {
                /* response is not JSON */
              }
              if (response.status === 401) detail = '登录后才能播放讲解语音';
              if (response.status === 503 || response.status === 504) {
                detail = `${detail}（可稍后点「再听一遍」重试）`;
              }
              throw new Error(detail);
            }
            const data = await response.arrayBuffer();
            if (seq !== speakSeq) return;
            const audio = ensureAudioContext();
            const buffer = await audio.decodeAudioData(data.slice(0));
            if (seq !== speakSeq) return;
            if (audio.state === 'suspended') await audio.resume();
            if (seq !== speakSeq || destroyed) return;
            const source = audio.createBufferSource();
            const analyserNode = audio.createAnalyser();
            analyserNode.fftSize = 1024;
            analyserNode.smoothingTimeConstant = 0;
            source.buffer = buffer;
            source.connect(analyserNode);
            outputGain = audio.createGain();
            outputGain.gain.value = volume;
            analyserNode.connect(outputGain).connect(audio.destination);
            activeSource = source;
            activeAnalyser = analyserNode;
            samples = new Float32Array(analyserNode.fftSize);
            source.onended = () => finishSpeech(seq);
            source.start();
            currentState = 'speaking';
            startSpeakingMotion();
            setChip('Live2D 讲解中…', 'busy');
            report();
            payload.onPlaybackStart?.();
          } catch (error) {
            if (seq !== speakSeq) return;
            activeSource = null;
            outputGain?.disconnect();
            outputGain = null;
            activeAnalyser = null;
            currentState = 'idle';
            const rawName = error instanceof Error ? error.name : '';
            const rawMessage = error instanceof Error ? error.message : '未知错误';
            const blocked = /NotAllowed/i.test(rawName) || /autoplay|play\(\)|用户手势|user gesture/i.test(rawMessage);
            const readable = blocked
              ? '浏览器阻止了自动播放，请点击「再听一遍」播放语音'
              : rawMessage;
            setChip(`Live2D 声音暂不可用：${readable.slice(0, 80)}`, 'warn');
            const current = settle;
            settle = null;
            current?.reject(new Error(readable));
          }
        })();
      });
    },

    setVolume(value: number) {
      volume = Math.min(1, Math.max(0, value));
      if (outputGain) outputGain.gain.value = volume;
    },

    stopSpeaking(): void {
      haltPlayback();
      if (ready) {
        startIdleMotion();
        setChip('Live2D 讲解员在线', 'online');
      }
    },

    destroy(): void {
      destroyed = true;
      haltPlayback();
      resizeObserver?.disconnect();
      resizeObserver = null;
      if (app) {
        try { app.ticker.remove(tick); } catch { /* ignore */ }
      }
      if (model) {
        model.destroy();
        model = null;
      }
      if (app) {
        app.destroy(true, { children: true, texture: true, baseTexture: true });
        app = null;
      }
      if (audioContext) {
        void audioContext.close().catch(() => undefined);
        audioContext = null;
      }
      if (host) {
        host.classList.remove('live2d-host', 'dh-host');
        host.innerHTML = '';
      }
      host = null;
      canvas = null;
      chip = null;
      sceneContext = null;
      idleMotion = { group: '', index: 0 };
      speakMotions = [];
      currentMotion = 'idle';
      ready = false;
    },
  };
}
