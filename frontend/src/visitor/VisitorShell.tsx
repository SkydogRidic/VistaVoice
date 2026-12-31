import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useTheme } from '../lib/theme';
import { useSessionId, useApi } from '../lib/hooks';
import { publicApi } from '../api/endpoints';
import type { Scene } from '../api/types';
import { VisitorContext } from './VisitorContext';
import { useToast } from '../components/Toast';
import { Brand, Icon } from '../components/Art';
import { useVisitorAuth } from '../auth/VisitorAuthContext';
import { VisitorAuthDialog } from './VisitorAuthDialog';
import { apiBase, checkServer, isCapacitorNative } from '../api/http';
import type { GuideComboInput, GuideConfig } from '../api/types';
import { sceneThemeStyle } from '../lib/theme';
import { isOnline, markNetworkFailure, markNetworkSuccess, useNetworkState } from '../lib/netState';
import { useCachedMediaUrl } from '../lib/offline';
import {
  buildGuideConfig, clearLocalGuide, readLocalGuide, sameGuide, writeLocalGuide,
} from './guideStorage';
import { isOnboarded, readSelectedScene, writeSelectedScene } from './onboarding';
import { readGuide } from './portalGuide';
import { SCENE_KEY } from './sceneKey';

export function VisitorShell() {
  useTheme('visitor');
  const page = useLocation().pathname.split('/')[2];
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user, logout } = useVisitorAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const net = useNetworkState();
  const { data: scenes, loading, error, reload } = useApi(() => publicApi.scenes(), []);
  const [sceneId, setSceneId] = useState<string>(() => readSelectedScene() || sessionStorage.getItem(SCENE_KEY) || '');

  useEffect(() => {
    if (!scenes?.length) return;
    const enabled = scenes.filter((scene) => scene.enabled);
    if (!enabled.length) return;
    if (!enabled.some((scene) => scene.id === sceneId)) {
      setSceneId(enabled[0].id);
      sessionStorage.setItem(SCENE_KEY, enabled[0].id);
      writeSelectedScene(enabled[0].id);
    }
  }, [scenes, sceneId]);

  // 未登录的匿名用户首次进入（或清除应用数据后）必须先完成景区 + 导游配置；
  // 已登录用户直接沿用账号/景点配置，不强制进入配置页。
  useEffect(() => {
    if (!isCapacitorNative()) return;
    if (!user && !isOnboarded() && page !== 'setup') navigate('/visitor/setup', { replace: true });
  }, [page, navigate, user]);

  const scene: Scene | null = useMemo(
    () => scenes?.find((item) => item.id === sceneId) ?? scenes?.[0] ?? null,
    [scenes, sceneId],
  );
  const [guide, setGuide] = useState<GuideConfig | null>(null);
  const [guideBusy, setGuideBusy] = useState(false);
  const [guideVersion, setGuideVersion] = useState(0);
  const guideOptionsState = useApi(
    () => (scene ? publicApi.guideOptions(scene.id) : Promise.resolve(null)),
    [scene?.id, guideVersion],
  );
  const serverGuideState = useApi(
    () => (user && scene ? publicApi.guideConfig(scene.id) : Promise.resolve(null)),
    [scene?.id, user?.id, guideVersion],
  );

  useEffect(() => {
    if (!scene || !guideOptionsState.data) {
      setGuide(null);
      return;
    }
    const options = guideOptionsState.data;
    if (!user) {
      const local = readLocalGuide(scene.id);
      setGuide(local ? buildGuideConfig(options, local, 'local') : options.default);
      return;
    }
    const serverGuide = serverGuideState.data;
    if (!serverGuide || serverGuide.area_id !== scene.id) return;
    let cancelled = false;
    const local = readLocalGuide(scene.id);
    if (serverGuide.source === 'default' && local && !sameGuide(local, serverGuide)) {
      // 登录后账号还没有该景区配置：把登录前的本机临时选择保存到账号。
      setGuideBusy(true);
      publicApi
        .saveGuideConfig(scene.id, local)
        .then((saved) => {
          if (cancelled) return;
          clearLocalGuide(scene.id);
          setGuide(saved);
        })
        .catch(() => {
          if (!cancelled) setGuide(serverGuide);
        })
        .finally(() => {
          if (!cancelled) setGuideBusy(false);
        });
    } else {
      setGuide(serverGuide);
    }
    return () => {
      cancelled = true;
    };
  }, [scene?.id, user?.id, guideOptionsState.data, serverGuideState.data]);

  const resolvedGuide = useMemo<GuideConfig | null>(() => {
    if (guide && guide.area_id === scene?.id) return guide;
    return guideOptionsState.data?.default ?? scene?.guide ?? null;
  }, [guide, scene?.id, scene?.guide, guideOptionsState.data]);

  const reloadGuide = useCallback(() => setGuideVersion((value) => value + 1), []);
  const applyGuide = useCallback(async (combo: GuideComboInput): Promise<boolean> => {
    if (!scene) return false;
    if (!user) {
      const options = guideOptionsState.data;
      if (!options) {
        toast('导游选项还在加载，请稍后再试', 'info');
        return false;
      }
      writeLocalGuide(scene.id, combo);
      setGuide(buildGuideConfig(options, combo, 'local'));
      toast('已保存到本机；登录后会沿用或同步到账号');
      return true;
    }
    if (!isOnline()) {
      toast('保存到账号需要联网；当前为离线模式，可继续查看已缓存的搭配与资料', 'info');
      return false;
    }
    setGuideBusy(true);
    try {
      const saved = await publicApi.saveGuideConfig(scene.id, combo);
      clearLocalGuide(scene.id);
      setGuide(saved);
      toast('我的导游已保存到账号');
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败，请稍后重试', 'error');
      return false;
    } finally {
      setGuideBusy(false);
    }
  }, [scene, user, guideOptionsState.data, toast]);
  useEffect(() => { window.scrollTo(0, 0); }, [page, scene?.id]);

  // 仅 Android 原生壳：输入法弹出时隐藏底部导航，避免键盘、底栏和输入框互相挤压。
  useEffect(() => {
    if (!isCapacitorNative()) return;
    let baseline = window.innerHeight;
    let composerFocused = false;
    let orientationTimer = 0;
    const isComposer = (target: EventTarget | null) => (
      target instanceof Element && target.matches('.composer textarea')
    );
    const update = () => {
      const visible = window.visualViewport?.height ?? window.innerHeight;
      baseline = Math.max(baseline, visible);
      setKeyboardOpen(composerFocused && baseline - visible > 120);
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!isComposer(event.target)) return;
      composerFocused = true;
      baseline = Math.max(baseline, window.innerHeight);
      update();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!isComposer(event.target)) return;
      composerFocused = false;
      update();
    };
    const onResize = () => update();
    const onOrientationChange = () => {
      window.clearTimeout(orientationTimer);
      // 等旋转后的视口尺寸稳定，避免把横竖屏高度差误判成输入法。
      orientationTimer = window.setTimeout(() => {
        baseline = window.visualViewport?.height ?? window.innerHeight;
        update();
      }, 250);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onOrientationChange);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onOrientationChange);
      window.visualViewport?.removeEventListener('resize', onResize);
      window.clearTimeout(orientationTimer);
    };
  }, []);

  const portalGuide = useMemo(() => scene && !isCapacitorNative() ? readGuide(scene.id) : undefined, [scene]);
  const sessionId = useSessionId(scene?.id ?? null);
  // 已缓存的景区背景图用 Cache Storage 的 blob 地址渲染，断网也能显示。
  const backgroundSrc = useCachedMediaUrl(scene?.background_url);
  const themedScene = scene ? { ...scene, background_url: backgroundSrc } : null;

  const retryConnection = useCallback(async () => {
    setRetrying(true);
    try {
      await checkServer(apiBase());
      markNetworkSuccess();
      reload();
      setGuideVersion((value) => value + 1);
      toast('已恢复连接，正在刷新资料');
    } catch (err) {
      markNetworkFailure();
      toast(err instanceof Error ? err.message : '仍然无法连接服务器', 'error');
    } finally {
      setRetrying(false);
    }
  }, [reload, toast]);

  const switchScene = useCallback(
    (toAreaId: string) => {
      if (!scene || toAreaId === scene.id) return;
      setSceneId(toAreaId);
      sessionStorage.setItem(SCENE_KEY, toAreaId);
      writeSelectedScene(toAreaId);
      publicApi
        .switchScene({ to_area_id: toAreaId, from_area_id: scene.id, session_id: sessionId })
        .then(() => toast(`已切换到「${scenes?.find((s) => s.id === toAreaId)?.name ?? toAreaId}」`))
        .catch(() => toast('场景已切换（上下文分段保留）', 'info'));
      if (page === 'poi') navigate('/visitor/locate');
      if (page === 'chat') navigate('/visitor/chat', { replace: true });
    },
    [scene, sessionId, scenes, toast, navigate, page],
  );

  return (
    <VisitorContext.Provider value={{
      scenes: scenes ?? [], scene, portalGuide, sessionId, setSceneId: switchScene, reloadScenes: reload,
      scenesLoading: loading, guide: resolvedGuide, guideOptions: guideOptionsState.data ?? null,
      guideBusy, applyGuide, reloadGuide,
    }}>
      <div
        className="visitor-shell"
        style={sceneThemeStyle(themedScene)}
        data-scene={scene?.id}
        data-page={page}
        data-onboarding={page === 'setup' ? 'true' : undefined}
        data-online={net.online ? 'true' : 'false'}
        data-native={isCapacitorNative() ? 'true' : undefined}
        data-keyboard-open={keyboardOpen ? 'true' : undefined}
      >
        <header className="visitor-header">
          <NavLink to="/visitor/welcome" className="brand" aria-label="灵山智游首页">
            <Brand />
          </NavLink>
          <nav className="visitor-nav" aria-label="导览导航">
            <NavLink to="/visitor/welcome"><Icon name="home"/>首页</NavLink>
            <NavLink to="/visitor/chat"><Icon name="chat"/>智能对话</NavLink>
            <NavLink to="/visitor/route"><Icon name="route"/>路线规划</NavLink>
            <NavLink to="/visitor/locate" className={({ isActive }) => isActive || page === 'poi' ? 'active' : ''}><Icon name="explore"/>探索景点</NavLink>
            <NavLink to="/visitor/me"><Icon name="user"/>我的</NavLink>
          </nav>
          <div className="header-actions">
            {!isCapacitorNative() && <NavLink to="/" className="portal-return"><Icon name="grid" size={16}/>景区列表</NavLink>}
            {user ? (
              <span className="user-chip">
                <b>{user.username}</b>
                <button type="button" className="btn btn-sm btn-ghost"
                  onClick={() => { void logout().then(() => toast('已退出登录')); }}>退出</button>
              </span>
            ) : (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setAuthOpen(true)}>
                登录 / 注册
              </button>
            )}
            {scene && <label className="scene-picker">
              <Icon name="pin" size={17}/>{scene.name}<Icon name="down" size={15}/>
              <select value={scene.id} onChange={event => switchScene(event.target.value)} aria-label="切换景区场景">
                {scenes?.map(item => <option key={item.id} value={item.id} disabled={!item.enabled}>{item.name}</option>)}
              </select>
            </label>}
            <NavLink to="/admin/login" className="admin-link" aria-label="管理后台" title="管理后台"><Icon name="user" size={18}/><span>管理后台</span></NavLink>
            <NavLink to="/settings/server" className="admin-link" aria-label="服务器设置" title="服务器设置"><Icon name="panel" size={18}/><span>服务器</span></NavLink>
          </div>
        </header>

        {!net.online ? (
          <div className="offline-banner" role="status" data-testid="offline-banner">
            <span>
              <b>离线模式</b>：可查看已缓存的景区、素材与资料；AI 对话、语音和账号功能需要联网。
            </span>
            <button type="button" className="btn btn-sm btn-ghost" disabled={retrying}
              onClick={() => { void retryConnection(); }}>
              {retrying ? '连接中…' : '重试连接'}
            </button>
          </div>
        ) : null}

        <main className="visitor-main">
          {error ? (
            <div className="error-box">
              <span>场景加载失败：{error}</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={reload}>
                重试
              </button>
            </div>
          ) : loading || !scene ? (
            <div className="card" style={{ padding: 40 }}>
              <div className="skeleton" style={{ height: 22, width: '40%', marginBottom: 14 }} />
              <div className="skeleton" style={{ height: 14, width: '70%', marginBottom: 8 }} />
              <div className="skeleton" style={{ height: 14, width: '55%' }} />
            </div>
          ) : (
            <Outlet key={scene.id} />
          )}
        </main>

      </div>
      <VisitorAuthDialog open={authOpen} onClose={() => setAuthOpen(false)} />
    </VisitorContext.Provider>
  );
}
