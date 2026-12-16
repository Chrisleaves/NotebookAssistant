import { useId } from 'react';
import { cn } from '@/lib/utils';
import { BlueRobotMascot } from '@/views/Workbench/RightAgentPane/BlueRobotMascot';

/**
 * Soft Blue × Warm Cream ambient geometric mist backdrop — zero raster overhead,
 * subtle airy gradient harmony matching the pixel cat companion.
 */
export function InkMountainBackdrop({ className }: { className?: string }) {
  const uid = useId().replace(/:/g, '');
  const skyWaveId = `skyWave-${uid}`;
  const creamGlowId = `creamGlow-${uid}`;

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
        <linearGradient id={skyWaveId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="hsl(var(--accent-primary))" stopOpacity="0.14" />
          <stop offset="55%" stopColor="hsl(var(--accent-primary))" stopOpacity="0.06" />
          <stop offset="100%" stopColor="hsl(40 50% 94%)" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={creamGlowId} cx="75%" cy="65%" r="55%">
          <stop offset="0%" stopColor="hsl(var(--accent-primary))" stopOpacity="0.1" />
          <stop offset="100%" stopColor="hsl(var(--accent-primary))" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path
        d="M0 160 Q 300 95, 620 135 T 1200 105 L 1200 220 L 0 220 Z"
        fill={`url(#${skyWaveId})`}
      />
      <ellipse cx="900" cy="140" rx="340" ry="95" fill={`url(#${creamGlowId})`} />
    </svg>
  );
}

/**
 * Minimal clean geometric badge dot/emblem (replaces legacy seal stamp, no theme jargon).
 */
export function CinnabarSeal({
  className,
}: {
  char?: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-block h-2 w-2 shrink-0 rounded-sm bg-accent/80 shadow-[0_0_8px_hsl(var(--accent-primary)/0.35)]',
        className
      )}
    />
  );
}

/**
 * Centered ambient ripple + compact pixel cat emblem for smooth notebook loading transitions.
 */
export function InkWashEmblem({
  accentColor,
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
        className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-border-strong/70 bg-elevated shadow-card blue-cream-surface"
        style={
          accentColor
            ? {
                boxShadow: `0 12px 28px -10px ${accentColor}40`,
              }
            : undefined
        }
      >
        <BlueRobotMascot mode="idle" size={32} />
      </div>
    </div>
  );
}
