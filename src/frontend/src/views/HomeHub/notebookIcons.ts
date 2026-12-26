import {
  BookOpen,
  Briefcase,
  Cpu,
  FlaskConical,
  GraduationCap,
  Layers,
  type LucideIcon,
} from 'lucide-react';

export const DEFAULT_NOTEBOOK_ACCENT = '#47728A';

export const NOTEBOOK_ICONS: Array<{ id: string; label: string; icon: LucideIcon }> = [
  { id: 'book-open', label: '研读', icon: BookOpen },
  { id: 'cpu', label: '技术', icon: Cpu },
  { id: 'layers', label: '架构', icon: Layers },
  { id: 'flask-conical', label: '实验', icon: FlaskConical },
  { id: 'briefcase', label: '项目', icon: Briefcase },
  { id: 'graduation-cap', label: '学术', icon: GraduationCap },
];

export interface NotebookCoverPreset {
  id: string;
  name: string;
  url: string;
}

export const NOTEBOOK_COVERS: readonly NotebookCoverPreset[] = [
  { id: 'china-guilin', name: '中国 · 桂林山水', url: '/covers/china-guilin.jpg' },
  { id: 'usa-yosemite', name: '美国 · 优胜美地', url: '/covers/usa-yosemite.jpg' },
  { id: 'japan-fuji', name: '日本 · 富士山樱', url: '/covers/japan-fuji.jpg' },
  { id: 'switzerland-alps', name: '瑞士 · 阿尔卑斯', url: '/covers/switzerland-alps.jpg' },
  { id: 'norway-fjord', name: '挪威 · 静谧峡湾', url: '/covers/norway-fjord.jpg' },
] as const;

const LEGACY_COVER_URL_MAP: Record<string, string> = {
  '/covers/misty-sea.jpg': '/covers/china-guilin.jpg',
  '/covers/snowy-pines.jpg': '/covers/usa-yosemite.jpg',
  '/covers/bamboo-stream.jpg': '/covers/japan-fuji.jpg',
  '/covers/cloud-lake.jpg': '/covers/switzerland-alps.jpg',
  '/covers/dawn-meadow.jpg': '/covers/norway-fjord.jpg',
};

export const DEFAULT_NOTEBOOK_COVER = NOTEBOOK_COVERS[0].url;

export function isPresetNotebookCover(url?: string | null): boolean {
  if (!url) return false;
  const mapped = LEGACY_COVER_URL_MAP[url.trim()] ?? url.trim();
  return NOTEBOOK_COVERS.some((item) => item.url === mapped);
}

/**
 * Resolves the cover image URL for a notebook card.
 * Legacy preset URLs seamlessly map to the 5 HD world-landmark scenic covers.
 */
export function resolveNotebookCover(coverImage?: string | null, seed?: string): string {
  const trimmed = coverImage?.trim();
  if (trimmed) return LEGACY_COVER_URL_MAP[trimmed] ?? trimmed;
  if (!seed) return DEFAULT_NOTEBOOK_COVER;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return NOTEBOOK_COVERS[hash % NOTEBOOK_COVERS.length].url;
}

/**
 * Center-crops and compresses a user-uploaded cover image into a lightweight JPEG data URL
 * (720×320, ~25 KB) so custom covers persist cleanly offline across Tauri & browser runtimes.
 */
export async function compressCoverImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择 PNG / JPG / WebP 格式的图片文件');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('图片体积超过 12 MB，请选择更小的封皮图片');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地图片失败'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') return rawDataUrl;

  const canvas = document.createElement('canvas');
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = rawDataUrl;
    });

    const targetW = 720;
    const targetH = 320;
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法初始化图片压缩画布');

    const srcRatio = img.width / Math.max(1, img.height);
    const dstRatio = targetW / targetH;
    let sx = 0;
    let sy = 0;
    let sw = img.width;
    let sh = img.height;

    if (srcRatio > dstRatio) {
      sw = img.height * dstRatio;
      sx = (img.width - sw) / 2;
    } else {
      sh = img.width / dstRatio;
      sy = (img.height - sh) / 2;
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch (err) {
    throw err instanceof Error ? err : new Error('封皮图片处理失败，请更换图片重试');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function getNotebookIcon(id: string): LucideIcon {
  return NOTEBOOK_ICONS.find((item) => item.id === id)?.icon || BookOpen;
}
