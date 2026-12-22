import { ArrowLeft, ChevronRight } from 'lucide-react';
import type { ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  inferVendorKey,
  isConfiguredProvider,
  VENDOR_SECTIONS,
  VENDOR_TEMPLATES,
  type VendorKey,
} from '@/components/ModelSettingsModal/providerTemplates';
import { VendorBrandLogo } from '@/components/ModelSettingsModal/VendorBrandLogo';
import { useI18n } from '@/i18n';

interface ProviderPickerStepProps {
  existingProviders: ProviderConfig[];
  onBack: () => void;
  onSelectVendor: (vendorKey: VendorKey) => void;
}

export function ProviderPickerStep({
  existingProviders,
  onBack,
  onSelectVendor,
}: ProviderPickerStepProps) {
  const { t } = useI18n();
  return (
    <div className="space-y-4" data-testid="provider-picker-step">
      {/* Breadcrumb Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Button size="xs" variant="ghost" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {t('aiSettings.backToList')}
          </Button>
          <span className="h-3.5 w-px bg-border" aria-hidden="true" />
          <span className="text-xs font-semibold text-foreground">
            {t('aiSettings.pickVendorTitle')}
          </span>
        </div>
        <span className="text-[12px] text-muted-foreground">
          {t('aiSettings.multiVendorHint')}
        </span>
      </div>

      {/* Grouped Vendor Sections */}
      <div className="space-y-4">
        {VENDOR_SECTIONS.map((section) => {
          const items = VENDOR_TEMPLATES.filter((tpl) => tpl.region === section.region);
          const sectionTitle =
            section.region === 'domestic'
              ? t('aiSettings.domesticGroup')
              : section.region === 'international'
                ? t('aiSettings.internationalGroup')
                : t('aiSettings.customGroup');
          return (
            <section
              key={section.region}
              data-testid={`vendor-section-${section.region}`}
              className="space-y-2.5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[0.88rem] font-semibold text-foreground">{sectionTitle}</h3>
              </div>

              <div
                className={
                  section.region === 'custom'
                    ? 'grid grid-cols-1 gap-2.5'
                    : 'grid grid-cols-1 gap-2.5 sm:grid-cols-2'
                }
              >
                {items.map((tpl) => {
                  const existingCount = existingProviders.filter(
                    (p) => isConfiguredProvider(p) && inferVendorKey(p) === tpl.key
                  ).length;

                  return (
                    <button
                      key={tpl.key}
                      type="button"
                      data-testid={`pick-vendor-${tpl.key}`}
                      onClick={() => onSelectVendor(tpl.key)}
                      className="group flex flex-col justify-between rounded-xl border border-border bg-canvas/65 p-3.5 text-left transition-all hover:border-accent hover:bg-accent-soft/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <VendorBrandLogo vendorKey={tpl.key} size="md" />
                            <div className="min-w-0">
                              <div className="truncate text-[0.88rem] font-semibold text-foreground">
                                {tpl.title}
                              </div>
                              <div className="text-[12px] text-muted-foreground">{tpl.badge}</div>
                            </div>
                          </div>
                          <ChevronRight
                            className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                            aria-hidden="true"
                          />
                        </div>

                        <p className="text-[12.5px] leading-relaxed text-secondary-foreground">
                          {tpl.subtitle}
                        </p>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                        <span className="truncate font-mono text-[11.5px] text-muted-foreground">
                          {tpl.endpointNote}
                        </span>
                        {existingCount > 0 && (
                          <Badge variant="neutral" className="shrink-0 text-[11.5px]">
                            {t('aiSettings.existingCount', { count: existingCount })}
                          </Badge>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
