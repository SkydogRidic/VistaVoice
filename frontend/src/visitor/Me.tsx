import { useEffect, useState } from 'react';
import { Icon } from '../components/Art';
import { useToast } from '../components/Toast';
import { useVisitorAuth } from '../auth/VisitorAuthContext';
import { formatDate } from '../lib/format';
import { useVisitor } from './VisitorContext';
import { VisitorAuthDialog } from './VisitorAuthDialog';

const PROFILE_AVATARS = [
  { id: 'ling', src: '/art/ling.webp', label: '灵山' },
  { id: 'bay', src: '/art/bay.webp', label: '太湖' },
  { id: 'nian', src: '/art/nian.webp', label: '拈花湾' },
  { id: 'album', src: '/art/album.webp', label: '禅意' },
] as const;

function avatarKey(userId?: number): string {
  return userId ? `vv.visitor.avatar.${userId}` : '';
}

function readAvatarId(userId?: number): string {
  try {
    const key = avatarKey(userId);
    const saved = key ? localStorage.getItem(key) : null;
    return PROFILE_AVATARS.some((item) => item.id === saved) ? String(saved) : PROFILE_AVATARS[0].id;
  } catch {
    return PROFILE_AVATARS[0].id;
  }
}

export function Me() {
  const { user, logout } = useVisitorAuth();
  const { scene, scenes, setSceneId } = useVisitor();
  const { toast } = useToast();
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [avatarId, setAvatarId] = useState(() => readAvatarId(user?.id));

  useEffect(() => {
    setAvatarId(readAvatarId(user?.id));
  }, [user?.id]);

  const avatar = PROFILE_AVATARS.find((item) => item.id === avatarId) ?? PROFILE_AVATARS[0];
  const openAuth = (mode: 'login' | 'register') => {
    setAuthMode(mode);
    setAuthOpen(true);
  };
  const chooseAvatar = (id: string) => {
    setAvatarId(id);
    if (user) {
      try {
        localStorage.setItem(avatarKey(user.id), id);
      } catch {
        /* localStorage 不可用时仍保留本次会话内的头像选择 */
      }
    }
    toast('头像已更新');
  };

  const enabledScenes = scenes.filter((item) => item.enabled);
  const sceneCard = enabledScenes.length > 0 ? (
    <section className="me-card">
      <h2>当前景区</h2>
      <label className="me-scene-picker">
        <Icon name="pin" size={17}/>
        <select value={scene?.id ?? ''} onChange={(event) => setSceneId(event.target.value)}
          aria-label="切换景区">
          {enabledScenes.map((item) => (
            <option key={item.id} value={item.id}>{item.name}</option>
          ))}
        </select>
        <Icon name="down" size={15}/>
      </label>
      <p className="me-note">切换后首页、对话与路线会使用该景区的资料。</p>
    </section>
  ) : null;

  return (
    <div className="me-page">
      {user ? (
        <>
          <section className="me-card me-profile-card">
            <img className="me-avatar" src={avatar.src} alt={`${user.username} 的头像`} />
            <div className="me-profile-copy">
              <span className="me-kicker">已登录</span>
              <h1>{user.username}</h1>
              <p>{user.email || '未填写邮箱'}</p>
            </div>
          </section>

          <section className="me-card">
            <div className="me-card-head">
              <h2>换头像</h2>
              <span className="me-note">点击选择</span>
            </div>
            <div className="me-avatar-grid" role="group" aria-label="选择头像">
              {PROFILE_AVATARS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`me-avatar-option ${avatarId === item.id ? 'active' : ''}`}
                  aria-label={`选择${item.label}头像`}
                  aria-pressed={avatarId === item.id}
                  onClick={() => chooseAvatar(item.id)}
                >
                  <img src={item.src} alt="" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="me-card">
            <h2>账号信息</h2>
            <dl className="me-info">
              <div><dt>用户名</dt><dd>{user.username}</dd></div>
              <div><dt>邮箱</dt><dd>{user.email || '未填写'}</dd></div>
              <div><dt>账号状态</dt><dd>{user.status === 'active' ? '正常' : '已禁用'}</dd></div>
              <div><dt>注册时间</dt><dd>{formatDate(user.created_at)}</dd></div>
              <div><dt>最近登录</dt><dd>{formatDate(user.last_login_at)}</dd></div>
            </dl>
            <button type="button" className="btn btn-ghost btn-sm me-logout"
              onClick={() => { void logout().then(() => toast('已退出登录')); }}>
              退出登录
            </button>
          </section>
        </>
      ) : (
        <section className="me-card me-profile-card me-guest-card">
          <div className="me-avatar me-avatar-placeholder" aria-hidden="true">
            <Icon name="user" size={34}/>
          </div>
          <div className="me-profile-copy">
            <span className="me-kicker">游客</span>
            <h1>我的</h1>
            <p>登录后可以保存角色配置、聊天记录与行程，查看账号信息并更换头像。</p>
          </div>
        </section>
      )}

      {!user ? (
        <div className="me-auth-actions">
          <button type="button" className="btn btn-primary" onClick={() => openAuth('login')}>登录</button>
          <button type="button" className="btn btn-ghost" onClick={() => openAuth('register')}>注册</button>
        </div>
      ) : null}

      {sceneCard}

      <VisitorAuthDialog open={authOpen} onClose={() => setAuthOpen(false)} initialMode={authMode} />
    </div>
  );
}
