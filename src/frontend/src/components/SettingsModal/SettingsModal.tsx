import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  CheckCircle2,
  FolderOpen,
  KeyRound,
  Layers,
  Loader2,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  deleteProviderSecret,
  fetchSettings,
  fetchUsageSummary,
  saveProviderSecret,
  testProviderConnection,
  updateSettings,
} from '@/api/endpoints/settings';
import { isTauriRuntime, pickDirectory } from '@/api/tauriBridge';
import type { ModelSlots, ProviderConfig, SettingsData, ThemeMode } from '@/api/types';
import { useAppStore, type SettingsTabKey } from '@/stores/useAppStore';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/controls';
import { pushToast } from '@/components/ui/toast';
import { cn, formatTokenCount } from '@/lib/utils';

const SLOT_LABELS: Array<{
  key: keyof ModelSlots;
  title: string;
  desc: string;
  optional?: boolean;
}> = [
  { key: 'chat', title: '主对话槽位 (Chat)', desc: '日常溯源问答、快速提炼与通用任务' },
  {
    key: 'reasoning',
    title: '深度推理槽位 (Reasoning)',
    desc: '严苛核查 Critic、复杂跨文档分析与深度报告',
  },
  {
    key: 'vision',
    title: '视觉兜底槽位 (Vision)',
    desc: '扫描版 PDF 页面与复杂图表 PPT 的按需多模态识别',
  },
  {
    key: 'embedding',
    title: '可选向量槽位 (Embedding)',
    desc: 'Phase 3 混合语义召回（留空即可，默认零向量负担）',
    optional: true,
  },
];

