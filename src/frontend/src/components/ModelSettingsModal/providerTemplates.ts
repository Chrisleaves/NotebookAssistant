import type {
  FetchedProviderModel,
  ModelSlots,
  ProviderConfig,
  ProviderModelCategory,
} from '@/api/types';

export type VendorKey =
  | 'deepseek'
  | 'qwen'
  | 'doubao'
  | 'zhipu'
  | 'kimi'
  | 'minimax'
  | 'mimo'
  | 'hunyuan'
  | 'qianfan'
  | 'spark'
  | 'siliconflow'
  | 'openai'
  | 'gemini'
  | 'custom';

export type VendorRegion = 'domestic' | 'international' | 'custom';

export interface VendorEndpointPreset {
  label: string;
  url: string;
}

export const MIMO_PAYG_URL = 'https://api.xiaomimimo.com/v1';
export const MIMO_TOKEN_PLAN_URL = 'https://token-plan-cn.xiaomimimo.com/v1';
export const QWEN_CN_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
export const QWEN_INTL_URL = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
export const ZHIPU_CN_URL = 'https://open.bigmodel.cn/api/paas/v4';
export const ZHIPU_INTL_URL = 'https://api.z.ai/api/paas/v4';
export const KIMI_CN_URL = 'https://api.moonshot.cn/v1';
export const KIMI_INTL_URL = 'https://api.moonshot.ai/v1';
export const MINIMAX_CN_URL = 'https://api.minimaxi.com/v1';
export const MINIMAX_INTL_URL = 'https://api.minimax.io/v1';
export const SILICONFLOW_CN_URL = 'https://api.siliconflow.cn/v1';
export const SILICONFLOW_INTL_URL = 'https://api.siliconflow.com/v1';
export const GEMINI_OPENAI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

export interface VendorTemplate {
  key: VendorKey;
  region: VendorRegion;
  title: string;
  shortLabel: string;
  subtitle: string;
  badge: string;
  iconSrc: string | null;
  defaultName: string;
  defaultBaseUrl: string;
  defaultModels: string[];
  keyPlaceholder: string;
  endpointNote: string;
  endpointPresets?: VendorEndpointPreset[];
  manualModelHint?: string;
  fetchTip?: string;
}

