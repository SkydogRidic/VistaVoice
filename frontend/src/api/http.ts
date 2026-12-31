import {
  markNetworkFailure, markNetworkSuccess, networkErrorMessage,
} from '../lib/netState';

const ADMIN_TOKEN_KEY = 'xj.token';
const ADMIN_REFRESH_KEY = 'xj.refresh';
const ADMIN_USER_KEY = 'xj.user';

// 游客端使用独立存储与独立令牌，避免和管理端会话互相覆盖；localStorage 让 APP 重启后仍保持登录。
const VISITOR_TOKEN_KEY = 'vv.visitor.access';
const VISITOR_REFRESH_KEY = 'vv.visitor.refresh';
const VISITOR_USER_KEY = 'vv.visitor.user';

// 服务器地址在 APP / 浏览器内均可修改，不写死 127.0.0.1。
const API_BASE_KEY = 'vv.api.base';
const DEVICE_KEY = 'vv.device.id';

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

function localGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function localSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage may be unavailable */
  }
}

function localRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function sessionGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function isCapacitorNative(): boolean {
  try {
    const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
    return Boolean(win.Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function isNativeShell(): boolean {
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    __TAURI_INTERNALS__?: unknown;
    __TAURI__?: unknown;
  };
  try {
    const location = window.location;
    return Boolean(
      isCapacitorNative()
      || win.__TAURI_INTERNALS__ || win.__TAURI__
      || location.protocol === 'tauri:' || location.protocol === 'capacitor:'
      || location.hostname === 'tauri.localhost' || location.hostname.endsWith('.tauri.localhost'),
    );
  } catch {
    return false;
  }
}

export function normalizeApiBase(input: string): string {
  let value = input.trim();
  if (!value) return '';
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) value = `http://${value}`;
  const parsed = new URL(value);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('服务器地址必须以 http:// 或 https:// 开头');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function getDefaultApiBase(): string {
  const raw = String(import.meta.env.VITE_API_BASE ?? '').trim();
  // 生产部署（Docker/nginx/Caddy 同源反代）可用 `/` 或 `same-origin` 表示“当前页面来源”。
  if (raw === '/' || raw.toLowerCase() === 'same-origin') {
    return typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  }
  return raw.replace(/\/+$/, '');
}

/** 当前生效的服务器地址：APP 内保存值 > 构建默认值 > 网页调试默认；原生壳未配置时返回空串。 */
export function apiBase(): string {
  const stored = localGet(API_BASE_KEY);
  if (stored) {
    try {
      return normalizeApiBase(stored);
    } catch {
      /* 损坏的本地值回退默认值 */
    }
  }
  const configured = getDefaultApiBase();
  if (isNativeShell()) {
    // 原生壳不允许默认连 127.0.0.1/localhost（那是手机/桌面自己），
    // 首次必须由用户在“服务器设置”里填写并检查局域网/公网地址。
    if (configured) {
      try {
        const host = new URL(configured).hostname;
        if (!['127.0.0.1', 'localhost', '::1'].includes(host)) return configured;
      } catch {
        /* 无效构建默认值忽略 */
      }
    }
    return '';
  }
  // 网页调试时按当前页面主机推导默认地址，不把回环地址写死进源码。
  const host = typeof window !== 'undefined' && window.location?.hostname
    ? window.location.hostname
    : 'localhost';
  return configured || `http://${host}:8765`;
}

/**
 * 解析服务端媒体地址：服务端上传的 /media/... 拼上当前服务器地址；
 * /avatar、/art 等随 APP 打包的静态资源保持相对路径，由 WebView 自身提供。
 */
export function mediaUrl(path: string | null | undefined): string {
  const value = String(path ?? '').trim();
  if (!value) return '';
  if (/^(https?:|data:|blob:)/i.test(value)) return value;
  if (value.startsWith('/media/')) {
    const base = apiBase();
    return base ? `${base}${value}` : value;
  }
  return value;
}

export function hasApiBase(): boolean {
  return Boolean(apiBase());
}

export function setApiBase(input: string): string {
  const normalized = normalizeApiBase(input);
  if (!normalized) {
    localRemove(API_BASE_KEY);
    return '';
  }
  localSet(API_BASE_KEY, normalized);
  return normalized;
}

export interface ServerHealth {
  base: string;
  ok: boolean;
  service?: string;
  version?: string;
  database?: string;
  message: string;
}

/** 连通性检查：GET {base}/health，8 秒超时，错误信息可直接展示。 */
export async function checkServer(input: string): Promise<ServerHealth> {
  let base = '';
  try {
    base = normalizeApiBase(input || apiBase());
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : '服务器地址格式不正确');
  }
  if (!base) throw new Error('请先填写服务器地址');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${base}/health`, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as {
      ok?: boolean;
      service?: string;
      version?: string;
      database?: string;
    };
    if (!data.ok) throw new Error('服务器健康检查未通过');
    return {
      base,
      ok: true,
      service: data.service,
      version: data.version,
      database: data.database,
      message: '连接成功',
    };
  } catch (error) {
    const message = error instanceof Error && error.name === 'AbortError'
      ? '连接超时，请检查服务器地址和局域网连接'
      : error instanceof Error ? error.message : String(error);
    throw new Error(`无法连接服务器：${message}`);
  } finally {
    window.clearTimeout(timer);
  }
}

export function getDeviceId(): string {
  let value = localGet(DEVICE_KEY);
  if (value) return value;
  const random = globalThis.crypto?.randomUUID?.()
    ?? `vv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  value = random.toLowerCase();
  localSet(DEVICE_KEY, value);
  return value;
}

export function apiBaseForDisplay(): string {
  return apiBase() || '未配置';
}

// ---------------- 管理端令牌（沿用旧 key，会话级） ----------------

export function getToken(): string | null {
  return sessionGet(ADMIN_TOKEN_KEY);
}

export function getRefreshToken(): string | null {
  return sessionGet(ADMIN_REFRESH_KEY);
}

export function getStoredUser(): { user: string; role: string } | null {
  const raw = sessionGet(ADMIN_USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { user: string; role: string };
  } catch {
    return null;
  }
}

export function storeAuth(access: string, refresh: string | null, user: { user: string; role: string }): void {
  try {
    sessionStorage.setItem(ADMIN_TOKEN_KEY, access);
    if (refresh) sessionStorage.setItem(ADMIN_REFRESH_KEY, refresh);
    sessionStorage.setItem(ADMIN_USER_KEY, JSON.stringify(user));
  } catch {
    /* ignore */
  }
}

export function clearAuth(): void {
  try {
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    sessionStorage.removeItem(ADMIN_REFRESH_KEY);
    sessionStorage.removeItem(ADMIN_USER_KEY);
  } catch {
    /* ignore */
  }
}

// ---------------- 游客端令牌（独立 key，持久化） ----------------

export interface VisitorUser {
  id: number;
  username: string;
  email?: string | null;
  status?: string;
  created_at?: string;
  last_login_at?: string | null;
}

export interface VisitorTokenBundle {
  access_token: string;
  token?: string;
  refresh_token: string;
  token_type?: string;
  expires_in?: number;
  user: VisitorUser;
  role?: string;
  scope?: string;
}

export function getVisitorToken(): string | null {
  return localGet(VISITOR_TOKEN_KEY);
}

export function getVisitorRefreshToken(): string | null {
  return localGet(VISITOR_REFRESH_KEY);
}

export function getStoredVisitorUser(): VisitorUser | null {
  const raw = localGet(VISITOR_USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as VisitorUser;
  } catch {
    return null;
  }
}

export function storeVisitorAuth(access: string, refresh: string | null, user: VisitorUser): void {
  localSet(VISITOR_TOKEN_KEY, access);
  if (refresh) localSet(VISITOR_REFRESH_KEY, refresh);
  localSet(VISITOR_USER_KEY, JSON.stringify(user));
}

export function clearVisitorAuth(): void {
  localRemove(VISITOR_TOKEN_KEY);
  localRemove(VISITOR_REFRESH_KEY);
  localRemove(VISITOR_USER_KEY);
}

let adminRefreshing: Promise<boolean> | null = null;
let visitorRefreshing: Promise<boolean> | null = null;

async function refreshAdminAccess(): Promise<boolean> {
  if (adminRefreshing) return adminRefreshing;
  const refresh = getRefreshToken();
  if (!refresh) return false;
  adminRefreshing = (async () => {
    try {
      const res = await fetch(`${apiBase()}/api/admin/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refresh }),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { access_token?: string; token?: string; refresh_token?: string };
      const next = data.access_token ?? data.token;
      if (!next) return false;
      try {
        sessionStorage.setItem(ADMIN_TOKEN_KEY, next);
        if (data.refresh_token) sessionStorage.setItem(ADMIN_REFRESH_KEY, data.refresh_token);
      } catch {
        /* ignore */
      }
      return true;
    } catch {
      return false;
    } finally {
      adminRefreshing = null;
    }
  })();
  return adminRefreshing;
}

export async function refreshVisitorAccess(): Promise<boolean> {
  if (visitorRefreshing) return visitorRefreshing;
  const refresh = getVisitorRefreshToken();
  if (!refresh) return false;
  visitorRefreshing = (async () => {
    try {
      const res = await fetch(`${apiBase()}/api/auth/guest/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refresh }),
      });
      if (!res.ok) {
        clearVisitorAuth();
        return false;
      }
      const data = (await res.json()) as VisitorTokenBundle;
      if (!data.access_token || !data.user) return false;
      storeVisitorAuth(data.access_token, data.refresh_token ?? refresh, data.user);
      return true;
    } catch {
      return false;
    } finally {
      visitorRefreshing = null;
    }
  })();
  return visitorRefreshing;
}

