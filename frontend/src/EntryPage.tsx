import { Icon, MountainMark } from './components/Art';
import { Link } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { useTheme } from './lib/theme';
import { DEFAULT_AVATAR_PRESET } from './avatar/presets';

/** 根入口：不再自动跳游客端，让每次打开先明确选择管理员端或游客端。 */
export function EntryPage() {
  useTheme('visitor');
  const { user } = useAuth();
  return (
    <main className="entry-page">
      <div className="entry-intro">
        <MountainMark/>
        <h1>灵山智游<span className="seal">无锡</span></h1>
        <p>跟着{DEFAULT_AVATAR_PRESET.defaultName}，听见山水间的故事</p>
        <div className="entry-choices">
          <Link to="/visitor/welcome" className="entry-choice visitor btn btn-primary">
            <Icon name="explore"/>进入游客端<Icon name="arrow" size={17}/>
          </Link>
          <Link to={user ? '/admin/dashboard' : '/admin/login'} className="entry-choice admin btn btn-ghost">
            <Icon name="user"/><span className="sr-only">管理员端</span>{user ? '进入管理后台' : '管理员登录'}
          </Link>
        </div>
        <div className="login-hint" style={{ marginTop: 18 }}>
          <Link to="/settings/server">服务器地址设置</Link>
        </div>
      </div>
    </main>
  );
}
