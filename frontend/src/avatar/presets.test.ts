import { describe, expect, it } from 'vitest';
import { AVATAR_PRESETS, resolveAvatarPreset } from './presets';

describe('avatar presets', () => {
  it('ships four Live2D presets covering both genders and several styles', () => {
    expect(AVATAR_PRESETS.map((item) => item.title)).toEqual(['Haru', 'Hiyori', 'Natori', 'Mark']);
    expect(new Set(AVATAR_PRESETS.map((item) => item.gender))).toEqual(new Set(['女', '男']));
    expect(new Set(AVATAR_PRESETS.map((item) => item.style)).size).toBe(4);
    expect(AVATAR_PRESETS.every((item) => item.modelUrl.endsWith('.model3.json'))).toBe(true);
  });

  it('maps the old appearance id to Haru and falls back to Haru for unknown values', () => {
    expect(resolveAvatarPreset('builtin://chan-yi-guide').title).toBe('Haru');
    expect(resolveAvatarPreset('builtin://natori').title).toBe('Natori');
    expect(resolveAvatarPreset('something-unknown').title).toBe('Haru');
    expect(resolveAvatarPreset('').title).toBe('Haru');
  });

  it('prefills editable human-friendly names for new presets', () => {
    expect(AVATAR_PRESETS.find((item) => item.title === 'Haru')?.defaultName).toBe('小娟');
    expect(AVATAR_PRESETS.find((item) => item.title === 'Hiyori')?.defaultName).toBe('日和');
    expect(AVATAR_PRESETS.find((item) => item.title === 'Natori')?.defaultName).toBe('名执');
    expect(AVATAR_PRESETS.find((item) => item.title === 'Mark')?.defaultName).toBe('马克');
  });
});
