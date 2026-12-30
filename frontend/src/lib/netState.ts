import { useSyncExternalStore } from 'react';

/**
 * 全局网络状态（离线/弱网）。
 *
 * - 浏览器 `online` / `offline` 事件更新状态；
 * - 所有 fetch 通道（api、visitorFetch、SSE）在真正发生网络错误时调用 markNetworkFailure，
 *   在收到任何 HTTP 响应时调用 markNetworkSuccess（能收到响应就说明服务器可达）；
 * - `epoch` 只在“离线 → 在线”时递增，useApi 等数据钩子据此自动重新拉取。
 */
export interface NetworkState {
  online: boolean;
  lastOnlineAt: number | null;
  lastOfflineAt: number | null;
  /** 离线恢复次数（只增不减），用于触发重新拉取。 */
  epoch: number;
}

const initialOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

let snapshot: NetworkState = {
  online: initialOnline,
  lastOnlineAt: null,
  lastOfflineAt: null,
  epoch: 0,
};

const listeners = new Set<() => void>();
let eventsBound = false;

function emit(next: NetworkState): void {
  snapshot = next;
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* 单个订阅者出错不影响其它订阅者 */
    }
  });
}

function ensureListeners(): void {
  if (eventsBound || typeof window === 'undefined') return;
  eventsBound = true;
  window.addEventListener('online', () => markNetworkSuccess());
  window.addEventListener('offline', () => markNetworkFailure());
}

export function subscribeNetwork(listener: () => void): () => void {
  ensureListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getNetworkSnapshot(): NetworkState {
  return snapshot;
}

export function useNetworkState(): NetworkState {
  return useSyncExternalStore(subscribeNetwork, getNetworkSnapshot, getNetworkSnapshot);
}

/** 收到服务器响应（任意状态码）或浏览器明确恢复在线。 */
export function markNetworkSuccess(): void {
  const now = Date.now();
  if (snapshot.online) {
    if (snapshot.lastOnlineAt === null) emit({ ...snapshot, lastOnlineAt: now });
    return;
  }
  emit({
    online: true,
    lastOnlineAt: now,
    lastOfflineAt: snapshot.lastOfflineAt,
    epoch: snapshot.epoch + 1,
  });
}

/** 请求未能到达服务器（断网、DNS、服务器停机、连接超时）。 */
export function markNetworkFailure(): void {
  if (!snapshot.online) {
    if (snapshot.lastOfflineAt === null) emit({ ...snapshot, lastOfflineAt: Date.now() });
    return;
  }
  emit({
    online: false,
    lastOnlineAt: snapshot.lastOnlineAt,
    lastOfflineAt: Date.now(),
    epoch: snapshot.epoch,
  });
}

export function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** 当前是否可用联网功能（AI 对话、语音、账号、实时路线等）。 */
export function isOnline(): boolean {
  return snapshot.online && !isNavigatorOffline();
}

/** 给用户看的网络错误提示：明确写“需要联网”，不暴露底层异常。 */
export function networkErrorMessage(): string {
  if (isNavigatorOffline()) {
    return '当前网络不可用，需要联网后才能继续；已缓存的景区与资料仍可查看';
  }
  return '需要联网：无法连接服务器，请检查网络或服务器地址后重试';
}

/** 测试用：恢复初始状态。 */
export function resetNetworkStateForTests(online = true): void {
  snapshot = { online, lastOnlineAt: null, lastOfflineAt: null, epoch: 0 };
  listeners.forEach((listener) => listener());
}

// 模块加载即监听浏览器在线/离线事件（不依赖页面是否已订阅）。
if (typeof window !== 'undefined') ensureListeners();
