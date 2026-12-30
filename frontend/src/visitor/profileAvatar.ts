export const PROFILE_AVATARS = [
  { id: 'ling', src: '/art/ling.webp', label: '灵山' },
  { id: 'bay', src: '/art/bay.webp', label: '太湖' },
  { id: 'nian', src: '/art/nian.webp', label: '拈花湾' },
  { id: 'album', src: '/art/album.webp', label: '禅意' },
] as const;

export type ProfileAvatarPreset = (typeof PROFILE_AVATARS)[number];
export type ProfileAvatarSelection =
  | { kind: 'preset'; id: string }
  | { kind: 'custom'; dataUrl: string };

const AVATAR_SIZE = 320;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

function isPresetId(value: string): value is ProfileAvatarPreset['id'] {
  return PROFILE_AVATARS.some((item) => item.id === value);
}

export function defaultProfileAvatar(): ProfileAvatarSelection {
  return { kind: 'preset', id: PROFILE_AVATARS[0].id };
}

export function profileAvatarKey(userId?: number): string {
  return userId ? `vv.visitor.avatar.${userId}` : '';
}

/** 读取某位游客在本机保存的头像；兼容旧版的纯预设 id（如 bay）。 */
export function readProfileAvatar(userId?: number): ProfileAvatarSelection {
  try {
    const key = profileAvatarKey(userId);
    const raw = key ? localStorage.getItem(key) : null;
    if (!raw) return defaultProfileAvatar();
    if (raw.startsWith('data:image/')) return { kind: 'custom', dataUrl: raw };
    try {
      const parsed = JSON.parse(raw) as { kind?: unknown; id?: unknown; dataUrl?: unknown };
      if (parsed.kind === 'custom' && typeof parsed.dataUrl === 'string' && parsed.dataUrl.startsWith('data:image/')) {
        return { kind: 'custom', dataUrl: parsed.dataUrl };
      }
      if (parsed.kind === 'preset' && typeof parsed.id === 'string' && isPresetId(parsed.id)) {
        return { kind: 'preset', id: parsed.id };
      }
    } catch {
      /* 旧版直接保存 'ling' / 'bay' 等字符串 */
    }
    if (isPresetId(raw)) return { kind: 'preset', id: raw };
  } catch {
    /* localStorage 不可用或内容损坏时回到默认头像 */
  }
  return defaultProfileAvatar();
}

export function saveProfileAvatar(userId: number, selection: ProfileAvatarSelection): boolean {
  try {
    localStorage.setItem(profileAvatarKey(userId), JSON.stringify(selection));
    return true;
  } catch {
    return false;
  }
}

export function profileAvatarSrc(selection: ProfileAvatarSelection): string {
  if (selection.kind === 'custom') return selection.dataUrl;
  return (PROFILE_AVATARS.find((item) => item.id === selection.id) ?? PROFILE_AVATARS[0]).src;
}

function loadProfileImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片无法读取'));
    image.src = url;
  });
}

/** 把用户照片居中裁成正方形并压缩成小尺寸 JPEG，避免 localStorage 被原图撑满。 */
export async function createProfileAvatarDataUrl(file: File): Promise<string> {
  const looksImage = file.type.startsWith('image/')
    || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name);
  if (!looksImage) throw new Error('请选择图片文件');
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('图片不能超过 15MB');

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadProfileImage(objectUrl);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) throw new Error('图片无法读取');

    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前设备不支持图片处理');

    context.fillStyle = '#fffdf8';
    context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    const sourceSize = Math.min(width, height);
    const sourceX = (width - sourceSize) / 2;
    const sourceY = (height - sourceSize) / 2;
    context.drawImage(image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, AVATAR_SIZE, AVATAR_SIZE);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    if (!dataUrl.startsWith('data:image/jpeg')) throw new Error('图片无法处理');
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
