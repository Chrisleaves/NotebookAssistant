import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { BarChart3, Cpu, KeyRound, Layers, Loader2 } from 'lucide-react';
import {
  deleteProviderSecret,
  fetchSettings,
  saveProviderSecret,
  updateSettings,
} from '@/api/endpoints/settings';
import type { ModelSlots, ProviderConfig, SettingsData } from '@/api/types';
import { useAppStore, type ModelSettingsTabKey } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AnimatedModalBody } from '@/components/ui/AnimatedModalBody';
import { Button } from '@/components/ui/button';
import { pushToast } from '@/components/ui/toast';
import { ConfiguredModelsList } from '@/components/ModelSettingsModal/ConfiguredModelsList';
import { ProviderPickerStep } from '@/components/ModelSettingsModal/ProviderPickerStep';
import {
  ModelConfigEditorStep,
  type SaveModelConfigPayload,
} from '@/components/ModelSettingsModal/ModelConfigEditorStep';
import { ModelSlotsTab } from '@/components/ModelSettingsModal/ModelSlotsTab';
import { UsageSummaryTab } from '@/components/ModelSettingsModal/UsageSummaryTab';
import {
  allocateNewProviderConfig,
  cleanupSlotsAfterProviderDelete,
  inferVendorKey,
  isConfiguredProvider,
  syncSlotsAfterProviderModelsChange,
  type VendorKey,
} from '@/components/ModelSettingsModal/providerTemplates';

type ModelsViewState =
  | { mode: 'list' }
  | { mode: 'pick-vendor' }
  | {
      mode: 'edit';
      isNew: boolean;
      vendorKey: VendorKey;
      initialConfig: ProviderConfig;
    };

function stripSecretFields(providers: ProviderConfig[]) {
  return providers.map(({ has_api_key: _h, masked_key: _m, ...rest }) => rest);
}

