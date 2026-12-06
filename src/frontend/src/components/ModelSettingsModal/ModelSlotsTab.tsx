import { Loader2, Plus, Save } from 'lucide-react';
import type { ModelSlots, ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { SLOT_META } from '@/components/ModelSettingsModal/providerTemplates';

interface ModelSlotsTabProps {
  configuredProviders: ProviderConfig[];
  slots: ModelSlots;
  dirty: boolean;
  saving: boolean;
  onChangeSlots: (nextSlots: ModelSlots) => void;
  onSaveSlots: () => void;
  onJumpToCreateModel: () => void;
}

export function ModelSlotsTab({
  configuredProviders,
  slots,
  dirty,
  saving,
  onChangeSlots,
  onSaveSlots,
  onJumpToCreateModel,
}: ModelSlotsTabProps) {
  if (configuredProviders.length === 0) {
    return (
      <div
        data-testid="model-slots-empty"
        className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-canvas/50 px-6 py-12 text-center space-y-3"
      >
        <div className="space-y-1 max-w-md">
          <h3 className="text-sm font-semibold text-foreground">请先新建至少一份大模型配置</h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            任务槽位仅从「已建模型」及其已启用模型中选择，避免绑定未配置密钥的无效厂商。
          </p>
        </div>
        <Button size="sm" onClick={onJumpToCreateModel}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          前往新建大模型设置
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="model-slots-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-secondary-foreground">
          按任务类型解耦绑定大模型，仅展示已建配置及其已启用模型。
        </p>
        <Button size="xs" disabled={!dirty || saving} onClick={onSaveSlots}>
          {saving ? (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-3 w-3" aria-hidden="true" />
          )}
          保存槽位路由
        </Button>
      </div>

      {SLOT_META.map((slotMeta) => {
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
                <div className="text-xs font-semibold text-foreground">{slotMeta.title}</div>
                <div className="text-[11px] text-muted-foreground">{slotMeta.desc}</div>
              </div>
              {slotMeta.optional && <Badge variant="neutral">可选</Badge>}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] text-muted-foreground">
                  已建大模型配置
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
                    {slotMeta.optional ? '不启用 (null)' : '请选择已建大模型'}
                  </option>
                  {configuredProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.id})
                    </option>
                  ))}
                </select>
                {hasMissingProvider && (
                  <p className="mt-1 text-[10.5px] text-amber-600 dark:text-amber-400">
                    原绑定厂商未配置密钥，请从上方已建模型中重新选择。
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-muted-foreground">
                  模型 Model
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
                  {!activeProvider && <option value="">未启用</option>}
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
