import { memo, useId } from 'react';
import type { StudioArtifactType } from '@/api/types';
import { cn } from '@/lib/utils';

export type StudioVisualKind = 'report' | 'deck' | 'concept' | 'quiz' | 'mindmap';

export function resolveStudioVisualKind(
  artifactType: StudioArtifactType,
  cardsMode?: string | null
): StudioVisualKind {
  if (artifactType === 'report') return 'report';
  if (artifactType === 'deck') return 'deck';
  if (artifactType === 'mindmap') return 'mindmap';
  if (cardsMode === 'quiz') return 'quiz';
  return 'concept';
}

interface StudioKindIconProps {
  kind: StudioVisualKind;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'h-6 w-6 rounded-lg',
  sm: 'h-7 w-7 rounded-lg',
  md: 'h-10 w-10 rounded-xl',
};

const ICON_SVG_SIZE: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'h-3.5 w-3.5',
  sm: 'h-4 w-4',
  md: 'h-[22px] w-[22px]',
};

const TILE_THEME: Record<StudioVisualKind, string> = {
  report:
    'border-[#47728A]/25 bg-gradient-to-br from-[#EDF5F9] via-[#F7FBFD] to-[#E1EEF5] dark:border-[#7EB2CC]/30 dark:from-[#1B313E] dark:to-[#162630]',
  deck:
    'border-[#C47C2C]/25 bg-gradient-to-br from-[#FDF5EA] via-[#FFFBF5] to-[#F7E7D0] dark:border-[#E5A75A]/30 dark:from-[#362819] dark:to-[#271D12]',
  concept:
    'border-[#2B7B6F]/25 bg-gradient-to-br from-[#EAF6F3] via-[#F6FCFA] to-[#D9EFEA] dark:border-[#5EC2B2]/30 dark:from-[#17322E] dark:to-[#122522]',
  quiz:
    'border-[#51639E]/25 bg-gradient-to-br from-[#EEF1FA] via-[#F8F9FD] to-[#E0E6F6] dark:border-[#8D9FD6]/30 dark:from-[#1F253D] dark:to-[#171C2E]',
  mindmap:
    'border-[#6C5CA8]/25 bg-gradient-to-br from-[#F2EFFB] via-[#FAF8FE] to-[#E5DEF8] dark:border-[#A495DB]/30 dark:from-[#27213B] dark:to-[#1D182D]',
};

/**
 * Refined layered duotone vector emblems shared 1:1 between "Studio 生成" cards
 * and "Studio 产物" list rows so every artifact visually matches its generator.
 */
