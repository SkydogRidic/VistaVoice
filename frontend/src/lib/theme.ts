import { useEffect } from 'react';
import type { CSSProperties } from 'react';
import { mediaUrl } from '../api/http';

export type Theme = 'visitor' | 'admin';

/** 切换全局主题（body[data-theme]），页面卸载时恢复 visitor。 */
export function useTheme(theme: Theme) {
  useEffect(() => {
    document.body.dataset.theme = theme;
    return () => {
      document.body.dataset.theme = 'visitor';
    };
  }, [theme]);
}

function hexToRgb(color: string): [number, number, number] | null {
  const matched = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!matched) return null;
  const value = parseInt(matched[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mix(color: string, target: [number, number, number], ratio: number): string {
  const rgb = hexToRgb(color);
  if (!rgb) return color;
  const merged = rgb.map((channel, index) =>
    Math.round(channel + (target[index] - channel) * ratio));
  return `#${merged.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * 景区背景与主题色 -> 游客端 CSS 变量。
 * 没有配置背景/主题色时不设置变量，沿用内置通用背景与默认主题。
 */
export function sceneThemeStyle(scene: { background_url?: string; theme_color?: string } | null): CSSProperties {
  if (!scene) return {};
  const style: Record<string, string> = {};
  if (scene.background_url) {
    style['--landscape'] = `url("${mediaUrl(scene.background_url)}")`;
  }
  if (scene.theme_color && hexToRgb(scene.theme_color)) {
    style['--pine'] = scene.theme_color;
    style['--pine-dk'] = mix(scene.theme_color, [0, 0, 0], 0.22);
    style['--pine-soft'] = mix(scene.theme_color, [255, 255, 255], 0.88);
    style['--leaf'] = mix(scene.theme_color, [255, 255, 255], 0.35);
  }
  return style as CSSProperties;
}
