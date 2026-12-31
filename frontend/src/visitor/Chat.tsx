import { resolveDigitalHumanKind } from '../avatar/registry';
import { Icon, type IconName } from '../components/Art';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { publicApi, type TrialQuota } from '../api/endpoints';
import { ApiError } from '../api/http';
import { streamAsk } from '../api/sse';
import { isOnline } from '../lib/netState';
import type {
  AskDone, ChatHistoryItem, ChatHistoryTurn, ChunkDetail, Citation, Hit,
} from '../api/types';
import { DigitalHumanStage, type SpeakRequest } from '../avatar/DigitalHumanStage';
import type { AvatarState, Emotion } from '../avatar/types';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/hooks';
import { splitCitations } from '../lib/format';
import { useVisitor } from './VisitorContext';
import { useVisitorAuth } from '../auth/VisitorAuthContext';
import { VisitorAuthDialog } from './VisitorAuthDialog';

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

interface MicDevice {
  deviceId: string;
  label: string;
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

function turnsToMessages(turns: ChatHistoryTurn[]): ChatMsg[] {
  return turns.flatMap((turn) => [
    { id: msgSeq++, role: 'user' as const, text: turn.question },
    {
      id: msgSeq++, role: 'assistant' as const, text: turn.answer,
      qaId: turn.qa_id, citations: turn.citations,
    },
  ]);
}

export function Chat() {
  const { scene, sessionId: contextSessionId, guide, portalGuide } = useVisitor();
  const { user } = useVisitorAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  const avatar = scene?.avatar;
  const guideAvatar = guide?.avatar;
  const avatarName = guideAvatar?.name || avatar?.name || '景区讲解员';
  // 第三阶段：回答语音走 /voice/answer，按“我的导游”当前生效声线合成（账号配置/景区默认）。
  const guideVoice = guide?.voice ?? avatar?.voice ?? null;
  const hasVoice = Boolean(guideVoice);
  const activeVoiceId = guideVoice?.id || avatar?.voice_id || '';
  const welcome = guide && scene
    ? `你好呀，我是${scene.name}的 AI 导游${avatarName}${guide.persona ? `，今天由「${guide.persona.name}」陪你聊` : ''}。想先了解哪一处景点，或者要我帮你规划路线？`
    : (avatar?.welcome_text || scene?.welcome_text || '您好，我是您的景区讲解员，有什么想了解的？');
  const [historySessionId, setHistorySessionId] = useState<string | null>(null);
  const sessionId = historySessionId ?? contextSessionId;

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
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const [micPreviewUrl, setMicPreviewUrl] = useState('');
  const [micDevices, setMicDevices] = useState<MicDevice[]>([]);
  const [micDeviceId, setMicDeviceId] = useState(() => {
    try {
      return localStorage.getItem('xj.micDeviceId') || '';
    } catch {
      return '';
    }
  });
  const [micInUseLabel, setMicInUseLabel] = useState('');
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micError, setMicError] = useState('');
  const [recordElapsed, setRecordElapsed] = useState(0);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [proactive, setProactive] = useState<{ id: number; content: string; name: string } | null>(null);
  const [proactiveBusy, setProactiveBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [quotaVersion, setQuotaVersion] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<ChatHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyBusyId, setHistoryBusyId] = useState('');

  const { data: attractions } = useApi(() => (scene ? publicApi.attractions(scene.id) : Promise.resolve([])), [scene?.id]);
  const quotaState = useApi(() => publicApi.trialQuota(), [user?.id, quotaVersion]);
  const quota: TrialQuota | null = quotaState.data;

  const abortRef = useRef<AbortController | null>(null);
  const lastQuestionRef = useRef('');
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesCountRef = useRef(0);
  const welcomeRef = useRef(welcome);
  messagesCountRef.current = messages.length;
  welcomeRef.current = welcome;
  const pendingSpeechMsgRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const recorderDiscardRef = useRef(false);
  const recorderTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef(0);
  const micPreviewRef = useRef<string | null>(null);
  const speakSpeed = avatar?.speed && avatar.speed > 0 ? avatar.speed : 1;

