import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { apiBase, checkServer, normalizeApiBase, setApiBase } from '../api/http';

function ServerForm({ onSaved }: { onSaved?: () => void }) {
  const [value, setValue] = useState(apiBase());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);

  const runCheck = async (): Promise<string | null> => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const candidate = normalizeApiBase(value);
      if (!candidate) throw new Error('请填写服务器地址');
      const result = await checkServer(candidate);
      setValue(candidate);
      setChecked(true);
      setMessage(`${result.message}${result.version ? ` · API ${result.version}` : ''}${result.database ? ` · ${result.database}` : ''}`);
      return candidate;
    } catch (err) {
      setChecked(false);
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const candidate = await runCheck();
    if (!candidate) return;
    setApiBase(candidate);
    if (onSaved) onSaved();
    else window.location.reload();
  };

  return (
    <form className="login-card" style={{ width: 'min(520px, 92vw)' }} onSubmit={(event) => void submit(event)}>
      <div className="admin-brand" style={{ borderBottom: 'none', paddingBottom: 6 }}>
        <div>
          <strong>连接 VistaVoice 服务器</strong>
          <small>APP 内配置 · 不内嵌服务端与数据库</small>
        </div>
      </div>
      <p className="sub">
        填写局域网或公网服务器地址。手机与电脑需能访问该地址；服务器需监听 0.0.0.0，并在防火墙放行端口。
      </p>
      <div className="field">
        <label htmlFor="server-url" className="admin-label">服务器地址</label>
        <input
          id="server-url"
          className="admin-input"
          value={value}
          onChange={(event) => { setValue(event.target.value); setChecked(false); }}
          placeholder="例如 http://192.168.1.20:8765"
          autoComplete="url"
          inputMode="url"
        />
      </div>
      {message ? <p role="status" style={{ color: '#15803d', fontSize: 13, margin: '6px 0' }}>{message}</p> : null}
      {error ? <p role="alert" className="login-err">{error}</p> : null}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
        <button type="button" className="admin-btn" disabled={busy} onClick={() => { void runCheck(); }}>
          {busy ? '检查中…' : '检测连通性'}
        </button>
        <button type="submit" className="admin-btn primary" disabled={busy || !value.trim()}>
          {onSaved ? '保存并进入' : '检查并保存'}
        </button>
      </div>
      {checked ? <p className="login-hint" style={{ marginTop: 12 }}>地址已通过健康检查，可继续保存或测试其他地址。</p> : null}
    </form>
  );
}

export function ServerGate({ children }: { children: ReactNode }) {
  const [configured, setConfigured] = useState(() => Boolean(apiBase()));
  if (configured) return <>{children}</>;
  return (
    <div className="login-shell">
      <ServerForm onSaved={() => setConfigured(true)} />
    </div>
  );
}

export function ServerSettingsPage() {
  return (
    <div className="login-shell">
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
        <ServerForm />
        <div className="login-hint" style={{ width: 'min(520px, 92vw)' }}>
          <Link to="/">← 返回入口</Link>
          <Link to="/visitor/welcome">前往游客端 →</Link>
        </div>
      </div>
    </div>
  );
}
