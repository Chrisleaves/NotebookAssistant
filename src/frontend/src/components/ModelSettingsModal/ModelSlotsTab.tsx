import { Loader2, Plus, Save } from 'lucide-react';
import type { ModelSlots, ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { SLOT_META } from '@/components/ModelSettingsModal/providerTemplates';
import { useI18n } from '@/i18n';

interface ModelSlotsTabProps {
  configuredProviders: ProviderConfig[];
  slots: ModelSlots;
  savedEmbeddingSlot?: ModelSlots['embedding'];
  activeNotebookId?: string | null;
  dirty: boolean;
  saving: boolean;
  onChangeSlots: (nextSlots: ModelSlots) => void;
  onSaveSlots: () => void;
  onJumpToCreateModel: () => void;
}

const VISIBLE_SLOT_KEYS = new Set<keyof ModelSlots>(['chat', 'reasoning', 'vision']);

export function ModelSlotsTab({
  configuredProviders,
  slots,
  dirty,
  saving,
  onChangeSlots,
  onSaveSlots,
  onJumpToCreateModel,
}: ModelSlotsTabProps) {
  const { t } = useI18n();

  if (configuredProviders.length === 0) {
    return (
      <div
        data-testid="model-slots-empty"
        className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-canvas/50 px-6 py-12 text-center space-y-3"
      >
        <div className="space-y-1 max-w-md">
          <h3 className="text-sm font-semibold text-foreground">{t('aiSettings.slotsEmptyTitle')}</h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {t('aiSettings.slotsEmptyDesc')}
          </p>
        </div>
        <Button size="sm" onClick={onJumpToCreateModel}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {t('aiSettings.goCreateModel')}
        </Button>
      </div>
    );
  }

  const visibleSlots = SLOT_META.filter((m) => VISIBLE_SLOT_KEYS.has(m.key));
  const chatProvider = configuredProviders.find((p) => p.id === slots.chat?.provider_id);
  const chatFallbackLabel =
    chatProvider && slots.chat?.model
      ? `${t('aiSettings.followChatDefault')}（${slots.chat.model}）`
      : t('aiSettings.followChatDefault');

  return (
    <div className="space-y-3" data-testid="model-slots-tab">
      <div className="flex items-center justify-end">
        <Button size="xs" disabled={!dirty || saving} onClick={onSaveSlots}>
          {saving ? (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-3 w-3" aria-hidden="true" />
          )}
          {t('aiSettings.saveSlots')}
        </Button>
      </div>

      {visibleSlots.map((slotMeta) => {
        const isFollowable = slotMeta.key === 'reasoning' || slotMeta.key === 'vision';
        const slotTitle =
          slotMeta.key === 'chat'
            ? t('aiSettings.slotChatTitle')
            : slotMeta.key === 'reasoning'
              ? t('aiSettings.slotReasoningTitle')
              : t('aiSettings.slotVisionTitle');
        const slotDesc =
          slotMeta.key === 'chat'
            ? t('aiSettings.slotChatDesc')
            : slotMeta.key === 'reasoning'
              ? t('aiSettings.slotReasoningDesc')
              : t('aiSettings.slotVisionDesc');

        const current = slots[slotMeta.key];
        const activeProvider = configuredProviders.find((p) => p.id === current?.provider_id);
        const availableModels = activeProvider?.models || [];
        // Only warn on primary Chat slot if its bound provider was removed; Reasoning/Vision gracefully fall back to Chat
        const hasMissingProvider =
          slotMeta.key === 'chat' && Boolean(current?.provider_id) && !activeProvider;
        const hasStaleModel =
          Boolean(current?.model) &&
          Boolean(activeProvider) &&
          !availableModels.includes(current!.model);

        return (
          <div
            key={slotMeta.key}
            data-testid={`slot-card-${slotMeta.key}`}
            className="rounded-lg border border-border bg-canvas/50 p-3.5"
          >
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-foreground">{slotTitle}</div>
                <div className="text-[12px] text-muted-foreground">{slotDesc}</div>
              </div>
              {isFollowable && <Badge variant="neutral">{t('aiSettings.optional')}</Badge>}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[12px] text-muted-foreground">
                  {t('aiSettings.configuredProviderLabel')}
                </label>
                <select
                  aria-label={`${slotMeta.title} 厂商`}
                  className="h-8 w-full rounded-md border border-border bg-elevated px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={activeProvider ? current?.provider_id || '' : ''}
                  onChange={(e) => {
                    const pid = e.target.value;
                    if (!pid) {
                      onChangeSlots({ ...slots, [slotMeta.key]: null });
                      return;
                    }
                    const picked = configuredProviders.find((x) => x.id === pid);
                    onChangeSlots({
                      ...slots,
                      [slotMeta.key]: {
                        provider_id: pid,
                        model: picked?.models[0] || '',
                      },
                    });
                  }}
                >
                  <option value="">
                    {isFollowable ? chatFallbackLabel : t('aiSettings.selectConfiguredModel')}
                  </option>
                  {configuredProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.id})
                    </option>
                  ))}
                </select>
                {hasMissingProvider && (
                  <p className="mt-1 text-[12px] text-amber-600 dark:text-amber-400">
                    {t('aiSettings.missingProviderWarn')}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[12px] text-muted-foreground">
                  {t('aiSettings.modelLabel')}
                </label>
                <select
                  aria-label={`${slotMeta.title} 模型`}
                  disabled={!activeProvider}
                  className="h-8 w-full rounded-md border border-border bg-elevated px-2.5 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  value={activeProvider ? current?.model || '' : ''}
                  onChange={(e) => {
                    if (!activeProvider || !current) return;
                    onChangeSlots({
                      ...slots,
                      [slotMeta.key]: { ...current, model: e.target.value },
                    });
                  }}
                >
                  {!activeProvider && (
                    <option value="">
                      {isFollowable ? chatFallbackLabel : t('aiSettings.disabledLabel')}
                    </option>
                  )}
                  {activeProvider && availableModels.length === 0 && !current?.model && (
                    <option value="">请先在「已建模型」编辑并启用模型</option>
                  )}
                  {hasStaleModel && current && (
                    <option value={current.model}>{current.model} (未在启用列表)</option>
                  )}
                  {availableModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
