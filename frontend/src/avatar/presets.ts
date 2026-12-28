export interface AvatarPreset {
  /** 存入 avatar_config.appearance 的稳定标识。 */
  id: string;
  /** 用于兼容旧数据里出现过的 appearance 值。 */
  aliases: string[];
  /** 卡片标题（官方模型名）。 */
  title: string;
  /** 选中该形象时推荐预填的名称。 */
  defaultName: string;
  gender: '女' | '男';
  style: string;
  description: string;
  outfit: string;
  speed: number;
  modelUrl: string;
  previewUrl: string;
  welcomeText: (areaName: string) => string;
}

/**
 * 内置数字人形象。模型文件受 Live2D 的 Free Material License 约束，
 * 不随仓库提交；由根目录的 download-avatar-models.ps1 下载到被 .gitignore 的
 * public/avatar/live2d/models 和 previews 目录。
 */
export const AVATAR_PRESETS: AvatarPreset[] = [
  {
    id: 'builtin://haru',
    aliases: ['builtin://chan-yi-guide', 'haru', 'haru-greeter', 'haru_greeter'],
    title: 'Haru',
    defaultName: '小娟',
    gender: '女',
    style: '职业接待',
    description: '深色制服，职业接待气质，适合正式、稳妥的讲解场景。',
    outfit: '深色接待制服',
    speed: 1.0,
    modelUrl: '/avatar/live2d/models/haru/haru_greeter_t05.model3.json',
    previewUrl: '/avatar/live2d/previews/haru.jpg',
    welcomeText: (area) => `你好呀，我是${area}的 AI 导游小娟。想先了解哪一处景点，或者要我帮你排一条路线？`,
  },
  {
    id: 'builtin://hiyori',
    aliases: ['hiyori', 'hiyori-free', 'hiyori-free-t08'],
    title: 'Hiyori',
    defaultName: '日和',
    gender: '女',
    style: '亲和导览',
    description: '米色针织开衫，亲切、轻松，适合亲子与休闲游览场景。',
    outfit: '米色学院风针织开衫',
    speed: 1.05,
    modelUrl: '/avatar/live2d/models/hiyori/hiyori_free_t08.model3.json',
    previewUrl: '/avatar/live2d/previews/hiyori.jpg',
    welcomeText: (area) => `你好呀，我是${area}的 AI 导游日和。想先了解哪一处景点，或者要我帮你规划路线？`,
  },
  {
    id: 'builtin://natori',
    aliases: ['natori', 'natori-jin', 'natori-pro'],
    title: 'Natori',
    defaultName: '名执',
    gender: '男',
    style: '正式司仪',
    description: '深色西装礼服，沉稳正式，适合礼仪接待和正式讲解场景。',
    outfit: '深色礼服西装',
    speed: 0.95,
    modelUrl: '/avatar/live2d/models/natori/natori_pro_t06.model3.json',
    previewUrl: '/avatar/live2d/previews/natori.jpg',
    welcomeText: (area) => `您好，我是${area}的 AI 导游名执。想先了解哪一处景点，或者需要我帮您规划路线？`,
  },
  {
    id: 'builtin://mark',
    aliases: ['mark', 'mark-kun', 'mark-free'],
    title: 'Mark',
    defaultName: '马克',
    gender: '男',
    style: '卡通讲解',
    description: '红色连帽衫，活泼卡通风格，适合轻松、趣味化的导览场景。',
    outfit: '红色连帽衫',
    speed: 1.05,
    modelUrl: '/avatar/live2d/models/mark/mark_free_t04.model3.json',
    previewUrl: '/avatar/live2d/previews/mark.jpg',
    welcomeText: (area) => `嗨，我是${area}的 AI 导游马克！想先了解哪一处景点，或者要我帮你推荐一条路线呀？`,
  },
];

export const DEFAULT_AVATAR_PRESET = AVATAR_PRESETS[0];

export function resolveAvatarPreset(appearance?: string | null): AvatarPreset {
  const value = String(appearance || '').trim().toLowerCase();
  if (value) {
    const found = AVATAR_PRESETS.find((preset) =>
      [preset.id, preset.title, ...preset.aliases].some((item) => item.toLowerCase() === value));
    if (found) return found;
    // 兼容旧库里可能存过的模型路径或自定义标识。
    if (value.includes('hiyori')) return AVATAR_PRESETS[1];
    if (value.includes('natori') || value.includes('jin')) return AVATAR_PRESETS[2];
    if (value.includes('mark')) return AVATAR_PRESETS[3];
  }
  return DEFAULT_AVATAR_PRESET;
}
