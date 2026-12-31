import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Art';
import { useToast } from '../components/Toast';
import { useVisitorAuth } from '../auth/VisitorAuthContext';
import { formatDate } from '../lib/format';
import { clearOfflineCache, useOfflineCacheInfo } from '../lib/offline';
import { useVisitor } from './VisitorContext';
import { VisitorAuthDialog } from './VisitorAuthDialog';
import { isOnline } from '../lib/netState';
import {
  PROFILE_AVATARS, createProfileAvatarDataUrl, profileAvatarSrc, readProfileAvatar, saveProfileAvatar,
  type ProfileAvatarSelection,
} from './profileAvatar';

export function Me() {
  const { user, logout } = useVisitorAuth();
  const { scene, scenes, setSceneId, guide } = useVisitor();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [avatarChoice, setAvatarChoice] = useState<ProfileAvatarSelection>(() => readProfileAvatar(user?.id));
  const [uploading, setUploading] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { usage, refresh: refreshCacheInfo } = useOfflineCacheInfo();

  useEffect(() => {
    setAvatarChoice(readProfileAvatar(user?.id));
  }, [user?.id]);

  const avatarSrc = profileAvatarSrc(avatarChoice);
  const isCustomAvatar = avatarChoice.kind === 'custom';
  const openAuth = (mode: 'login' | 'register') => {
    setAuthMode(mode);
    setAuthOpen(true);
  };
  const persistAvatar = (next: ProfileAvatarSelection, message: string) => {
    if (!user) return;
    if (!saveProfileAvatar(user.id, next)) {
      toast('头像保存失败，请清理本机存储后重试', 'error');
      return;
    }
    setAvatarChoice(next);
    toast(message);
  };
  const chooseAvatar = (id: string) => persistAvatar({ kind: 'preset', id }, '头像已更新');
  const handleAvatarFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !user) return;
    setUploading(true);
    try {
      const dataUrl = await createProfileAvatarDataUrl(file);
      persistAvatar({ kind: 'custom', dataUrl }, '头像照片已更新');
    } catch (error) {
      toast(error instanceof Error ? error.message : '图片无法处理，请换一张照片', 'error');
    } finally {
      setUploading(false);
    }
  };

  const enabledScenes = scenes.filter((item) => item.enabled);
  const cacheUpdated = usage?.newestAt
    ? new Date(usage.newestAt).toLocaleString('zh-CN', { hour12: false })
    : '尚无缓存';
  const clearCache = async () => {
    if (!window.confirm('清除已缓存的景区、资料与背景图？登录态和本机头像不受影响。')) return;
    setClearingCache(true);
    try {
      await clearOfflineCache();
      if (isOnline()) {
        // 清掉缓存后重新加载一次，避免当前页继续显示旧缓存里的景区背景/资料。
        window.location.reload();
        return;
      }
      refreshCacheInfo();
      toast('离线缓存已清除；恢复联网后会重新加载景区资料');
    } finally {
      setClearingCache(false);
    }
  };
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
            <img className="me-avatar" src={avatarSrc} alt={`${user.username} 的头像`} />
            <div className="me-profile-copy">
              <span className="me-kicker">已登录</span>
              <h1>{user.username}</h1>
              <p>{user.email || '未填写邮箱'}</p>
            </div>
          </section>

          <section className="me-card">
            <div className="me-card-head">
              <h2>换头像</h2>
              <span className="me-note">点击选择或上传</span>
            </div>
            <div className="me-avatar-grid" role="group" aria-label="选择头像">
              {PROFILE_AVATARS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`me-avatar-option ${avatarChoice.kind === 'preset' && avatarChoice.id === item.id ? 'active' : ''}`}
                  aria-label={`选择${item.label}头像`}
                  aria-pressed={avatarChoice.kind === 'preset' && avatarChoice.id === item.id}
                  onClick={() => chooseAvatar(item.id)}
                >
                  <img src={item.src} alt="" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
            <div className="me-avatar-upload">
              <div className="me-avatar-upload-preview" aria-hidden="true">
                {isCustomAvatar ? <img src={avatarSrc} alt=""/> : <Icon name="camera" size={24}/>}
              </div>
              <div className="me-avatar-upload-copy">
                <strong>{isCustomAvatar ? '正在使用我的照片' : '使用我的照片'}</strong>
                <span>JPG、PNG 或 WebP，自动居中裁剪，保存在本机此账号下。</span>
              </div>
              <div className="me-avatar-upload-actions">
                <button type="button" className="btn btn-ghost btn-sm" disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}>
                  {uploading ? '处理中…' : isCustomAvatar ? '更换照片' : '上传照片'}
                </button>
                {isCustomAvatar ? (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={uploading}
                    onClick={() => chooseAvatar(PROFILE_AVATARS[0].id)}>
                    恢复景区头像
                  </button>
                ) : null}
              </div>
              <input ref={fileInputRef} className="me-avatar-file" type="file" accept="image/*"
                aria-label="选择头像照片" onChange={(event) => void handleAvatarFile(event)} />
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
            <p>登录后可以保存角色配置、聊天记录与行程，查看账号信息并上传自己的头像照片。</p>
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

      <section className="me-card" data-testid="offline-cache-card">
        <div className="me-card-head">
          <h2>离线缓存</h2>
          <span className="me-note">
            {usage ? `${usage.entries} 项资料 · ${usage.mediaEntries} 张图片` : '统计中…'}
          </span>
        </div>
        <p className="me-note">
          在线时自动缓存最近加载的景区、导游素材、景点资料、账号搭配与景区背景；最近更新：{cacheUpdated}。
        </p>
        <p className="me-note">
          断网或服务器停机时可以查看这些内容；AI 对话、语音、登录与保存账号配置需要联网。
        </p>
        <button type="button" className="btn btn-ghost btn-sm" disabled={clearingCache}
          onClick={() => { void clearCache(); }}>
          {clearingCache ? '清除中…' : '清除离线缓存'}
        </button>
      </section>

      {scene && guide ? (
        <section className="me-card me-guide-card">
          <div className="me-card-head">
            <h2>我的导游</h2>
            <span className="me-note">{scene.name}</span>
          </div>
          <p className="me-guide-summary">
            {guide.avatar?.name || '未选择形象'}
            {guide.persona ? ` · ${guide.persona.name}` : ''}
            {guide.voice ? ` · ${guide.voice.name}` : ' · 暂无可用声线'}
          </p>
          <button type="button" className="btn btn-primary btn-sm" data-testid="guide-config-entry"
            onClick={() => navigate('/visitor/guide')}>
            配置导游形象 / 声线 / 性格
          </button>
        </section>
      ) : null}

      <VisitorAuthDialog open={authOpen} onClose={() => setAuthOpen(false)} initialMode={authMode} />
    </div>
  );
}
