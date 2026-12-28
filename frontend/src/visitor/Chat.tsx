import { resolveDigitalHumanKind } from '../avatar/registry';
import { Icon, type IconName } from '../components/Art';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { publicApi } from '../api/endpoints';
import { streamAsk } from '../api/sse';
import type { AskDone, ChunkDetail, Citation, Hit } from '../api/types';
import { DigitalHumanStage, type SpeakRequest } from '../avatar/DigitalHumanStage';
import type { AvatarState, Emotion } from '../avatar/types';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/hooks';
import { splitCitations } from '../lib/format';
import { useVisitor } from './VisitorContext';

interface ChatMsg {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  streaming?: boolean;
  /** 回答已完成、正在等 TTS 音频；此时文本与引用先隐藏，只显示“正在渲染声音”。 */
  rendering?: boolean;
  error?: string;
  speechError?: string;
  qaId?: number;
  citations?: Citation[];
  sources?: Hit[];
  emotion?: string;
  enough?: boolean;
  disclaimer?: string;
}

const QUICK_EMOJIS = ['😊', '😂', '😮', '😢', '💡'];

const EMOJI_TO_EMOTION: Record<string, Emotion> = {
  '😊': 'happy',
  '😂': 'happy',
  '😮': 'surprised',
  '😢': 'sad',
  '💡': 'thinking',
};

let msgSeq = 1;
let speakSeq = 1;

function mapEmotion(emotion?: string): Emotion {
  switch (emotion) {
    case 'happy':
    case 'sad':
    case 'angry':
    case 'surprised':
    case 'neutral':
    case 'thinking':
    case 'shy':
      return emotion;
    case 'fearful':
    case 'disgusted':
      return 'sad';
    default:
      return 'neutral';
  }
}

