import { createPlaceholderAvatar } from './placeholder';
import { createLive2dAvatar } from './live2d';
import type { DigitalHumanAdapter, DigitalHumanFactory } from './types';

/**
 * 数字人渲染器注册表。
 *
 * 接入新的数字人方案：
 * 1. 新建 `src/avatar/your-provider.ts`，实现 `DigitalHumanAdapter`；
 * 2. 在下方 `providers` 中注册；
 * 3. 通过 `VITE_DIGITAL_HUMAN`、运行时 `writeRuntimeKind(...)` 或
 *    `createDigitalHuman(...)` 切换。
 *
 * 业务组件只依赖接口，不感知具体方案。
 */
const providers: Record<string, DigitalHumanFactory> = {
  placeholder: (options) => createPlaceholderAvatar({ speed: options.speed }),
  live2d: (options) => createLive2dAvatar({
    modelUrl: options.modelUrl, quality: options.quality,
  }),
};

/** 运行时切换用的 localStorage key，优先级低于显式传入的 kind。 */
const KIND_STORAGE_KEY = 'xj.dh.kind';

export interface DigitalHumanKindInfo {
  kind: string;
  label: string;
  note: string;
}

export const DIGITAL_HUMAN_KINDS: DigitalHumanKindInfo[] = [
  { kind: 'placeholder', label: '内置 Canvas 占位讲解员', note: '零依赖、离线可用，用于跑通链路' },
  { kind: 'live2d', label: 'Live2D 数字人', note: '内置多种官方示例形象；自动眨眼/呼吸/物理与动作，TTS 驱动口型' },
];

export function readRuntimeKind(): string | null {
  try {
    const value = window.localStorage.getItem(KIND_STORAGE_KEY);
    // 旧版本在游客浏览器里存过 light2d；旧 27 层模型手臂错位，统一迁移到新 Live2D。
    if (value === 'light2d') return 'live2d';
    return value && providers[value] ? value : null;
  } catch {
    return null;
  }
}

export function writeRuntimeKind(kind: string | null): void {
  try {
    if (kind) window.localStorage.setItem(KIND_STORAGE_KEY, kind);
    else window.localStorage.removeItem(KIND_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * 解析最终生效的渲染器：显式入参 > 运行时切换 > 环境变量 > 自动（Live2D）。
 */
export function resolveDigitalHumanKind(kind?: string): string {
  const requested = kind ?? readRuntimeKind() ?? (import.meta.env.VITE_DIGITAL_HUMAN as string | undefined);
  if (requested && requested !== 'auto' && providers[requested]) return requested;
  if (!requested || requested === 'auto') return 'live2d';
  return 'placeholder';
}

export function digitalHumanKindLabel(kind: string): string {
  return DIGITAL_HUMAN_KINDS.find((item) => item.kind === kind)?.label ?? kind;
}

export function registerDigitalHuman(kind: string, factory: DigitalHumanFactory): void {
  providers[kind] = factory;
}

export function listDigitalHumans(): string[] {
  return Object.keys(providers);
}

export function createDigitalHuman(
  kind?: string,
  options: { speed?: number; modelUrl?: string; quality?: 'low' | 'high' } = {},
): DigitalHumanAdapter {
  const requested = kind ?? readRuntimeKind() ?? (import.meta.env.VITE_DIGITAL_HUMAN as string | undefined);
  const resolved = requested && requested !== 'auto'
    ? requested
    : 'live2d';
  const factory = providers[resolved] ?? providers.placeholder;
  if (!factory) throw new Error('没有可用的数字人渲染器');
  if (!providers[resolved] && resolved !== 'placeholder') {
    console.warn(`[digital-human] 未注册的渲染器 "${resolved}"，已回退到 placeholder`);
  }
  return factory({
    speed: options.speed ?? 1, modelUrl: options.modelUrl, quality: options.quality,
  });
}
