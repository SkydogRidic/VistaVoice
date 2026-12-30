import { useEffect, useState } from 'react';
import { mediaUrl } from '../api/http';
import { isOnline, markNetworkFailure, markNetworkSuccess, useNetworkState } from './netState';

/**
 * 游客端离线缓存（在线优先）。
 *
 * 只缓存已成功加载过的公共只读资料：景区/目录、景点列表与详情、我的导游可选素材、
 * 知识块文本与景区背景图。AI 对话、语音、登录/保存配置等实时动作不缓存、不伪造，
 * 断网时由 API 层给出“需要联网”的明确提示。
 *
 * 存储：localStorage（结构化数据，带 savedAt）+ Cache Storage（背景图 Blob）。
 */
const CACHE_PREFIX = 'vv.cache.v1.';
const CACHE_SCHEMA = 1;
const MEDIA_CACHE_NAME = 'vv-media-v1';
const MAX_ENTRIES = 120;

export interface CacheEntry<T> {
  savedAt: number;
  data: T;
}

export interface OfflineUsage {
  entries: number;
  bytes: number;
  oldestAt: number | null;
  newestAt: number | null;
  mediaEntries: number;
}

export const cacheKeys = {
  scenes: () => 'scenes',
  areas: () => 'areas',
  attractions: (areaId: string) => `attractions:${areaId}`,
  attraction: (attractionId: string) => `attraction:${attractionId}`,
  chunk: (chunkId: number) => `chunk:${chunkId}`,
  guideOptions: (areaId: string) => `guideOptions:${areaId}`,
  guideConfig: (userId: number, areaId: string) => `guideConfig:${userId}:${areaId}`,
};

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function fullKey(key: string): string {
  return `${CACHE_PREFIX}${key}`;
}

function parseEntry<T>(raw: string): CacheEntry<T> | null {
  try {
    const parsed = JSON.parse(raw) as { schema?: number; savedAt?: number; data?: T };
    if (parsed.schema !== CACHE_SCHEMA || typeof parsed.savedAt !== 'number') return null;
    if (parsed.data === undefined || parsed.data === null) return null;
    return { savedAt: parsed.savedAt, data: parsed.data };
  } catch {
    return null;
  }
}

/** 读取一条缓存；不存在/损坏/版本不符时返回 null。 */
export function cacheGet<T>(key: string): CacheEntry<T> | null {
  const store = storage();
  if (!store) return null;
  let raw: string | null = null;
  try {
    raw = store.getItem(fullKey(key));
  } catch {
    return null;
  }
  return raw ? parseEntry<T>(raw) : null;
}

function storedEntries(): { key: string; savedAt: number; bytes: number }[] {
  const store = storage();
  if (!store) return [];
  const rows: { key: string; savedAt: number; bytes: number }[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const full = store.key(i);
    if (!full || !full.startsWith(CACHE_PREFIX)) continue;
    const raw = store.getItem(full);
    if (!raw) continue;
    const entry = parseEntry<unknown>(raw);
    rows.push({ key: full.slice(CACHE_PREFIX.length), savedAt: entry?.savedAt ?? 0, bytes: raw.length });
  }
  return rows;
}

/** 写入一条缓存；容量不足时按保存时间从旧到新淘汰其它条目。永不抛异常。 */
export function cacheSet<T>(key: string, data: T): boolean {
  const store = storage();
  if (!store) return false;
  const full = fullKey(key);
  const raw = JSON.stringify({ schema: CACHE_SCHEMA, savedAt: Date.now(), data });
  try {
    store.setItem(full, raw);
    return true;
  } catch {
    /* 容量不足：按时间淘汰旧条目后重试 */
  }
  const candidates = storedEntries()
    .filter((item) => item.key !== key)
    .sort((a, b) => a.savedAt - b.savedAt);
  // 先淘汰到上限以内，再逐条删除直到写入成功。
  const overLimit = candidates.length - (MAX_ENTRIES - 1);
  for (let i = 0; i < overLimit && i < candidates.length; i += 1) {
    try {
      store.removeItem(fullKey(candidates[i].key));
    } catch {
      /* ignore */
    }
  }
  for (let i = Math.max(0, overLimit); i < candidates.length; i += 1) {
    try {
      store.removeItem(fullKey(candidates[i].key));
      store.setItem(full, raw);
      return true;
    } catch {
      /* 继续淘汰 */
    }
  }
  try {
    store.setItem(full, raw);
    return true;
  } catch {
    return false;
  }
}

export function cacheDelete(key: string): void {
  const store = storage();
  try {
    store?.removeItem(fullKey(key));
  } catch {
    /* ignore */
  }
}

/** 缓存条目统计（不含图片体积）。 */
export function cacheStats(): OfflineUsage {
  const rows = storedEntries();
  return {
    entries: rows.length,
    bytes: rows.reduce((sum, item) => sum + item.bytes, 0),
    oldestAt: rows.length ? Math.min(...rows.map((item) => item.savedAt)) : null,
    newestAt: rows.length ? Math.max(...rows.map((item) => item.savedAt)) : null,
    mediaEntries: 0,
  };
}

