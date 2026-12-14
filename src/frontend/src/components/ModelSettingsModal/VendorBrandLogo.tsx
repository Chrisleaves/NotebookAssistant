import { memo } from 'react';
import { Globe } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  getVendorTemplate,
  type VendorKey,
} from '@/components/ModelSettingsModal/providerTemplates';

interface VendorBrandLogoProps {
  vendorKey: VendorKey;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<VendorBrandLogoProps['size']>, { box: string; img: string }> =
  {
    sm: { box: 'h-7 w-7 rounded-md', img: 'h-4 w-4' },
    md: { box: 'h-9 w-9 rounded-lg', img: 'h-6 w-6' },
    lg: { box: 'h-10 w-10 rounded-lg', img: 'h-7 w-7' },
  };

/**
 * Renders the authentic official product brand SVG logo for each LLM vendor.
 * Placed on a crisp neutral light tile so both full-color and dark-ink brand marks
 * remain true to their official visual identity across Light & Dark themes.
 */
export const VendorBrandLogo = memo(function VendorBrandLogo({
  vendorKey,
  size = 'md',
  className,
}: VendorBrandLogoProps) {
  const tpl = getVendorTemplate(vendorKey);
  const dims = SIZE_CLASSES[size];

  if (!tpl.iconSrc) {
    return (
      <span
        data-testid={`vendor-brand-logo-${vendorKey}`}
        className={cn(
          'inline-flex shrink-0 items-center justify-center border border-border bg-elevated text-accent shadow-subtle',
          dims.box,
          className
        )}
      >
        <Globe className={dims.img} strokeWidth={1.65} aria-hidden="true" />
      </span>
    );
  }

  return (
    <span
      data-testid={`vendor-brand-logo-${vendorKey}`}
      className={cn(
        'inline-flex shrink-0 items-center justify-center border border-border/80 bg-white/95 dark:bg-[#F3F4F6] shadow-subtle',
        dims.box,
        className
      )}
    >
      <img
        src={tpl.iconSrc}
        alt={`${tpl.title} 官方图标`}
        loading="eager"
        decoding="async"
        className={cn('object-contain select-none', dims.img)}
      />
    </span>
  );
});