export function SettingsModal() {
  const queryClient = useQueryClient();
  const { settingsOpen, setSettingsOpen, settingsInitialTab, theme, setTheme, activeNotebookId } =
    useAppStore();
  const [activeTab, setActiveTab] = useState<SettingsTabKey>(settingsInitialTab);
  const [usageDays, setUsageDays] = useState<7 | 30 | 90>(30);
  const [usageScope, setUsageScope] = useState<'global' | 'notebook'>('global');
  const [draft, setDraft] = useState<SettingsData | null>(null);
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; text: string; loading?: boolean }>
  >({});
  const [addingProvider, setAddingProvider] = useState(false);
  const [newProvider, setNewProvider] = useState({
    id: '',
    name: '',
    base_url: 'https://api.openai.com/v1',
    models: 'gpt-4o-mini',
  });

  useEffect(() => {
    if (settingsOpen) {
      setActiveTab(settingsInitialTab);
    }
  }, [settingsOpen, settingsInitialTab]);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: fetchSettings,
    enabled: settingsOpen,
  });

  const usageNotebookId = usageScope === 'notebook' && activeNotebookId ? activeNotebookId : undefined;

  const usageQuery = useQuery({
    queryKey: ['usage', usageScope, usageNotebookId ?? 'all', usageDays],
    queryFn: () => fetchUsageSummary({ notebookId: usageNotebookId, days: usageDays }),
    enabled: settingsOpen,
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setDraft(structuredClone(settingsQuery.data));
    }
  }, [settingsQuery.data]);

  const saveSettingsMutation = useMutation({
    mutationFn: updateSettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(['settings'], updated);
      setDraft(structuredClone(updated));
      pushToast('全局设置已保存', 'success');
    },
    onError: (err: Error) => {
      pushToast('保存设置失败', 'error', err.message);
    },
  });

  const handleSaveSecret = async (providerId: string) => {
    const raw = (secretInputs[providerId] || '').trim();
    if (!raw) {
      pushToast('请输入 API Key', 'warning');
      return;
    }
    try {
      const res = await saveProviderSecret(providerId, raw);
      setSecretInputs((prev) => ({ ...prev, [providerId]: '' }));
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              providers: prev.providers.map((p) =>
                p.id === providerId
                  ? { ...p, has_api_key: res.has_api_key, masked_key: res.masked_key ?? null }
                  : p
              ),
            }
          : prev
      );
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      pushToast('API Key 已安全写入系统凭据管理器', 'success', `脱敏尾号：${res.masked_key}`);
    } catch (err) {
      pushToast('写入密钥失败', 'error', (err as Error).message);
    }
  };

  const handleDeleteSecret = async (providerId: string) => {
    try {
      await deleteProviderSecret(providerId);
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              providers: prev.providers.map((p) =>
                p.id === providerId ? { ...p, has_api_key: false, masked_key: null } : p
              ),
            }
          : prev
      );
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      pushToast('已从凭据管理器清除密钥', 'info');
    } catch (err) {
      pushToast('删除密钥失败', 'error', (err as Error).message);
    }
  };

  const handleTestProvider = async (provider: ProviderConfig) => {
    const model = provider.models[0] || 'gpt-4o';
    const override = secretInputs[provider.id]?.trim() || null;
    setTestResults((prev) => ({
      ...prev,
      [provider.id]: { ok: false, text: '测试连通中...', loading: true },
    }));
    try {
      const res = await testProviderConnection(provider.id, {
        model,
        api_key_override: override,
      });
      setTestResults((prev) => ({
        ...prev,
        [provider.id]: {
          ok: res.reachable,
          text: `连通正常 · ${res.latency_ms}ms (${res.model})`,
        },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [provider.id]: { ok: false, text: (err as Error).message },
      }));
    }
  };

  const handleAddCustomProvider = () => {
    if (!draft) return;
    const cleanId = newProvider.id
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    if (!cleanId || !newProvider.name.trim() || !newProvider.base_url.trim()) {
      pushToast('请完整填写自定义厂商 ID、名称和 Base URL', 'warning');
      return;
    }
    if (draft.providers.some((p) => p.id === cleanId)) {
      pushToast(`厂商 ID "${cleanId}" 已存在`, 'warning');
      return;
    }
    const models = newProvider.models
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    const created: ProviderConfig = {
      id: cleanId,
      name: newProvider.name.trim(),
      protocol: 'openai_compatible',
      base_url: newProvider.base_url.trim(),
      models: models.length > 0 ? models : ['default-model'],
      has_api_key: false,
      masked_key: null,
      builtin: false,
    };
    const nextProviders = [...draft.providers, created];
    setDraft({ ...draft, providers: nextProviders });
    saveSettingsMutation.mutate({
      providers: nextProviders.map(({ has_api_key: _h, masked_key: _m, ...rest }) => rest),
    });
    setAddingProvider(false);
    setNewProvider({ id: '', name: '', base_url: 'https://api.openai.com/v1', models: '' });
  };

  const handleCommitSettings = () => {
    if (!draft) return;
    saveSettingsMutation.mutate({
      workspace_root: draft.workspace_root,
      theme: draft.theme,
      grounding_defaults: draft.grounding_defaults,
      model_slots: draft.model_slots,
      providers: draft.providers.map(({ has_api_key: _h, masked_key: _m, ...rest }) => rest),
    });
  };

  const handlePickWorkspaceDir = async () => {
    if (!draft) return;
    const picked = await pickDirectory(draft.workspace_root);
    if (picked) {
      setDraft({ ...draft, workspace_root: picked });
    } else if (!isTauriRuntime()) {
      pushToast('浏览器预览模式暂不支持系统目录选择框', 'info', '请直接输入相对工作区路径，或使用 Tauri 桌面窗口选择');
    }
  };

  const handleThemeChange = (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    if (draft) {
      setDraft({ ...draft, theme: nextTheme });
    }
  };

  return (
    <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
      <DialogContent className="max-w-3xl p-0 overflow-hidden">
        <div className="border-b border-border px-5 pt-4 pb-3">
          <DialogHeader className="mb-0">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <SlidersHorizontal className="h-4 w-4 text-accent" strokeWidth={1.6} aria-hidden="true" />
              全局模型路由与工作区设置
            </DialogTitle>
            <DialogDescription>
              所有 API Key 托管于 Windows Credential Manager，接口永不回传明文密钥。
            </DialogDescription>
          </DialogHeader>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as SettingsTabKey)}
          className="flex flex-col"
        >
          <div className="border-b border-border bg-sidebar/60 px-5 py-2">
            <TabsList>
              <TabsTrigger value="providers">
                <KeyRound className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                模型厂商 & API Key
              </TabsTrigger>
              <TabsTrigger value="slots">
                <Layers className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                四槽位路由
              </TabsTrigger>
              <TabsTrigger value="grounding">
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                低幻觉与视觉策略
              </TabsTrigger>
              <TabsTrigger value="usage">
                <BarChart3 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                用量与费用
              </TabsTrigger>
              <TabsTrigger value="general">
                <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                外观与工作区
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="max-h-[62vh] overflow-y-auto px-5 py-4">
            {!draft ? (
              <div className="flex items-center justify-center py-12 text-muted-foreground gap-2">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                正在加载配置...
              </div>
            ) : (
              <>
                {/* Tab 1: Providers & API Keys */}
                <TabsContent value="providers" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-secondary-foreground">
                      原生支持 DeepSeek、Xiaomi MiMo、OpenAI 及任意 OpenAI-Compatible 端点。
                    </p>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => setAddingProvider((v) => !v)}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      添加自定义厂商
                    </Button>
                  </div>

                  {addingProvider && (
                    <div className="rounded-md border border-accent/30 bg-accent-soft/40 p-3 space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-secondary-foreground">
                            厂商唯一 ID
                          </label>
                          <Input
                            placeholder="如 openrouter / siliconflow"
                            value={newProvider.id}
                            onChange={(e) =>
                              setNewProvider((p) => ({ ...p, id: e.target.value }))
                            }
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-secondary-foreground">
                            显示名称
                          </label>
                          <Input
                            placeholder="如 OpenRouter"
                            value={newProvider.name}
                            onChange={(e) =>
                              setNewProvider((p) => ({ ...p, name: e.target.value }))
                            }
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-secondary-foreground">
                            Base URL
                          </label>
                          <Input
                            value={newProvider.base_url}
                            onChange={(e) =>
                              setNewProvider((p) => ({ ...p, base_url: e.target.value }))
                            }
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-secondary-foreground">
                            模型列表（逗号分隔）
                          </label>
                          <Input
                            placeholder="model-a, model-b"
                            value={newProvider.models}
                            onChange={(e) =>
                              setNewProvider((p) => ({ ...p, models: e.target.value }))
                            }
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button size="xs" variant="ghost" onClick={() => setAddingProvider(false)}>
                          取消
                        </Button>
                        <Button size="xs" onClick={handleAddCustomProvider}>
                          确认添加
                        </Button>
                      </div>
                    </div>
                  )}

                  {draft.providers.map((provider) => {
                    const testState = testResults[provider.id];
                    return (
                      <div
                        key={provider.id}
                        className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs font-semibold text-foreground">
                              {provider.name}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {provider.id}
                            </span>
                            {provider.has_api_key ? (
                              <Badge variant="zeroloss">
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                已托管 {provider.masked_key}
                              </Badge>
                            ) : (
                              <Badge variant="neutral">未配置密钥</Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={testState?.loading}
                              onClick={() => handleTestProvider(provider)}
                            >
                              {testState?.loading ? (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Zap className="h-3 w-3" aria-hidden="true" />
                              )}
                              测试连通性
                            </Button>
                            {provider.has_api_key && (
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => handleDeleteSecret(provider.id)}
                                aria-label={`清除 ${provider.name} 密钥`}
                                className="text-destructive hover:bg-destructive-bg hover:text-destructive"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                                清除密钥
                              </Button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] text-muted-foreground">
                              API Endpoint
                            </label>
                            <Input
                              value={provider.base_url}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  providers: draft.providers.map((p) =>
                                    p.id === provider.id ? { ...p, base_url: e.target.value } : p
                                  ),
                                })
                              }
                              className="font-mono text-[11px]"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] text-muted-foreground">
                              写入 / 覆盖 API Key（仅写不回显）
                            </label>
                            <div className="flex gap-1.5">
                              <Input
                                type="password"
                                autoComplete="new-password"
                                placeholder={
                                  provider.has_api_key
                                    ? `已配置 (${provider.masked_key})，输入新密钥覆盖`
                                    : 'sk-...'
                                }
                                value={secretInputs[provider.id] || ''}
                                onChange={(e) =>
                                  setSecretInputs((prev) => ({
                                    ...prev,
                                    [provider.id]: e.target.value,
                                  }))
                                }
                                className="font-mono text-[11px]"
                              />
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleSaveSecret(provider.id)}
                              >
                                写入
                              </Button>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-muted-foreground">可用模型：</span>
                            {provider.models.map((m) => (
                              <code
                                key={m}
                                className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-secondary-foreground"
                              >
                                {m}
                              </code>
                            ))}
                          </div>
                          {testState && (
                            <span
                              className={cn(
                                'font-medium',
                                testState.ok ? 'text-grounding-zeroloss' : 'text-destructive'
                              )}
                            >
                              {testState.text}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </TabsContent>

                {/* Tab 2: Four Model Slots */}
                <TabsContent value="slots" className="space-y-3">
                  <p className="text-xs text-secondary-foreground">
                    按任务类型解耦绑定模型厂商，不同槽位可混搭 DeepSeek / MiMo / ChatGPT。
                  </p>
                  {SLOT_LABELS.map((slotMeta) => {
                    const current = draft.model_slots[slotMeta.key];
                    const activeProvider = draft.providers.find(
                      (p) => p.id === current?.provider_id
                    );
                    return (
                      <div
                        key={slotMeta.key}
                        className="rounded-lg border border-border bg-canvas/50 p-3.5"
                      >
                        <div className="mb-2.5 flex items-center justify-between">
                          <div>
                            <div className="text-xs font-semibold text-foreground">
                              {slotMeta.title}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {slotMeta.desc}
                            </div>
                          </div>
                          {slotMeta.optional && (
                            <Badge variant="neutral">可选</Badge>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="mb-1 block text-[11px] text-muted-foreground">
                              厂商 Provider
                            </label>
                            <select
                              aria-label={`${slotMeta.title} 厂商`}
                              className="h-8 w-full rounded-md border border-border bg-elevated px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              value={current?.provider_id || ''}
                              onChange={(e) => {
                                const pid = e.target.value;
                                if (!pid) {
                                  setDraft({
                                    ...draft,
                                    model_slots: { ...draft.model_slots, [slotMeta.key]: null },
                                  });
                                  return;
                                }
                                const p = draft.providers.find((x) => x.id === pid);
                                setDraft({
                                  ...draft,
                                  model_slots: {
                                    ...draft.model_slots,
                                    [slotMeta.key]: {
                                      provider_id: pid,
                                      model: p?.models[0] || '',
                                    },
                                  },
                                });
                              }}
                            >
                              {slotMeta.optional && <option value="">不启用 (null)</option>}
                              {draft.providers.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} {p.has_api_key ? '✓' : '(未配Key)'}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] text-muted-foreground">
                              模型 Model
                            </label>
                            <select
                              aria-label={`${slotMeta.title} 模型`}
                              disabled={!current}
                              className="h-8 w-full rounded-md border border-border bg-elevated px-2.5 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                              value={current?.model || ''}
                              onChange={(e) => {
                                if (!current) return;
                                setDraft({
                                  ...draft,
                                  model_slots: {
                                    ...draft.model_slots,
                                    [slotMeta.key]: { ...current, model: e.target.value },
                                  },
                                });
                              }}
                            >
                              {!current && <option value="">未启用</option>}
                              {(activeProvider?.models || []).map((m) => (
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
                </TabsContent>

                {/* Tab 3: Grounding & Vision Defaults */}
                <TabsContent value="grounding" className="space-y-3.5">
                  <div className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-foreground">
                          默认开启严苛核查模式（Critic Audit）
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          开启后每次回答自动追加断言蕴含校验并展示核验得分徽章
                        </div>
                      </div>
                      <Switch
                        checked={draft.grounding_defaults.strict_verify_default}
                        onCheckedChange={(checked) =>
                          setDraft({
                            ...draft,
                            grounding_defaults: {
                              ...draft.grounding_defaults,
                              strict_verify_default: checked,
                            },
                          })
                        }
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-2 border-t border-border">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-secondary-foreground">
                          全量直注 Token 上限
                        </label>
                        <Input
                          type="number"
                          min={4000}
                          max={200000}
                          step={2000}
                          className="font-mono tabular-nums"
                          value={draft.grounding_defaults.zero_loss_token_limit}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              grounding_defaults: {
                                ...draft.grounding_defaults,
                                zero_loss_token_limit: Number(e.target.value) || 48000,
                              },
                            })
                          }
                        />
                        <p className="mt-1 text-[10.5px] text-muted-foreground">
                          超出后自动切为目录树 + FTS5 检索
                        </p>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-secondary-foreground">
                          扫描页视觉确认阈值（页）
                        </label>
                        <Input
                          type="number"
                          min={1}
                          max={50}
                          className="font-mono tabular-nums"
                          value={draft.grounding_defaults.vision_confirm_page_threshold}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              grounding_defaults: {
                                ...draft.grounding_defaults,
                                vision_confirm_page_threshold: Number(e.target.value) || 5,
                              },
                            })
                          }
                        />
                        <p className="mt-1 text-[10.5px] text-muted-foreground">
                          超过该页数先弹窗确认费用
                        </p>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-secondary-foreground">
                          视觉渲染 DPI
                        </label>
                        <Input
                          type="number"
                          min={72}
                          max={300}
                          step={10}
                          className="font-mono tabular-nums"
                          value={draft.grounding_defaults.vision_render_dpi}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              grounding_defaults: {
                                ...draft.grounding_defaults,
                                vision_render_dpi: Number(e.target.value) || 150,
                              },
                            })
                          }
                        />
                        <p className="mt-1 text-[10.5px] text-muted-foreground">
                          默认 150 DPI 兼顾清晰度与成本
                        </p>
                      </div>
                    </div>
                  </div>
                </TabsContent>

                {/* Tab 4: Token Usage & Estimated Cost (/api/v1/usage/summary) */}
                <TabsContent value="usage" className="space-y-4" data-testid="settings-usage-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <div
                        role="group"
                        aria-label="统计时间范围"
                        className="flex items-center rounded-md border border-border bg-canvas p-0.5 text-[11px]"
                      >
                        {([7, 30, 90] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setUsageDays(d)}
                            className={cn(
                              'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                              usageDays === d
                                ? 'bg-elevated text-accent shadow-subtle'
                                : 'text-secondary-foreground hover:text-foreground'
                            )}
                          >
                            近 {d} 天
                          </button>
                        ))}
                      </div>

                      <div
                        role="group"
                        aria-label="统计范围"
                        className="flex items-center rounded-md border border-border bg-canvas p-0.5 text-[11px]"
                      >
                        <button
                          type="button"
                          onClick={() => setUsageScope('global')}
                          className={cn(
                            'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                            usageScope === 'global'
                              ? 'bg-elevated text-accent shadow-subtle'
                              : 'text-secondary-foreground hover:text-foreground'
                          )}
                        >
                          全部 Notebook
                        </button>
                        <button
                          type="button"
                          disabled={!activeNotebookId}
                          onClick={() => setUsageScope('notebook')}
                          className={cn(
                            'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
                            usageScope === 'notebook'
                              ? 'bg-elevated text-accent shadow-subtle'
                              : 'text-secondary-foreground hover:text-foreground'
                          )}
                        >
                          当前 Notebook
                        </button>
                      </div>
                    </div>

                    <Button
                      size="xs"
                      variant="outline"
                      disabled={usageQuery.isFetching}
                      onClick={() => void usageQuery.refetch()}
                    >
                      <RefreshCw
                        className={cn('h-3 w-3', usageQuery.isFetching && 'animate-spin')}
                        aria-hidden="true"
                      />
                      刷新统计
                    </Button>
                  </div>

                  {usageQuery.isLoading ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      正在汇总本地 Token 与费用日志...
                    </div>
                  ) : usageQuery.data ? (
                    (() => {
                      const summary = usageQuery.data;
                      const grandTotal =
                        summary.total_prompt_tokens + summary.total_completion_tokens;
                      const sortedProviders = [...summary.by_provider].sort(
                        (a, b) =>
                          b.prompt_tokens +
                          b.completion_tokens -
                          (a.prompt_tokens + a.completion_tokens)
                      );
                      const maxProviderTokens = Math.max(
                        1,
                        ...sortedProviders.map((p) => p.prompt_tokens + p.completion_tokens)
                      );

                      return (
                        <>
                          {/* 4 KPI Summary Cards */}
                          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                            <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
                              <div className="text-[11px] text-muted-foreground">Prompt Tokens</div>
                              <div className="mt-1 font-mono text-base font-bold text-foreground tabular-nums">
                                {formatTokenCount(summary.total_prompt_tokens)}
                              </div>
                            </div>
                            <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
                              <div className="text-[11px] text-muted-foreground">
                                Completion Tokens
                              </div>
                              <div className="mt-1 font-mono text-base font-bold text-foreground tabular-nums">
                                {formatTokenCount(summary.total_completion_tokens)}
                              </div>
                            </div>
                            <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
                              <div className="text-[11px] text-muted-foreground">总计 Tokens</div>
                              <div className="mt-1 font-mono text-base font-bold text-foreground tabular-nums">
                                {formatTokenCount(grandTotal)}
                              </div>
                            </div>
                            <div className="rounded-lg border border-accent/30 bg-accent-soft/50 px-3 py-2.5">
                              <div className="text-[11px] text-accent">预估总费用</div>
                              <div className="mt-1 font-mono text-base font-bold text-accent tabular-nums">
                                ${summary.estimated_cost_usd.toFixed(4)}
                              </div>
                            </div>
                          </div>

                          {/* Per-Provider Horizontal Stacked Bars + Accessible Data Table */}
                          <div className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-foreground">
                                按模型厂商消耗分布（降序）
                              </span>
                              <div className="flex items-center gap-3 text-[10.5px] text-muted-foreground">
                                <span className="inline-flex items-center gap-1">
                                  <span className="h-2 w-2 rounded-sm bg-accent" aria-hidden="true" />
                                  Prompt 输入
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <span className="h-2 w-2 rounded-sm bg-emerald-500" aria-hidden="true" />
                                  Completion 输出
                                </span>
                              </div>
                            </div>

                            {sortedProviders.length === 0 ? (
                              <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                                所选时间范围内暂无模型调用记录
                              </div>
                            ) : (
                              <>
                                <div className="space-y-2.5">
                                  {sortedProviders.map((row) => {
                                    const rowTotal = row.prompt_tokens + row.completion_tokens;
                                    const barWidthPct = Math.max(
                                      4,
                                      Math.round((rowTotal / maxProviderTokens) * 100)
                                    );
                                    const promptPct =
                                      rowTotal > 0
                                        ? Math.round((row.prompt_tokens / rowTotal) * 100)
                                        : 0;
                                    const sharePct =
                                      grandTotal > 0
                                        ? Math.round((rowTotal / grandTotal) * 100)
                                        : 0;
                                    const providerLabel =
                                      draft.providers.find((p) => p.id === row.provider_id)?.name ||
                                      row.provider_id;

                                    return (
                                      <div key={row.provider_id} className="space-y-1">
                                        <div className="flex items-center justify-between text-[11.5px]">
                                          <div className="flex items-center gap-1.5">
                                            <span className="font-semibold text-foreground">
                                              {providerLabel}
                                            </span>
                                            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                                              {row.provider_id}
                                            </code>
                                          </div>
                                          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                                            <span className="text-secondary-foreground">
                                              {formatTokenCount(rowTotal)} tok ({sharePct}%)
                                            </span>
                                            <span className="font-semibold text-accent">
                                              ${row.estimated_cost_usd.toFixed(4)}
                                            </span>
                                          </div>
                                        </div>
                                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                                          <div
                                            className="flex h-full overflow-hidden rounded-full"
                                            style={{ width: `${barWidthPct}%` }}
                                          >
                                            <div
                                              className="h-full bg-accent"
                                              style={{ width: `${promptPct}%` }}
                                              title={`Prompt: ${row.prompt_tokens.toLocaleString()}`}
                                            />
                                            <div
                                              className="h-full bg-emerald-500"
                                              style={{ width: `${100 - promptPct}%` }}
                                              title={`Completion: ${row.completion_tokens.toLocaleString()}`}
                                            />
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>

                                {/* Accessible Tabular Breakdown */}
                                <div className="overflow-x-auto rounded-md border border-border bg-elevated">
                                  <table className="w-full border-collapse text-[11.5px]">
                                    <thead>
                                      <tr className="border-b border-border bg-sidebar/70 text-left text-muted-foreground">
                                        <th className="px-2.5 py-1.5 font-medium">厂商</th>
                                        <th className="px-2.5 py-1.5 text-right font-medium">
                                          Prompt Tokens
                                        </th>
                                        <th className="px-2.5 py-1.5 text-right font-medium">
                                          Completion Tokens
                                        </th>
                                        <th className="px-2.5 py-1.5 text-right font-medium">
                                          预估费用 (USD)
                                        </th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {sortedProviders.map((row) => (
                                        <tr
                                          key={`tbl-${row.provider_id}`}
                                          className="border-b border-border/60 last:border-b-0 tabular-nums"
                                        >
                                          <td className="px-2.5 py-1.5 font-medium text-foreground">
                                            {draft.providers.find((p) => p.id === row.provider_id)
                                              ?.name || row.provider_id}
                                          </td>
                                          <td className="px-2.5 py-1.5 text-right font-mono text-secondary-foreground">
                                            {row.prompt_tokens.toLocaleString()}
                                          </td>
                                          <td className="px-2.5 py-1.5 text-right font-mono text-secondary-foreground">
                                            {row.completion_tokens.toLocaleString()}
                                          </td>
                                          <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-accent">
                                            ${row.estimated_cost_usd.toFixed(4)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </>
                            )}

                            <p className="text-[10.5px] text-muted-foreground">
                              数据实时统计自本地 SQLite <code>token_usage_logs</code>（覆盖 Ask、Critic、Vision、报告、PPT 与卡片全部任务），费用按 <code>.app/pricing.json</code> 单价估算。
                            </p>
                          </div>
                        </>
                      );
                    })()
                  ) : null}
                </TabsContent>

                {/* Tab 5: General, Theme & Workspace */}
                <TabsContent value="general" className="space-y-4">
                  <div className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-2.5">
                    <div className="text-xs font-semibold text-foreground">界面主题</div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'light', label: '浅色纸张', icon: Sun },
                          { id: 'dark', label: '深色护眼', icon: Moon },
                          { id: 'system', label: '跟随系统', icon: Monitor },
                        ] as const
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = theme === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleThemeChange(opt.id)}
                            className={cn(
                              'flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-foreground">
                      全局本地工作区目录（WorkspaceRoot）
                    </div>
                    <div className="flex gap-2">
                      <Input
                        value={draft.workspace_root}
                        onChange={(e) => setDraft({ ...draft, workspace_root: e.target.value })}
                        className="font-mono text-xs"
                      />
                      <Button variant="outline" size="md" onClick={handlePickWorkspaceDir}>
                        <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        浏览目录
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      开发期默认使用相对路径 <code>./local_workspace</code>，所有原始文件与笔记本地透明可读。
                    </p>
                  </div>

                  {usageQuery.data && (
                    <div className="flex items-center justify-between rounded-lg border border-border bg-canvas/50 px-3.5 py-2.5 text-xs">
                      <span className="text-secondary-foreground tabular-nums">
                        当前统计周期估算成本：
                        <strong className="ml-1 font-mono text-accent">
                          ${usageQuery.data.estimated_cost_usd.toFixed(4)} USD
                        </strong>
                      </span>
                      <Button size="xs" variant="outline" onClick={() => setActiveTab('usage')}>
                        <BarChart3 className="h-3 w-3" aria-hidden="true" />
                        查看完整用量与费用明细
                      </Button>
                    </div>
                  )}
                </TabsContent>
              </>
            )}
          </div>
        </Tabs>

        <div className="flex items-center justify-between border-t border-border bg-sidebar/40 px-5 py-3">
          <span className="text-[11px] text-muted-foreground">
            契约对齐：<code>/api/v1/settings</code> & <code>/providers/&#123;id&#125;/secret</code>
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setSettingsOpen(false)}>
              关闭
            </Button>
            <Button
              disabled={!draft || saveSettingsMutation.isPending}
              onClick={handleCommitSettings}
            >
              {saveSettingsMutation.isPending && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              )}
              保存设置
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
