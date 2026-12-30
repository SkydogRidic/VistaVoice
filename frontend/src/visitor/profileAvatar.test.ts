// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PROFILE_AVATARS, defaultProfileAvatar, profileAvatarKey, profileAvatarSrc, readProfileAvatar,
  saveProfileAvatar,
} from './profileAvatar';

beforeEach(() => {
  localStorage.clear();
});

describe('游客头像选择', () => {
  it('默认使用第一个景区头像，并按账号隔离保存', () => {
    expect(readProfileAvatar(1)).toEqual(defaultProfileAvatar());
    expect(saveProfileAvatar(1, { kind: 'preset', id: 'bay' })).toBe(true);
    expect(saveProfileAvatar(2, { kind: 'preset', id: 'nian' })).toBe(true);
    expect(readProfileAvatar(1)).toEqual({ kind: 'preset', id: 'bay' });
    expect(readProfileAvatar(2)).toEqual({ kind: 'preset', id: 'nian' });
    expect(localStorage.getItem(profileAvatarKey(1))).toContain('"bay"');
  });

  it('兼容旧版直接保存的预设 id', () => {
    localStorage.setItem('vv.visitor.avatar.3', 'album');
    expect(readProfileAvatar(3)).toEqual({ kind: 'preset', id: 'album' });
  });

  it('上传照片保存为自定义影像，并返回对应预览地址', () => {
    const dataUrl = 'data:image/jpeg;base64,ZmFrZS1hdmF0YXI=';
    expect(saveProfileAvatar(4, { kind: 'custom', dataUrl })).toBe(true);
    const saved = readProfileAvatar(4);
    expect(saved).toEqual({ kind: 'custom', dataUrl });
    expect(profileAvatarSrc(saved)).toBe(dataUrl);
  });

  it('损坏或未知的选择回退到默认头像', () => {
    localStorage.setItem('vv.visitor.avatar.5', '{broken');
    expect(readProfileAvatar(5)).toEqual(defaultProfileAvatar());
    localStorage.setItem('vv.visitor.avatar.5', 'not-an-avatar');
    expect(readProfileAvatar(5)).toEqual(defaultProfileAvatar());
    expect(profileAvatarSrc({ kind: 'preset', id: 'unknown' })).toBe(PROFILE_AVATARS[0].src);
  });
});
