import type { Cubism4InternalModel } from 'pixi-live2d-display/cubism4';
import type { AvatarState, Emotion } from './types';

export const XIAOJUAN = '/avatar/live2d/xiaojuan/xiaojuan.model3.json';

/** Apply expressions after motion, gaze and automatic breath, just before Cubism draws. */
export function bindXiaojuan(
  internal: Cubism4InternalModel,
  canvas: HTMLCanvasElement,
  read: () => { state: AvatarState; emotion: Emotion; mouth: number },
) {
  const m = internal.coreModel;
  let tilt = 0, gaze = 0, brow = 0, smile = 0, arm = 0, lids = 1;
  let last = performance.now();
  canvas.dataset.character = 'xiaojuan';
  internal.on('beforeModelUpdate', () => {
    const { state, emotion, mouth } = read();
    const now = performance.now();
    const weight = 1 - Math.exp(-Math.min(100, now - last) / 165);
    last = now;
    const ease = (value: number, target: number) => value + weight * (target - value);
    const thinking = state === 'thinking' || state === 'rendering' || emotion === 'thinking';
    const listening = state === 'listening';
    const happy = emotion === 'happy', concerned = emotion === 'sad';
    tilt = ease(tilt, listening ? 5 : thinking ? -4 : concerned ? 3 : 0);
    gaze = ease(gaze, thinking ? 0.85 : listening ? -0.35 : 0);
    brow = ease(brow, thinking ? -0.76 : listening || concerned ? 0.8 : happy ? 0.45 : 0);
    smile = ease(smile, happy ? 0.72 : concerned || thinking ? -1.2 : 0);
    lids = ease(lids, happy ? 0.78 : concerned ? 0.86 : 1);
    arm = ease(arm, listening || concerned ? -0.7 : happy ? 0.42 : 0);
    m.addParameterValueById('ParamAngleZ', tilt);
    m.addParameterValueById('ParamEyeBallX', gaze);
    m.addParameterValueById('ParamBrowY', brow);
    m.addParameterValueById('ParamMouthForm', smile);
    m.addParameterValueById('ParamArmL', arm);
    for (const id of ['ParamEyeLOpen', 'ParamEyeROpen']) {
      m.setParameterValueById(id, m.getParameterValueById(id) * lids);
    }
    m.setParameterValueById('ParamMouthOpenY', state === 'speaking' ? mouth : 0);
  });
}
