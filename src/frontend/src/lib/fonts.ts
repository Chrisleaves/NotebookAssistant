import type { FontFamilyId, LanguageCode } from '@/api/types';

export interface FontFamilyOption {
  id: FontFamilyId;
  /** Localized display names */
  labels: Record<LanguageCode, string>;
  /** Short style tag */
  tags: Record<LanguageCode, string>;
  /** Localized sample characters rendered in the font itself */
  samples: Record<LanguageCode, string>;
  /** CSS font-family stack with graceful offline fallbacks */
  cssStack: string;
  /** Optional Google Fonts stylesheet URL(s) by locale (loaded lazily on demand with display=swap) */
  googleFontsUrl?: string;
  googleFontsByLocale?: Partial<Record<LanguageCode, string>>;
  /** Whether this font is fetched from Google Fonts when online */
  isGoogleFont?: boolean;
}

export const DEFAULT_FONT_FAMILY: FontFamilyId = 'songti';

export const FONT_FAMILY_OPTIONS: readonly FontFamilyOption[] = [
  {
    id: 'songti',
    labels: {
      'zh-CN': '宋体',
      'zh-TW': '宋體',
      en: 'Songti Serif',
      ja: '宋朝体',
    },
    tags: {
      'zh-CN': '默认 · 典雅衬线',
      'zh-TW': '預設 · 典雅襯線',
      en: 'Default · Classic Serif',
      ja: 'デフォルト · 明朝',
    },
    samples: {
      'zh-CN': '书山有路 Aa',
      'zh-TW': '書山有路 Aa',
      en: 'Editorial Aa',
      ja: '読書ノート Aa',
    },
    cssStack: "'Songti SC', 'STSong', 'SimSun', 'NSimSun', 'Yu Mincho', 'Noto Serif SC', Georgia, serif",
  },
  {
    id: 'noto-sans',
    labels: {
      'zh-CN': '思源黑体',
      'zh-TW': '思源黑體',
      en: 'Noto Sans',
      ja: 'Noto Sans',
    },
    tags: {
      'zh-CN': 'Google Fonts · 现代无衬线',
      'zh-TW': 'Google Fonts · 現代無襯線',
      en: 'Google Fonts · Modern Sans',
      ja: 'Google Fonts · ゴシック',
    },
    samples: {
      'zh-CN': '清晰屏显 Aa',
      'zh-TW': '清晰屏顯 Aa',
      en: 'Crisp Sans Aa',
      ja: '見やすい文字 Aa',
    },
    cssStack:
      "'Noto Sans SC', 'Noto Sans TC', 'Noto Sans JP', 'Yu Gothic UI', 'PingFang SC', 'Microsoft YaHei UI', sans-serif",
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600;700&display=swap',
    googleFontsByLocale: {
      'zh-TW':
        'https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;600;700&display=swap',
      ja: 'https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;600;700&display=swap',
    },
    isGoogleFont: true,
  },
  {
    id: 'noto-serif',
    labels: {
      'zh-CN': '思源宋体',
      'zh-TW': '思源宋體',
      en: 'Noto Serif',
      ja: 'Noto Serif',
    },
    tags: {
      'zh-CN': 'Google Fonts · 印刷衬线',
      'zh-TW': 'Google Fonts · 印刷襯線',
      en: 'Google Fonts · Editorial Serif',
      ja: 'Google Fonts · 明朝体',
    },
    samples: {
      'zh-CN': '温润书卷 Aa',
      'zh-TW': '溫潤書卷 Aa',
      en: 'Book Serif Aa',
      ja: '静かな明朝 Aa',
    },
    cssStack:
      "'Noto Serif SC', 'Noto Serif TC', 'Noto Serif JP', 'Yu Mincho', 'Songti SC', 'SimSun', Georgia, serif",
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;500;600;700&display=swap',
    googleFontsByLocale: {
      'zh-TW':
        'https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@400;500;600;700&display=swap',
      ja: 'https://fonts.googleapis.com/css2?family=Noto+Serif+JP:wght@400;500;600;700&display=swap',
    },
    isGoogleFont: true,
  },
  {
    id: 'yahei',
    labels: {
      'zh-CN': '微软雅黑',
      'zh-TW': '微軟雅黑',
      en: 'Microsoft YaHei',
      ja: 'Microsoft YaHei',
    },
    tags: {
      'zh-CN': '系统内置 · 锐利清晰',
      'zh-TW': '系統內建 · 銳利清晰',
      en: 'System · Crisp Windows UI',
      ja: 'システム · 標準UI',
    },
    samples: {
      'zh-CN': '简洁高效 Aa',
      'zh-TW': '簡潔高效 Aa',
      en: 'Clean UI Aa',
      ja: 'すっきり表示 Aa',
    },
    cssStack: "'Microsoft YaHei UI', 'Microsoft YaHei', 'Meiryo UI', 'PingFang SC', sans-serif",
  },
  {
    id: 'heiti',
    labels: {
      'zh-CN': '苹方 / 黑体',
      'zh-TW': '蘋方 / 黑體',
      en: 'PingFang / Heiti',
      ja: 'ゴシック体',
    },
    tags: {
      'zh-CN': '系统内置 · 极简无衬线',
      'zh-TW': '系統內建 · 極簡無襯線',
      en: 'System · Minimal Sans',
      ja: 'システム · モダン',
    },
    samples: {
      'zh-CN': '轻盈现代 Aa',
      'zh-TW': '輕盈現代 Aa',
      en: 'Minimal Aa',
      ja: 'モダン書体 Aa',
    },
    cssStack: "'PingFang SC', 'Hiragino Sans GB', 'Yu Gothic', 'SimHei', 'Microsoft YaHei', sans-serif",
  },
  {
    id: 'kaiti',
    labels: {
      'zh-CN': '楷体',
      'zh-TW': '楷體',
      en: 'KaiTi Script',
      ja: '楷書体',
    },
    tags: {
      'zh-CN': '系统内置 · 温润手写',
      'zh-TW': '系統內建 · 溫潤手寫',
      en: 'System · Calligraphy',
      ja: 'システム · 楷書',
    },
    samples: {
      'zh-CN': '笔墨生花 Aa',
      'zh-TW': '筆墨生花 Aa',
      en: 'Calligraphy Aa',
      ja: '筆文字風 Aa',
    },
    cssStack: "'Kaiti SC', 'STKaiti', 'KaiTi', 'BiauKai', 'DFKai-SB', Georgia, serif",
  },
  {
    id: 'fangsong',
    labels: {
      'zh-CN': '仿宋',
      'zh-TW': '仿宋',
      en: 'FangSong',
      ja: '仿宋',
    },
    tags: {
      'zh-CN': '系统内置 · 清雅古籍',
      'zh-TW': '系統內建 · 清雅古籍',
      en: 'System · Formal Serif',
      ja: 'システム · 典雅',
    },
    samples: {
      'zh-CN': '清雅公文 Aa',
      'zh-TW': '清雅公文 Aa',
      en: 'Classic Print',
      ja: '端正な書体 Aa',
    },
    cssStack: "'FangSong', 'STFangsong', 'FangSong_GB2312', 'Noto Serif SC', Georgia, serif",
  },
  {
    id: 'lxgw-wenkai',
    labels: {
      'zh-CN': '霞鹜文楷',
      'zh-TW': '霞鶩文楷',
      en: 'LXGW WenKai',
      ja: 'LXGW WenKai',
    },
    tags: {
      'zh-CN': 'Google Fonts · 开源手写体',
      'zh-TW': 'Google Fonts · 開源手寫體',
      en: 'Google Fonts · Handcrafted',
      ja: 'Google Fonts · 筆記体',
    },
    samples: {
      'zh-CN': '护眼手记 Aa',
      'zh-TW': '護眼手記 Aa',
      en: 'Warm Notes Aa',
      ja: 'やさしい手記 Aa',
    },
    cssStack: "'LXGW WenKai TC', 'LXGW WenKai', 'Kaiti SC', 'KaiTi', 'STKaiti', Georgia, serif",
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC:wght@400;700&display=swap',
    isGoogleFont: true,
  },
  {
    id: 'inter',
    labels: {
      'zh-CN': 'Inter',
      'zh-TW': 'Inter',
      en: 'Inter',
      ja: 'Inter',
    },
    tags: {
      'zh-CN': 'Google Fonts · 旗舰 UI',
      'zh-TW': 'Google Fonts · 旗艦 UI',
      en: 'Google Fonts · Flagship UI',
      ja: 'Google Fonts · UI向け',
    },
    samples: {
      'zh-CN': 'Modern UI 123',
      'zh-TW': 'Modern UI 123',
      en: 'Modern UI 123',
      ja: 'Modern UI 123',
    },
    cssStack:
      "'Inter', 'Noto Sans SC', 'Noto Sans JP', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif",
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
    isGoogleFont: true,
  },
  {
    id: 'roboto',
    labels: {
      'zh-CN': 'Roboto',
      'zh-TW': 'Roboto',
      en: 'Roboto',
      ja: 'Roboto',
    },
    tags: {
      'zh-CN': 'Google Fonts · 经典现代',
      'zh-TW': 'Google Fonts · 經典現代',
      en: 'Google Fonts · Geometric Sans',
      ja: 'Google Fonts · 定番',
    },
    samples: {
      'zh-CN': 'Clean Tech 123',
      'zh-TW': 'Clean Tech 123',
      en: 'Clean Tech 123',
      ja: 'Clean Tech 123',
    },
    cssStack:
      "'Roboto', 'Noto Sans SC', 'Noto Sans JP', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif",
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&display=swap',
    isGoogleFont: true,
  },
];

