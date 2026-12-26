import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CloudDownload,
  Loader2,
  Plus,
  Save,
  Search,
  X,
  Zap,
} from 'lucide-react';
import { fetchProviderModels, testProviderConnection } from '@/api/endpoints/settings';
import type { FetchedProviderModel, ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import {
  CATEGORY_META,
  getVendorBadgeLabel,
  getVendorTemplate,
  isConversationalCategory,
  type VendorKey,
} from '@/components/ModelSettingsModal/providerTemplates';
import { VendorBrandLogo } from '@/components/ModelSettingsModal/VendorBrandLogo';

export interface SaveModelConfigPayload {
  config: ProviderConfig;
  apiKeyToSave: string | null;
  setAsDefaultChat: boolean;
  fetchedCatalog?: FetchedProviderModel[];
}

interface ModelConfigEditorStepProps {
  isNew: boolean;
  vendorKey: VendorKey;
  initialConfig: ProviderConfig;
  suggestSetAsDefaultChat: boolean;
  saving: boolean;
  onBack: () => void;
  onCancel: () => void;
  onSave: (payload: SaveModelConfigPayload) => Promise<void>;
}

export function ModelConfigEditorStep({
  isNew,
  vendorKey,
  initialConfig,
  suggestSetAsDefaultChat,
  saving,
  onBack,
  onCancel,
  onSave,
}: ModelConfigEditorStepProps) {
  const template = getVendorTemplate(vendorKey);

  const [name, setName] = useState(initialConfig.name);
  const [baseUrl, setBaseUrl] = useState(initialConfig.base_url);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [enabledModels, setEnabledModels] = useState<string[]>(initialConfig.models);

  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fetchedModels, setFetchedModels] = useState<FetchedProviderModel[]>([]);
  const [rawCount, setRawCount] = useState(0);
  const [fetchedOnce, setFetchedOnce] = useState(false);

  const [searchText, setSearchText] = useState('');
  const [showEmbeddingModels, setShowEmbeddingModels] = useState(true);
  const [showAllModels, setShowAllModels] = useState(false);
  const [manualModelInput, setManualModelInput] = useState('');

  const [selectedTestModel, setSelectedTestModel] = useState(initialConfig.models[0] || '');
  const [testState, setTestState] = useState<{
    ok: boolean;
    text: string;
    loading?: boolean;
  } | null>(null);

  const [setAsDefaultChat, setSetAsDefaultChat] = useState(isNew && suggestSetAsDefaultChat);

  const endpointPresets = template.endpointPresets ?? [];
  const normalizedUrl = baseUrl.trim().replace(/\/+$/, '');
  const recommendedQuickAdd = useMemo(
    () => template.defaultModels.filter((id) => !enabledModels.includes(id)),
    [template.defaultModels, enabledModels]
  );

  const embeddingCount = useMemo(
    () => fetchedModels.filter((m) => m.category === 'embedding').length,
    [fetchedModels]
  );

  const nonChatCount = useMemo(
    () => fetchedModels.filter((m) => !isConversationalCategory(m.category)).length,
    [fetchedModels]
  );

  const visibleFetched = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return fetchedModels.filter((m) => {
      const isAllowed =
        showAllModels ||
        isConversationalCategory(m.category) ||
        (showEmbeddingModels && m.category === 'embedding');
      if (!isAllowed) return false;
      if (q && !m.id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [fetchedModels, searchText, showAllModels, showEmbeddingModels]);

  const testCandidates = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of fetchedModels) {
      if (
        showAllModels ||
        isConversationalCategory(item.category) ||
        (showEmbeddingModels && item.category === 'embedding')
      ) {
        const suffix = isConversationalCategory(item.category)
          ? ''
          : ` [${CATEGORY_META[item.category].label}]`;
        map.set(item.id, `${item.id}${suffix}`);
      }
    }
    for (const id of enabledModels) {
      if (!map.has(id)) {
        const found = fetchedModels.find((m) => m.id === id);
        const suffix =
          found && !isConversationalCategory(found.category)
            ? ` [${CATEGORY_META[found.category].label}]`
            : '';
        map.set(id, `${id}${suffix}`);
      }
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [fetchedModels, enabledModels, showAllModels, showEmbeddingModels]);

  const activeTestModel =
    selectedTestModel && testCandidates.some((c) => c.id === selectedTestModel)
      ? selectedTestModel
      : testCandidates[0]?.id || '';

  const handleFetchModels = async () => {
    const trimmedUrl = baseUrl.trim();
    if (!trimmedUrl || trimmedUrl === 'https://' || trimmedUrl === 'http://') {
      pushToast('请先填写有效的 Base URL', 'warning');
      return;
    }
    const rawKey = apiKeyInput.trim();
    if (!rawKey && !initialConfig.has_api_key && vendorKey !== 'custom') {
      pushToast('请先填入 API Key 再拉取可用模型', 'warning');
      return;
    }

    setFetching(true);
    setFetchError(null);
    try {
      const res = await fetchProviderModels(initialConfig.id, {
        api_key_override: rawKey || null,
        base_url_override: trimmedUrl,
        persist: false,
      });
      setFetchedModels(res.models);
      setRawCount(res.raw_count);
      setFetchedOnce(true);

      // Keep model selection strictly user-driven: never auto-check fetched models
      setSelectedTestModel((prev) =>
        prev && res.models.some((m) => m.id === prev)
          ? prev
          : enabledModels[0] || res.models[0]?.id || ''
      );

      pushToast(
        `已拉取 ${res.models.length} 个可用模型`,
        'success',
        '请在下方按需勾选要启用的模型，或点击「全选」快速勾选'
      );
    } catch (err) {
      const msg = (err as Error).message;
      setFetchError(msg);
      pushToast('拉取可用模型失败', 'error', msg);
    } finally {
      setFetching(false);
    }
  };

  const handleToggleModel = (modelId: string) => {
    setEnabledModels((prev) => {
      const exists = prev.includes(modelId);
      const next = exists ? prev.filter((m) => m !== modelId) : [...prev, modelId];
      if (!exists && !selectedTestModel) {
        setSelectedTestModel(modelId);
      } else if (exists && selectedTestModel === modelId) {
        setSelectedTestModel(next[0] || '');
      }
      return next;
    });
  };

  const handleAddManualModel = () => {
    const cleaned = manualModelInput.trim();
    if (!cleaned) return;
    setManualModelInput('');
    if (enabledModels.includes(cleaned)) {
      setSelectedTestModel(cleaned);
      pushToast(`模型 "${cleaned}" 已在启用列表中`, 'info');
      return;
    }
    setEnabledModels((prev) => [...prev, cleaned]);
    setSelectedTestModel(cleaned);
  };

  const handleTestConnectivity = async () => {
    if (!activeTestModel) {
      pushToast('请先拉取可用模型或手动添加模型后再测试', 'warning');
      return;
    }
    const trimmedUrl = baseUrl.trim();
    const rawKey = apiKeyInput.trim();
    if (!trimmedUrl || trimmedUrl === 'https://' || trimmedUrl === 'http://') {
      pushToast('请先填写有效的 Base URL', 'warning');
      return;
    }
    if (!rawKey && !initialConfig.has_api_key && vendorKey !== 'custom') {
      pushToast('请先输入 API Key 再执行连通性测试', 'warning');
      return;
    }

    setTestState({ ok: false, text: `正在使用 ${activeTestModel} 测试连通...`, loading: true });
    try {
      const res = await testProviderConnection(initialConfig.id, {
        model: activeTestModel,
        api_key_override: rawKey || null,
        base_url_override: trimmedUrl,
      });
      setTestState({
        ok: res.reachable,
        text: `连通正常 · ${res.latency_ms}ms (${res.model})`,
      });
    } catch (err) {
      setTestState({ ok: false, text: (err as Error).message });
    }
  };

  const handleSubmitSave = async () => {
    const cleanedName = name.trim();
    const cleanedUrl = baseUrl.trim().replace(/\/+$/, '');
    const cleanedKey = apiKeyInput.trim();

    if (!cleanedName) {
      pushToast('请填写配置名称（如“小米 MiMo Token Plan”）', 'warning');
      return;
    }
    if (!cleanedUrl || cleanedUrl === 'https:' || cleanedUrl === 'http:') {
      pushToast('请填写有效的 Base URL', 'warning');
      return;
    }
    if (!initialConfig.has_api_key && !cleanedKey && vendorKey !== 'custom') {
      pushToast('请输入 API Key 后再保存配置', 'warning');
      return;
    }
    if (enabledModels.length === 0) {
      pushToast('请至少拉取并勾选或手动添加 1 个可用模型', 'warning');
      return;
    }

    await onSave({
      config: {
        ...initialConfig,
        name: cleanedName,
        base_url: cleanedUrl,
        models: enabledModels,
      },
      apiKeyToSave: cleanedKey || null,
      setAsDefaultChat,
      fetchedCatalog: fetchedModels.length > 0 ? fetchedModels : undefined,
    });
  };

  return (
    <div className="space-y-3.5" data-testid="model-config-editor-step">
      {/* Breadcrumb Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Button size="xs" variant="ghost" onClick={onBack} disabled={saving}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {isNew ? '上一步（重选厂商）' : '返回已建列表'}
          </Button>
          <span className="h-3.5 w-px bg-border" aria-hidden="true" />
          <span className="text-xs font-semibold text-foreground">
            {isNew ? '新建AI设置 · 步骤 2 / 2：密钥、拉取模型与连通实测' : '编辑 AI 配置'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <VendorBrandLogo vendorKey={vendorKey} size="sm" />
          <Badge variant="accent" className="text-[12px]">
            {getVendorBadgeLabel(vendorKey)}
          </Badge>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-muted-foreground">
            {initialConfig.id}
          </code>
          {initialConfig.has_api_key && (
            <Badge variant="zeroloss" className="text-[12px]">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              已托管 {initialConfig.masked_key}
            </Badge>
          )}
        </div>
      </div>

      {/* Section 1: Name, Endpoint & API Key */}
      <div className="space-y-2.5 rounded-lg border border-border bg-canvas/50 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent-soft font-mono text-[12px] text-accent">
              1
            </span>
            基础信息、端点与密钥
          </div>
          {endpointPresets.length > 0 && (
            <div
              role="group"
              aria-label={`${template.shortLabel} 端点快捷切换`}
              data-testid="vendor-endpoint-presets"
              className="flex flex-wrap items-center gap-1"
            >
              {endpointPresets.map((preset) => (
                <button
                  key={preset.url}
                  type="button"
                  title={preset.url}
                  onClick={() => setBaseUrl(preset.url)}
                  className={cn(
                    'rounded border px-2 py-0.5 text-[12px] font-medium transition-colors cursor-pointer',
                    normalizedUrl === preset.url.replace(/\/+$/, '')
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2.5">
          <div>
            <label
              htmlFor="model-config-name"
              className="mb-1 block text-[12px] font-medium text-secondary-foreground"
            >
              配置名称
            </label>
            <Input
              id="model-config-name"
              placeholder={
                vendorKey === 'custom'
                  ? '如 OpenRouter / OneAPI / 本地 Ollama'
                  : endpointPresets.length > 0
                    ? `如 ${template.defaultName} (${endpointPresets[0].label})`
                    : template.defaultName
              }
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="text-xs"
            />
          </div>

          <div>
            <label
              htmlFor="model-config-base-url"
              className="mb-1 block text-[12px] font-medium text-secondary-foreground"
            >
              Base URL
            </label>
            <Input
              id="model-config-base-url"
              placeholder="https://api.example.com/v1"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="font-mono text-[12.5px]"
            />
          </div>

          <div>
            <label
              htmlFor="model-config-api-key"
              className="mb-1 block text-[12px] font-medium text-secondary-foreground"
            >
              API Key
            </label>
            <div className="flex flex-wrap gap-1.5 sm:flex-nowrap">
              <Input
                id="model-config-api-key"
                type="password"
                autoComplete="new-password"
                placeholder={
                  initialConfig.has_api_key
                    ? `已托管 (${initialConfig.masked_key})，留空保留原密钥或输入新密钥覆盖`
                    : template.keyPlaceholder
                }
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                className="min-w-0 flex-1 font-mono text-[12.5px]"
              />
              <Button
                size="sm"
                variant="outline"
                disabled={fetching || saving}
                onClick={() => void handleFetchModels()}
                className="shrink-0"
              >
                {fetching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <CloudDownload className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                拉取可用模型
              </Button>
            </div>
            {template.fetchTip && (
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
                {template.fetchTip}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Section 2: Available Models Filter + Enabled List + Manual Fallback */}
      <div className="space-y-2.5 rounded-lg border border-border bg-canvas/50 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent-soft font-mono text-[12px] text-accent">
              2
            </span>
            可用模型筛选与启用
            <span className="font-normal text-[12px] text-muted-foreground">
              （已启用 {enabledModels.length} 个供任务槽位使用）
            </span>
          </div>
          {fetchedOnce && (
            <span className="text-[12px] text-muted-foreground">
              上游实时返回 {rawCount} 项
            </span>
          )}
        </div>

        {fetchError && (
          <div className="flex items-start gap-1.5 rounded border border-destructive/30 bg-destructive-bg/60 px-2.5 py-1.5 text-[12px] text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {fetchError}
              {fetchError.includes('404')
                ? '（若该厂商暂未开放标准 /models 列表接口，可直接使用下方推荐模型或手动输入控制台模型 ID / 接入点 ID 进行连通测试）'
                : ''}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] text-muted-foreground">已启用模型：</span>
          {enabledModels.length === 0 ? (
            <span className="text-[12px] italic text-muted-foreground">
              暂无，请点击上方「拉取可用模型」或手动添加
            </span>
          ) : (
            enabledModels.map((m) => (
              <span
                key={m}
                className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-secondary-foreground"
              >
                {m}
                <button
                  type="button"
                  aria-label={`移除启用模型 ${m}`}
                  onClick={() => handleToggleModel(m)}
                  className="rounded hover:bg-border/70 hover:text-foreground cursor-pointer"
                >
                  <X className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </span>
            ))
          )}
        </div>

        {fetchedOnce && fetchedModels.length > 0 && (
          <div
            data-testid="editor-fetched-models"
            className="space-y-1.5 border-t border-border/60 pt-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[160px] max-w-xs">
                <Search
                  className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  aria-label="搜索拉取的模型"
                  placeholder="搜索模型 ID..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  className="h-7 pl-6 text-[12px]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
                {embeddingCount > 0 && !showAllModels && (
                  <label className="inline-flex items-center gap-1.5 text-secondary-foreground cursor-pointer select-none">
                    <input
                      type="checkbox"
                      aria-label="包含向量模型"
                      checked={showEmbeddingModels}
                      onChange={(e) => setShowEmbeddingModels(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-border accent-accent cursor-pointer"
                    />
                    <span>含向量 ({embeddingCount})</span>
                  </label>
                )}
                <label className="inline-flex items-center gap-1.5 text-secondary-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    aria-label="显示全部模型"
                    checked={showAllModels}
                    onChange={(e) => setShowAllModels(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-border accent-accent cursor-pointer"
                  />
                  <span>
                    显示全部模型
                    {nonChatCount > 0 ? `（含 ${nonChatCount} 个非对话）` : ''}
                  </span>
                </label>
                <Button
                  size="xs"
                  variant="ghost"
                  data-testid="select-all-fetched-models-btn"
                  onClick={() => {
                    const visibleIds = visibleFetched.map((m) => m.id);
                    const allChecked =
                      visibleIds.length > 0 &&
                      visibleIds.every((id) => enabledModels.includes(id));
                    if (allChecked) {
                      setEnabledModels((prev) => prev.filter((id) => !visibleIds.includes(id)));
                    } else {
                      setEnabledModels((prev) => Array.from(new Set([...prev, ...visibleIds])));
                      if (!selectedTestModel && visibleIds[0]) {
                        setSelectedTestModel(visibleIds[0]);
                      }
                    }
                  }}
                >
                  {visibleFetched.length > 0 &&
                  visibleFetched.every((m) => enabledModels.includes(m.id))
                    ? '取消全选'
                    : '全选'}
                </Button>
              </div>
            </div>

            <div className="max-h-40 overflow-y-auto rounded border border-border bg-elevated divide-y divide-border/50">
              {visibleFetched.length === 0 ? (
                <div className="px-3 py-3 text-center text-[12px] text-muted-foreground">
                  未找到匹配模型，请清空搜索词或勾选「显示全部模型」
                </div>
              ) : (
                visibleFetched.map((item) => {
                  const checked = enabledModels.includes(item.id);
                  const cat = CATEGORY_META[item.category];
                  return (
                    <label
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[12px] hover:bg-muted/50 cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleModel(item.id)}
                          className="h-3.5 w-3.5 shrink-0 rounded border-border accent-accent cursor-pointer"
                        />
                        <span className="truncate font-mono text-foreground">{item.id}</span>
                        <span
                          className={cn(
                            'shrink-0 rounded px-1.5 py-0.2 text-[12px] font-medium',
                            cat.className
                          )}
                        >
                          {cat.label}
                        </span>
                      </span>
                      {item.owned_by && (
                        <span className="shrink-0 text-[12px] text-muted-foreground">
                          {item.owned_by}
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Quick-Add Recommended Models */}
        {recommendedQuickAdd.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[12px] text-muted-foreground">快捷添加常用模型：</span>
            {recommendedQuickAdd.map((modelId) => (
              <button
                key={modelId}
                type="button"
                onClick={() => handleToggleModel(modelId)}
                className="inline-flex items-center gap-1 rounded border border-dashed border-border bg-elevated px-1.5 py-0.5 font-mono text-[11.5px] text-secondary-foreground hover:border-accent hover:text-accent transition-colors cursor-pointer"
              >
                <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                {modelId}
              </button>
            ))}
          </div>
        )}

        {/* Manual Model Fallback */}
        <div className="flex items-center gap-1.5 pt-0.5">
          <Input
            aria-label="手动添加自定义模型 ID"
            placeholder="手动输入模型 ID"
            value={manualModelInput}
            onChange={(e) => setManualModelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddManualModel();
              }
            }}
            className="h-7 flex-1 font-mono text-[12px]"
          />
          <Button size="xs" variant="outline" onClick={handleAddManualModel}>
            <Plus className="h-3 w-3" aria-hidden="true" />
            添加模型
          </Button>
        </div>
      </div>

      {/* Section 3: Select Test Model & Test Connectivity */}
      <div className="space-y-2 rounded-lg border border-border bg-sidebar/50 p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground shrink-0">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent-soft font-mono text-[12px] text-accent">
                3
              </span>
              选择测试模型
            </span>
            <select
              aria-label="选择要测试的具体模型"
              disabled={testCandidates.length === 0}
              value={activeTestModel}
              onChange={(e) => setSelectedTestModel(e.target.value)}
              className="h-8 min-w-[200px] flex-1 max-w-sm rounded-md border border-border bg-elevated px-2.5 font-mono text-[12.5px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            >
              {testCandidates.length === 0 ? (
                <option value="">请先拉取可用模型或手动添加</option>
              ) : (
                testCandidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))
              )}
            </select>
          </div>

          <Button
            size="sm"
            variant="outline"
            disabled={testState?.loading || !activeTestModel}
            onClick={() => void handleTestConnectivity()}
            className="shrink-0"
          >
            {testState?.loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            测试连通
          </Button>
        </div>

        {testState && (
          <div
            data-testid="editor-test-result"
            className={cn(
              'flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[12px] font-medium',
              testState.loading
                ? 'bg-muted/60 text-secondary-foreground'
                : testState.ok
                  ? 'bg-emerald-500/10 text-grounding-zeroloss'
                  : 'bg-destructive-bg/70 text-destructive'
            )}
          >
            {testState.loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
            ) : testState.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{testState.text}</span>
          </div>
        )}
      </div>

      {/* Section 4: Save Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <div>
          {isNew && (
            <label className="inline-flex items-center gap-1.5 text-xs text-secondary-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={setAsDefaultChat}
                onChange={(e) => setSetAsDefaultChat(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-border accent-accent cursor-pointer"
              />
              <span>顺手设为默认主对话模型（Chat 槽位）</span>
            </label>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" disabled={saving} onClick={onCancel}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={saving}
            onClick={() => void handleSubmitSave()}
            data-testid="save-model-config-btn"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            保存AI设置
          </Button>
        </div>
      </div>
    </div>
  );
}
