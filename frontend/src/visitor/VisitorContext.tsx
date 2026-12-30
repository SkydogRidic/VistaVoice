import { createContext, useContext } from 'react';
import type { Scene } from '../api/types';
import type { Guide } from './guide';

export interface VisitorContextValue {
  scenes: Scene[];
  scene: Scene | null;
  guide?: Guide;
  sessionId: string;
  setSceneId: (areaId: string) => void;
  reloadScenes: () => void;
  scenesLoading: boolean;
}

export const VisitorContext = createContext<VisitorContextValue | null>(null);

export function useVisitor(): VisitorContextValue {
  const ctx = useContext(VisitorContext);
  if (!ctx) throw new Error('useVisitor 必须在游客端布局内使用');
  return ctx;
}
