import { useEffect, useLayoutEffect, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { publicApi } from '../api/endpoints';
import type { Scene } from '../api/types';
import { Icon } from '../components/Art';
import { useAuth } from '../auth/AuthContext';
import { useApi } from '../lib/hooks';
import { defaultGuide, looks, readGuide, saveGuide, useLocalVoices, voiceLabel } from './portalGuide';
import { SCENE_KEY } from './sceneKey';
import { GuidePicker } from './GuidePicker';
import './portal.css';

const covers: Record<string, { title: string; city: string; category: string; image: string; color: string; copy: string; highlights: string[] }> = {
  lingshan: {
    title: '灵山胜境', city: '江苏无锡', category: '人文', image: '/art/ling.webp', color: '#e3efcc',
    copy: '从九龙灌浴走到灵山大佛，\n在太湖边听一段灵山往事。', highlights: ['九龙灌浴', '灵山大佛', '灵山梵宫'],
  },
  nianhuawan: {
    title: '拈花湾', city: '江苏无锡', category: '古镇', image: '/art/nian.webp', color: '#ffe3bb',
    copy: '沿着香月花街走到五灯湖，\n等一盏盏灯点亮江南的黄昏。', highlights: ['香月花街', '梵天花海', '五灯湖'],
  },
};

function destination(scene: Scene) {
  const cover = covers[scene.id] ?? {
    title: scene.name, city: '', category: scene.tag?.split('·')[0].trim() || '其他',
    image: '', color: '#e3efcc', copy: scene.intro, highlights: [],
  };
  return { ...cover, scene };
}

type Destination = ReturnType<typeof destination>;
const path = (id: string) => '/scene/' + encodeURIComponent(id);

function artwork(item: Destination): CSSProperties {
  return item.image ? { backgroundImage: 'url(' + item.image + ')' } : {};
}

function Logo() {
  return <span className="portal-logo"><Icon name="explore" size={38}/>VistaVoice<small>智游助手</small></span>;
}

export function Portal() {
  const { user } = useAuth();
  const { sceneId } = useParams();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const { data, loading, error, reload } = useApi(publicApi.scenes);
  useEffect(() => {
    const old = document.title;
    document.title = 'VistaVoice 智游助手 · 选择景区';
    return () => { document.title = old; };
  }, []);
  const items = (data ?? []).filter(s => s.enabled).map(destination);
  const query = params.get('q') || '';
  const category = params.get('category') || '';
  const filtered = items.filter(x => (!category || x.category === category)
    && (x.city + x.title + x.scene.name).toLowerCase().includes(query.trim().toLowerCase()));
  const current = items.find(x => x.scene.id === sceneId);
  const from = location.state?.origin;
  const admin = user ? '/admin/dashboard' : '/admin/login';

  useLayoutEffect(() => {
    if (loading) return;
    if (sceneId) window.scrollTo(0, 0);
    else {
      const card = document.getElementById('cover-' + sessionStorage.getItem('xj.lastCover'));
      if (card && sessionStorage.getItem('xj.galleryKey') === location.key) {
        card.focus({ preventScroll: true });
        window.scrollTo(0, Number(sessionStorage.getItem('xj.galleryScroll')));
      }
    }
  }, [sceneId, loading]);

  if (current) {
    return <Immersive key={current.scene.id} current={current}
      items={filtered.includes(current) ? filtered : items} origin={from}/>;
  }

  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  return (
    <main className="portal gallery-home">
      <header><Logo/><nav><Link to="/settings/server"><Icon name="panel" size={17}/>服务器设置</Link><Link to={admin}><Icon name="user" size={17}/>{user ? '进入管理后台' : '管理员登录'}</Link></nav></header>
      {loading || error || sceneId || !items.length ? (
        <div className="portal-notice" role="status">
          {loading ? '正在加载景区…' : error ? '暂时无法加载景区，请检查网络或服务。' : sceneId ? '这个景区暂未开放。' : '暂时没有开放的景区。'}
          {!loading && (sceneId && !error ? <Link to="/">返回景区列表</Link> : <button onClick={reload}>重新加载</button>)}
        </div>
      ) : <>
        <div className="portal-intro">
          <div><h1>今天，想去哪里<span>？</span></h1><p>选一处风景，跟着小娟听它的故事。</p></div>
          <label><Icon name="search"/><input type="search" value={query} aria-label="搜索景区或城市"
            placeholder="搜索景区或城市" onChange={e => change('q', e.target.value)}/></label>
        </div>
        <div className="portal-filters">
          {['', ...new Set(items.map(x => x.category))].map(tag => (
            <button key={tag} aria-pressed={tag === category} onClick={() => change('category', tag)}>{tag || '全部'}</button>
          ))}
          <span aria-live="polite">共 {filtered.length} 个景区</span>
        </div>
        <div className="portal-grid" style={{ gridTemplateColumns: 'repeat(' + Math.min(4, items.length) + ', minmax(0,1fr))' }}>
          {filtered.map(item => (
            <Link key={item.scene.id} id={'cover-' + item.scene.id}
              className="portal-poster" to={path(item.scene.id) + location.search} state={{ origin: location.key }}
              onClick={e => {
                const box = e.currentTarget.getBoundingClientRect();
                sessionStorage.setItem('xj.lastCover', item.scene.id);
                sessionStorage.setItem('xj.galleryKey', location.key);
                sessionStorage.setItem('xj.galleryScroll', String(window.scrollY));
                document.documentElement.style.setProperty('--cover-start',
                  `inset(${box.top}px ${innerWidth - box.right}px ${innerHeight - box.bottom}px ${box.left}px round 22px)`);
              }}>
              <span className="portal-art" style={artwork(item)}/>
              <span className="portal-tag">{item.category}</span>
              <span className="poster-title">
                {item.city && <small><Icon name="pin" size={17}/>{item.city}</small>}
                <strong>{item.title}</strong>
              </span>
              <span className="poster-go"><Icon name="go"/></span>
            </Link>
          ))}
        </div>
        {!filtered.length && <div className="portal-notice">没有匹配的景区<button onClick={() => setParams({}, { replace: true })}>查看全部景区</button></div>}
      </>}
    </main>
  );
}

function Immersive({ current, items, origin }: { current: Destination; items: Destination[]; origin?: string }) {
  const { scene } = current;
  const index = items.indexOf(current);
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [guide, setGuide] = useState(() => readGuide(scene.id));
  const voices = useLocalVoices();
  const voice = voices.find(v => v.voiceURI === guide?.voice);
  const goBack = () => origin ? navigate(-1) : navigate('/' + location.search, { replace: true });
  const switchTo = (i: number) => {
    const next = items[(i + items.length) % items.length];
    if (next !== current) navigate(path(next.scene.id) + location.search, { replace: true, state: { origin, switching: true } });
  };

  useEffect(() => {
    if (open) return;
    const keydown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Escape') goBack();
      if (e.key === 'ArrowLeft') switchTo(index - 1);
      if (e.key === 'ArrowRight') switchTo(index + 1);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });

  return (
    <main className="portal immersive" style={{ '--scene-color': current.color, '--cover-art': current.image ? 'url(' + current.image + ')' : 'none' } as CSSProperties}>
      <div className={'portal-art ' + (origin && !location.state?.switching ? 'portal-expand' : '')} style={artwork(current)}/>
      <header><button onClick={goBack}><Icon name="prev"/>返回景区列表</button><Logo/></header>
      <section className="immersive-copy">
        <div className="immersive-place"><Icon name="pin"/>{current.city && current.city + '　/　'}{current.category}体验</div>
        <h1>{current.title}</h1>
        <p>{current.copy}</p>
        <div className="immersive-tags">{current.highlights.map(text => <span key={text}>{text}</span>)}</div>
        <div className="immersive-actions">
          <button onClick={() => { sessionStorage.setItem(SCENE_KEY, scene.id); navigate('/visitor/welcome'); }}>
            开启导览<Icon name="arrow" size={23}/>
          </button>
          <button onClick={() => setOpen(true)}><Icon name="user" size={19}/>选择讲解员</button>
        </div>
        {guide && <div className="guide-current" role="status">
          已选　{looks.find(x => x.id === guide.kind)?.name} · {guide.voice ? (voice ? voiceLabel(voice) : '本机音色不可用') : '景区原声'}
        </div>}
      </section>
      {items.length > 1 && <footer>
        <div className="portal-strip">
          {items.map((item, i) => <button key={item.scene.id} onClick={() => switchTo(i)} aria-label={item.title}
            title={item.title} aria-pressed={i === index} style={artwork(item)}>{!item.image && item.title}</button>)}
        </div>
        <div className="portal-count">{String(index + 1).padStart(2, '0')} <small>/　{String(items.length).padStart(2, '0')}</small></div>
        <button aria-label="上一个景区" onClick={() => switchTo(index - 1)}><Icon name="prev"/></button>
        <button aria-label="下一个景区" onClick={() => switchTo(index + 1)}><Icon name="next"/></button>
      </footer>}
      {open && <GuidePicker scene={scene} value={guide ?? { ...defaultGuide, voice: voices[0]?.voiceURI ?? '' }} onClose={() => setOpen(false)}
        onApply={choice => { saveGuide(scene.id, choice); setGuide(choice); setOpen(false); }}/>}
    </main>
  );
}