export const VENDOR_TEMPLATES: VendorTemplate[] = [
  // ======================== 国内主流大模型 ========================
  {
    key: 'deepseek',
    region: 'domestic',
    title: 'DeepSeek',
    shortLabel: 'DeepSeek',
    subtitle: '高性价比对话与深度推理模型，原生支持思考过程拆流',
    badge: '推荐主对话',
    iconSrc: '/vendor-icons/deepseek.svg',
    defaultName: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-...',
    endpointNote: 'api.deepseek.com/v1',
    manualModelHint: '如 deepseek-chat / deepseek-reasoner',
  },
  {
    key: 'qwen',
    region: 'domestic',
    title: '通义千问 · 阿里云百炼',
    shortLabel: '通义千问',
    subtitle: '阿里百炼 DashScope 兼容接口，覆盖 Qwen 全系对话、VL 视觉与 Embedding',
    badge: '全栈模型',
    iconSrc: '/vendor-icons/qwen.svg',
    defaultName: '通义千问 (百炼)',
    defaultBaseUrl: QWEN_CN_URL,
    defaultModels: ['qwen-max', 'qwen-plus', 'qwen-flash', 'qwen-vl-max', 'text-embedding-v4'],
    keyPlaceholder: 'sk-...',
    endpointNote: 'dashscope.aliyuncs.com/compatible-mode/v1',
    endpointPresets: [
      { label: '中国大陆 (北京)', url: QWEN_CN_URL },
      { label: '国际站 (新加坡)', url: QWEN_INTL_URL },
    ],
    manualModelHint: '如 qwen-max / qwen-plus / qwen-vl-max / text-embedding-v4',
    fetchTip: '百炼支持通用域名或业务空间专属域名；Embedding 请求将自动按单批 10 条安全分段。',
  },
  {
    key: 'doubao',
    region: 'domestic',
    title: '豆包 · 火山方舟 Ark',
    shortLabel: '豆包',
    subtitle: '字节跳动火山方舟 v3 兼容接口，支持豆包旗舰、多模态与推理接入点',
    badge: '长文本 / 视觉',
    iconSrc: '/vendor-icons/doubao.svg',
    defaultName: '豆包 (火山方舟)',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModels: ['doubao-seed-1-6-250615', 'doubao-1-5-pro-32k-250115'],
    keyPlaceholder: '方舟 API Key',
    endpointNote: 'ark.cn-beijing.volces.com/api/v3',
    manualModelHint: '填写模型 ID 或控制台推理接入点 ID（如 ep-2026xxxx-xxxxx）',
    fetchTip: '火山方舟既支持官方模型 ID，也支持直接填入控制台创建的推理接入点 ID（ep- 开头）。',
  },
  {
    key: 'zhipu',
    region: 'domestic',
    title: '智谱 BigModel (GLM)',
    shortLabel: '智谱 GLM',
    subtitle: '智谱清言开放平台 paas/v4 兼容接口，覆盖 GLM 对话、视觉与向量模型',
    badge: '对话 / 向量',
    iconSrc: '/vendor-icons/zhipu.svg',
    defaultName: '智谱 BigModel',
    defaultBaseUrl: ZHIPU_CN_URL,
    defaultModels: ['glm-4.5', 'glm-4.5-air', 'glm-4-plus', 'glm-4v-plus', 'embedding-3'],
    keyPlaceholder: '智谱 API Key（id.secret 格式）',
    endpointNote: 'open.bigmodel.cn/api/paas/v4',
    endpointPresets: [
      { label: '国内站', url: ZHIPU_CN_URL },
      { label: '国际站 (Z.ai)', url: ZHIPU_INTL_URL },
    ],
    manualModelHint: '如 glm-4.5 / glm-4-plus / glm-4v-plus / embedding-3',
    fetchTip: 'Base URL 以 /api/paas/v4 结尾，请勿再追加 /v1；若账户未开放 /models 可直接点选或手动添加模型。',
  },
  {
    key: 'kimi',
    region: 'domestic',
    title: 'Kimi · 月之暗面',
    shortLabel: 'Kimi',
    subtitle: 'Moonshot AI 超长上下文与多模态推理，原生支持 /v1/models 拉取',
    badge: '超长上下文',
    iconSrc: '/vendor-icons/kimi.svg',
    defaultName: 'Kimi (月之暗面)',
    defaultBaseUrl: KIMI_CN_URL,
    defaultModels: ['kimi-k2.5', 'kimi-k2-0905-preview', 'kimi-k2-thinking'],
    keyPlaceholder: 'sk-...',
    endpointNote: 'api.moonshot.cn/v1',
    endpointPresets: [
      { label: '国内站 (.cn)', url: KIMI_CN_URL },
      { label: '国际站 (.ai)', url: KIMI_INTL_URL },
    ],
    manualModelHint: '如 kimi-k2.5 / kimi-k2-thinking',
  },
  {
    key: 'minimax',
    region: 'domestic',
    title: 'MiniMax 开放平台',
    shortLabel: 'MiniMax',
    subtitle: '支持 1M 超长上下文与多模态深度思考，原生返回 reasoning_content',
    badge: '百万上下文',
    iconSrc: '/vendor-icons/minimax.svg',
    defaultName: 'MiniMax',
    defaultBaseUrl: MINIMAX_CN_URL,
    defaultModels: ['MiniMax-M2.5', 'MiniMax-M2.5-highspeed'],
    keyPlaceholder: 'eyJ... / sk-...',
    endpointNote: 'api.minimaxi.com/v1',
    endpointPresets: [
      { label: '国内站 (.com)', url: MINIMAX_CN_URL },
      { label: '国际站 (.io)', url: MINIMAX_INTL_URL },
    ],
    manualModelHint: '如 MiniMax-M2.5 / MiniMax-M4',
  },
  {
    key: 'mimo',
    region: 'domestic',
    title: '小米 MiMo',
    shortLabel: '小米 MiMo',
    subtitle: '支持按量计费与 Token Plan 双端点，兼容 sk- / tp- / ttp- 密钥与双鉴权头',
    badge: '双端点适配',
    iconSrc: '/vendor-icons/mimo.svg',
    defaultName: 'Xiaomi MiMo',
    defaultBaseUrl: MIMO_PAYG_URL,
    defaultModels: ['mimo-v2.6-pro', 'mimo-v2.6-flash', 'mimo-v2.6-pro-ultraspeed'],
    keyPlaceholder: 'sk-... / tp-... / ttp-...',
    endpointNote: 'api.xiaomimimo.com/v1',
    endpointPresets: [
      { label: '按量计费', url: MIMO_PAYG_URL },
      { label: 'Token Plan', url: MIMO_TOKEN_PLAN_URL },
    ],
    manualModelHint: '如 mimo-v2.6-pro / mimo-v2.6-flash',
  },
  {
    key: 'hunyuan',
    region: 'domestic',
    title: '腾讯混元 Hunyuan',
    shortLabel: '腾讯混元',
    subtitle: '腾讯云混元 OpenAI 兼容接口，覆盖 TurboS 对话、T1 深度推理与视觉',
    badge: '腾讯云',
    iconSrc: '/vendor-icons/hunyuan.svg',
    defaultName: '腾讯混元',
    defaultBaseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    defaultModels: ['hunyuan-turbos-latest', 'hunyuan-t1-latest', 'hunyuan-vision', 'hunyuan-lite'],
    keyPlaceholder: 'sk-...',
    endpointNote: 'api.hunyuan.cloud.tencent.com/v1',
    manualModelHint: '如 hunyuan-turbos-latest / hunyuan-t1-latest / hunyuan-vision',
  },
  {
    key: 'qianfan',
    region: 'domestic',
    title: '百度千帆 · 文心 ERNIE',
    shortLabel: '百度千帆',
    subtitle: '百度智能云千帆 v2 兼容协议，支持文心系列与平台托管开源模型',
    badge: '千帆 v2',
    iconSrc: '/vendor-icons/qianfan.svg',
    defaultName: '百度千帆 (文心)',
    defaultBaseUrl: 'https://qianfan.baidubce.com/v2',
    defaultModels: ['ernie-4.5-turbo-128k', 'ernie-x1-turbo-32k', 'ernie-4.5-turbo-vl-32k'],
    keyPlaceholder: 'bce-v3/...',
    endpointNote: 'qianfan.baidubce.com/v2',
    manualModelHint: '如 ernie-4.5-turbo-128k / ernie-x1-turbo-32k',
    fetchTip: '请在百度千帆控制台「安全认证 > API Key」创建 Bearer API Key（bce-v3/ 开头），无需旧版 AK/SK。',
  },
  {
    key: 'spark',
    region: 'domestic',
    title: '讯飞星火 Spark',
    shortLabel: '讯飞星火',
    subtitle: '科大讯飞星火开放平台 OpenAI 兼容接口，支持星火通用与 X1 推理',
    badge: '星火兼容',
    iconSrc: '/vendor-icons/spark.svg',
    defaultName: '讯飞星火',
    defaultBaseUrl: 'https://spark-api-open.xf-yun.com/v1',
    defaultModels: ['4.0Ultra', 'generalv3.5', 'max-32k', 'lite'],
    keyPlaceholder: '控制台 APIPassword',
    endpointNote: 'spark-api-open.xf-yun.com/v1',
    manualModelHint: '如 4.0Ultra / generalv3.5 / x1',
    fetchTip: 'API Key 处填写讯飞控制台对应模型的 APIPassword；若 /models 不可用，可直接勾选下方推荐模型测通。',
  },
  {
    key: 'siliconflow',
    region: 'domestic',
    title: '硅基流动 SiliconFlow',
    shortLabel: '硅基流动',
    subtitle: '国内开源大模型云平台，一站式拉取 DeepSeek / Qwen / GLM / BGE 向量',
    badge: '聚合托管',
    iconSrc: '/vendor-icons/siliconflow.svg',
    defaultName: '硅基流动 (SiliconFlow)',
    defaultBaseUrl: SILICONFLOW_CN_URL,
    defaultModels: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'BAAI/bge-m3'],
    keyPlaceholder: 'sk-...',
    endpointNote: 'api.siliconflow.cn/v1',
    endpointPresets: [
      { label: '国内站 (.cn)', url: SILICONFLOW_CN_URL },
      { label: '国际站 (.com)', url: SILICONFLOW_INTL_URL },
    ],
    manualModelHint: '如 deepseek-ai/DeepSeek-V3 / BAAI/bge-m3',
  },

  // ======================== 国际主流大模型 ========================
  {
    key: 'openai',
    region: 'international',
    title: 'OpenAI / ChatGPT',
    shortLabel: 'OpenAI',
    subtitle: '旗舰多模态与推理模型，推荐通过 /v1/models 实时拉取可用列表',
    badge: '多模态 / 推理',
    iconSrc: '/vendor-icons/openai.svg',
    defaultName: 'OpenAI / ChatGPT',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-5', 'gpt-5-mini', 'gpt-5-nano'],
    keyPlaceholder: 'sk-...',
    endpointNote: 'api.openai.com/v1',
    manualModelHint: '如 gpt-5 / gpt-5-mini / text-embedding-3-small',
  },
  {
    key: 'gemini',
    region: 'international',
    title: 'Google Gemini',
    shortLabel: 'Gemini',
    subtitle: 'Google AI Studio 官方 OpenAI 兼容层，原生支持超长上下文、视觉与向量',
    badge: '原生多模态',
    iconSrc: '/vendor-icons/gemini.svg',
    defaultName: 'Google Gemini',
    defaultBaseUrl: GEMINI_OPENAI_URL,
    defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-embedding-001'],
    keyPlaceholder: 'AIza...',
    endpointNote: 'generativelanguage.googleapis.com/v1beta/openai',
    manualModelHint: '如 gemini-2.5-pro / gemini-2.5-flash / gemini-embedding-001',
    fetchTip: '使用 Google AI Studio 获取的 Gemini API Key；后端已自动规范化 /models 可能返回的 models/ 前缀。',
  },

  // ======================== 自定义兼容 ========================
  {
    key: 'custom',
    region: 'custom',
    title: '自定义 OpenAI 兼容厂商',
    shortLabel: '自定义兼容',
    subtitle: '接入 OpenRouter、OneAPI、NewAPI、本地 Ollama 或企业内网网关',
    badge: 'OpenAI 兼容',
    iconSrc: null,
    defaultName: '',
    defaultBaseUrl: 'https://',
    defaultModels: [],
    keyPlaceholder: 'sk-...（本地 Ollama 可填 ollama）',
    endpointNote: '自动兼容末尾带或不带 /v1 的 /models 拉取',
    manualModelHint: '输入目标网关支持的模型 ID',
  },
];

