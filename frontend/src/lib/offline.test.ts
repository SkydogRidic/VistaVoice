// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../api/http';
import {
  cacheGet, cacheKeys, cacheSet, cachedGet, cacheStats, clearOfflineCache,
} from './offline';
import { getNetworkSnapshot, markNetworkFailure, markNetworkSuccess, resetNetworkStateForTests } from './netState';

beforeEach(() => {
  localStorage.clear();
  resetNetworkStateForTests(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('离线缓存读写', () => {
  it('按 key 保存并读取带时间的条目', () => {
    expect(cacheSet('scenes', [{ id: 'lingshan' }])).toBe(true);
    const hit = cacheGet<{ id: string }[]>('scenes');
    expect(hit?.data).toEqual([{ id: 'lingshan' }]);
    expect(typeof hit?.savedAt).toBe('number');
    expect(cacheGet('areas')).toBeNull();
  });

  it('清除缓存时保留登录态等其它 localStorage 数据', async () => {
    localStorage.setItem('vv.visitor.access', 'token');
    cacheSet('scenes', [{ id: 'lingshan' }]);
    cacheSet('attractions:a', [{ id: 'poi' }]);
    await clearOfflineCache();
    expect(cacheGet('scenes')).toBeNull();
    expect(cacheGet('attractions:a')).toBeNull();
    expect(localStorage.getItem('vv.visitor.access')).toBe('token');
    expect(cacheStats().entries).toBe(0);
  });

  it('缓存键包含景区/账号维度，互不串用', () => {
    expect(cacheKeys.attractions('lingshan')).not.toBe(cacheKeys.attractions('nianhuawan'));
    expect(cacheKeys.guideConfig(1, 'lingshan')).not.toBe(cacheKeys.guideConfig(2, 'lingshan'));
    expect(cacheKeys.chunk(7)).toBe('chunk:7');
  });

  it('容量不足时淘汰最旧条目后仍能写入新条目', () => {
    cacheSet('old', { value: 1 });
    cacheSet('newer', { value: 2 });
    const realSetItem = Storage.prototype.setItem;
    let failures = 1;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function patched(this: Storage, key: string, value: string) {
      if (key === 'vv.cache.v1.big' && failures > 0) {
        failures -= 1;
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return realSetItem.call(this, key, value);
    });
    expect(cacheSet('big', { value: 'x' })).toBe(true);
    expect(cacheGet('big')?.data).toEqual({ value: 'x' });
    // 至少腾出了一个旧条目
    expect(cacheGet('old') === null || cacheGet('newer') === null).toBe(true);
  });
});

describe('在线优先读取（cachedGet）', () => {
  it('网络成功时刷新缓存并标记在线', async () => {
    markNetworkFailure();
    expect(getNetworkSnapshot().online).toBe(false);
    const data = await cachedGet('scenes', async () => [{ id: 'lingshan' }]);
    expect(data).toEqual([{ id: 'lingshan' }]);
    expect(cacheGet('scenes')?.data).toEqual([{ id: 'lingshan' }]);
    expect(getNetworkSnapshot().online).toBe(true);
    expect(getNetworkSnapshot().epoch).toBe(1);
  });

  it('断网且已有缓存时返回上次缓存，没有缓存则抛出可读错误', async () => {
    cacheSet('scenes', [{ id: 'cached' }]);
    const offline = new ApiError(0, '需要联网：无法连接服务器，请检查网络或服务器地址后重试');
    const data = await cachedGet('scenes', async () => { throw offline; });
    expect(data).toEqual([{ id: 'cached' }]);
    expect(getNetworkSnapshot().online).toBe(false);
    await expect(cachedGet('areas', async () => { throw offline; })).rejects.toBe(offline);
  });

  it('HTTP 错误不会被缓存吞掉', async () => {
    cacheSet('scenes', [{ id: 'cached' }]);
    const failure = new ApiError(500, '服务器内部错误');
    await expect(cachedGet('scenes', async () => { throw failure; })).rejects.toBe(failure);
  });
});

describe('请求层网络错误', () => {
  it('fetch 网络失败时抛出 status=0 的“需要联网”错误并标记离线', async () => {
    localStorage.setItem('vv.api.base', 'http://192.168.1.20:8765');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api('/api/public/scenes')).rejects.toMatchObject({ status: 0 });
    try {
      await api('/api/public/scenes');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as Error).message).toContain('需要联网');
    }
    expect(getNetworkSnapshot().online).toBe(false);
  });

  it('收到 HTTP 响应（即使 4xx）仍视为服务器可达', async () => {
    localStorage.setItem('vv.api.base', 'http://192.168.1.20:8765');
    markNetworkFailure();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: '未登录' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })));
    await expect(api('/api/public/scenes')).rejects.toMatchObject({ status: 401 });
    expect(getNetworkSnapshot().online).toBe(true);
  });

  it('浏览器 online 事件恢复状态并递增 epoch', () => {
    markNetworkFailure();
    const before = getNetworkSnapshot().epoch;
    window.dispatchEvent(new Event('online'));
    expect(getNetworkSnapshot().online).toBe(true);
    expect(getNetworkSnapshot().epoch).toBe(before + 1);
    markNetworkSuccess();
    expect(getNetworkSnapshot().epoch).toBe(before + 1);
  });
});