export const VALID_FONT_FAMILY_IDS: readonly FontFamilyId[] = FONT_FAMILY_OPTIONS.map(
  (item) => item.id
);

const FONT_MAP: Record<FontFamilyId, FontFamilyOption> = Object.fromEntries(
  FONT_FAMILY_OPTIONS.map((item) => [item.id, item])
) as Record<FontFamilyId, FontFamilyOption>;

export function isValidFontFamily(value: unknown): value is FontFamilyId {
  return typeof value === 'string' && value in FONT_MAP;
}

export function getFontFamilyOption(id: FontFamilyId): FontFamilyOption {
  return FONT_MAP[id] ?? FONT_MAP[DEFAULT_FONT_FAMILY];
}

function injectStylesheetOnce(linkId: string, href: string, kind: 'active' | 'preview' = 'active'): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(linkId)) return;
  const link = document.createElement('link');
  link.id = linkId;
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.naGfontKind = kind;
  document.head.appendChild(link);
}

/**
 * Lazily injects a non-blocking Google Fonts <link> stylesheet only when needed.
 * Also loads JP / TC variants for Noto fonts when switching to Japanese / Traditional Chinese.
 */
export function ensureGoogleFontLoaded(id: FontFamilyId, language: LanguageCode = 'zh-CN'): void {
  if (typeof document === 'undefined') return;
  const opt = getFontFamilyOption(id);
  if (opt.googleFontsUrl) {
    injectStylesheetOnce(`na-gfont-${opt.id}`, opt.googleFontsUrl, 'active');
  }
  const localeUrl = opt.googleFontsByLocale?.[language];
  if (localeUrl) {
    injectStylesheetOnce(`na-gfont-${opt.id}-${language}`, localeUrl, 'active');
  }
}

