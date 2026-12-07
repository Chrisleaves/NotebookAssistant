import { useId } from 'react';
import { cn } from '@/lib/utils';

/**
 * Restrained SVG ink-wash distant mountains & mist — zero raster overhead,
 * low opacity so long-form academic reading remains crisp and distraction-free.
 */
export function InkMountainBackdrop({ className }: { className?: string }) {
  const uid = useId().replace(/:/g, '');
  const farId = `inkMtnFar-${uid}`;
  const nearId = `inkMtnNear-${uid}`;

  return (
    <svg
      viewBox="0 0 1200 220"
      fill="none"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      focusable="false"
      className={cn('pointer-events-none select-none', className)}
    >
      <defs>
        <linearGradient id={farId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="hsl(var(--accent-primary))" stopOpacity="0.16" />
          <stop offset="100%" stopColor="hsl(var(--accent-primary))" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={nearId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="hsl(var(--text-primary))" stopOpacity="0.12" />
          <stop offset="100%" stopColor="hsl(var(--text-primary))" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Distant misty ridge */}
      <path
        d="M0 175 C 140 112, 240 132, 360 92 C 470 55, 580 125, 710 88 C 840 50, 960 118, 1085 84 C 1140 70, 1175 88, 1200 100 L 1200 220 L 0 220 Z"
        fill={`url(#${farId})`}
      />
      {/* Closer ink ridge */}
      <path
        d="M0 198 C 190 144, 310 165, 455 128 C 595 92, 680 158, 835 122 C 975 90, 1095 148, 1200 132 L 1200 220 L 0 220 Z"
        fill={`url(#${nearId})`}
      />
      {/* Delicate brush horizon stroke */}
      <path
        d="M80 182 Q 360 164, 640 176 T 1140 170"
        stroke="hsl(var(--accent-primary))"
        strokeOpacity="0.14"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Refined Cinnabar seal stamp (朱砂印章) — restrained accent for seals, alerts, and page markers.
 */
export function CinnabarSeal({
  char = '墨',
  size = 'sm',
  className,
}: {
  char?: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const sizeClass =
    size === 'xs'
      ? 'h-5 w-5 text-[12px] rounded-[4px]'
      : size === 'md'
        ? 'h-8 w-8 text-[14px] rounded-[6px]'
        : 'h-6 w-6 text-[12px] rounded-[5px]';

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center border border-cinnabar/70 bg-cinnabar-bg font-semibold leading-none text-cinnabar select-none shadow-[inset_0_0_0_1px_hsl(var(--cinnabar)/0.14)]',
        sizeClass,
        className
      )}
    >
      {char}
    </span>
  );
}

/**
 * Concentric ink-wash ripple emblem for smooth notebook loading transitions.
 */
export function InkWashEmblem({
  accentColor,
  sealChar = '卷',
}: {
  accentColor?: string;
  sealChar?: string;
}) {
  return (
    <div className="relative flex h-24 w-24 items-center justify-center" aria-hidden="true">
      <span
        className="animate-ink-ripple absolute inset-0 rounded-full border border-accent/35"
        style={accentColor ? { borderColor: `${accentColor}55` } : undefined}
      />
      <span
        className="animate-ink-ripple-delayed absolute inset-2 rounded-full border border-accent/25"
        style={accentColor ? { borderColor: `${accentColor}38` } : undefined}
      />
      <div
        className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-border-strong/70 bg-elevated shadow-card"
        style={
          accentColor
            ? {
                boxShadow: `0 12px 28px -10px ${accentColor}40`,
              }
            : undefined
        }
      >
        <CinnabarSeal char={sealChar} size="md" />
      </div>
    </div>
  );
}
