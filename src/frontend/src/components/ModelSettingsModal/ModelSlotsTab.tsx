import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Loader2, Plus, RefreshCw, Save, Sparkles } from 'lucide-react';
import { fetchNotebookTree, syncNotebookEmbeddings } from '@/api/endpoints/tree';
import type { ModelSlots, ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { pushToast } from '@/components/ui/toast';
import {
  isLikelyEmbeddingModel,
  SLOT_META,
} from '@/components/ModelSettingsModal/providerTemplates';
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

export function ModelSlotsTab({
  configuredProviders,
  slots,
  savedEmbeddingSlot,
  activeNotebookId,
  dirty,
  saving,
  onChangeSlots,
  onSaveSlots,
  onJumpToCreateModel,
}: ModelSlotsTabProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const treeStatusQuery = useQuery({
    queryKey: ['tree', activeNotebookId],
    queryFn: () => fetchNotebookTree(activeNotebookId!),
    enabled: Boolean(activeNotebookId && savedEmbeddingSlot?.provider_id),
  });

  const syncMutation = useMutation({
    mutationFn: (force: boolean) => {
      if (!activeNotebookId) throw new Error('请先进入任意笔记本后再同步向量索引');
      return syncNotebookEmbeddings(activeNotebookId, { force });
    },
    onSuccess: (res, force) => {
      if (activeNotebookId) {
        void queryClient.invalidateQueries({ queryKey: ['tree', activeNotebookId] });
        void queryClient.invalidateQueries({ queryKey: ['notebook', activeNotebookId] });
      }
      void queryClient.invalidateQueries({ queryKey: ['usage'] });
      pushToast(
        force ? '已完成当前本向量索引全量重建' : '已完成当前本向量索引同步',
        'success',
        `模型 ${res.model_id} · 已索引 ${res.embedded_units}/${res.total_units} 单元（新增 ${res.newly_embedded} 条）`
      );
    },
    onError: (err: Error) => pushToast('向量索引同步失败', 'error', err.message),
  });

  const embStatus = treeStatusQuery.data?.embedding_status;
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

  return (
    <div className="space-y-3" data-testid="model-slots-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-secondary-foreground">{t('aiSettings.slotsHint')}</p>
        <Button size="xs" disabled={!dirty || saving} onClick={onSaveSlots}>
          {saving ? (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-3 w-3" aria-hidden="true" />
          )}
          {t('aiSettings.saveSlots')}
        </Button>
      </div>

      {SLOT_META.map((slotMeta) => {
        const slotTitle =
          slotMeta.key === 'chat'
            ? t('aiSettings.slotChatTitle')
            : slotMeta.key === 'reasoning'
              ? t('aiSettings.slotReasoningTitle')
              : slotMeta.key === 'vision'
                ? t('aiSettings.slotVisionTitle')
                : t('aiSettings.slotEmbeddingTitle');
        const slotDesc =
          slotMeta.key === 'chat'
            ? t('aiSettings.slotChatDesc')
            : slotMeta.key === 'reasoning'
              ? t('aiSettings.slotReasoningDesc')
              : slotMeta.key === 'vision'
                ? t('aiSettings.slotVisionDesc')
                : t('aiSettings.slotEmbeddingDesc');
        const current = slots[slotMeta.key];
        const activeProvider = configuredProviders.find((p) => p.id === current?.provider_id);
        const availableModels = activeProvider?.models || [];
        const hasMissingProvider = Boolean(current?.provider_id) && !activeProvider;
        const hasStaleModel =
          Boolean(current?.model) &&
          Boolean(activeProvider) &&
          !availableModels.includes(current!.model);

        return (
          <div
            key={slotMeta.key}
            className="rounded-lg border border-border bg-canvas/50 p-3.5"
          >
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-foreground">{slotTitle}</div>
                <div className="text-[12px] text-muted-foreground">{slotDesc}</div>
              </div>
              {slotMeta.optional && <Badge variant="neutral">{t('aiSettings.optional')}</Badge>}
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
                    const defaultModel =
                      slotMeta.key === 'embedding'
                        ? picked?.models.find(isLikelyEmbeddingModel) || picked?.models[0] || ''
                        : picked?.models[0] || '';
                    onChangeSlots({
                      ...slots,
                      [slotMeta.key]: {
                        provider_id: pid,
                        model: defaultModel,
                      },
                    });
                  }}
                >
                  <option value="">
                    {slotMeta.optional
                      ? t('aiSettings.disabledNull')
                      : t('aiSettings.selectConfiguredModel')}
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
                  className="h-8 w-full rounded-md border border-border bg-elevated px-2.5 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  value={activeProvider ? current?.model || '' : ''}
                  onChange={(e) => {
                    if (!activeProvider || !current) return;
                    onChangeSlots({
                      ...slots,
                      [slotMeta.key]: { ...current, model: e.target.value },
                    });
                  }}
                >
                  {!activeProvider && <option value="">{t('aiSettings.disabledLabel')}</option>}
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

            {/* Embedding Slot Inline Telemetry & Manual Sync Control */}
            {slotMeta.key === 'embedding' && activeProvider && (
              <div
                data-testid="embedding-slot-panel"
                className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-elevated/80 px-2.5 py-2 text-[12px]"
              >
                <div className="flex flex-wrap items-center gap-1.5 text-secondary-foreground min-w-0">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-grounding-zeroloss" aria-hidden="true" />
                  {dirty ? (
                    <span>请先点击右上角「保存槽位路由」以激活向量索引同步</span>
                  ) : activeNotebookId && embStatus?.enabled ? (
                    <span className="tabular-nums">
                      混合语义召回已启用 · 当前本已向量化{' '}
                      <strong className="font-mono text-foreground">
                        {embStatus.embedded_units}/{embStatus.total_units}
                      </strong>{' '}
                      单元 ({Math.round(embStatus.coverage * 100)}%)
                    </span>
                  ) : activeNotebookId ? (
                    <span>向量槽位已就绪，超窗口检索将自动启用混合语义召回</span>
                  ) : (
                    <span>向量槽位已就绪（进入任意 Notebook 后可在此一键补建/重建向量索引）</span>
                  )}
                </div>

                {activeNotebookId && !dirty && savedEmbeddingSlot?.provider_id && (
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="xs"
                      variant="outline"
                      data-testid="slots-sync-embeddings-btn"
                      disabled={syncMutation.isPending}
                      onClick={() => syncMutation.mutate(false)}
                    >
                      {syncMutation.isPending ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Database className="h-3 w-3" aria-hidden="true" />
                      )}
                      补建索引
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      data-testid="slots-rebuild-embeddings-btn"
                      disabled={syncMutation.isPending}
                      onClick={() => syncMutation.mutate(true)}
                      title="强制重建当前本全部文档向量"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      重建
                    </Button>
                  </div>
                )}
              </div>
            )}

            {slotMeta.key === 'embedding' &&
              activeProvider &&
              availableModels.length > 0 &&
              !availableModels.some(isLikelyEmbeddingModel) && (
                <p className="mt-1.5 text-[12px] text-muted-foreground">
                  提示：当前配置尚未勾选专门的向量模型，可返回「已建模型」→ 编辑中勾选或手动添加（如{' '}
                  <code>text-embedding-3-small</code> / <code>BAAI/bge-m3</code>）。
                </p>
              )}
          </div>
        );
      })}
    </div>
  );
}
