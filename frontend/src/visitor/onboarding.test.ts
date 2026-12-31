// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ONBOARDED_KEY, SELECTED_SCENE_KEY, hasCompletedSetup, isOnboarded, markOnboarded,
  readSelectedScene, writeSelectedScene,
} from './onboarding';

beforeEach(() => {
  localStorage.clear();
});

describe('首次启动配置状态', () => {
  it('默认未完成：没有 onboarded 标记也没有已选景区', () => {
    expect(isOnboarded()).toBe(false);
    expect(hasCompletedSetup()).toBe(false);
    expect(readSelectedScene()).toBe('');
  });

  it('写入并记住所选景区；只有同时完成配置才算 setup 完成', () => {
    writeSelectedScene('nianhuawan');
    expect(readSelectedScene()).toBe('nianhuawan');
    expect(hasCompletedSetup()).toBe(false);
    markOnboarded();
    expect(localStorage.getItem(ONBOARDED_KEY)).toBe('1');
    expect(localStorage.getItem(SELECTED_SCENE_KEY)).toBe('nianhuawan');
    expect(isOnboarded()).toBe(true);
    expect(hasCompletedSetup()).toBe(true);
  });

  it('已有 onboarded 标记但缺少景区时仍视为未完成，会重新进入配置页', () => {
    markOnboarded();
    expect(hasCompletedSetup()).toBe(false);
  });

  it('空景区 id 不会覆盖已保存的选择', () => {
    writeSelectedScene('lingshan');
    writeSelectedScene('');
    expect(readSelectedScene()).toBe('lingshan');
  });
});