  const refreshMicDevices = async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const all = await navigator.mediaDevices.enumerateDevices();
      const inputs = all
        .filter((device) => device.kind === 'audioinput' && device.deviceId
          && device.deviceId !== 'default' && device.deviceId !== 'communications')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `麦克风 ${index + 1}`,
        }));
      setMicDevices(inputs);
      if (inputs.length > 0) {
        setMicDeviceId((current) => {
          if (current && !inputs.some((device) => device.deviceId === current)) {
            try {
              localStorage.removeItem('xj.micDeviceId');
            } catch {
              /* localStorage may be unavailable */
            }
            return '';
          }
          return current;
        });
      }
    } catch {
      /* keep the last known device list */
    }
  };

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
    if (micPreviewRef.current) {
      URL.revokeObjectURL(micPreviewRef.current);
      micPreviewRef.current = null;
    }
    recorderStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return;
    const onChange = () => { void refreshMicDevices(); };
    media.addEventListener('devicechange', onChange);
    return () => media.removeEventListener('devicechange', onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  useEffect(() => {
    // 账号配置/默认组合在对话页打开后异步加载完成时，只有欢迎语的新对话同步换成本次所选导游。
    setMessages((prev) => {
      if (prev.length === 1 && prev[0]?.role === 'assistant' && prev[0].text !== welcome) {
        return [{ ...prev[0], text: welcome }];
      }
      return prev;
    });
  }, [welcome]);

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

  const loadHistoryList = async () => {
    if (!scene || !user) return;
    setHistoryLoading(true);
    try {
      const res = await publicApi.chatHistory(scene.id);
      setHistoryItems(res.items);
    } catch (err) {
      toast(err instanceof Error ? err.message : '历史记录加载失败', 'error');
    } finally {
      setHistoryLoading(false);
    }
  };

  const openHistory = () => {
    if (!user) {
      setAuthOpen(true);
      toast('登录后可以查看跨设备的聊天记录', 'info');
      return;
    }
    setHistoryOpen(true);
    void loadHistoryList();
  };

  const loadHistorySession = async (item: ChatHistoryItem) => {
    if (!scene || busy) return;
    setHistoryBusyId(item.session_id);
    try {
      const res = await publicApi.chatHistoryTurns(item.session_id, scene.id);
      abortRef.current?.abort();
      pendingSpeechMsgRef.current = null;
      setSpeakRequest(null);
      setBusy(false);
      setStageState('idle');
      setEmotion('happy');
      setHistorySessionId(item.session_id);
      setMessages([
        { id: msgSeq++, role: 'assistant', text: welcomeRef.current },
        ...turnsToMessages(res.turns),
      ]);
      setHistoryOpen(false);
      toast(`已载入 ${res.turns.length} 轮历史对话`);
    } catch (err) {
      toast(err instanceof Error ? err.message : '历史对话加载失败', 'error');
    } finally {
      setHistoryBusyId('');
    }
  };

  const removeHistory = async (item: ChatHistoryItem) => {
    if (!scene) return;
    if (!window.confirm('删除这段聊天记录？删除后不可恢复。')) return;
    setHistoryBusyId(item.session_id);
    try {
      await publicApi.deleteChatHistory(item.session_id, scene.id);
      setHistoryItems((prev) => prev.filter((row) => !(
        row.session_id === item.session_id && row.area_id === item.area_id)));
      if (sessionId === item.session_id) {
        setHistorySessionId(null);
        setSpeakRequest(null);
        setBusy(false);
        setStageState('idle');
        setMessages([{ id: msgSeq++, role: 'assistant', text: welcomeRef.current }]);
      }
      toast('聊天记录已删除');
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败，请稍后重试', 'error');
    } finally {
      setHistoryBusyId('');
    }
  };

  useEffect(() => {
    setHistorySessionId(null);
  }, [user?.id]);

  useEffect(() => {
    if (!user || !scene) return;
    let alive = true;
    void (async () => {
      try {
        const res = await publicApi.chatHistory(scene.id);
        if (!alive) return;
        setHistoryItems(res.items);
        const latest = res.items[0];
        // 新对话里已经有内容时不覆盖；重开 APP/换设备且只有欢迎语时恢复最近一段。
        if (!latest || messagesCountRef.current > 1) return;
        const detail = await publicApi.chatHistoryTurns(latest.session_id, scene.id);
        if (!alive || messagesCountRef.current > 1) return;
        setHistorySessionId(latest.session_id);
        setMessages([
          { id: msgSeq++, role: 'assistant', text: welcomeRef.current },
          ...turnsToMessages(detail.turns),
        ]);
      } catch {
        /* 历史加载失败不阻塞新的文字对话 */
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene?.id, user?.id]);

  const send = async (raw: string) => {
    const question = raw.trim();
    if (!question || !scene || !sessionId || busy) return;
    if (!isOnline()) {
      toast('需要联网才能使用 AI 对话，当前为离线模式；已缓存的景区资料仍可查看。', 'info');
      return;
    }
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
        {
          q: question, area_id: scene.id, session_id: sessionId, top_k: 5,
          persona_id: guide?.persona_id || undefined,
        },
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
            const willSpeak = Boolean(done.answer) && Boolean(user) && hasVoice;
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
              setSpeakRequest({
                id: speakSeq++, text: done.answer, speed: speakSpeed,
                voiceId: activeVoiceId, areaId: scene.id,
              });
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
      if (err instanceof ApiError && err.status === 429) {
        setQuotaVersion((version) => version + 1);
        setAuthOpen(true);
      }
      fail(err instanceof Error ? err.message : '问答服务暂时不可用');
    } finally {
      abortRef.current = null;
      setQuotaVersion((version) => version + 1);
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
    toast(
      message && /自动播放|登录|声线|合成|忙|超时|联网|服务器/.test(message)
        ? message
        : '暂时无法播放语音，可以先看文字讲解。',
      'error',
    );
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
    if (!user) {
      setAuthOpen(true);
      toast('登录后才能播放讲解语音', 'info');
      return;
    }
    if (!hasVoice) {
      toast('当前景区还没有可用的声线，暂时只能查看文字讲解', 'info');
      return;
    }
    if (!isOnline()) {
      toast('讲解语音需要联网合成，当前为离线模式，可以先看文字讲解。', 'info');
      return;
    }
    pendingSpeechMsgRef.current = null;
    setStageState('rendering');
    setBusy(true);
    setSpeakRequest({
      id: speakSeq++, text: lastAssistant.text, speed,
      voiceId: activeVoiceId, areaId: scene?.id,
    });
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
        setSpeakRequest({
          id: speakSeq++, text: proactive.content, speed: speakSpeed,
          voiceId: activeVoiceId, areaId: scene?.id,
        });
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
    setMicStream(null);
  };

  const clearMicPreview = () => {
    if (micPreviewRef.current) {
      URL.revokeObjectURL(micPreviewRef.current);
      micPreviewRef.current = null;
    }
    setMicPreviewUrl('');
  };

  const chooseMic = (deviceId: string) => {
    setMicDeviceId(deviceId);
    setMicInUseLabel('');
    try {
      if (deviceId) localStorage.setItem('xj.micDeviceId', deviceId);
      else localStorage.removeItem('xj.micDeviceId');
    } catch {
      /* localStorage may be unavailable */
    }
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
    if (!user) {
      setAuthOpen(true);
      toast('登录后才能使用语音提问', 'info');
      return;
    }
    if (!isOnline()) {
      toast('语音提问需要联网：录音上传服务器识别与回答，离线时请改用已缓存资料。', 'info');
      return;
    }
    clearMicPreview();
    setMicStream(null);
    setMicInUseLabel('');
    setMicOpen(true);
    setMicText('');
    setMicError('');
    setRecordElapsed(0);
    void refreshMicDevices();
  };

  const closeMic = () => {
    if (recording) stopRecording(true);
    else if (transcribing) setTranscribing(false);
    setRecording(false);
    clearRecorderTimer();
    clearMicPreview();
    setMicStream(null);
    setMicInUseLabel('');
    setMicOpen(false);
    setMicError('');
    setMicText('');
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicError('当前浏览器不支持麦克风录音，请改用文字输入。');
      return;
    }
    setMicError('');
    setMicText('');
    setRecordElapsed(0);
    clearMicPreview();
    try {
      const audio: MediaTrackConstraints | true = micDeviceId
        ? { deviceId: { exact: micDeviceId } }
        : true;
      const stream = await navigator.mediaDevices.getUserMedia({ audio });
      const liveTrack = stream.getAudioTracks().find((track) => track.readyState === 'live');
      if (!liveTrack) {
        stream.getTracks().forEach((track) => track.stop());
        setMicError('没有拿到可用的麦克风音频轨道，请检查系统麦克风设置。');
        return;
      }
      recorderStreamRef.current = stream;
      setMicStream(stream);
      setMicInUseLabel(liveTrack.label || '');
      void refreshMicDevices();
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorderChunksRef.current = [];
      recorderDiscardRef.current = false;
      recordStartRef.current = Date.now();
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recorderChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        recorderDiscardRef.current = true;
        clearRecorderTimer();
        releaseRecorderTracks();
        setRecording(false);
        setMicError('录音过程中发生错误，请重新尝试；如果持续失败，请检查麦克风是否被其他程序占用。');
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
        const previewUrl = URL.createObjectURL(blob);
        if (micPreviewRef.current) URL.revokeObjectURL(micPreviewRef.current);
        micPreviewRef.current = previewUrl;
        setMicPreviewUrl(previewUrl);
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
      setMicError(micStartError(err));
      void refreshMicDevices();
    }
  };

  const sendMic = () => {
    const question = micText.trim();
    if (!question) return;
    clearMicPreview();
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
  const selectedMicLabel = micDeviceId
    ? micDevices.find((device) => device.deviceId === micDeviceId)?.label || '已选择的麦克风'
    : '系统默认麦克风';
  const activeMicLabel = micInUseLabel || selectedMicLabel;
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
            guide={portalGuide}
            scene={{
              areaId: scene.id,
              areaName: scene.name,
              avatarName,
              welcomeText: welcome,
              appearance: guideAvatar?.id || avatar?.appearance,
              outfit: avatar?.outfit,
              modelUrl: guideAvatar?.model_url,
              previewUrl: guideAvatar?.preview_url,
              voice: guide?.voice ?? avatar?.voice ?? null,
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
            {(portalGuide || resolveDigitalHumanKind() === 'live2d') && <label className="volume"><Icon name="sound" size={18}/>
              <input aria-label="讲解音量" type="range" min="0" max="1" step="0.05" value={volume} onChange={e => setVolume(Number(e.target.value))}/>
            </label>}
          </div>
        </div>

        <section className="chat-panel" aria-label="导游对话">
          <div className="chat-panel-head">
            <h2>与{avatarName}对话</h2>
            <span className="availability stage-state" role="status">{stageState === 'idle' ? <i/> : <Wave/>}{stateChip}</span>
            <button className="proactive" onClick={triggerProactive} disabled={proactiveBusy || busy || !!proactive}>
              <Icon name="lotus" size={18}/>{proactiveBusy ? '准备中…' : '随便听听'}
            </button>
            <button type="button" className="proactive history-btn" onClick={openHistory}
              title={user ? `当前使用「${guide?.persona?.name ?? '默认性格'}」` : '登录后查看跨设备历史'}>
              <Icon name="clock" size={18}/>历史
            </button>
          </div>

          <div className="messages" role="log">
            {messages.map((msg) => (
              <div className={`msg ${msg.role}`} key={msg.id}>
                <span className="msg-role" aria-label={msg.role === 'user' ? '你' : avatarName}>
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
              placeholder={`想问${avatarName}什么？`}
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
            {!user && quota?.limited ? (
              <span>
                今日匿名试聊剩余 {quota.remaining}/{quota.limit} 条
                {quota.requires_login ? (
                  <> · <button type="button" className="btn btn-sm btn-primary"
                    onClick={() => setAuthOpen(true)}>登录后继续</button></>
                ) : null}
                {' '}·{' '}
              </span>
            ) : null}
            AI 生成内容仅供参考，请以景区现场信息为准
          </div>
        </section>
      </div>

      <VisitorAuthDialog open={authOpen} onClose={() => setAuthOpen(false)} />

      <Modal open={!!activeChunk || chunkLoading} title={activeChunk?.title || '知识块原文'} sub={activeChunk ? `${activeChunk.doc_name ?? ''} · 知识块 #${activeChunk.id}` : '正在加载…'} onClose={() => setActiveChunk(null)} wide>
        {chunkLoading ? (
          <p style={{ color: 'var(--muted)' }}>加载中…</p>
        ) : (
          <p style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.8 }}>{activeChunk?.content}</p>
        )}
      </Modal>

      <Modal
        open={historyOpen}
        title="聊天历史"
        sub={`${scene.name} · 登录账号的对话按景区保存，换设备登录后也会出现在这里`}
        onClose={() => setHistoryOpen(false)}
        wide
      >
        {historyLoading ? (
          <p style={{ color: 'var(--muted)' }}>正在加载历史记录…</p>
        ) : historyItems.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>还没有已保存的聊天记录。登录后发送的问题会出现在这里。</p>
        ) : (
          <div className="history-list">
            {historyItems.map((item) => (
              <div
                key={`${item.area_id}:${item.session_id}`}
                className={`history-item ${sessionId === item.session_id ? 'active' : ''}`}
              >
                <button type="button" className="history-main" disabled={busy || !!historyBusyId}
                  onClick={() => void loadHistorySession(item)}>
                  <b>{item.last_question || '（无问题）'}</b>
                  <span>
                    {item.turns} 轮 · {item.updated_at || item.started_at}
                    {sessionId === item.session_id ? ' · 当前对话' : ''}
                  </span>
                </button>
                <button type="button" className="btn btn-ghost btn-sm"
                  disabled={!!historyBusyId} onClick={() => void removeHistory(item)}>
                  {historyBusyId === item.session_id ? '处理中…' : '删除'}
                </button>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal
        open={micOpen}
        title="语音提问"
        sub="录音会上传到服务器识别（不在手机本地转写），最长 30 秒。波形会实时显示麦克风音量；如果识别不准，可以先回放确认麦克风是否录到了声音。"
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
          <label>录音 {recording && <span className="voice-rec-dot" aria-hidden="true"/>}</label>
          <div className="voice-device">
            <label htmlFor="voice-mic-device">输入设备</label>
            <select
              id="voice-mic-device"
              value={micDeviceId}
              disabled={recording}
              onChange={(event) => chooseMic(event.target.value)}
            >
              <option value="">系统默认麦克风</option>
              {micDevices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label}
                  {isVirtualMicLabel(device.label) ? '（虚拟设备）' : isHeadsetMicLabel(device.label) ? '（蓝牙/耳机）' : ''}
                </option>
              ))}
            </select>
          </div>
          <p className="voice-device-note">
            当前输入设备：{activeMicLabel}
            {micDevices.length === 0 ? '（开始录音并允许麦克风权限后，会列出可选设备）' : ''}
          </p>
          {micMayBeSilent(activeMicLabel) ? (
            <p className="voice-device-warning" role="status">
              当前输入设备「{activeMicLabel}」可能是虚拟麦克风或蓝牙耳机，往往收不到声音。请在「输入设备」中改选实体麦克风（例如「麦克风阵列 (Realtek(R) Audio)」）后再录一次。
            </p>
          ) : null}
          <div className={`voice-meter ${recording ? 'is-live' : ''}`}>
            <VoiceLevelWave stream={micStream} active={recording} />
          </div>
          <p className="voice-meter-help">
            {recording
              ? '对着麦克风说话；波形会随音量跳动，一直平直说明麦克风没有收到声音。'
              : '开始录音后，这里会实时显示麦克风音量波形。'}
          </p>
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
                  ? `已录到 ${recordElapsed.toFixed(1)} 秒音频，正在上传到服务器识别…`
                  : micText.trim()
                    ? '识别完成，可在下方修改文字后发送；重新录音会覆盖当前结果。'
                    : '点击开始后请对着麦克风说话'}
            </span>
          </div>
          {micPreviewUrl ? (
            <div className="voice-preview">
              <span>录音回放（本次约 {recordElapsed.toFixed(1)} 秒）：先听一下，确认麦克风是否录到了声音。</span>
              <audio controls src={micPreviewUrl} preload="metadata" aria-label="刚刚录下的音频回放"/>
            </div>
          ) : null}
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

function micStartError(err: unknown): string {
  const name = typeof err === 'object' && err !== null && 'name' in err
    ? String((err as { name?: unknown }).name ?? '')
    : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return '没有获得麦克风权限。请在系统应用权限中允许 VistaVoice 使用麦克风（桌面浏览器请检查站点权限），然后重试。';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return '没有找到可用的麦克风设备。请确认麦克风已连接，并在系统声音设置中启用。';
    case 'NotReadableError':
    case 'TrackStartError':
      return '麦克风无法启动，可能被其他程序占用。请关闭占用麦克风的程序后重试。';
    case 'OverconstrainedError':
      return '麦克风不支持当前录音参数，请换一个输入设备后重试。';
    case 'AbortError':
      return '麦克风启动被中断，请重试。';
    default: {
      const message = err instanceof Error ? err.message : '';
      return message ? `无法使用麦克风：${message}` : '无法使用麦克风，请检查浏览器权限。';
    }
  }
}

function isVirtualMicLabel(label: string): boolean {
  return /(todesk|virtual|虚拟|立体声混音|stereo\s*mix|voicemeeter|vb-audio|cable input)/i.test(label);
}

function isHeadsetMicLabel(label: string): boolean {
  return /(bluetooth|蓝牙|耳机|handsfree|hands-free)/i.test(label);
}

function micMayBeSilent(label: string): boolean {
  return isVirtualMicLabel(label) || isHeadsetMicLabel(label);
}

function VoiceLevelWave({ stream, active }: { stream: MediaStream | null; active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    let audioContext: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let samples: Uint8Array<ArrayBuffer> | null = null;
    let frame = 0;
    let closed = false;
    let color = '#2f5d50';
    try {
      color = getComputedStyle(canvas).color || color;
    } catch {
      /* keep the fallback color */
    }

    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      return { width, height, ratio };
    };

    const drawBaseline = () => {
      const { width, height, ratio } = resize();
      context.clearRect(0, 0, width, height);
      context.save();
      context.strokeStyle = color;
      context.globalAlpha = 0.25;
      context.lineWidth = Math.max(1, ratio);
      context.beginPath();
      context.moveTo(0, height / 2);
      context.lineTo(width, height / 2);
      context.stroke();
      context.restore();
    };

    if (!active || !stream) {
      drawBaseline();
      return;
    }

    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) {
      drawBaseline();
      return;
    }

    try {
      audioContext = new AudioCtor();
      source = audioContext.createMediaStreamSource(stream);
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);
      void audioContext.resume().catch(() => undefined);
      samples = new Uint8Array(analyser.fftSize);
    } catch {
      drawBaseline();
      if (audioContext) void audioContext.close().catch(() => undefined);
      return;
    }

    const draw = () => {
      if (closed || !analyser || !samples) return;
      const { width, height, ratio } = resize();
      context.clearRect(0, 0, width, height);
      context.save();
      context.strokeStyle = color;
      context.globalAlpha = 0.22;
      context.lineWidth = Math.max(1, ratio);
      context.beginPath();
      context.moveTo(0, height / 2);
      context.lineTo(width, height / 2);
      context.stroke();
      context.globalAlpha = 1;
      analyser.getByteTimeDomainData(samples);
      const center = height / 2;
      const amplitude = height * 0.44;
      context.strokeStyle = color;
      context.lineWidth = Math.max(1.4 * ratio, 2);
      context.lineJoin = 'round';
      context.lineCap = 'round';
      context.beginPath();
      for (let index = 0; index < samples.length; index += 1) {
        const x = (index / (samples.length - 1)) * width;
        const value = Math.max(-1, Math.min(1, ((samples[index] - 128) / 128) * 1.7));
        const y = center + value * amplitude;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.stroke();
      context.restore();
      frame = window.requestAnimationFrame(draw);
    };

    frame = window.requestAnimationFrame(draw);
    return () => {
      closed = true;
      window.cancelAnimationFrame(frame);
      try {
        source?.disconnect();
      } catch {
        /* ignore cleanup failure */
      }
      try {
        analyser?.disconnect();
      } catch {
        /* ignore cleanup failure */
      }
      if (audioContext) void audioContext.close().catch(() => undefined);
    };
  }, [active, stream]);

  return (
    <canvas
      ref={canvasRef}
      className="voice-wave-canvas"
      data-active={active ? 'true' : 'false'}
      role="img"
      aria-label={active ? '麦克风实时音量波形' : '麦克风音量波形（尚未录音）'}
    />
  );
}

function Wave() {
  return <span className="wave" aria-hidden="true"><i/><i/><i/><i/><i/></span>;
}
