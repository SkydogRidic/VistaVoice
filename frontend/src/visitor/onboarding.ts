/**
 * 游客端首次启动配置与“上次选择的景区”持久化。
 *
 * - ONBOARDED_KEY：用户在首次配置页选完景区 + 形象/声线/性格并点完成后写入；
 *   之后 APP 启动直接进入上次选择的景区，不再进入配置页。
 * - SELECTED_SCENE_KEY：上次进入/选择的景区，重开 APP 或重新登录都沿用。
 * 清除离线缓存（vv.cache.v1.* / vv-media-v1）不会清除这两个 key。
 */
export const ONBOARDED_KEY = 'vv.visitor.onboarded';
export const SELECTED_SCENE_KEY = 'vv.scene.selected';

export function isOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboarded(): void {
  try {
    localStorage.setItem(ONBOARDED_KEY, '1');
  } catch {
    /* localStorage 不可用时仍允许本次进入 */
  }
}

export function readSelectedScene(): string {
  try {
    return localStorage.getItem(SELECTED_SCENE_KEY) || '';
  } catch {
    return '';
  }
}

export function writeSelectedScene(sceneId: string): void {
  try {
    if (sceneId) localStorage.setItem(SELECTED_SCENE_KEY, sceneId);
  } catch {
    /* ignore */
  }
}

/** 是否已经完成过首次配置（景区 + 导游搭配）。 */
export function hasCompletedSetup(): boolean {
  return isOnboarded() && Boolean(readSelectedScene());
}