/** 含背景图缓存的完整统计（异步读取 Cache Storage 条目数）。 */
export async function offlineUsage(): Promise<OfflineUsage> {
  const rows = storedEntries();
  let mediaEntries = 0;
  try {
    if (typeof caches !== 'undefined' && await caches.has(MEDIA_CACHE_NAME)) {
      const cache = await caches.open(MEDIA_CACHE_NAME);
      mediaEntries = (await cache.keys()).length;
    }
  } catch {
    /* Cache Storage 不可用（旧 WebView / 隐私模式）时忽略 */
  }
  return {
    entries: rows.length,
    bytes: rows.reduce((sum, item) => sum + item.bytes, 0),
    oldestAt: rows.length ? Math.min(...rows.map((item) => item.savedAt)) : null,
    newestAt: rows.length ? Math.max(...rows.map((item) => item.savedAt)) : null,
    mediaEntries,
  };
}

/** 清除全部离线缓存（结构化数据 + 背景图），不影响登录态、头像与角色配置。 */
export async function clearOfflineCache(): Promise<void> {
  const store = storage();
  if (store) {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => {
      try {
        store.removeItem(key);
      } catch {
        /* ignore */
      }
    });
  }
  try {
    if (typeof caches !== 'undefined') await caches.delete(MEDIA_CACHE_NAME);
  } catch {
    /* ignore */
  }
}

function isConnectivityError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { status?: number; name?: string };
  return candidate.status === 0 || candidate.name === 'TypeError' || candidate.name === 'AbortError';
}

/**
 * 在线优先读取：网络成功就刷新缓存；网络失败/超时且已有缓存时返回最近一次缓存。
 * HTTP 错误（4xx/5xx）不吞掉，照常抛给页面显示服务器给出的原因。
 */
export async function cachedGet<T>(key: string, loader: () => Promise<T>): Promise<T> {
  try {
    const data = await loader();
    markNetworkSuccess();
    cacheSet(key, data);
    return data;
  } catch (error) {
    if (!isConnectivityError(error)) throw error;
    markNetworkFailure();
    const hit = cacheGet<T>(key);
    if (hit) return hit.data;
    throw error;
  }
}

/** 预缓存背景图等媒体到 Cache Storage（失败静默；不阻塞页面）。 */
export async function primeMedia(paths: Array<string | null | undefined>): Promise<void> {
  if (!isOnline() || typeof caches === 'undefined' || typeof fetch === 'undefined') return;
  const urls = Array.from(new Set(
    paths
      .map((path) => mediaUrl(path))
      .filter((url) => /^https?:\/\//i.test(url)),
  ));
  if (!urls.length) return;
  let changed = false;
  try {
    const cache = await caches.open(MEDIA_CACHE_NAME);
    for (const url of urls) {
      try {
        if (await cache.match(url)) continue;
        const response = await fetch(url, { credentials: 'omit' });
        if (response.ok) {
          await cache.put(url, response.clone());
          changed = true;
        }
      } catch {
        /* 单张图失败不影响其它资源 */
      }
    }
  } catch {
    /* Cache Storage 不可用时退回浏览器 HTTP 缓存 */
  }
  if (changed && typeof window !== 'undefined') {
    // 通知已渲染的页面：缓存里出现了新媒体，可以切换到 blob 地址（离线可用）。
    window.dispatchEvent(new Event('vv-media-cached'));
  }
}

/**
 * 返回可离线显示的媒体地址：若 Cache Storage 里已有该 URL 的副本，用 blob URL 渲染；
 * 否则使用原始地址（在线时照常加载并走浏览器缓存）。
 */
export function useCachedMediaUrl(source: string | null | undefined): string {
  const resolved = source ? mediaUrl(source) : '';
  const [url, setUrl] = useState(resolved);
  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    setUrl(resolved);
    if (!resolved || !/^https?:\/\//i.test(resolved) || typeof caches === 'undefined') return undefined;
    const apply = async () => {
      try {
        const cache = await caches.open(MEDIA_CACHE_NAME);
        const hit = await cache.match(resolved);
        if (!hit || !alive) return;
        const next = URL.createObjectURL(await hit.blob());
        if (!alive) {
          URL.revokeObjectURL(next);
          return;
        }
        const previous = objectUrl;
        objectUrl = next;
        setUrl(next);
        if (previous) URL.revokeObjectURL(previous);
      } catch {
        /* 读不到缓存就保留原始地址 */
      }
    };
    void apply();
    const onCached = () => { void apply(); };
    if (typeof window !== 'undefined') window.addEventListener('vv-media-cached', onCached);
    return () => {
      alive = false;
      if (typeof window !== 'undefined') window.removeEventListener('vv-media-cached', onCached);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [resolved]);
  return url;
}

/** 离线缓存统计的 React 钩子：在线恢复、缓存文件清空后自动刷新。 */
export function useOfflineCacheInfo(): { usage: OfflineUsage | null; refresh: () => void } {
  const net = useNetworkState();
  const [usage, setUsage] = useState<OfflineUsage | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void offlineUsage().then((next) => {
      if (alive) setUsage(next);
    });
    return () => {
      alive = false;
    };
  }, [net.lastOnlineAt, net.epoch, tick]);
  return { usage, refresh: () => setTick((value) => value + 1) };
}
