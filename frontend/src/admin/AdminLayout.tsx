import { MountainMark, Icon, type IconName } from '../components/Art';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { canAccess, ROLE_LABELS, useAuth, type Section } from '../auth/AuthContext';
import { useTheme } from '../lib/theme';
import { apiBase, checkServer } from '../api/http';
import { markNetworkFailure, markNetworkSuccess, useNetworkState } from '../lib/netState';

const NAV: { section: Section; path: string; label: string; icon: IconName }[] = [
  { section: 'dashboard', path: '/admin/dashboard', label: '运营总览', icon: 'grid' },
  { section: 'knowledge', path: '/admin/knowledge', label: '知识库', icon: 'book' },
  { section: 'imports', path: '/admin/imports', label: '资料导入', icon: 'down' },
  { section: 'scenic', path: '/admin/scenic', label: '景区与素材', icon: 'mountain' },
  { section: 'avatar', path: '/admin/avatar', label: '数字人', icon: 'user' },
  { section: 'voices', path: '/admin/voices', label: '声音库', icon: 'sound' },
  { section: 'skills', path: '/admin/skills', label: '技能与人设', icon: 'chat' },
  { section: 'models', path: '/admin/models', label: '模型设置', icon: 'panel' },
  { section: 'reports', path: '/admin/reports', label: '数据报告', icon: 'chart' },
  { section: 'screen', path: '/admin/screen', label: '数据大屏', icon: 'mountain' },
  { section: 'system', path: '/admin/system', label: '系统管理', icon: 'menu' },
];

const TITLES: Record<string, string> = {
  '/admin/dashboard': '运营总览',
  '/admin/knowledge': '知识库管理',
  '/admin/imports': '资料导入与审核',
  '/admin/scenic': '景区与素材',
  '/admin/avatar': '数字人配置',
  '/admin/voices': '声音库',
  '/admin/skills': '技能与人设',
  '/admin/models': '大模型设置',
  '/admin/reports': '数据报告',
  '/admin/screen': '数据大屏',
  '/admin/system': '系统管理',
};

export function AdminLayout() {
  useTheme('admin');
  const { user, role, logout } = useAuth();
  const location = useLocation();
  const [compact, setCompact] = useState(false);
  const [menu, setMenu] = useState(false);
  const [netRetrying, setNetRetrying] = useState(false);
  const [netMessage, setNetMessage] = useState('');
  const net = useNetworkState();
  useEffect(() => setMenu(false), [location.pathname]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menu]);
  const navigate = useNavigate();

  const section = (NAV.find((item) => location.pathname.startsWith(item.path))?.section ?? 'dashboard') as Section;
  const allowed = canAccess(role, section);
  const allowedNav = NAV.filter((item) => canAccess(role, item.section));

  const signOut = () => {
    logout();
    navigate('/admin/login', { replace: true });
  };

  const retryNetwork = async () => {
    setNetRetrying(true);
    setNetMessage('');
    try {
      await checkServer(apiBase());
      markNetworkSuccess();
      // 网络恢复后重新加载当前页：AuthContext 会重新校验会话，各页面重新拉取数据。
      window.location.reload();
    } catch (err) {
      markNetworkFailure();
      setNetMessage(err instanceof Error ? err.message : '仍然无法连接服务器');
    } finally {
      setNetRetrying(false);
    }
  };

  return (
    <div className="admin-shell" data-compact={compact} data-menu={menu}>
      {menu && <button className="menu-shade" aria-label="关闭菜单" onClick={() => setMenu(false)}/>}
      <aside className="admin-sidebar" id="admin-sidebar">
        <div className="admin-brand">
          <MountainMark/>
          <div>
            <strong>灵山智游</strong>
            <small>运营管理后台</small>
          </div>
        </div>
        <nav className="admin-nav">
          {allowedNav.map((item) => (
            <NavLink key={item.path} title={item.label} aria-label={item.label} to={item.path} className={({ isActive }) => (isActive ? 'active' : '')}>
              <Icon name={item.icon} size={18}/><span>{item.label}</span>
            </NavLink>
          ))}
          <a href="/visitor/welcome" title="游客端预览" aria-label="游客端预览">
            <Icon name="go" size={18}/><span>游客端预览</span>
          </a>
          <NavLink to="/settings/server" title="服务器设置" aria-label="服务器设置" className={({ isActive }) => (isActive ? 'active' : '')}>
            <Icon name="panel" size={18}/><span>服务器设置</span>
          </NavLink>
        </nav>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <button className="admin-btn rail-toggle" aria-controls="admin-sidebar" aria-expanded={!compact}
            aria-label={compact ? '展开导航' : '收起导航'} onClick={() => setCompact(!compact)}><Icon name="panel"/></button>
          <button className="admin-btn mobile-toggle" aria-controls="admin-sidebar" aria-expanded={menu}
            aria-label="打开导航" onClick={() => setMenu(true)}><Icon name="menu"/></button>
          <h1>{TITLES[location.pathname] ?? '运营后台'}</h1>
          <span className="grow" />
          <span className="user-chip">
            <b>{user}</b>
            <span className="chip dark">{role ? ROLE_LABELS[role] ?? role : '—'}</span>
          </span>
          <button type="button" className="admin-btn admin-btn-sm" onClick={signOut}>
            退出
          </button>
        </header>
        {!net.online ? (
          <div className="admin-net-banner" role="status" data-testid="admin-offline-banner">
            <span>
              无法连接服务器（网络不可用或服务器已停机）。{netMessage || '已保留当前登录状态，恢复后点击重试即可继续。'}
            </span>
            <button type="button" className="admin-btn admin-btn-sm" disabled={netRetrying}
              onClick={() => { void retryNetwork(); }}>
              {netRetrying ? '检测中…' : '重试连接'}
            </button>
          </div>
        ) : null}
        <div className="admin-content">
          {allowed ? (
            <Outlet />
          ) : (
            <div className="admin-card">
              <h2>没有访问权限</h2>
              <p className="sub">当前角色（{role ? ROLE_LABELS[role] ?? role : '未知'}）无法访问该模块，请使用其他账号或联系超级管理员。</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