/**
 * Preload tiny character-subset Google Fonts stylesheets for the Settings preview grid,
 * returning a cleanup callback that removes preview-only <link> nodes on modal close.
 */
export function preloadGoogleFontPreviews(language: LanguageCode = 'zh-CN'): () => void {
  if (typeof document === 'undefined') return () => {};
  const injectedIds: string[] = [];
  for (const opt of FONT_FAMILY_OPTIONS) {
    const baseHref = opt.googleFontsByLocale?.[language] ?? opt.googleFontsUrl;
    if (!baseHref) continue;
    const rawSample = `${opt.labels[language] ?? ''}${opt.samples[language] ?? ''}`;
    const uniqueChars = Array.from(new Set(rawSample.replace(/\s+/g, ''))).join('');
    const previewHref = uniqueChars
      ? `${baseHref}${baseHref.includes('?') ? '&' : '?'}text=${encodeURIComponent(uniqueChars)}`
      : baseHref;
    const linkId = `na-gfont-preview-${opt.id}-${language}`;
    if (!document.getElementById(linkId)) {
      injectStylesheetOnce(linkId, previewHref, 'preview');
      injectedIds.push(linkId);
    }
  }
  return () => {
    for (const id of injectedIds) {
      document.getElementById(id)?.remove();
    }
  };
}

export function applyFontFamilyToDom(fontFamily: FontFamilyId, language: LanguageCode = 'zh-CN'): void {
  if (typeof document === 'undefined') return;
  const opt = getFontFamilyOption(fontFamily);
  // Evict previously active Google Font stylesheets so switching CJK fonts does not accumulate 20-60 MB in RAM
  const keepIds = new Set<string>([`na-gfont-${opt.id}`, `na-gfont-${opt.id}-${language}`]);
  const existingLinks = document.querySelectorAll<HTMLLinkElement>('link[data-na-gfont-kind="active"]');
  existingLinks.forEach((el) => {
    if (!keepIds.has(el.id)) {
      el.remove();
    }
  });
  ensureGoogleFontLoaded(opt.id, language);
  document.documentElement.setAttribute('data-font-family', opt.id);
  document.documentElement.style.setProperty('--font-sans', opt.cssStack);
}
