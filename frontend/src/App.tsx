import { lazy, Suspense } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { RequireAuth } from './admin/RequireAuth';
import { AdminLayout } from './admin/AdminLayout';
import { Login } from './admin/Login';
import { VisitorShell } from './visitor/VisitorShell';
import { Welcome } from './visitor/Welcome';
import { Chat } from './visitor/Chat';
import { RoutePlanPage as RoutePlan } from './visitor/RoutePlan';
import { Locate } from './visitor/Locate';
import { Attraction } from './visitor/Attraction';
import { Me } from './visitor/Me';
import { Guide } from './visitor/Guide';
import { VisitorSetup } from './visitor/VisitorSetup';
import { EntryPage } from './EntryPage';
import { ServerSettingsPage } from './components/ServerSettings';
import { isCapacitorNative } from './api/http';
import { useVisitorAuth } from './auth/VisitorAuthContext';
import { nativeStartRoute } from './visitor/onboarding';

const XiaojuanPreview = lazy(() => import('./visitor/XiaojuanPreview'));
const Dashboard = lazy(() => import('./admin/Dashboard').then(m => ({ default: m.Dashboard })));
const Knowledge = lazy(() => import('./admin/Knowledge').then(m => ({ default: m.Knowledge })));
const Imports = lazy(() => import('./admin/Imports').then(m => ({ default: m.Imports })));
const Scenic = lazy(() => import('./admin/Scenic').then(m => ({ default: m.Scenic })));
const AvatarConfig = lazy(() => import('./admin/AvatarConfig').then(m => ({ default: m.AvatarConfig })));
const Models = lazy(() => import('./admin/Models').then(m => ({ default: m.Models })));
const Skills = lazy(() => import('./admin/Skills').then(m => ({ default: m.Skills })));
const Voices = lazy(() => import('./admin/Voices').then(m => ({ default: m.Voices })));
const Reports = lazy(() => import('./admin/Reports').then(m => ({ default: m.Reports })));
const Screen = lazy(() => import('./admin/Screen').then(m => ({ default: m.Screen })));
const System = lazy(() => import('./admin/System').then(m => ({ default: m.System })));

function NotFound() {
  return (
    <div className="card" style={{ margin: '60px auto', maxWidth: 420, textAlign: 'center', padding: 40 }}>
      <h1 style={{ fontSize: 22 }}>页面走丢了</h1>
      <p style={{ color: '#64748b', margin: '12px 0 20px' }}>这条导览路线还没有开放。</p>
      <Link to="/" className="btn btn-primary" style={{ display: 'inline-flex', textDecoration: 'none' }}>
        回到入口页
      </Link>
    </div>
  );
}

/**
 * Android 游客壳：只要未登录，每次启动都进入景区 + 导游选择配置页；
 * 已登录则直接进入上次选择的景区，不再要求配置。浏览器入口页仍保留管理端/服务器设置入口。
 */
function RootEntry() {
  const { user, ready } = useVisitorAuth();
  if (!isCapacitorNative()) return <EntryPage />;
  if (!ready) {
    return (
      <div role="status" style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>
        <span className="spinner" />
      </div>
    );
  }
  return <Navigate to={nativeStartRoute(Boolean(user))} replace />;
}

export function App() {
  return (
    <Suspense fallback={<div role="status" style={{ padding: 32 }}>正在加载页面…</div>}>
      <Routes>
        <Route path="/" element={<RootEntry />} />
        <Route path="/xiaojuan" element={<XiaojuanPreview />} />
        <Route path="/scene/:sceneId" element={<RootEntry />} />
        <Route path="/settings/server" element={<ServerSettingsPage />} />
        {/* 旧书签：游客端联调台已收进管理端「数字人」页。 */}
        <Route path="/visitor/avatar-lab" element={<Navigate to="/admin/avatar" replace />} />

        <Route path="/visitor" element={<VisitorShell />}>
          <Route index element={<Navigate to="/visitor/welcome" replace />} />
          <Route path="welcome" element={<Welcome />} />
          <Route path="setup" element={<VisitorSetup />} />
          <Route path="chat" element={<Chat />} />
          <Route path="route" element={<RoutePlan />} />
          <Route path="locate" element={<Locate />} />
          <Route path="me" element={<Me />} />
          <Route path="guide" element={<Guide />} />
          <Route path="poi/:attractionId" element={<Attraction />} />
        </Route>

        <Route path="/admin/login" element={<Login />} />
        <Route
          path="/admin"
          element={
            <RequireAuth>
              <AdminLayout />
            </RequireAuth>
          }
        >
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="knowledge" element={<Knowledge />} />
          <Route path="imports" element={<Imports />} />
          <Route path="scenic" element={<Scenic />} />
          <Route path="avatar" element={<AvatarConfig />} />
          <Route path="voices" element={<Voices />} />
          <Route path="skills" element={<Skills />} />
          <Route path="models" element={<Models />} />
          <Route path="reports" element={<Reports />} />
          <Route path="system" element={<System />} />
        </Route>

        <Route
          path="/admin/screen"
          element={
            <RequireAuth>
              <Screen />
            </RequireAuth>
          }
        />

        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
