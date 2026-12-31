import { Icon } from '../components/Art';
import { speakLocal } from './portalGuide';
import { visitorFetch } from '../api/http';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { publicApi } from '../api/endpoints';
import type { Narration, ProgressResult, RoutePlan } from '../api/types';
import { useVisitor } from './VisitorContext';
import { useToast } from '../components/Toast';
import { EmptyState } from '../components/States';
import { ROUTE_TAGS } from '../lib/format';
import { useVisitorAuth } from '../auth/VisitorAuthContext';
import { VisitorAuthDialog } from './VisitorAuthDialog';
import { isOnline } from '../lib/netState';

const DURATIONS = [90, 120, 180, 300, 480];

const PACE_LABELS: Record<string, string> = {
  relaxed: '悠闲慢逛',
  normal: '正常节奏',
  fast: '高效打卡',
};

export function RoutePlanPage() {
  const { scene, sessionId, guide, portalGuide } = useVisitor();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useVisitorAuth();
  const [authOpen, setAuthOpen] = useState(false);

  const [duration, setDuration] = useState(180);
  const [pace, setPace] = useState('normal');
  const [interests, setInterests] = useState<string[]>(['历史文化']);
  const [routes, setRoutes] = useState<RoutePlan[] | null>(null);
  const [chosen, setChosen] = useState<RoutePlan | null>(null);
  const [station, setStation] = useState<Narration | null>(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [recent, setRecent] = useState<RoutePlan[]>([]);

  const player = useRef<HTMLDivElement>(null);
  const [rendering, setRendering] = useState(false);
  const resumeAt = useRef(0);
  const cachedAudio = useRef<Blob | null>(null);
  const text = station?.text;

  const loadRecent = async () => {
    if (!scene) return;
    try {
      const res = await publicApi.routesMine(scene.id);
      setRecent(res.items);
    } catch {
      /* 最近路线加载失败不影响重新规划 */
    }
  };

  useEffect(() => {
    setRoutes(null);
    setChosen(null);
    setStation(null);
    setPlaying(false);
    setStarted(false);
    setRecent([]);
    void loadRecent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene?.id, user?.id]);

  useEffect(() => {
    resumeAt.current = 0;
    cachedAudio.current = null;
  }, [chosen?.id, station?.index, text]);

  useEffect(() => {
    if (!playing || !text || !scene) return;
    if (!user) {
      setPlaying(false);
      setAuthOpen(true);
      toast('登录后才能播放讲解语音', 'info');
      return;
    }
    if (!isOnline()) {
      setPlaying(false);
      toast('讲解语音需要联网合成，当前离线，你可以先阅读下方讲解词。', 'info');
      return;
    }
    const controller = new AbortController();
    if (portalGuide?.voice) {
      const offset = resumeAt.current;
      setRendering(true);
      speakLocal({
        text: text.slice(offset), voice: portalGuide.voice, signal: controller.signal,
        onStart: () => setRendering(false),
        onBoundary: pos => { resumeAt.current = offset + pos; },
      }).then(() => {
        if (controller.signal.aborted) return;
        resumeAt.current = 0;
        setPlaying(false);
        setStarted(false);
      }).catch(() => {
        if (controller.signal.aborted) return;
        setPlaying(false);
        setRendering(false);
        toast('本机音色暂不可用，可阅读下方讲解词。', 'error');
      });
      return () => controller.abort();
    }
    const audio = new Audio();
    let url = '';
    setRendering(true);
    async function play() {
      try {
        if (!cachedAudio.current) {
          const res = await visitorFetch('/api/public/voice/answer', {
            method: 'POST', signal: controller.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              area_id: scene?.id, text,
              ...(guide?.voice_id ? { voice_id: guide.voice_id } : {}),
            }),
          });
          if (!res.ok) throw new Error();
          const blob = await res.blob();
          if (controller.signal.aborted) return;
          cachedAudio.current = blob;
        }
        url = URL.createObjectURL(cachedAudio.current);
        audio.src = url;
        audio.currentTime = resumeAt.current;
        audio.onended = () => {
          resumeAt.current = 0;
          setPlaying(false);
          setStarted(false);
        };
        await audio.play();
      } catch {
        if (!controller.signal.aborted) {
          setPlaying(false);
          toast('本次语音播放失败，可阅读下方讲解词。', 'error');
        }
      } finally {
        if (!controller.signal.aborted) setRendering(false);
      }
    }
    void play();
    return () => {
      controller.abort();
      audio.onended = null;
      if (!audio.ended) resumeAt.current = audio.currentTime;
      audio.pause();
      if (url) URL.revokeObjectURL(url);
    };
  }, [playing, text, scene?.id, station?.index, toast, user?.id, guide?.voice_id, portalGuide?.voice]);

  const toggleInterest = (tag: string) => {
    setInterests((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  };

  const recommend = async () => {
    if (!scene) return;
    setBusy(true);
    try {
      const res = await publicApi.recommend({
        area_id: scene.id, session_id: sessionId, duration_min: duration, pace, interests,
      });
      setRoutes(res.routes);
      setChosen(null);
      setStation(null);
      setPlaying(false);
      setStarted(false);
      if (!res.routes.length) toast('没有匹配到路线，试试放宽偏好', 'error');
      void loadRecent();
    } catch (err) {
      toast(err instanceof Error ? err.message : '推荐失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const select = async (route: RoutePlan) => {
    setBusy(true);
    try {
      const res = await publicApi.selectRoute(route.id);
      setChosen(res);
      setStation(null);
      setPlaying(false);
      setStarted(false);
      try {
        const narration = await publicApi.narration(route.id);
        setStation(narration);
      } catch {
        setStation(null);
      }
      requestAnimationFrame(() => player.current?.scrollIntoView({ block: 'start' }));
      toast(`已选择「${res.title}」`);
      void loadRecent();
    } catch (err) {
      toast(err instanceof Error ? err.message : '选择路线失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const resume = async (route: RoutePlan) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await publicApi.routeState(route.id);
      setChosen(res.route);
      setStation(res.station);
      setPlaying(Boolean(res.play && res.station));
      setStarted(
        res.route.narration_state !== 'idle' && res.route.narration_state !== 'finished',
      );
      requestAnimationFrame(() => player.current?.scrollIntoView({ block: 'start' }));
      toast(`已恢复「${res.route.title}」· 第 ${(res.route.current_index ?? 0) + 1} 站`);
    } catch (err) {
      toast(err instanceof Error ? err.message : '恢复路线失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const applyProgress = (res: ProgressResult) => {
    setStation(res.station);
    setChosen((prev) =>
      prev ? { ...prev, current_index: res.current_index, narration_state: res.state, status: res.status } : prev,
    );
    setPlaying(res.play);
    setStarted(res.state !== 'finished');
  };

  const progress = async (action: string, index?: number) => {
    if (!chosen || busy) return;
    setBusy(true);
    try {
      const res = await publicApi.progress(chosen.id, action, index);
      applyProgress(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : '讲解控制失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const togglePlay = () => {
    if (playing) {
      progress('pause');
      return;
    }
    if (chosen?.status === 'completed') {
      void progress('start', 0);
    } else {
      void progress(started ? 'resume' : 'start');
    }
  };

  if (!scene) return null;

  const currentIndex = chosen?.current_index ?? 0;
  const currentStop = station ? { name: station.name, text: station.text, citations: station.citations } : null;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>路线规划</h1>
          <p>{scene.name} · 按游览时间和兴趣，挑选适合你的行程。</p>
        </div>
      </div>

      <div className="route-layout">
        <div className="card form-card">
          <div className="field">
            <label>游览时长</label>
            <select aria-label="游览时长" className="select" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {DURATIONS.map((item) => (
                <option key={item} value={item}>
                  {item} 分钟
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>游览节奏</label>
            <div className="tag-picker">
              {Object.entries(PACE_LABELS).map(([key, label]) => (
                <label key={key} className={pace === key ? 'on' : ''}>
                  <input type="radio" name="pace" checked={pace === key} onChange={() => setPace(key)} />
                  {label}
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <label>兴趣偏好</label>
            <div className="tag-picker">
              {ROUTE_TAGS.map((tag) => (
                <label key={tag} className={interests.includes(tag) ? 'on' : ''}>
                  <input type="checkbox" checked={interests.includes(tag)} onChange={() => toggleInterest(tag)} />
                  {tag}
                </label>
              ))}
            </div>
            <span className="field-hint">可多选，也可以不选。</span>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={recommend}>
            {busy ? '正在规划…' : '生成推荐路线'}
          </button>

          {recent.length > 0 && (
            <div style={{ marginTop: 18, borderTop: '1px dashed var(--line)', paddingTop: 14 }}>
              <label style={{ fontSize: 13, fontWeight: 700 }}>最近路线</label>
              <p className="field-hint" style={{ marginBottom: 8 }}>
                {user ? '跟随账号保存，换设备登录后也能继续' : '保存在当前设备，登录后可跨设备找回'}
              </p>
              <div style={{ display: 'grid', gap: 8 }}>
                {recent.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ justifyContent: 'space-between', gap: 10 }}
                    disabled={busy}
                    onClick={() => void resume(item)}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.title}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--muted)', flex: 'none' }}>
                      {item.status === 'completed'
                        ? '已结束'
                        : `第 ${(item.current_index ?? 0) + 1}/${item.stops.length} 站`}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="route-cards">
          {routes === null ? (
            <div className="card route-intro">
              <Icon name="route" size={40}/>
              <h2>{scene.name} · {duration} 分钟</h2>
              <p>{[PACE_LABELS[pace], ...interests].join(' · ')}</p>
              <small>生成路线后，可以查看沿途景点和每站的建议停留时间</small>
            </div>
          ) : routes.length === 0 ? (
            <EmptyState title="没有匹配的路线" hint="放宽时长或减少兴趣偏好再试试。" />
          ) : (
            routes.map((route) => (
              <div className="card route-card" key={route.id}>
                <header>
                  <div>
                    <h3>{route.title}</h3>
                    <div className="route-meta">
                      <span className="chip">{route.total_minutes} 分钟</span>
                      <span>{route.tags}</span>
                      <span>{route.stops.length} 站</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${chosen?.id === route.id ? 'btn-ghost' : 'btn-primary'}`}
                    disabled={busy}
                    onClick={() => select(route)}
                  >
                    {chosen?.id === route.id ? '已选择' : '选择这条'}
                  </button>
                </header>
                <div className="route-diagram">
                  <ol aria-label="游览顺序">{route.stops.map(stop => (
                    <li key={stop.order}><b>{stop.order + 1}</b><span>{stop.name}</span></li>
                  ))}</ol>
                  <small>行程示意 · 不代表实际方位和距离</small>
                </div>
                <div className="stops">
                  {route.stops.map((stop) => (
                    <div className={`stop ${chosen?.id === route.id && stop.order === currentIndex ? 'current' : ''}`} key={`${route.id}-${stop.order}`}>
                      <div className="stop-index">{stop.order + 1}</div>
                      <div>
                        <h4>{stop.name}</h4>
                        <p>{stop.reason || stop.narration_focus}</p>
                      </div>
                      <span className="stay">{stop.stay_min} 分钟</span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {chosen && (
        <div ref={player} className="card" style={{ marginTop: 20, padding: 20, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14 }}>
          <div className="page-head" style={{ marginBottom: 0, overflowWrap: "anywhere" }}>
            <div>
              <h2 style={{ fontSize: 18 }}>讲解播放器 · {chosen.title}</h2>
              <details><summary>查看路线 ID</summary><p>{chosen.id}</p></details>
              <p style={{ marginTop: 4 }}>
                {chosen.status === 'completed' ? '已结束' : playing ? (rendering ? '正在准备声音' : '讲解中') : started ? '已暂停' : '等待开始'} · 第 {currentIndex + 1} 站 / 共 {chosen.stops.length} 站
              </p>
            </div>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(`/visitor/chat?q=${encodeURIComponent(`请帮我介绍「${chosen.title}」路线上的讲解重点。`)}`)}>
              问讲解员
            </button>
          </div>

          <div className="player" aria-busy={busy}>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={togglePlay}>
              {playing ? '⏸ 暂停' : started ? '▶ 继续' : '▶ 开始讲解'}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => progress('prev')}>
              ⏮ 上一站
            </button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => progress('next')}>
              ⏭ 下一站
            </button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => progress('skip')}>
              ≫ 跳过
            </button>
            <span className="now">{currentStop?.name ?? '等待开始'}</span>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => progress('finish')}>
              ■ 结束
            </button>
          </div>

          {currentStop ? (
            <div className="card" style={{ padding: 16, background: 'var(--pine-soft)', borderColor: 'transparent' }}>
              <p style={{ fontSize: 13, color: 'var(--pine-dk)', fontWeight: 700, marginBottom: 4 }}>{currentStop.name}</p>
              <p style={{ fontSize: 14.5 }}>{currentStop.text}</p>
              {currentStop.citations?.length ? (
                <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>参考了 {currentStop.citations.length} 条景区资料</p>
              ) : null}
            </div>
          ) : (
            <p>{busy ? '正在取讲解词…' : '当前站点暂无讲解词，可以切换站点或重新选择路线。'}</p>
          )}

          <div className="stops">
            {chosen.stops.map((stop, index) => (
              <div className={`stop ${index === currentIndex ? 'current' : ''}`} key={`player-${stop.order}`}>
                <div className="stop-index">{stop.order + 1}</div>
                <div>
                  <h4>{stop.name}</h4>
                  <p>{stop.narration_focus}</p>
                </div>
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => progress('goto', index)}>
                  去这站
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <VisitorAuthDialog open={authOpen} onClose={() => setAuthOpen(false)} />
    </div>
  );
}
