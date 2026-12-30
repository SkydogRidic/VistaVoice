// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { GuideOptions } from '../api/types';
import { buildGuideConfig, clearLocalGuide, readLocalGuide, sameGuide, writeLocalGuide } from './guideStorage';

const avatar = {
  id: 'builtin://haru', name: 'Haru', description: '', gender: '女', style: '职业接待',
  model_url: '/avatar/live2d/models/haru/haru_greeter_t05.model3.json',
  preview_url: '/avatar/live2d/previews/haru.jpg', enabled: true, sort_order: 1,
};
const persona = {
  id: 'guide-persona', name: '专业讲解员', description: '', tags: '', enabled: true,
  is_preset: true, sort_order: 1,
};
const voice = {
  id: 'voice_a', name: '测试声线', provider: 'doubao', model: 'm', speaker_id: 's',
  status: 'ready', enabled: true, usage: 'production', usage_label: '对外/手动验证',
};
const options: GuideOptions = {
  area: { id: 'demo', name: '演示景区', tag: '', intro: '', attractions: 0, chunks: 0, background_url: '', theme_color: '' },
  default: {
    area_id: 'demo', avatar_id: avatar.id, voice_id: voice.id, persona_id: persona.id,
    source: 'default', saved: false, avatar, voice, persona,
  },
  avatars: [avatar], voices: [voice], personas: [persona],
};

beforeEach(() => localStorage.clear());

describe('我的导游本机临时选择', () => {
  it('按景区保存/读取/清除未登录选择', () => {
    writeLocalGuide('demo', { avatar_id: avatar.id, voice_id: voice.id, persona_id: persona.id });
    expect(readLocalGuide('demo')).toEqual({
      avatar_id: avatar.id, voice_id: voice.id, persona_id: persona.id,
    });
    writeLocalGuide('other', { avatar_id: 'builtin://mark', voice_id: '', persona_id: 'persona-lively' });
    expect(readLocalGuide('other')?.persona_id).toBe('persona-lively');
    clearLocalGuide('demo');
    expect(readLocalGuide('demo')).toBeNull();
  });

  it('目录中已下架的选择回退到景区默认，而不是发送非法组合', () => {
    const built = buildGuideConfig(options, {
      avatar_id: 'builtin://removed', voice_id: 'voice_missing', persona_id: 'persona_removed',
    });
    expect(built.avatar_id).toBe(avatar.id);
    expect(built.voice_id).toBe(voice.id);
    expect(built.persona_id).toBe(persona.id);
    expect(built.source).toBe('local');
    expect(built.saved).toBe(false);
  });

  it('比较组合时忽略空声线写法差异', () => {
    expect(sameGuide(
      { avatar_id: avatar.id, voice_id: '', persona_id: persona.id },
      { avatar_id: avatar.id, voice_id: '', persona_id: persona.id },
    )).toBe(true);
    expect(sameGuide(
      { avatar_id: avatar.id, voice_id: voice.id, persona_id: persona.id },
      { avatar_id: avatar.id, voice_id: '', persona_id: persona.id },
    )).toBe(false);
  });
});
