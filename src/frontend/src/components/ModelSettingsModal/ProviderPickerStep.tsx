import { ArrowLeft, ChevronRight, Cpu, Globe, Sparkles, Zap } from 'lucide-react';
import type { ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  inferVendorKey,
  isConfiguredProvider,
  VENDOR_TEMPLATES,
  type VendorKey,
} from '@/components/ModelSettingsModal/providerTemplates';

interface ProviderPickerStepProps {
  existingProviders: ProviderConfig[];
  onBack: () => void;
  onSelectVendor: (vendorKey: VendorKey) => void;
}

const VENDOR_ICON: Record<VendorKey, typeof Cpu> = {
  deepseek: Sparkles,
  mimo: Zap,
  openai: Cpu,
  custom: Globe,
};

export function ProviderPickerStep({
  existingProviders,
  onBack,
  onSelectVendor,
}: ProviderPickerStepProps) {
  return (
    <div className="space-y-4" data-testid="provider-picker-step">
      {/* Breadcrumb Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Button size="xs" variant="ghost" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            返回已建列表
          </Button>
          <span className="h-3.5 w-px bg-border" aria-hidden="true" />
          <span className="text-xs font-semibold text-foreground">
            新建大模型设置 · 步骤 1 / 2：选择大模型厂商
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground">
          支持同一厂商新建多份配置（如 MiMo 按量与 Token Plan 并存）
        </span>
      </div>

      {/* 2x2 Vendor Template Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {VENDOR_TEMPLATES.map((tpl) => {
          const Icon = VENDOR_ICON[tpl.key];
          const existingCount = existingProviders.filter(
            (p) => isConfiguredProvider(p) && inferVendorKey(p) === tpl.key
          ).length;

          return (
            <button
              key={tpl.key}
              type="button"
              data-testid={`pick-vendor-${tpl.key}`}
              onClick={() => onSelectVendor(tpl.key)}
              className="group flex flex-col justify-between rounded-lg border border-border bg-canvas/60 p-4 text-left transition-all hover:border-accent hover:bg-accent-soft/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-elevated text-accent group-hover:border-accent/40">
                      <Icon className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-foreground">{tpl.title}</div>
                      <div className="text-[10.5px] text-muted-foreground">{tpl.badge}</div>
                    </div>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                    aria-hidden="true"
                  />
                </div>

                <p className="text-[11.5px] leading-relaxed text-secondary-foreground">
                  {tpl.subtitle}
                </p>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                <span className="truncate font-mono text-[10px] text-muted-foreground">
                  {tpl.endpointNote}
                </span>
                {existingCount > 0 && (
                  <Badge variant="neutral" className="shrink-0 text-[10px]">
                    已有 {existingCount} 份配置
                  </Badge>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