export function ModelSettingsModal() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { modelSettingsOpen, modelSettingsInitialTab, activeNotebookId } = useAppStore(
    useShallow((s) => ({
      modelSettingsOpen: s.modelSettingsOpen,
      modelSettingsInitialTab: s.modelSettingsInitialTab,
      activeNotebookId: s.activeNotebookId,
    }))
  );
  const setModelSettingsOpen = useAppStore.getState().setModelSettingsOpen;

  const [activeTab, setActiveTab] = useState<ModelSettingsTabKey>(modelSettingsInitialTab);
  const [viewState, setViewState] = useState<ModelsViewState>({ mode: 'list' });
  const [slotsDraft, setSlotsDraft] = useState<ModelSlots | null>(null);
  const [slotsDirty, setSlotsDirty] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (modelSettingsOpen) {
      setActiveTab(modelSettingsInitialTab);
      setViewState({ mode: 'list' });
      setSlotsDirty(false);
    }
  }, [modelSettingsOpen, modelSettingsInitialTab]);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: fetchSettings,
    enabled: modelSettingsOpen,
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setSlotsDraft(structuredClone(settingsQuery.data.model_slots));
      setSlotsDirty(false);
    }
  }, [settingsQuery.data]);

  const saveSlotsMutation = useMutation({
    mutationFn: (nextSlots: ModelSlots) => updateSettings({ model_slots: nextSlots }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['settings'], updated);
      const activeNb = useAppStore.getState().activeNotebookId;
      if (activeNb) {
        void queryClient.invalidateQueries({ queryKey: ['tree', activeNb] });
        void queryClient.invalidateQueries({ queryKey: ['notebook', activeNb] });
      }
      setSlotsDraft(structuredClone(updated.model_slots));
      setSlotsDirty(false);
      if (activeNotebookId) {
        void queryClient.invalidateQueries({ queryKey: ['tree', activeNotebookId] });
        void queryClient.invalidateQueries({ queryKey: ['notebook', activeNotebookId] });
      }
      pushToast('任务槽位路由已保存', 'success');
    },
    onError: (err: Error) => {
      pushToast('保存任务槽位失败', 'error', err.message);
    },
  });

  const settings = settingsQuery.data;
  const configuredProviders = useMemo(
    () => (settings?.providers || []).filter(isConfiguredProvider),
    [settings?.providers]
  );

  const suggestSetAsDefaultChat = useMemo(() => {
    if (!settings) return true;
    const chatSlot = settings.model_slots.chat;
    if (!chatSlot?.provider_id) return true;
    const bound = settings.providers.find((p) => p.id === chatSlot.provider_id);
    return !bound || !isConfiguredProvider(bound);
  }, [settings]);

  const handleSelectVendor = (vendorKey: VendorKey) => {
    if (!settings) return;
    const allocated = allocateNewProviderConfig(vendorKey, settings.providers);
    setViewState({
      mode: 'edit',
      isNew: true,
      vendorKey,
      initialConfig: allocated,
    });
  };

  const handleEditProvider = (provider: ProviderConfig) => {
    setViewState({
      mode: 'edit',
      isNew: false,
      vendorKey: inferVendorKey(provider),
      initialConfig: structuredClone(provider),
    });
  };

  const handleSaveModelConfig = async ({
    config,
    apiKeyToSave,
    setAsDefaultChat,
    fetchedCatalog,
  }: SaveModelConfigPayload) => {
    if (!settings) return;
    setSavingConfig(true);
    try {
      const exists = settings.providers.some((p) => p.id === config.id);
      const nextProviders: ProviderConfig[] = exists
        ? settings.providers.map((p) => (p.id === config.id ? { ...p, ...config } : p))
        : [...settings.providers, config];

      let nextSlots = syncSlotsAfterProviderModelsChange(
        settings.model_slots,
        config.id,
        config.models,
        fetchedCatalog
      );
      if (setAsDefaultChat && config.models.length > 0) {
        nextSlots = {
          ...nextSlots,
          chat: { provider_id: config.id, model: config.models[0] },
        };
      }

      // Step 1: Persist provider metadata & slot updates first so backend recognizes new provider_id
      let updated: SettingsData = await updateSettings({
        providers: stripSecretFields(nextProviders),
        model_slots: nextSlots,
      });
      // Immediately sync Step 1 into cache so partial failure in Step 2 never leaves stale provider list
      queryClient.setQueryData(['settings'], updated);
      setSlotsDraft(structuredClone(updated.model_slots));

      // Step 2: Store API key in Windows Credential Manager if entered
      if (apiKeyToSave) {
        const secretRes = await saveProviderSecret(config.id, apiKeyToSave);
        updated = {
          ...updated,
          providers: updated.providers.map((p) =>
            p.id === config.id
              ? {
                  ...p,
                  has_api_key: secretRes.has_api_key,
                  masked_key: secretRes.masked_key ?? null,
                }
              : p
          ),
        };
      }

      queryClient.setQueryData(['settings'], updated);
      const activeNb = useAppStore.getState().activeNotebookId;
      if (activeNb) {
        void queryClient.invalidateQueries({ queryKey: ['tree', activeNb] });
        void queryClient.invalidateQueries({ queryKey: ['notebook', activeNb] });
      }
      setSlotsDraft(structuredClone(updated.model_slots));
      setSlotsDirty(false);
      setViewState({ mode: 'list' });
      pushToast(
        `已保存大模型配置「${config.name}」`,
        'success',
        apiKeyToSave ? 'API Key 已写入 Windows 凭据管理器，任务槽位已同步刷新' : '配置与启用模型已更新'
      );
    } catch (err) {
      pushToast('保存大模型配置失败', 'error', (err as Error).message);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDeleteProvider = async (provider: ProviderConfig) => {
    if (!settings) return;
    setDeletingId(provider.id);
    try {
      // Clear credential from Windows Credential Manager first while provider still exists in settings
      if (provider.has_api_key) {
        await deleteProviderSecret(provider.id);
      }

      // Remove custom/multi-instance providers; reset built-in providers to unconfigured state
      const nextProviders = provider.builtin
        ? settings.providers.map((p) =>
            p.id === provider.id ? { ...p, has_api_key: false, masked_key: null } : p
          )
        : settings.providers.filter((p) => p.id !== provider.id);

      const nextSlots = cleanupSlotsAfterProviderDelete(settings.model_slots, provider.id);
      const updated = await updateSettings({
        providers: stripSecretFields(nextProviders),
        model_slots: nextSlots,
      });

      queryClient.setQueryData(['settings'], updated);
      const activeNb = useAppStore.getState().activeNotebookId;
      if (activeNb) {
        void queryClient.invalidateQueries({ queryKey: ['tree', activeNb] });
        void queryClient.invalidateQueries({ queryKey: ['notebook', activeNb] });
      }
      setSlotsDraft(structuredClone(updated.model_slots));
      setSlotsDirty(false);
      pushToast(`已删除大模型配置「${provider.name}」`, 'info', '凭据已清理且关联槽位已重置');
    } catch (err) {
      pushToast('删除大模型配置失败', 'error', (err as Error).message);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Dialog open={modelSettingsOpen} onOpenChange={setModelSettingsOpen}>
      <DialogContent
        className="max-w-4xl p-0 overflow-hidden"
        data-testid="model-settings-modal"
      >
        <div className="border-b border-border px-5 pt-4 pb-3">
          <DialogHeader className="mb-0">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Cpu className="h-4 w-4 text-accent" strokeWidth={1.6} aria-hidden="true" />
              {t('aiSettings.title')}
            </DialogTitle>
            <DialogDescription>
              {t('aiSettings.desc')}
            </DialogDescription>
          </DialogHeader>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(v) => {
            const nextTab = v as ModelSettingsTabKey;
            setActiveTab(nextTab);
            if (nextTab === 'models') {
              setViewState({ mode: 'list' });
            }
          }}
          className="flex flex-col"
        >
          <div className="border-b border-border bg-sidebar/60 px-5 py-2">
            <TabsList>
              <TabsTrigger value="models">
                <KeyRound className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                {t('aiSettings.tabModels')}
                {configuredProviders.length > 0 && (
                  <span className="ml-0.5 rounded bg-muted px-1 font-mono text-[12px] text-secondary-foreground">
                    {configuredProviders.length}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="slots">
                <Layers className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                {t('aiSettings.tabSlots')}
              </TabsTrigger>
              <TabsTrigger value="usage">
                <BarChart3 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                {t('aiSettings.tabUsage')}
              </TabsTrigger>
            </TabsList>
          </div>

          <AnimatedModalBody
            contentKey={`${activeTab}-${viewState.mode}-${settingsQuery.isError && !settings ? 'error' : !settings || !slotsDraft ? 'loading' : 'ready'}`}
            maxHeightVh={0.66}
            innerClassName="px-5 py-4"
          >
            {settingsQuery.isError && !settings ? (
              <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
                <div className="text-[14px] font-medium text-foreground">
                  {t('common.loadFailed')}
                </div>
                <p className="max-w-sm text-[12.5px] text-muted-foreground">
                  {(settingsQuery.error as Error | null)?.message || '无法加载 AI 设置'}
                </p>
                <Button size="sm" variant="outline" onClick={() => void settingsQuery.refetch()}>
                  {t('common.retry')}
                </Button>
              </div>
            ) : !settings || !slotsDraft ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                正在加载大模型配置...
              </div>
            ) : (
              <>
                <TabsContent value="models" className="mt-0">
                  {viewState.mode === 'list' && (
                    <ConfiguredModelsList
                      configuredProviders={configuredProviders}
                      modelSlots={settings.model_slots}
                      deletingId={deletingId}
                      onCreateNew={() => setViewState({ mode: 'pick-vendor' })}
                      onEdit={handleEditProvider}
                      onDelete={handleDeleteProvider}
                    />
                  )}

                  {viewState.mode === 'pick-vendor' && (
                    <ProviderPickerStep
                      existingProviders={settings.providers}
                      onBack={() => setViewState({ mode: 'list' })}
                      onSelectVendor={handleSelectVendor}
                    />
                  )}

                  {viewState.mode === 'edit' && (
                    <ModelConfigEditorStep
                      key={`${viewState.initialConfig.id}-${viewState.isNew ? 'new' : 'edit'}`}
                      isNew={viewState.isNew}
                      vendorKey={viewState.vendorKey}
                      initialConfig={viewState.initialConfig}
                      suggestSetAsDefaultChat={suggestSetAsDefaultChat}
                      saving={savingConfig}
                      onBack={() =>
                        setViewState(
                          viewState.isNew ? { mode: 'pick-vendor' } : { mode: 'list' }
                        )
                      }
                      onCancel={() => setViewState({ mode: 'list' })}
                      onSave={handleSaveModelConfig}
                    />
                  )}
                </TabsContent>

                <TabsContent value="slots" className="mt-0">
                  <ModelSlotsTab
                    configuredProviders={configuredProviders}
                    slots={slotsDraft}
                    savedEmbeddingSlot={settings.model_slots.embedding}
                    activeNotebookId={activeNotebookId}
                    dirty={slotsDirty}
                    saving={saveSlotsMutation.isPending}
                    onChangeSlots={(next) => {
                      setSlotsDraft(next);
                      setSlotsDirty(true);
                    }}
                    onSaveSlots={() => saveSlotsMutation.mutate(slotsDraft)}
                    onJumpToCreateModel={() => {
                      setActiveTab('models');
                      setViewState({ mode: 'pick-vendor' });
                    }}
                  />
                </TabsContent>

                <TabsContent value="usage" className="mt-0">
                  <UsageSummaryTab
                    enabled={modelSettingsOpen && activeTab === 'usage'}
                    activeNotebookId={activeNotebookId}
                    providers={settings.providers}
                  />
                </TabsContent>
              </>
            )}
          </AnimatedModalBody>
        </Tabs>

        <div className="flex items-center justify-between border-t border-border bg-sidebar/40 px-5 py-2.5">
          <span className="text-[12px] text-muted-foreground">
            {t('aiSettings.footerHint')}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setModelSettingsOpen(false)}>
            {t('common.close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
