import { MountainMark } from '../components/Art';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from '../lib/theme';

export function Login() {
  useTheme('admin');
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const from = (location.state as { from?: string } | null)?.from ?? '/admin/dashboard';

  if (user) return <Navigate to={from} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError('请输入用户名和密码');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-shell">
      <form className="login-card" onSubmit={(event) => void submit(event)}>
        <div className="admin-brand" style={{ borderBottom: 'none', paddingBottom: 6 }}>
          <MountainMark/>
          <div>
            <strong>灵山智游 · 运营后台</strong>
            <small>LINGSHAN GUIDE</small>
          </div>
        </div>
        <p className="sub">登录后可管理知识库、数字人形象与数据报告。</p>
        <div className="field">
          <label htmlFor="username" className="admin-label">用户名</label>
          <input id="username" className="admin-input" value={username} autoComplete="username" onChange={(event) => setUsername(event.target.value)} placeholder="admin" />
        </div>
        <div className="field">
          <label htmlFor="password" className="admin-label">密码</label>
          <input id="password"
            className="admin-input"
            type="password"
            value={password}
            autoComplete="current-password"
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••"
          />
        </div>
        <div className="login-err">{error}</div>
        <button type="submit" className="admin-btn primary" style={{ width: '100%', minHeight: 42 }} disabled={busy}>
          {busy ? '登录中…' : '进入后台'}
        </button>
        <div className="login-hint">
          <Link to="/">← 返回入口</Link>
          <Link to="/settings/server">服务器设置</Link>
          <Link to="/visitor/welcome">前往游客端 →</Link>
        </div>
      </form>
    </div>
  );
}