export const VENDOR_SECTIONS: Array<{
  region: VendorRegion;
  title: string;
  desc: string;
}> = [
  {
    region: 'domestic',
    title: '国内主流大模型',
    desc: '直连官方 OpenAI 兼容端点，适配国内多区域与计费套餐切换',
  },
  {
    region: 'international',
    title: '国际主流大模型',
    desc: 'OpenAI 与 Google Gemini 官方兼容端点，原生多模态与推理支持',
  },
  {
    region: 'custom',
    title: '其他兼容网关',
    desc: '自定义 Base URL 接入任意 OpenAI-Compatible 云端或本地服务',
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
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25',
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
  /(embed|embedding|text-similarity|text-search|(^|[-_./:])(bge|e5|tao-8k)($|[-_./:]))/i;

export function isLikelyEmbeddingModel(modelId: string): boolean {
  return EMBEDDING_NAME_RE.test(modelId.trim());
}

export function isConversationalCategory(category: ProviderModelCategory): boolean {
  return category === 'chat' || category === 'reasoning';
}

export function isConfiguredProvider(provider: ProviderConfig): boolean {
  return provider.has_api_key || !provider.builtin;
}

export function getVendorTemplate(vendorKey: VendorKey): VendorTemplate {
  return (
    VENDOR_TEMPLATES.find((v) => v.key === vendorKey) ??
    VENDOR_TEMPLATES[VENDOR_TEMPLATES.length - 1]
  );
}

export function inferVendorKey(provider: Pick<ProviderConfig, 'id' | 'base_url'>): VendorKey {
  const pid = provider.id.toLowerCase();
  const url = provider.base_url.toLowerCase();
  if (pid === 'mimo' || pid.startsWith('mimo-') || url.includes('xiaomimimo.com')) return 'mimo';
  if (pid === 'deepseek' || pid.startsWith('deepseek-') || url.includes('deepseek.com')) {
    return 'deepseek';
  }
  if (
    pid === 'qwen' ||
    pid.startsWith('qwen-') ||
    pid === 'dashscope' ||
    url.includes('dashscope') ||
    url.includes('maas.aliyuncs.com')
  ) {
    return 'qwen';
  }
  if (pid === 'doubao' || pid.startsWith('doubao-') || url.includes('volces.com')) {
    return 'doubao';
  }
  if (
    pid === 'zhipu' ||
    pid.startsWith('zhipu-') ||
    url.includes('bigmodel.cn') ||
    url.includes('api.z.ai')
  ) {
    return 'zhipu';
  }
  if (
    pid === 'kimi' ||
    pid.startsWith('kimi-') ||
    url.includes('moonshot.cn') ||
    url.includes('moonshot.ai')
  ) {
    return 'kimi';
  }
  if (
    pid === 'minimax' ||
    pid.startsWith('minimax-') ||
    url.includes('minimaxi.com') ||
    url.includes('minimax.io') ||
    url.includes('minimax.chat')
  ) {
    return 'minimax';
  }
  if (pid === 'hunyuan' || pid.startsWith('hunyuan-') || url.includes('hunyuan.cloud.tencent.com')) {
    return 'hunyuan';
  }
  if (pid === 'qianfan' || pid.startsWith('qianfan-') || url.includes('qianfan.baidubce.com')) {
    return 'qianfan';
  }
  if (pid === 'spark' || pid.startsWith('spark-') || url.includes('xf-yun.com')) {
    return 'spark';
  }
  if (
    pid === 'siliconflow' ||
    pid.startsWith('siliconflow-') ||
    url.includes('siliconflow.cn') ||
    url.includes('siliconflow.com')
  ) {
    return 'siliconflow';
  }
  if (
    pid === 'gemini' ||
    pid.startsWith('gemini-') ||
    url.includes('generativelanguage.googleapis.com')
  ) {
    return 'gemini';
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
  return getVendorTemplate(vendor).shortLabel;
}

export function allocateNewProviderConfig(
  vendorKey: VendorKey,
  existingProviders: ProviderConfig[]
): ProviderConfig {
  const tpl = getVendorTemplate(vendorKey);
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
