import type { DeckThemePreset } from '@/api/types';

export interface ThemeVisualStyle {
  id: DeckThemePreset;
  label: string;
  swatch: string;
  canvasBg: string;
  coverBg: string;
  titleColor: string;
  subtitleColor: string;
  bodyColor: string;
  accentBar: string;
  accentText: string;
  cardBg: string;
  cardBorder: string;
  tableHeaderBg: string;
  isDarkSlide: boolean;
}

export const DECK_THEMES: Record<DeckThemePreset, ThemeVisualStyle> = {
  'clean-editorial': {
    id: 'clean-editorial',
    label: '学术素雅',
    swatch: '#2563EB',
    canvasBg: 'bg-[#FFFFFF] text-[#1E293B]',
    coverBg: 'bg-gradient-to-br from-[#F8FAFC] via-[#EFF6FF] to-[#FFFFFF] text-[#0F172A]',
    titleColor: 'text-[#0F172A]',
    subtitleColor: 'text-[#475569]',
    bodyColor: 'text-[#334155]',
    accentBar: 'bg-[#2563EB]',
    accentText: 'text-[#1D4ED8]',
    cardBg: 'bg-[#F8FAFC]',
    cardBorder: 'border-[#E2E8F0]',
    tableHeaderBg: 'bg-[#EFF6FF] text-[#1E3A8A]',
    isDarkSlide: false,
  },
  'modern-slate': {
    id: 'modern-slate',
    label: '商务深蓝',
    swatch: '#0F172A',
    canvasBg: 'bg-[#111827] text-[#F1F5F9]',
    coverBg: 'bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#172554] text-[#F8FAFC]',
    titleColor: 'text-[#F8FAFC]',
    subtitleColor: 'text-[#94A3B8]',
    bodyColor: 'text-[#CBD5E1]',
    accentBar: 'bg-[#38BDF8]',
    accentText: 'text-[#38BDF8]',
    cardBg: 'bg-[#1E293B]/90',
    cardBorder: 'border-[#334155]',
    tableHeaderBg: 'bg-[#1E3A5F] text-[#E0F2FE]',
    isDarkSlide: true,
  },
  'minimal-warm': {
    id: 'minimal-warm',
    label: '暖白极简',
    swatch: '#B45309',
    canvasBg: 'bg-[#FFFDF9] text-[#292524]',
    coverBg: 'bg-gradient-to-br from-[#FFFBEB] via-[#FEF3C7]/40 to-[#FFFDF9] text-[#1C1917]',
    titleColor: 'text-[#1C1917]',
    subtitleColor: 'text-[#57534E]',
    bodyColor: 'text-[#44403C]',
    accentBar: 'bg-[#B45309]',
    accentText: 'text-[#B45309]',
    cardBg: 'bg-[#FAF6EF]',
    cardBorder: 'border-[#E7E0D3]',
    tableHeaderBg: 'bg-[#FEF3C7]/70 text-[#78350F]',
    isDarkSlide: false,
  },
};