export const StudioKindIcon = memo(function StudioKindIcon({
  kind,
  size = 'md',
  className,
}: StudioKindIconProps) {
  const uid = useId().replace(/:/g, '');
  const g1 = `sk-g1-${kind}-${uid}`;
  const g2 = `sk-g2-${kind}-${uid}`;

  return (
    <span
      data-testid={`studio-kind-icon-${kind}`}
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center border shadow-subtle',
        SIZE_CLASSES[size],
        TILE_THEME[kind],
        className
      )}
    >
      {kind === 'report' && (
        <svg viewBox="0 0 24 24" fill="none" className={ICON_SVG_SIZE[size]}>
          <defs>
            <linearGradient id={g1} x1="4" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#5D8DA6" />
              <stop offset="100%" stopColor="#355B70" />
            </linearGradient>
            <linearGradient id={g2} x1="14" y1="3" x2="20" y2="9" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#9BC2D6" />
              <stop offset="100%" stopColor="#6E9CB3" />
            </linearGradient>
          </defs>
          <path
            d="M6.5 3h7.2L19 8.3V19a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"
            fill={`url(#${g1})`}
            fillOpacity="0.16"
            stroke={`url(#${g1})`}
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path d="M13.5 3v4.2a1.3 1.3 0 0 0 1.3 1.3H19" fill={`url(#${g2})`} fillOpacity="0.4" stroke={`url(#${g1})`} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M8 12.2h8M8 15.6h5.6" stroke={`url(#${g1})`} strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="9.2" cy="8.5" r="1.15" fill={`url(#${g1})`} />
        </svg>
      )}

      {kind === 'deck' && (
        <svg viewBox="0 0 24 24" fill="none" className={ICON_SVG_SIZE[size]}>
          <defs>
            <linearGradient id={g1} x1="3" y1="4" x2="21" y2="18" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#D68B34" />
              <stop offset="100%" stopColor="#A65E18" />
            </linearGradient>
          </defs>
          <rect
            x="3"
            y="4.5"
            width="18"
            height="12"
            rx="2.4"
            fill={`url(#${g1})`}
            fillOpacity="0.16"
            stroke={`url(#${g1})`}
            strokeWidth="1.65"
          />
          <path d="M12 16.5v3.2M8.5 20h7" stroke={`url(#${g1})`} strokeWidth="1.65" strokeLinecap="round" />
          <rect x="6.5" y="10.8" width="2.4" height="3.2" rx="0.7" fill={`url(#${g1})`} />
          <rect x="10.8" y="8.4" width="2.4" height="5.6" rx="0.7" fill={`url(#${g1})`} fillOpacity="0.75" />
          <rect x="15.1" y="7.2" width="2.4" height="6.8" rx="0.7" fill={`url(#${g1})`} />
        </svg>
      )}

      {kind === 'concept' && (
        <svg viewBox="0 0 24 24" fill="none" className={ICON_SVG_SIZE[size]}>
          <defs>
            <linearGradient id={g1} x1="4" y1="5" x2="20" y2="20" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3B9A8C" />
              <stop offset="100%" stopColor="#23685E" />
            </linearGradient>
          </defs>
          <rect
            x="6.2"
            y="4.2"
            width="13.8"
            height="11.2"
            rx="2.3"
            fill={`url(#${g1})`}
            fillOpacity="0.14"
            stroke={`url(#${g1})`}
            strokeWidth="1.45"
            strokeOpacity="0.65"
          />
          <rect
            x="4"
            y="8.4"
            width="14.2"
            height="11.4"
            rx="2.4"
            fill="hsl(var(--surface-elevated))"
            stroke={`url(#${g1})`}
            strokeWidth="1.7"
          />
          <path d="M7.3 12.6h7.6M7.3 15.8h4.8" stroke={`url(#${g1})`} strokeWidth="1.65" strokeLinecap="round" />
          <circle cx="15.1" cy="15.8" r="1.2" fill={`url(#${g1})`} />
        </svg>
      )}

      {kind === 'quiz' && (
        <svg viewBox="0 0 24 24" fill="none" className={ICON_SVG_SIZE[size]}>
          <defs>
            <linearGradient id={g1} x1="4" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#6378BD" />
              <stop offset="100%" stopColor="#3E4F8C" />
            </linearGradient>
          </defs>
          <rect
            x="4.2"
            y="3.8"
            width="15.6"
            height="16.4"
            rx="2.8"
            fill={`url(#${g1})`}
            fillOpacity="0.15"
            stroke={`url(#${g1})`}
            strokeWidth="1.65"
          />
          <path
            d="M7.6 9.2l1.4 1.4 2.7-2.8"
            stroke={`url(#${g1})`}
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M13.5 9.4h3.2" stroke={`url(#${g1})`} strokeWidth="1.65" strokeLinecap="round" />
          <circle cx="9.2" cy="14.9" r="1.4" stroke={`url(#${g1})`} strokeWidth="1.5" />
          <path d="M13.5 14.9h3.2" stroke={`url(#${g1})`} strokeWidth="1.65" strokeLinecap="round" />
        </svg>
      )}

      {kind === 'mindmap' && (
        <svg viewBox="0 0 24 24" fill="none" className={ICON_SVG_SIZE[size]}>
          <defs>
            <linearGradient id={g1} x1="3" y1="4" x2="21" y2="20" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#8270C4" />
              <stop offset="100%" stopColor="#554493" />
            </linearGradient>
          </defs>
          <path
            d="M8.4 12C11.5 12 11.2 6.8 15 6.8M8.4 12h6.6M8.4 12c3.1 0 2.8 5.2 6.6 5.2"
            stroke={`url(#${g1})`}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <circle cx="6.2" cy="12" r="2.6" fill={`url(#${g1})`} fillOpacity="0.24" stroke={`url(#${g1})`} strokeWidth="1.65" />
          <circle cx="17.2" cy="6.8" r="2.1" fill={`url(#${g1})`} />
          <circle cx="17.6" cy="12" r="2.1" fill={`url(#${g1})`} fillOpacity="0.72" />
          <circle cx="17.2" cy="17.2" r="2.1" fill={`url(#${g1})`} />
        </svg>
      )}
    </span>
  );
});