export function Chat() {
  const { scene, sessionId } = useVisitor();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  const avatar = scene?.avatar;
  const welcome = avatar?.welcome_text || scene?.welcome_text || '您好，我是您的景区讲解员，有什么想了解的？';

  const [messages, setMessages] = useState<ChatMsg[]>(() => [{ id: msgSeq++, role: 'assistant', text: welcome }]);
  const [input, setInput] = useState('');
  const [volume, setVolume] = useState(1);
  const [alternate, setAlternate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stageState, setStageState] = useState<AvatarState>('idle');
  const [emotion, setEmotion] = useState<Emotion>('happy');
  const [speakRequest, setSpeakRequest] = useState<SpeakRequest | null>(null);
  const [activeChunk, setActiveChunk] = useState<ChunkDetail | null>(null);
  const [chunkLoading, setChunkLoading] = useState(false);
  const [micOpen, setMicOpen] = useState(false);
  const [micText, setMicText] = useState('');
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micError, setMicError] = useState('');
  const [recordElapsed, setRecordElapsed] = useState(0);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [proactive, setProactive] = useState<{ id: number; content: string; name: string } | null>(null);
  const [proactiveBusy, setProactiveBusy] = useState(false);

  const { data: attractions } = useApi(() => (scene ? publicApi.attractions(scene.id) : Promise.resolve([])), [scene?.id]);

  const abortRef = useRef<AbortController | null>(null);
  const lastQuestionRef = useRef('');
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const pendingSpeechMsgRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const recorderDiscardRef = useRef(false);
  const recorderTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef(0);
  const speakSpeed = avatar?.speed && avatar.speed > 0 ? avatar.speed : 1;

  useEffect(() => {
    const list = bottomRef.current?.parentElement;
    if (list && messages.length > 1) list.scrollTop = list.scrollHeight;
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => () => {
    recorderDiscardRef.current = true;
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
    } catch {
      /* ignore cleanup failure */
    }
    if (recorderTimerRef.current !== null) window.clearInterval(recorderTimerRef.current);
    recorderStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (!scene) return;
    pendingSpeechMsgRef.current = null;
    setMessages([{ id: msgSeq++, role: 'assistant', text: welcome }]);
    setSpeakRequest(null);
    setBusy(false);
    setStageState('idle');
    setEmotion('happy');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene?.id]);

  const patch = (id: number, updater: Partial<ChatMsg> | ((msg: ChatMsg) => Partial<ChatMsg>)) => {
    setMessages((prev) => prev.map((msg) => (msg.id === id ? { ...msg, ...(typeof updater === 'function' ? updater(msg) : updater) } : msg)));
  };

  const openChunk = async (chunkId: number) => {
    setChunkLoading(true);
    try {
      const chunk = await publicApi.chunk(chunkId);
      setActiveChunk(chunk);
    } catch (err) {
      toast(err instanceof Error ? err.message : '知识块加载失败', 'error');
    } finally {
      setChunkLoading(false);
    }
  };

  const send = async (raw: string) => {
    const question = raw.trim();
    if (!question || !scene || !sessionId || busy) return;
    setSpeakRequest(null);
    lastQuestionRef.current = question;
    pendingSpeechMsgRef.current = null;
    const assistantId = msgSeq++;
    setMessages((prev) => [
      ...prev,
      { id: msgSeq++, role: 'user', text: question },
      { id: assistantId, role: 'assistant', text: '', streaming: true },
    ]);
    setInput('');
    setBusy(true);
    setStageState('thinking');
    setEmotion('thinking');
    setEmojiOpen(false);

    const controller = new AbortController();
    abortRef.current = controller;
    let failed = false;

    const fail = (message: string) => {
      failed = true;
      patch(assistantId, { streaming: false, rendering: false, error: message });
      setStageState('idle');
      setBusy(false);
      toast(message, 'error');
    };

    try {
      await streamAsk(
        { q: question, area_id: scene.id, session_id: sessionId, top_k: 5 },
        {
          onMeta: (meta) => {
            setMessages((prev) => prev.map((msg) => (msg.id === assistantId ? { ...msg, qaId: meta.qa_id } : msg)));
          },
          onSearch: () => setStageState('thinking'),
          onReset: () => patch(assistantId, { text: '' }),
          onDelta: (text) => {
            patch(assistantId, (msg) => ({ text: msg.text + text }));
          },
          onDone: (done: AskDone) => {
            const willSpeak = Boolean(done.answer);
            patch(assistantId, {
              text: done.answer || '（未生成回答）',
              streaming: false,
              rendering: willSpeak,
              citations: done.citations,
              sources: done.sources,
              emotion: done.emotion?.emotion,
              enough: done.enough,
              disclaimer: done.disclaimer,
            });
            setEmotion(mapEmotion(done.emotion?.emotion));
            if (willSpeak) {
              pendingSpeechMsgRef.current = assistantId;
              setStageState('rendering');
              setSpeakRequest({ id: speakSeq++, text: done.answer, speed: speakSpeed });
            } else {
              setStageState('idle');
              setBusy(false);
            }
          },
          onError: (message) => fail(message),
        },
        controller.signal,
      );
      if (!failed) {
        // 流结束时若没有 done 事件（异常断开），兜底收尾
        if (pendingSpeechMsgRef.current === null) {
          setBusy(false);
          setStageState((prev) => (prev === 'thinking' ? 'idle' : prev));
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      fail(err instanceof Error ? err.message : '问答服务暂时不可用');
    } finally {
      abortRef.current = null;
    }
  };

  /** 适配器真正开始播放音频时才揭开文本；文本与声音同步出现。 */
  const handleSpeakStart = () => {
    const pendingId = pendingSpeechMsgRef.current;
    if (pendingId !== null) {
      patch(pendingId, { rendering: false, speechError: undefined });
      pendingSpeechMsgRef.current = null;
    }
    setStageState('speaking');
    setBusy(false);
  };

  /** 音频渲染失败时仍然显示文本，避免用户一直看着“正在渲染声音”。 */
  const handleSpeakError = (message: string) => {
    const pendingId = pendingSpeechMsgRef.current;
    if (pendingId !== null) {
      patch(pendingId, { rendering: false, speechError: message });
      pendingSpeechMsgRef.current = null;
    }
    setStageState('idle');
    setBusy(false);
    toast('暂时无法播放语音，可以先看文字讲解。', 'error');
  };

  useEffect(() => {
    const preset = searchParams.get('q');
    if (!preset || !scene || !sessionId) return;
    // Wait for the session and let StrictMode cancel its first mount before sending.
    const task = window.setTimeout(() => {
      navigate('/visitor/chat', { replace: true });
      void send(preset);
    }, 0);
    return () => window.clearTimeout(task);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, scene?.id, sessionId]);

  const lastAssistant = useMemo(() => [...messages].reverse().find((msg) => msg.role === 'assistant' && !msg.streaming), [messages]);

  const reaction = async (kind: string, emoji?: string) => {
    if (!scene) return;
    try {
      await publicApi.reaction({ reaction: kind, area_id: scene.id, qa_id: lastAssistant?.qaId ?? null, session_id: sessionId, emoji });
      toast(kind === 'dislike' ? '收到，会继续改进讲解' : '感谢反馈');
    } catch (err) {
      toast(err instanceof Error ? err.message : '反馈失败', 'error');
    }
  };

  const speakAgain = (speed: number) => {
    if (!lastAssistant?.text) return;
    pendingSpeechMsgRef.current = null;
    setStageState('rendering');
    setBusy(true);
    setSpeakRequest({ id: speakSeq++, text: lastAssistant.text, speed });
  };

  const triggerProactive = async () => {
    if (!scene || proactiveBusy) return;
    setProactiveBusy(true);
    try {
      const res = await publicApi.proactiveTrigger({
        area_id: scene.id,
        session_id: sessionId,
        attraction_id: attractions?.[0]?.id,
        dwell_sec: 45,
      });
      if (res.triggered && res.id && res.content) {
        setProactive({ id: res.id, content: res.content, name: res.attraction_name || '' });
      } else {
        toast(res.reason === 'cooldown' ? '主动讲解太频繁啦，稍后再试' : '暂无合适的主动讲解', 'error');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '主动讲解暂不可用', 'error');
    } finally {
      setProactiveBusy(false);
    }
  };

  const respondProactive = async (action: 'accepted' | 'dismissed') => {
    if (!proactive) return;
    try {
      await publicApi.proactiveRespond(proactive.id, action);
      if (action === 'accepted') {
        setSpeakRequest({ id: speakSeq++, text: proactive.content, speed: speakSpeed });
        setStageState('rendering');
        setBusy(true);
      }
      setProactive(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  const clearRecorderTimer = () => {
    if (recorderTimerRef.current !== null) {
      window.clearInterval(recorderTimerRef.current);
      recorderTimerRef.current = null;
    }
  };

  const releaseRecorderTracks = () => {
    recorderStreamRef.current?.getTracks().forEach((track) => track.stop());
    recorderStreamRef.current = null;
  };

  const stopRecording = (discard = false) => {
    recorderDiscardRef.current = discard;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        releaseRecorderTracks();
        clearRecorderTimer();
        setRecording(false);
      }
    } else {
      releaseRecorderTracks();
      clearRecorderTimer();
      setRecording(false);
    }
  };

  const openMic = () => {
    setMicOpen(true);
    setMicText('');
    setMicError('');
    setRecordElapsed(0);
  };

  const closeMic = () => {
    if (recording) stopRecording(true);
    else if (transcribing) setTranscribing(false);
    setRecording(false);
    clearRecorderTimer();
    setMicOpen(false);
    setMicError('');
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicError('当前浏览器不支持麦克风录音，请改用文字输入。');
      return;
    }
    setMicError('');
    setMicText('');
    setRecordElapsed(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorderStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorderChunksRef.current = [];
      recorderDiscardRef.current = false;
      recordStartRef.current = Date.now();
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recorderChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        clearRecorderTimer();
        releaseRecorderTracks();
        setRecording(false);
        if (recorderDiscardRef.current) return;
        const blob = new Blob(recorderChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (!blob.size) {
          setMicError('没有录到有效音频，请再试一次。');
          return;
        }
        const mime = blob.type || recorder.mimeType || 'audio/webm';
        const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : mime.includes('wav') ? 'wav' : 'webm';
        setTranscribing(true);
        void publicApi
          .transcribe(blob, `question.${ext}`)
          .then((res) => {
            setMicText(res.text);
            if (!res.text.trim()) setMicError('没有识别到清晰语音，请重新录音或直接用文字输入。');
          })
          .catch((err: unknown) => setMicError(err instanceof Error ? err.message : '语音识别失败，请重试或改用文字输入。'))
          .finally(() => setTranscribing(false));
      };
      recorder.start(250);
      setRecording(true);
      recorderTimerRef.current = window.setInterval(() => {
        const seconds = (Date.now() - recordStartRef.current) / 1000;
        setRecordElapsed(seconds);
        if (seconds >= 30 && recorder.state === 'recording') recorder.stop();
      }, 250);
    } catch (err) {
      releaseRecorderTracks();
      clearRecorderTimer();
      setRecording(false);
      setMicError(err instanceof Error ? `无法使用麦克风：${err.message}` : '无法使用麦克风，请检查浏览器权限。');
    }
  };

  const sendMic = () => {
    const question = micText.trim();
    if (!question) return;
    setMicOpen(false);
    setMicText('');
    setMicError('');
    void send(question);
  };

  if (!scene) return null;

  const playing = stageState === 'speaking' || stageState === 'rendering';
  const stop = () => {
    const pending = pendingSpeechMsgRef.current;
    if (pending !== null) patch(pending, { rendering: false });
    pendingSpeechMsgRef.current = null;
    setSpeakRequest(null);
    setStageState('idle');
    setBusy(false);
  };
  const bay = scene.id === 'nianhuawan';
  const questions: [IconName, string][] = alternate ? [
    ['ticket', '门票和开放时间是怎样的？'],
    ['lotus', bay ? '五灯湖的夜景有什么特色？' : '灵山梵宫里有哪些看点？'],
    ['pin', '哪里适合拍照打卡？'],
  ] : [
    ['mountain', bay ? '拈花湾有哪些必看景点？' : '灵山胜境有哪些必看景点？'],
    ['route', '帮我规划一条半日游路线'],
    ['clock', bay ? '晚上有哪些演出可以看？' : '九龙灌浴的表演时间是几点？'],
  ];
  const stateChip = stageState === 'thinking'
    ? '检索中'
    : stageState === 'rendering'
      ? '渲染声音中'
      : stageState === 'speaking'
        ? '讲解中'
        : '在线';
  const isPendingMessage = (msg: ChatMsg) =>
    msg.role === 'assistant' && Boolean(msg.streaming || msg.rendering);

  return (
    <div className="conversation">
      <div className="chat-grid">
        <div className="portrait">
          <DigitalHumanStage
            scene={{
              areaId: scene.id,
              areaName: scene.name,
              avatarName: avatar?.name ?? '景区讲解员',
              welcomeText: welcome,
              appearance: avatar?.appearance,
              outfit: avatar?.outfit,
              voice: avatar?.voice ?? null,
            }}
            state={stageState}
            emotion={emotion}
            speakRequest={speakRequest}
            onSpeakEnd={() => setStageState('idle')}
            onSpeakStart={handleSpeakStart}
            onSpeakError={handleSpeakError}
            volume={volume}
            showState={false}
            className="stage-frame"
          />
          <div className="voice-tools">
            {playing ? <button onClick={stop}><Wave/>停止讲解</button> :
              <button disabled={busy || !lastAssistant?.text} onClick={() => speakAgain(speakSpeed)}>
                <Icon name="replay" size={18}/>{messages.length === 1 ? '听问候' : '再听一遍'}
              </button>}
            {resolveDigitalHumanKind() === 'live2d' && <label className="volume"><Icon name="sound" size={18}/>
              <input aria-label="讲解音量" type="range" min="0" max="1" step="0.05" value={volume} onChange={e => setVolume(Number(e.target.value))}/>
            </label>}
          </div>
        </div>

        <section className="chat-panel" aria-label="导游对话">
          <div className="chat-panel-head">
            <h2>与{avatar?.name ?? '讲解员'}对话</h2>
            <span className="availability stage-state" role="status">{stageState === 'idle' ? <i/> : <Wave/>}{stateChip}</span>
            <button className="proactive" onClick={triggerProactive} disabled={proactiveBusy || busy || !!proactive}>
              <Icon name="lotus" size={18}/>{proactiveBusy ? '准备中…' : '随便听听'}
            </button>
          </div>

          <div className="messages" role="log">
            {messages.map((msg) => (
              <div className={`msg ${msg.role}`} key={msg.id}>
                <span className="msg-role" aria-label={msg.role === 'user' ? '你' : avatar?.name ?? '讲解员'}>
                  <Icon name={msg.role === 'user' ? 'user' : 'lotus'} size={22}/>
                </span>
                <div className={`bubble ${isPendingMessage(msg) ? 'streaming' : ''}`}>
                  {isPendingMessage(msg) ? (
                    msg.rendering ? '正在渲染声音…' : '正在思考中…'
                  ) : msg.role === 'assistant' && msg.citations?.length
                    ? splitCitations(msg.text).map((part, index) =>
                        part.type === 'text' ? (
                          <span key={index}>{part.text}</span>
                        ) : (
                          <button
                            key={index}
                            type="button"
                            className="cite"
                            title={msg.citations?.[(part.index ?? 1) - 1]?.title || '查看引用'}
                            onClick={() => {
                              const citation = msg.citations?.[(part.index ?? 1) - 1];
                              if (citation) void openChunk(citation.chunk_id);
                            }}
                          >
                            {part.index}
                          </button>
                        ),
                      )
                    : msg.text || ''}
                </div>
                {msg.role === 'assistant' && !isPendingMessage(msg) && msg.error ? <span style={{ fontSize: 12, color: 'var(--bad)' }}>{msg.error}</span> : null}
                {msg.role === 'assistant' && !isPendingMessage(msg) && msg.speechError ? (
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>语音暂不可用，可稍后重播</span>
                ) : null}
                {msg.role === 'assistant' && !isPendingMessage(msg) && msg.disclaimer ? (
                  <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{msg.disclaimer}</span>
                ) : null}
                {msg.role === 'assistant' && !isPendingMessage(msg) && msg.sources?.length ? (
                  <div className="msg-sources">
                    {msg.sources.slice(0, 4).map((source) => (
                      <button
                        key={source.chunk_id}
                        type="button"
                        className="source-chip"
                        title={source.title || source.doc_name || `知识块 ${source.chunk_id}`}
                        onClick={() => void openChunk(source.chunk_id)}
                      >
                        {source.title || source.doc_name || `知识块 #${source.chunk_id}`}
                      </button>
                    ))}
                  </div>
                ) : null}
                {msg.role === 'assistant' && !isPendingMessage(msg) && msg.enough === false ? (
                  <span className="chip muted" style={{ alignSelf: 'flex-start' }}>
                    知识库里没有找到直接答案
                  </span>
                ) : null}
              </div>
            ))}

            {proactive ? (
              <div className="msg assistant">
                <span className="msg-role"><Icon name="lotus"/></span>
                <div className="bubble" style={{ borderColor: 'rgba(185,138,60,.4)', background: 'var(--gold-soft)' }}>
                  {proactive.name ? <b>{proactive.name}：</b> : null}
                  {proactive.content}
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <button type="button" className="btn btn-sm btn-gold" disabled={busy} onClick={() => respondProactive('accepted')}>
                      听听看
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => respondProactive('dismissed')}>
                      下次吧
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {messages.length === 1 && !proactive && (
              <div className="suggestions">
                <div><span>你可以这样问</span><button onClick={() => setAlternate(!alternate)}><Icon name="refresh" size={14}/>换一批</button></div>
                {questions.map(([icon, question]) => <button key={question} disabled={busy} onClick={() => void send(question)}>
                  <Icon name={icon} size={19}/><span>{question}</span><Icon name="go" size={16}/>
                </button>)}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {messages.length > 1 && <div className="quickbar">
            <button type="button" disabled={busy || !lastAssistant} onClick={() => reaction('like')}>
              有帮助
            </button>
            <button type="button" disabled={busy || !lastAssistant} onClick={() => reaction('dislike')}>
              不准确
            </button>
            <button
              type="button"
              disabled={busy || !lastQuestionRef.current}
              onClick={() => {
                const q = lastQuestionRef.current;
                if (q) void send(`请换一种更简短的讲法回答：${q}`);
              }}
            >
              换一条
            </button>
            <button type="button" disabled={busy || !lastAssistant?.text} onClick={() => speakAgain(Math.max(.8, speakSpeed * .8))}>
              慢一点讲
            </button>
            <button
              type="button"
              disabled={busy || !lastQuestionRef.current}
              onClick={() => {
                const q = lastQuestionRef.current;
                if (q) void send(`请用三句话以内概括回答：${q}`);
              }}
            >
              简洁点
            </button>
            <button type="button" disabled={busy || !lastAssistant} onClick={() => setEmojiOpen((open) => !open)}>
              表情
            </button>
            {emojiOpen && (
              <span style={{ display: 'inline-flex', gap: 4 }}>
                {QUICK_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      setEmotion(EMOJI_TO_EMOTION[emoji] ?? 'happy');
                      void reaction('emoji', emoji);
                      setEmojiOpen(false);
                    }}
                    style={{ minWidth: 36, justifyContent: 'center' }}
                  >
                    {emoji}
                  </button>
                ))}
              </span>
            )}
          </div>}

          <div className="composer">
            <button type="button" className="mic-btn" onClick={openMic} aria-label="语音提问" disabled={busy}>
              <Icon name="mic" size={23}/>
            </button>
            <textarea
              className="textarea"
              rows={1}
              aria-label="输入问题"
              placeholder={`想问${avatar?.name ?? '讲解员'}什么？`}
              value={input}
              disabled={busy}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send(input);
                }
              }}
            />
            <button type="button" aria-label="发送" className="btn btn-primary send-btn" disabled={busy || !input.trim()} onClick={() => void send(input)}>
              <Icon name="send" size={21}/>
            </button>
          </div>
          <div className="composer-hint">
            AI 生成内容仅供参考，请以景区现场信息为准
          </div>
        </section>
      </div>

      <Modal open={!!activeChunk || chunkLoading} title={activeChunk?.title || '知识块原文'} sub={activeChunk ? `${activeChunk.doc_name ?? ''} · 知识块 #${activeChunk.id}` : '正在加载…'} onClose={() => setActiveChunk(null)} wide>
        {chunkLoading ? (
          <p style={{ color: 'var(--muted)' }}>加载中…</p>
        ) : (
          <p style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.8 }}>{activeChunk?.content}</p>
        )}
      </Modal>

      <Modal
        open={micOpen}
        title="语音提问"
        sub="录音在本机识别，最长 30 秒。你可以在发送前修改文字。"
        onClose={closeMic}
        actions={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={closeMic}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!micText.trim() || recording || transcribing || busy}
              onClick={sendMic}
            >
              作为问题发送
            </button>
          </>
        }
      >
        <div className="field">
          <label>录音 {recording && <Wave/>}</label>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm ${recording ? 'btn-primary' : 'btn-ghost'}`}
              disabled={transcribing}
              onClick={() => (recording ? stopRecording(false) : void startRecording())}
            >
              {recording ? '■ 停止并识别' : transcribing ? '正在识别…' : '● 开始录音'}
            </button>
            <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
              {recording
                ? `录音中 ${recordElapsed.toFixed(1)} 秒 / 30 秒`
                : transcribing
                  ? '本机模型正在转写，首次识别可能要等一会…'
                  : '点击开始后请对着麦克风说话'}
            </span>
          </div>
          {micError ? <p role="alert" style={{ margin: '10px 0 0', color: 'var(--bad)', fontSize: 12.5 }}>{micError}</p> : null}
        </div>
        <div className="field">
          <label>识别结果（可以修改，确认后再发送）</label>
          <textarea
            className="textarea"
            placeholder="点击“开始录音”，识别出的文字会出现在这里…"
            value={micText}
            disabled={recording || transcribing}
            onChange={(event) => setMicText(event.target.value)}
          />
        </div>
      </Modal>
    </div>
  );
}

function Wave() {
  return <span className="wave" aria-hidden="true"><i/><i/><i/><i/><i/></span>;
}
