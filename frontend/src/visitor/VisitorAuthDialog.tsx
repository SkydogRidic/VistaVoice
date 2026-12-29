import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { useVisitorAuth } from '../auth/VisitorAuthContext';

interface Props {
  open: boolean;
  onClose: () => void;
  initialMode?: 'login' | 'register';
}

export function VisitorAuthDialog({ open, onClose, initialMode = 'login' }: Props) {
  const { login, register } = useVisitorAuth();
  const { toast } = useToast();
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [account, setAccount] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError('');
    }
  }, [open, initialMode]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (mode === 'login') {
      if (!account.trim() || !password) {
        setError('请输入用户名/邮箱和密码');
        return;
      }
    } else {
      if (!username.trim() && !email.trim()) {
        setError('用户名和邮箱至少填写一项');
        return;
      }
      if (password.length < 8) {
        setError('密码至少 8 位');
        return;
      }
      if (password !== confirm) {
        setError('两次输入的密码不一致');
        return;
      }
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(account.trim(), password);
        toast('登录成功');
      } else {
        await register(username, email, password);
        toast('注册成功，已自动登录');
      }
      setPassword('');
      setConfirm('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={mode === 'login' ? '登录游客账号' : '注册游客账号'}
      sub={mode === 'login'
        ? '登录后可跨设备保存角色配置、聊天记录与行程，并解除每日文字试聊额度。'
        : '首版不验证邮箱、不发验证码；用户名/邮箱可作为登录账号。'}
      onClose={onClose}
    >
      <form className="visitor-auth-form" onSubmit={(event) => void submit(event)}>
        {mode === 'login' ? (
          <div className="field">
            <label htmlFor="guest-account" className="admin-label">用户名或邮箱</label>
            <input id="guest-account" className="admin-input" value={account}
              autoComplete="username" onChange={(event) => setAccount(event.target.value)} />
          </div>
        ) : (
          <>
            <div className="field">
              <label htmlFor="guest-username" className="admin-label">用户名</label>
              <input id="guest-username" className="admin-input" value={username}
                autoComplete="username" onChange={(event) => setUsername(event.target.value)}
                placeholder="2–40 个字符" />
            </div>
            <div className="field">
              <label htmlFor="guest-email" className="admin-label">邮箱（可选）</label>
              <input id="guest-email" className="admin-input" type="email" value={email}
                autoComplete="email" onChange={(event) => setEmail(event.target.value)}
                placeholder="用于登录，不发送验证邮件" />
            </div>
          </>
        )}
        <div className="field">
          <label htmlFor="guest-password" className="admin-label">密码</label>
          <input id="guest-password" className="admin-input" type="password" value={password}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            onChange={(event) => setPassword(event.target.value)} placeholder="至少 8 位" />
        </div>
        {mode === 'register' ? (
          <div className="field">
            <label htmlFor="guest-confirm" className="admin-label">确认密码</label>
            <input id="guest-confirm" className="admin-input" type="password" value={confirm}
              autoComplete="new-password" onChange={(event) => setConfirm(event.target.value)} />
          </div>
        ) : null}
        {error ? <p role="alert" className="login-err">{error}</p> : null}
        <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>
          {busy ? '请稍候…' : mode === 'login' ? '登录' : '注册并登录'}
        </button>
        <div className="auth-switch">
          <button type="button" className="btn btn-ghost"
            onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
            {mode === 'login' ? '没有账号？立即注册' : '已有账号？去登录'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
