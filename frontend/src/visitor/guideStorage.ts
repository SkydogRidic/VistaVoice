import type { GuideComboInput, GuideConfig, GuideOptions } from '../api/types';

const keyFor = (areaId: string) => `xj.guide.${areaId}`;

/** 未登录游客的临时搭配只保存在本机（按景区）；登录后若账号无配置再同步到服务器。 */
export function readLocalGuide(areaId: string): GuideComboInput | null {
  try {
    const raw = localStorage.getItem(keyFor(areaId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuideComboInput>;
    if (!parsed.avatar_id || !parsed.persona_id) return null;
    return {
      avatar_id: String(parsed.avatar_id),
      voice_id: String(parsed.voice_id ?? ''),
      persona_id: String(parsed.persona_id),
    };
  } catch {
    return null;
  }
}

export function writeLocalGuide(areaId: string, combo: GuideComboInput): void {
  try {
    localStorage.setItem(keyFor(areaId), JSON.stringify(combo));
  } catch {
    /* localStorage may be unavailable */
  }
}

export function clearLocalGuide(areaId: string): void {
  try {
    localStorage.removeItem(keyFor(areaId));
  } catch {
    /* localStorage may be unavailable */
  }
}

export function sameGuide(a: GuideComboInput, b: GuideComboInput): boolean {
  return a.avatar_id === b.avatar_id && a.persona_id === b.persona_id
    && (a.voice_id || '') === (b.voice_id || '');
}

/** 用目录选项把一组 id 展开成页面可直接使用的 GuideConfig；失效项回退到景区默认。 */
export function buildGuideConfig(
  options: GuideOptions,
  combo: GuideComboInput,
  source = 'local',
): GuideConfig {
  const avatar = options.avatars.find((item) => item.id === combo.avatar_id) ?? options.default.avatar;
  const persona = options.personas.find((item) => item.id === combo.persona_id) ?? options.default.persona;
  const voice = options.voices.find((item) => item.id === combo.voice_id) ?? options.default.voice;
  return {
    area_id: options.area.id,
    avatar_id: avatar?.id ?? '',
    voice_id: voice?.id ?? '',
    persona_id: persona?.id ?? '',
    source,
    saved: source === 'account',
    avatar: avatar ?? null,
    voice: voice ?? null,
    persona: persona ?? null,
  };
}
