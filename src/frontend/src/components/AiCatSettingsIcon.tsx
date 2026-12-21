import React from 'react';
import { cn } from '@/lib/utils';

interface AiCatSettingsIconProps {
  className?: string;
}

/**
 * Minimalist monochrome (black-and-white `currentColor`) 8-bit pixel scholar-cat icon
 * for the AI Settings button. Uses transparent negative space for cap lines so it adapts
 * crisply across Light, Dark, and button hover surfaces at small toolbar sizes (~18px).
 */
export const AiCatSettingsIcon = React.memo(function AiCatSettingsIcon({
  className,
}: AiCatSettingsIconProps) {
  return (
    <svg
      viewBox="0 0 20 16"
      shapeRendering="crispEdges"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('h-[18px] w-[20px] shrink-0', className)}
    >
      {/* Square 90° cat-head contour + left/right ear tips */}
      <rect x="2" y="3" width="2" height="1" />
      <rect x="16" y="3" width="2" height="1" />
      <rect x="2" y="4" width="1" height="11" />
      <rect x="17" y="4" width="1" height="11" />
      <rect x="3" y="14" width="14" height="1" />

      {/* Minimalist pixel graduation cap (with clean 1px negative-space highlights) */}
      <rect x="9" y="1" width="2" height="1" />
      <rect x="7" y="2" width="6" height="1" />
      <rect x="5" y="3" width="10" height="1" />
      <rect x="4" y="4" width="6" height="1" />
      <rect x="11" y="4" width="5" height="1" />
      <rect x="5" y="5" width="6" height="1" />
      <rect x="13" y="5" width="2" height="1" />
      {/* Cap crown */}
      <rect x="8" y="6" width="3" height="1" />
      <rect x="6" y="7" width="2" height="1" />
      <rect x="11" y="7" width="1" height="1" />
      <rect x="7" y="8" width="4" height="1" />
      {/* Hanging tassel (separated cleanly by 1px gap at x=12) */}
      <rect x="13" y="6" width="1" height="3" />

      {/* Happy squinting pixel eyes (^ ^) */}
      <rect x="5" y="11" width="1" height="1" />
      <rect x="6" y="10" width="2" height="1" />
      <rect x="8" y="11" width="1" height="1" />
      <rect x="11" y="11" width="1" height="1" />
      <rect x="12" y="10" width="2" height="1" />
      <rect x="14" y="11" width="1" height="1" />
    </svg>
  );
});
