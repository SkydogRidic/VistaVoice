import { Gallery } from './Gallery';
import { Icon } from '../components/Art';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { publicApi } from '../api/endpoints';
import type { LocateRecord, LocateResult, RoutePlan } from '../api/types';
import { useApi } from '../lib/hooks';
import { formatPercent } from '../lib/format';
import { useVisitor } from './VisitorContext';
import { useToast } from '../components/Toast';
import { useVisitorAuth } from '../auth/VisitorAuthContext';


type Mode = 'auto' | 'qr' | 'manual' | 'route';

const MODES: { key: Mode; label: string; hint: string }[] = [
  { key: 'auto', label: '自动定位', hint: '定位不可用时按景区游览顺序回退到第一站（不申请定位权限）' },
  { key: 'qr', label: '扫码定位', hint: '输入解说牌上的二维码内容' },
  { key: 'manual', label: '手动选择', hint: '从解说点列表中选择' },
  { key: 'route', label: '按路线定位', hint: '选择最近的路线，按路线当前站定位' },
];

const MODE_LABELS: Record<string, string> = {
  auto: '自动', qr: '扫码', manual: '手动', route: '按路线', blind: '景区顺序',
};

export function Locate() {
  const { scene, sessionId } = useVisitor();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useVisitorAuth();
  const { data: attractions } = useApi(() => (scene ? publicApi.attractions(scene.id) : Promise.resolve([])), [scene?.id]);

  const [mode, setMode] = useState<Mode>('auto');
  const [code, setCode] = useState('');
  const [attractionId, setAttractionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LocateResult | null>(null);
  const [recentRoutes, setRecentRoutes] = useState<RoutePlan[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState('');
  const [history, setHistory] = useState<LocateRecord[]>([]);

  const modeMeta = useMemo(() => MODES.find((item) => item.key === mode) ?? MODES[0], [mode]);

  useEffect(() => {
    if (!scene) return;
    let alive = true;
    void (async () => {
      try {
        const [routesRes, historyRes] = await Promise.all([
          publicApi.routesMine(scene.id),
          publicApi.locateHistory(scene.id),
        ]);
        if (!alive) return;
        setRecentRoutes(routesRes.items);
        setHistory(historyRes.items);
        setSelectedRouteId((current) => current || routesRes.items[0]?.id || '');
        setResult(null);
      } catch {
        /* 记录加载失败不阻塞手动定位 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [scene?.id]);

  const submit = async () => {
    if (!scene) return;
    if (mode === 'qr' && !code.trim()) {
      toast('先填写二维码内容', 'error');
      return;
    }
    if (mode === 'manual' && !attractionId) {
      toast('先选择一个解说点', 'error');
      return;
    }
    if (mode === 'route' && !selectedRouteId) {
      toast('还没有可选路线，请先到「路线」页生成一条', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await publicApi.locate({
        area_id: scene.id,
        mode,
        attraction_id: mode === 'manual' ? attractionId : null,
        code: mode === 'qr' ? code.trim() : null,
        route_id: mode === 'route' ? selectedRouteId : null,
      });
      setResult(res);
      if (res.attraction) toast(`定位成功：${res.attraction.name}`);
      else toast(res.message || '未能识别当前位置', 'error');
      try {
        const latest = await publicApi.locateHistory(scene.id);
        setHistory(latest.items);
      } catch {
        /* 历史刷新失败不影响本次结果 */
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '定位失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>探索景点</h1>
          <p>{scene ? `${scene.name} · 查找当前位置，或直接选择下方景点` : '选择场景后可定位'}</p>
        </div>
      </div>

      <div className="locate-grid">
        <div className="card form-card">
          <div className="field">
            <label>定位方式</label>
            <div className="tag-picker">
              {MODES.map((item) => (
                <label key={item.key} className={mode === item.key ? 'on' : ''}>
                  <input
                    type="radio"
                    name="locate-mode"
                    checked={mode === item.key}
                    onChange={() => {
                      setMode(item.key);
                      setResult(null);
                    }}
                  />
                  {item.label}
                </label>
              ))}
            </div>
            <span className="field-hint">{modeMeta.hint}</span>
          </div>

          {mode === 'qr' && (
            <div className="field">
              <label>二维码内容</label>
              <input className="input" value={code} placeholder="例如 POI-XIANGFA" maxLength={200} onChange={(e) => setCode(e.target.value)} />
            </div>
          )}

          {mode === 'manual' && (
            <div className="field">
              <label>选择解说点</label>
              <select aria-label="选择景点" className="select" value={attractionId} onChange={(e) => setAttractionId(e.target.value)}>
                <option value="">请选择…</option>
                {(attractions ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {mode === 'route' && (
            <div className="field">
              <label>选择最近路线</label>
              {recentRoutes.length > 0 ? (
                <select
                  aria-label="选择最近路线"
                  className="select"
                  value={selectedRouteId}
                  onChange={(e) => setSelectedRouteId(e.target.value)}
                >
                  {recentRoutes.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} · 第 {(item.current_index ?? 0) + 1}/{item.stops.length} 站
                    </option>
                  ))}
                </select>
              ) : (
                <span className="field-hint">还没有路线，请先到「路线」页生成一条，再回来按路线定位。</span>
              )}
            </div>
          )}

          <button type="button" className="btn btn-primary" disabled={busy || !scene} onClick={submit}>
            {busy ? '定位中…' : '开始定位'}
          </button>
        </div>

        <div>
          {result?.attraction ? (
            <div className="card" style={{ padding: 22, display: 'grid', gap: 12 }}>
              <span className="chip">{MODE_LABELS[result.mode] ?? result.mode} · 置信度 {formatPercent(result.confidence)}</span>
              <h2 style={{ fontSize: 24 }}>{result.attraction.name}</h2>
              <p style={{ color: 'var(--muted)', fontSize: 14 }}>{result.message}</p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => navigate(`/visitor/poi/${encodeURIComponent(result.attraction!.id)}`)}
                >
                  查看解说点
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => navigate(`/visitor/chat?q=${encodeURIComponent(`我现在在「${result.attraction!.name}」，请给我讲解一下。`)}`)}
                >
                  让讲解员讲
                </button>
              </div>
            </div>
          ) : result ? (
            <div className="card" style={{ padding: 22 }}>
              <h3 style={{ fontSize: 16 }}>暂时没定位到</h3>
              <p style={{ color: 'var(--muted)', marginTop: 6 }}>{result.message || '试试扫码或手动选择解说点。'}</p>
            </div>
          ) : (
            <div className="locate-intro card">
              <Icon name="pin" size={32}/><h2>我在哪里</h2>
              <p>选择定位方式，查看身边的故事</p>
            </div>
          )}
        </div>
      </div>

      {history.length > 0 && (
        <div className="card" style={{ marginTop: 20, padding: 20 }}>
          <div className="page-head" style={{ marginBottom: 10 }}>
            <div>
              <h2 style={{ fontSize: 18 }}>最近定位</h2>
              <p>{user ? '跟随账号保存，换设备登录后也能找回' : '保存在当前设备，登录后可跨设备找回'}</p>
            </div>
          </div>
          <div className="stops">
            {history.slice(0, 6).map((item, index) => (
              <div className="stop" key={item.id}>
                <div className="stop-index">{index + 1}</div>
                <div>
                  <h4>{item.attraction_name || '未定位到景点'}</h4>
                  <p>{MODE_LABELS[item.mode] ?? item.mode} · {item.created_at}</p>
                </div>
                {item.attraction_id ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => navigate(`/visitor/poi/${encodeURIComponent(item.attraction_id!)}`)}
                  >
                    查看
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      )}
      <Gallery items={attractions ?? []}/>
    </div>
  );
}
