import { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type { ModelSlots, ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  getBoundSlotLabels,
  getVendorBadgeLabel,
  inferVendorKey,
} from '@/components/ModelSettingsModal/providerTemplates';
import { VendorBrandLogo } from '@/components/ModelSettingsModal/VendorBrandLogo';
import { useI18n } from '@/i18n';

interface ConfiguredModelsListProps {
  configuredProviders: ProviderConfig[];
  modelSlots: ModelSlots;
  deletingId: string | null;
  onCreateNew: () => void;
  onEdit: (provider: ProviderConfig) => void;
  onDelete: (provider: ProviderConfig) => Promise<void>;
}

export function ConfiguredModelsList({
  configuredProviders,
  modelSlots,
  deletingId,
  onCreateNew,
  onEdit,
  onDelete,
}: ConfiguredModelsListProps) {
  const { t } = useI18n();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  return (
    <div className="space-y-3.5" data-testid="configured-models-list">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-secondary-foreground">
          {configuredProviders.length > 0
            ? t('aiSettings.configuredSummary', { count: configuredProviders.length })
            : t('aiSettings.noConfiguredHint')}
        </div>
        <Button size="sm" onClick={onCreateNew} data-testid="new-model-config-btn">
          <Plus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
          {t('aiSettings.newModel')}
        </Button>
      </div>

      {/* Empty State */}
      {configuredProviders.length === 0 ? (
        <div
          data-testid="configured-models-empty"
          className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-canvas/50 px-6 py-12 text-center space-y-3"
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft text-accent">
            <Cpu className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
          </div>
          <div className="space-y-1 max-w-md">
            <h3 className="text-sm font-semibold text-foreground">{t('aiSettings.emptyTitle')}</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t('aiSettings.emptyDesc')}
            </p>
          </div>
          <Button size="sm" onClick={onCreateNew}>
            <Plus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
            {t('aiSettings.newModel')}
          </Button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {configuredProviders.map((provider) => {
            const vendorKey = inferVendorKey(provider);
            const vendorLabel = getVendorBadgeLabel(vendorKey);
            const boundSlots = getBoundSlotLabels(provider.id, modelSlots);
            const isConfirming = confirmDeleteId === provider.id;
            const isDeleting = deletingId === provider.id;

            return (
              <div
                key={provider.id}
                data-testid={`configured-card-${provider.id}`}
                className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-2.5 transition-colors hover:border-border-strong"
              >
                {/* Header Row: Brand Logo + Name + Badges + Actions */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <VendorBrandLogo vendorKey={vendorKey} size="md" className="mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-foreground">
                          {provider.name}
                        </span>
                        <Badge variant="accent" className="text-[12px]">
                          {vendorLabel}
                        </Badge>
                        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-muted-foreground">
                          {provider.id}
                        </code>
                        {provider.has_api_key ? (
                          <Badge variant="zeroloss" className="text-[12px]">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            {t('aiSettings.managedKey')} {provider.masked_key}
                          </Badge>
                        ) : (
                          <Badge variant="neutral" className="text-[12px]">
                            <KeyRound className="h-3 w-3" aria-hidden="true" />
                            {t('aiSettings.noKeyMode')}
                          </Badge>
                        )}
                      </div>
                      <div className="font-mono text-[12px] text-muted-foreground break-all">
                        {provider.base_url}
                      </div>
                    </div>
                  </div>

                  {/* Quick Actions or Inline Delete Confirm */}
                  {isConfirming ? (
                    <div className="flex items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive-bg/70 px-2.5 py-1 text-[12px]">
                      <span className="text-destructive font-medium">
                        {t('aiSettings.confirmDeleteKey')}
                      </span>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        {t('common.cancel')}
                      </Button>
                      <Button
                        size="xs"
                        variant="destructive"
                        disabled={isDeleting}
                        onClick={() => {
                          void onDelete(provider).finally(() => setConfirmDeleteId(null));
                        }}
                      >
                        {isDeleting && (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        )}
                        {t('aiSettings.confirmDeleteBtn')}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => onEdit(provider)}
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        {t('aiSettings.editAndTest')}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`${t('aiSettings.deleteConfig')} ${provider.name}`}
                        onClick={() => setConfirmDeleteId(provider.id)}
                        className="text-destructive hover:bg-destructive-bg hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        {t('aiSettings.deleteConfig')}
                      </Button>
                    </div>
                  )}
                </div>

                {/* Bound Task Slots + Enabled Models */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-muted-foreground">{t('aiSettings.enabledModels')}</span>
                    {provider.models.length === 0 ? (
                      <span className="italic text-muted-foreground">
                        {t('aiSettings.noEnabledModels')}
                      </span>
                    ) : (
                      provider.models.map((m) => (
                        <code
                          key={m}
                          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-secondary-foreground"
                        >
                          {m}
                        </code>
                      ))
                    )}
                  </div>

                  {boundSlots.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-muted-foreground">{t('aiSettings.boundSlots')}</span>
                      {boundSlots.map((label) => {
                        const localizedSlot =
                          label === '主对话'
                            ? t('aiSettings.slotChatShort')
                            : label === '深度推理'
                              ? t('aiSettings.slotReasoningShort')
                              : label === '视觉兜底'
                                ? t('aiSettings.slotVisionShort')
                                : label === '语义向量'
                                  ? t('aiSettings.slotEmbeddingShort')
                                  : label;
                        return (
                          <Badge key={label} variant="hybrid" className="text-[12px]">
                            {localizedSlot}
                          </Badge>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