function errorDetail(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d) => {
        if (d && typeof d === 'object') {
          const item = d as { msg?: string; loc?: unknown[] };
          const loc = Array.isArray(item.loc) ? item.loc.filter((x) => x !== 'body').join('.') : '';
          return `${loc}${loc ? ': ' : ''}${item.msg ?? JSON.stringify(d)}`;
        }
        return String(d);
      })
      .join('; ');
  }
  return '';
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  auth?: boolean;
  signal?: AbortSignal;
  raw?: boolean;
  headers?: Record<string, string>;
}

function pathKind(path: string): 'admin' | 'visitor' | 'none' {
  if (path.startsWith('/api/admin')) return 'admin';
  if (path.startsWith('/api/public') || path.startsWith('/api/auth/guest')) return 'visitor';
  return 'none';
}

function baseHeaders(path: string, opts: RequestOptions): Record<string, string> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined && !(opts.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  headers['X-Device-Id'] = getDeviceId();
  const kind = pathKind(path);
  if (opts.auth !== false) {
    if (kind === 'admin') {
      const token = getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } else if (kind === 'visitor') {
      const token = getVisitorToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  }
  return headers;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const isForm = opts.body instanceof FormData;
  if (!apiBase()) throw new ApiError(0, '尚未配置服务器地址，请先在设置中填写并检查连通性');
  const kind = pathKind(path);
  const isAuthFreePath = kind === 'admin'
    ? path === '/api/admin/login' || path === '/api/admin/refresh'
    : path === '/api/auth/guest/login' || path === '/api/auth/guest/register'
      || path === '/api/auth/guest/refresh';

  const send = (): Promise<Response> => {
    const headers = baseHeaders(path, opts);
    return fetch(`${apiBase()}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: isForm ? (opts.body as FormData) : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    }).then((response) => {
      // 能收到任意 HTTP 响应就说明服务器可达（4xx/5xx 是服务器给出的业务错误）。
      markNetworkSuccess();
      return response;
    }).catch((error: unknown) => {
      if ((error as Error)?.name === 'AbortError') throw error;
      markNetworkFailure();
      throw new ApiError(0, networkErrorMessage());
    });
  };

  let res = await send();
  if (res.status === 401 && opts.auth !== false && !isAuthFreePath) {
    if (kind === 'admin' && getRefreshToken()) {
      if (await refreshAdminAccess()) res = await send();
    } else if (kind === 'visitor' && getVisitorRefreshToken()) {
      if (await refreshVisitorAccess()) res = await send();
    }
  }

  if (opts.raw) {
    if (!res.ok) {
      const text = await res.text();
      throw new ApiError(res.status, text || `请求失败（${res.status}）`);
    }
    return res as unknown as T;
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const detail = errorDetail(data);
    throw new ApiError(res.status, detail || `请求失败（${res.status}）`, data);
  }
  return data as T;
}

/**
 * 游客端原始请求（音频/SSE 等非 JSON 场景）：自动带游客令牌、设备号并在 401 时刷新重试一次。
 */
export async function visitorFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!apiBase()) throw new ApiError(0, '尚未配置服务器地址，请先在设置中填写并检查连通性');
  const withHeaders = (): RequestInit => {
    const headers = new Headers(init.headers ?? {});
    headers.set('X-Device-Id', getDeviceId());
    const token = getVisitorToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return { ...init, headers };
  };
  const send = (): Promise<Response> => fetch(`${apiBase()}${path}`, withHeaders()).then((response) => {
    markNetworkSuccess();
    return response;
  }).catch((error: unknown) => {
    if ((error as Error)?.name === 'AbortError') throw error;
    markNetworkFailure();
    throw new ApiError(0, networkErrorMessage());
  });
  let res = await send();
  if (res.status === 401 && !path.endsWith('/refresh') && getVisitorRefreshToken()) {
    if (await refreshVisitorAccess()) {
      res = await send();
    }
  }
  return res;
}

export function visitorAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'X-Device-Id': getDeviceId() };
  const token = getVisitorToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await api<Response>(path, { raw: true });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
