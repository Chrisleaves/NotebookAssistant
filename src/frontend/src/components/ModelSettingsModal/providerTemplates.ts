import type {
  FetchedProviderModel,
  ModelSlots,
  ProviderConfig,
  ProviderModelCategory,
} from '@/api/types';

export type VendorKey = 'deepseek' | 'mimo' | 'openai' | 'custom';

export const MIMO_PAYG_URL = 'https://api.xiaomimimo.com/v1';
export const MIMO_TOKEN_PLAN_URL = 'https://token-plan-cn.xiaomimimo.com/v1';

export interface VendorTemplate {
  key: VendorKey;
  title: string;
  subtitle: string;
  badge: string;
  defaultName: string;
  defaultBaseUrl: string;
  defaultModels: string[];
  keyPlaceholder: string;
  endpointNote: string;
}

export const VENDOR_TEMPLATES: VendorTemplate[] = [
  {
    key: 'deepseek',
    title: 'DeepSeek',
    subtitle: '高性价比对话与深度推理模型，原生支持思考过程拆流',
    badge: '推荐主对话',
    defaultName: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-...',
    endpointNote: '默认端点 https://api.deepseek.com/v1',
  },
  {
    key: 'mimo',
    title: '小米 MiMo',
    subtitle: '支持按量计费与 Token Plan 双端点，兼容 sk- / tp- / ttp- 密钥',
    badge: '双端点适配',
    defaultName: 'Xiaomi MiMo',
    defaultBaseUrl: MIMO_PAYG_URL,
    defaultModels: ['mimo-v2.6-pro', 'mimo-v2.6-flash', 'mimo-v2.6-pro-ultraspeed'],
    keyPlaceholder: 'sk-... / tp-... / ttp-...',
    endpointNote: '支持按量 api.xiaomimimo.com/v1 与 Token Plan token-plan-cn.xiaomimimo.com/v1',
  },
  {
    key: 'openai',
    title: 'OpenAI / ChatGPT',
    subtitle: '旗舰多模态与推理模型，推荐通过 /v1/models 实时拉取可用列表',
    badge: '多模态 / 视觉',
    defaultName: 'OpenAI / ChatGPT',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-5', 'gpt-5-mini', 'gpt-5-nano'],
    keyPlaceholder: 'sk-...',
    endpointNote: '默认端点 https://api.openai.com/v1',
  },
  {
    key: 'custom',
    title: '自定义 OpenAI 兼容厂商',
    subtitle: '接入硅基流动、OpenRouter、OneAPI、本地 Ollama 等兼容接口',
    badge: 'OpenAI 兼容',
    defaultName: '',
    defaultBaseUrl: 'https://',
    defaultModels: [],
    keyPlaceholder: 'sk-...（本地 Ollama 可填 ollama）',
    endpointNote: '自动兼容末尾带或不带 /v1 的 /models 拉取',
  },
];

export const CATEGORY_META: Record<
  ProviderModelCategory,
  { label: string; className: string }
> = {
  chat: {
    label: '对话',
    className: 'bg-accent-soft text-accent border border-accent/25',
  },
  reasoning: {
    label: '推理',
    className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25',
  },
  embedding: {
    label: '向量',
    className:
      'bg-grounding-zeroloss-bg text-grounding-zeroloss border border-grounding-zeroloss-border',
  },
  audio: {
    label: '音频',
    className: 'bg-muted text-muted-foreground border border-border',
  },
  other: {
    label: '其他',
    className: 'bg-muted text-muted-foreground border border-border',
  },
};

export const SLOT_META: Array<{
  key: keyof ModelSlots;
  shortLabel: string;
  title: string;
  desc: string;
  optional?: boolean;
}> = [
  {
    key: 'chat',
    shortLabel: '主对话',
    title: '主对话槽位 (Chat)',
    desc: '日常溯源问答、快速提炼与通用 Studio 产物生成',
  },
  {
    key: 'reasoning',
    shortLabel: '深度推理',
    title: '深度推理槽位 (Reasoning)',
    desc: '严苛核查 Critic、复杂跨文档目录树分析与深度报告',
  },
  {
    key: 'vision',
    shortLabel: '视觉兜底',
    title: '视觉兜底槽位 (Vision)',
    desc: '扫描版 PDF 页面与复杂图表 PPT 的按需多模态识别（可从任意已配置多模态模型中选择）',
    optional: true,
  },
  {
    key: 'embedding',
    shortLabel: '向量',
    title: '可选向量槽位 (Embedding)',
    desc: '配置后自动开启「目录树 + FTS5 + 云端向量 RRF」混合语义召回（留空保持零向量负担）',
    optional: true,
  },
];

const EMBEDDING_NAME_RE =
  /(embed|embedding|text-similarity|text-search|(^|[-_./:])(bge|e5)($|[-_./:]))/i;

export function isLikelyEmbeddingModel(modelId: string): boolean {
  return EMBEDDING_NAME_RE.test(modelId.trim());
}

export function isConversationalCategory(category: ProviderModelCategory): boolean {
  return category === 'chat' || category === 'reasoning';
}

export function isConfiguredProvider(provider: ProviderConfig): boolean {
  return provider.has_api_key || !provider.builtin;
}

