import { createContext, useContext } from 'react';
import type { GuideComboInput, GuideConfig, GuideOptions, Scene } from '../api/types';
import type { Guide } from './portalGuide';

export interface VisitorContextValue {
  scenes: Scene[];
  scene: Scene | null;
  /** PR15 桌面景区页“选择讲解员”的本机预览搭配（仅浏览器桌面使用）；原生端为空。 */
  portalGuide?: Guide;
  sessionId: string;
  setSceneId: (areaId: string) => void;
  reloadScenes: () => void;
  scenesLoading: boolean;
  /** 当前景区生效的“我的导游”组合（登录为账号配置，匿名为本机临时选择/景区默认） */
  guide: GuideConfig | null;
  guideOptions: GuideOptions | null;
  guideBusy: boolean;
  /** 保存当前景区的导游搭配；成功返回 true（首次配置页据此决定是否进入景区）。 */
  applyGuide: (combo: GuideComboInput) => Promise<boolean>;
  reloadGuide: () => void;
}

export const VisitorContext = createContext<VisitorContextValue | null>(null);

export function useVisitor(): VisitorContextValue {
  const ctx = useContext(VisitorContext);
  if (!ctx) throw new Error('useVisitor 必须在游客端布局内使用');
  return ctx;
}
