import { useEffect, useState } from 'react';
import { visitorFetch } from '../api/http';

export const looks = [
  { id: 'xiaojuan', name: '山水小娟', detail: 'Live2D' },
  { id: 'live2d', name: '景区形象', detail: 'Live2D' },
  { id: 'placeholder', name: '国风卡通', detail: '青衫 · 插画' },
] as const;

export interface Guide {
  kind: typeof looks[number]['id'];
  voice: string; // Empty selects the voice bound to the scene by the administrator.
}

export const defaultGuide: Guide = { kind: 'live2d', voice: '' };

export function readGuide(id: string): Guide | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem('xj.guide.' + id) ?? 'null');
    if (looks.some(x => x.id === saved?.kind) && typeof saved.voice === 'string') return saved;
  } catch { /* Ignore malformed session data. */ }
}

export function saveGuide(id: string, guide: Guide) {
  sessionStorage.setItem('xj.guide.' + id, JSON.stringify(guide));
}

export function localVoices() {
  return window.speechSynthesis?.getVoices().filter(v => v.localService && /^(zh|cmn|yue)(-|_|$)/i.test(v.lang)) ?? [];
}

export function useLocalVoices() {
  const [voices, setVoices] = useState(localVoices);
  useEffect(() => {
    const update = () => setVoices(localVoices());
    window.speechSynthesis?.addEventListener('voiceschanged', update);
    update();
    return () => window.speechSynthesis?.removeEventListener('voiceschanged', update);
  }, []);
  return voices;
}

export function voiceLabel(voice: SpeechSynthesisVoice) {
  const name = voice.name.replace(/^Microsoft /, '').split(' - ')[0];
  const labels: Record<string, string> = { Huihui: '慧慧', Kangkang: '康康', Yaoyao: '瑶瑶' };
  return labels[name] || name;
}

interface SpeechOptions {
  text: string;
  voice: string;
  speed?: number;
  volume?: number;
  signal: AbortSignal;
  onStart: () => void;
  onBoundary?: (offset: number) => void;
}

export function speakLocal(opts: SpeechOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const voice = localVoices().find(v => v.voiceURI === opts.voice);
    if (!voice) return reject(new Error('本机音色不可用，请重新选择音色。'));
    const utterance = new SpeechSynthesisUtterance(opts.text);
    utterance.lang = voice.lang;
    utterance.voice = voice;
    utterance.rate = opts.speed ?? 1;
    utterance.volume = opts.volume ?? 1;
    const finish = (error?: Error) => {
      window.clearTimeout(timeout);
      opts.signal.removeEventListener('abort', stop);
      utterance.onstart = utterance.onend = utterance.onerror = utterance.onboundary = null;
      if (error) reject(error);
      else resolve();
    };
    const stop = () => {
      finish();
      window.speechSynthesis.cancel();
    };
    const timeout = window.setTimeout(() => {
      finish(new Error('本机语音启动超时，请更换音色。'));
      window.speechSynthesis.cancel();
    }, 10000);
    opts.signal.addEventListener('abort', stop, { once: true });
    utterance.onstart = () => { window.clearTimeout(timeout); opts.onStart(); };
    utterance.onboundary = event => opts.onBoundary?.(event.charIndex);
    utterance.onerror = () => finish(new Error('本机音色播放失败，请更换音色。'));
    utterance.onend = () => finish();
    window.speechSynthesis.speak(utterance);
  });
}

// Canvas has no audio engine of its own. Reuse the scene voice endpoint without changing its binding.
export async function speakScene(areaId: string, opts: SpeechOptions) {
  const response = await visitorFetch('/api/public/voice/audio', {
    method: 'POST', signal: opts.signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ area_id: areaId, text: opts.text, speed: opts.speed }),
  });
  if (!response.ok) throw new Error('景区原声暂不可用，请尝试本机音色。');
  const blob = await response.blob();
  if (opts.signal.aborted) return;
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.volume = opts.volume ?? 1;
  try {
    await new Promise<void>((resolve, reject) => {
      opts.signal.addEventListener('abort', () => { audio.pause(); resolve(); }, { once: true });
      audio.onplaying = opts.onStart;
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error('音频加载失败'));
      audio.play().catch(reject);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