export function inferVendorKey(provider: Pick<ProviderConfig, 'id' | 'base_url'>): VendorKey {
  const pid = provider.id.toLowerCase();
  const url = provider.base_url.toLowerCase();
  if (pid === 'mimo' || pid.startsWith('mimo-') || url.includes('xiaomimimo.com')) return 'mimo';
  if (pid === 'deepseek' || pid.startsWith('deepseek-') || url.includes('deepseek.com')) {
    return 'deepseek';
  }
  if (pid === 'openai' || pid.startsWith('openai-') || url.includes('api.openai.com')) {
    return 'openai';
  }
  return 'custom';
}

export function isMimoProviderConfig(id: string, baseUrl: string): boolean {
  return inferVendorKey({ id, base_url: baseUrl }) === 'mimo';
}

export function getVendorBadgeLabel(vendor: VendorKey): string {
  switch (vendor) {
    case 'deepseek':
      return 'DeepSeek';
    case 'mimo':
      return '小米 MiMo';
    case 'openai':
      return 'OpenAI';
    default:
      return '自定义兼容';
  }
}

export function allocateNewProviderConfig(
  vendorKey: VendorKey,
  existingProviders: ProviderConfig[]
): ProviderConfig {
  const tpl = VENDOR_TEMPLATES.find((v) => v.key === vendorKey) ?? VENDOR_TEMPLATES[3];
  const existingIds = new Set(existingProviders.map((p) => p.id));

  // If canonical built-in slot exists and is still unconfigured, reuse its canonical ID
  if (vendorKey !== 'custom') {
    const canonical = existingProviders.find((p) => p.id === vendorKey);
    if (canonical && !isConfiguredProvider(canonical)) {
      return {
        ...canonical,
        name: canonical.name || tpl.defaultName,
        base_url: canonical.base_url || tpl.defaultBaseUrl,
        models: canonical.models.length > 0 ? [...canonical.models] : [...tpl.defaultModels],
      };
    }
  }

  // Otherwise allocate a fresh unique multi-instance ID
  const prefix = vendorKey === 'custom' ? 'custom' : vendorKey;
  let seq = existingIds.has(prefix) ? 2 : 1;
  let candidateId = seq === 1 && vendorKey !== 'custom' ? prefix : `${prefix}-${seq}`;
  while (existingIds.has(candidateId)) {
    seq += 1;
    candidateId = `${prefix}-${seq}`;
  }

  const sameVendorCount = existingProviders.filter(
    (p) => isConfiguredProvider(p) && inferVendorKey(p) === vendorKey
  ).length;

  const defaultName =
    vendorKey === 'custom'
      ? ''
      : sameVendorCount > 0
        ? `${tpl.defaultName} #${sameVendorCount + 1}`
        : tpl.defaultName;

  return {
    id: candidateId,
    name: defaultName,
    protocol: 'openai_compatible',
    base_url: tpl.defaultBaseUrl,
    models: [...tpl.defaultModels],
    has_api_key: false,
    masked_key: null,
    builtin: false,
  };
}

export function getBoundSlotLabels(providerId: string, slots: ModelSlots): string[] {
  const labels: string[] = [];
  for (const meta of SLOT_META) {
    const bound = slots[meta.key];
    if (bound && bound.provider_id === providerId) {
      labels.push(meta.shortLabel);
    }
  }
  return labels;
}

export function syncSlotsAfterProviderModelsChange(
  slots: ModelSlots,
  providerId: string,
  nextModels: string[],
  fetchedCatalog?: FetchedProviderModel[]
): ModelSlots {
  const nextSlots: ModelSlots = { ...slots };
  for (const meta of SLOT_META) {
    const slot = nextSlots[meta.key];
    if (!slot || slot.provider_id !== providerId) continue;
    if (nextModels.includes(slot.model)) continue;

    if (nextModels.length === 0) {
      nextSlots[meta.key] = { provider_id: providerId, model: '' };
      continue;
    }

    if (meta.key === 'reasoning' && fetchedCatalog) {
      const preferredReasoning = fetchedCatalog.find(
        (m) => m.category === 'reasoning' && nextModels.includes(m.id)
      );
      if (preferredReasoning) {
        nextSlots[meta.key] = { provider_id: providerId, model: preferredReasoning.id };
        continue;
      }
    }

    if (meta.key === 'embedding') {
      const preferredEmb =
        fetchedCatalog?.find((m) => m.category === 'embedding' && nextModels.includes(m.id))?.id ||
        nextModels.find(isLikelyEmbeddingModel);
      if (preferredEmb) {
        nextSlots[meta.key] = { provider_id: providerId, model: preferredEmb };
        continue;
      }
    }

    nextSlots[meta.key] = { provider_id: providerId, model: nextModels[0] };
  }
  return nextSlots;
}

export function cleanupSlotsAfterProviderDelete(
  slots: ModelSlots,
  deletedProviderId: string
): ModelSlots {
  const nextSlots: ModelSlots = { ...slots };
  for (const meta of SLOT_META) {
    if (nextSlots[meta.key]?.provider_id === deletedProviderId) {
      nextSlots[meta.key] = null;
    }
  }
  return nextSlots;
}
