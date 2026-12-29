// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  apiBase, clearAuth, clearVisitorAuth, getDeviceId, getStoredVisitorUser, getVisitorToken,
  normalizeApiBase, setApiBase, storeAuth, storeVisitorAuth,
} from './http';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('运行时服务器地址', () => {
  it('规范地址并去掉末尾斜杠', () => {
    expect(normalizeApiBase('192.168.1.20:8765/')).toBe('http://192.168.1.20:8765');
    expect(normalizeApiBase(' https://voice.example.com/base/ ')).toBe('https://voice.example.com/base');
    expect(normalizeApiBase('')).toBe('');
    expect(() => normalizeApiBase('ftp://example.com')).toThrow();
  });

  it('APP 内保存的地址覆盖默认值并可持久化', () => {
    const before = apiBase();
    expect(before.length).toBeGreaterThan(0);
    setApiBase('192.168.1.30:8765/');
    expect(apiBase()).toBe('http://192.168.1.30:8765');
    expect(localStorage.getItem('vv.api.base')).toBe('http://192.168.1.30:8765');
    setApiBase('');
    expect(apiBase()).toBe(before);
  });

  it('原生壳未配置时不回退 127.0.0.1，必须由用户填写远程地址', () => {
    (window as unknown as { Capacitor?: { isNativePlatform: () => boolean } }).Capacitor = {
      isNativePlatform: () => true,
    };
    try {
      expect(apiBase()).toBe('');
      setApiBase('192.168.1.40:8765');
      expect(apiBase()).toBe('http://192.168.1.40:8765');
    } finally {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    }
  });
});

describe('设备号与账号隔离', () => {
  it('设备号持久化且多次读取一致', () => {
    const first = getDeviceId();
    expect(first.length).toBeGreaterThan(8);
    expect(getDeviceId()).toBe(first);
  });

  it('游客令牌使用独立存储，管理端退出不会清掉游客登录', () => {
    storeAuth('admin-access', 'admin-refresh', { user: 'admin', role: 'admin' });
    storeVisitorAuth('guest-access', 'guest-refresh', { id: 1, username: '游客' });
    expect(getVisitorToken()).toBe('guest-access');
    clearAuth();
    expect(getVisitorToken()).toBe('guest-access');
    expect(getStoredVisitorUser()?.username).toBe('游客');
    clearVisitorAuth();
    expect(getVisitorToken()).toBeNull();
  });
});
