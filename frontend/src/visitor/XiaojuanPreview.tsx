import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { createLive2dAvatar } from '../avatar/live2d';
import { XIAOJUAN } from '../avatar/xiaojuan';
import type { AvatarState, DigitalHumanAdapter, Emotion } from '../avatar/types';
import { Icon, MountainMark } from '../components/Art';
import './xiaojuan.css';

const greeting = '你好呀，我是小娟。你看，我手上的这滴水里，藏着一座小亭。今天，想和我一起，去哪里走走呢？';
const moods: { label: string; state: AvatarState; emotion: Emotion }[] = [
  { label: '待机', state: 'idle', emotion: 'neutral' },
  { label: '倾听', state: 'listening', emotion: 'neutral' },
  { label: '思考', state: 'thinking', emotion: 'thinking' },
  { label: '开心', state: 'idle', emotion: 'happy' },
  { label: '关切', state: 'idle', emotion: 'sad' },
];

export default function XiaojuanPreview() {
  const host = useRef<HTMLDivElement>(null);
  const avatar = useRef<DigitalHumanAdapter>();
  const [closeUp, setCloseUp] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [mood, setMood] = useState(moods[0]);
  const seq = useRef(0);

  useEffect(() => {
    const target = host.current!;
    const model = createLive2dAvatar({ modelUrl: XIAOJUAN });
    avatar.current = model;
    void model.mount(target, { areaId: 'preview', areaName: '山水之间', avatarName: '小娟', welcomeText: greeting })
      .then(() => {
        if (avatar.current === model) setReady(!!target.querySelector('[data-renderer-ready="true"]'));
      })
      .catch(() => { if (avatar.current === model) setError('无法加载小娟，请检查浏览器的 WebGL 支持。'); });
    return () => {
      seq.current++;
      avatar.current = undefined;
      model.destroy();
    };
  }, []);

  function select(next: typeof mood) {
    seq.current++;
    const model = avatar.current;
    if (playing) model?.stopSpeaking();
    setPlaying(false);
    setError('');
    setMood(next);
    model?.setEmotion(next.emotion);
    model?.setState(next.state);
  }

  async function listen() {
    const model = avatar.current;
    if (!model) return;
    if (playing) return select(moods[0]);
    const id = ++seq.current;
    setError('');
    setPlaying(true);
    model.setEmotion('neutral');
    try {
      await model.speak({ text: greeting, audioUrl: '/avatar/live2d/xiaojuan/welcome.wav' });
    } catch {
      if (seq.current === id) setError('语音播放失败，请重试。');
    } finally {
      if (seq.current === id) {
        setPlaying(false);
        setMood(moods[0]);
        model.setState('idle');
      }
    }
  }

  return <main className="xj-preview" data-framing={closeUp ? 'portrait' : 'full'}>
    <header>
      <Link to="/"><MountainMark />景区列表</Link>
      <div role="group" aria-label="构图">
        <button aria-pressed={closeUp} onClick={() => setCloseUp(true)}>近景</button>
        <button aria-pressed={!closeUp} onClick={() => setCloseUp(false)}>全身</button>
      </div>
    </header>
    <div className="xj-model" ref={host} />
    <section>
      <small>XIAOJUAN　 /　 Live2D</small>
      <h1>小娟<span className="seal">智游</span></h1>
      <h2>山水引路人</h2>
      <p>{greeting}</p>
      <div role="group" aria-label="动作与表情">
        {moods.map(m => <button key={m.label} disabled={!ready} aria-pressed={m === mood && !playing}
          onClick={() => select(m)}>{m.label}</button>)}
      </div>
      <button className="xj-listen" disabled={!ready} onClick={listen}>
        <Icon name={playing ? 'stop' : 'sound'} />{playing ? '停止讲解' : '听小娟讲解'}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  </main>;
}
