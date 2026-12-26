import {
  ApiError,
  type CardItem,
  type CardsGenerateRequest,
  type CardsSchema,
  type CardsSseEvent,
  type ChatMessage,
  type ChatSession,
  type ChatSseEvent,
  type ChatStreamRequest,
  type CitationObject,
  type CreateNotebookRequest,
  type CreateNoteRequest,
  type CriticReport,
  type DeckGenerateRequest,
  type DeckSchema,
  type DeckSlide,
  type DeckSseEvent,
  type EmbeddingStatus,
  type EmbeddingSyncRequest,
  type EmbeddingSyncResponse,
  type ExportPptxRequest,
  type ExportPptxResponse,
  type FetchedProviderModel,
  type GlobalSearchItem,
  type GraphEdge,
  type GraphNode,
  type GraphResponse,
  type GroundingMode,
  type HealthData,
  type ImportSourcesRequest,
  type ImportSourcesResponse,
  type MindmapNode,
  type MindmapSchema,
  type NotebookDetail,
  type NotebookSummary,
  type NotebookTreeResponse,
  type NoteDetailResponse,
  type PptxTemplateItem,
  type ProviderFetchModelsRequest,
  type ProviderFetchModelsResponse,
  type ProviderSecretResponse,
  type ProviderTestRequest,
  type ProviderTestResponse,
  type RegenerateSlideRequest,
  type ReindexSourceRequest,
  type ReindexSourceResponse,
  type ReportExportResponse,
  type ReportGenerateRequest,
  type ReportOutlineRequest,
  type ReportOutlineResponse,
  type ReportSseEvent,
  type SaveMessageAsNoteRequest,
  type SaveMessageAsNoteResponse,
  type SettingsData,
  type SettingsUpdatePayload,
  type SourcePreviewResponse,
  type StudioArtifactDetail,
  type StudioArtifactSummary,
  type StudioArtifactType,
  type TreeFileNode,
  type TreeFolderNode,
  type TreeNode,
  type UpdateNotebookRequest,
  type UpdateNoteRequest,
  type UpdateScopeResponse,
  type UsageSummary,
} from '@/api/types';
import { getMockPdfUrl } from '@/api/samplePdf';
import { getExtension } from '@/lib/utils';

// ============================================================================
// In-memory stateful Mock Store (100% aligned with Design/01-API-CONTRACT.md)
// ============================================================================

const nowIso = () => new Date().toISOString();

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function maskKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 4) return '****';
  for (const prefix of ['sk-', 'ttp-', 'tp-']) {
    if (trimmed.startsWith(prefix) && trimmed.length >= prefix.length + 5) {
      return `${prefix}****${trimmed.slice(-4)}`;
    }
  }
  return `****${trimmed.slice(-4)}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

const INITIAL_SETTINGS_STATE: SettingsData = {
  workspace_root: './local_workspace',
  theme: 'light',
  font_scale: 'comfortable',
  font_family: 'songti',
  language: 'zh-CN',
  grounding_defaults: {
    zero_loss_token_limit: 48000,
    strict_verify_default: false,
    vision_confirm_page_threshold: 5,
    vision_render_dpi: 150,
  },
  model_slots: {
    chat: { provider_id: 'deepseek', model: 'deepseek-chat' },
    reasoning: { provider_id: 'deepseek', model: 'deepseek-reasoner' },
    vision: null,
    embedding: null,
  },
  providers: [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      protocol: 'openai_compatible',
      base_url: 'https://api.deepseek.com/v1',
      models: ['deepseek-chat', 'deepseek-reasoner'],
      has_api_key: true,
      masked_key: 'sk-****7f3a',
      builtin: true,
    },
    {
      id: 'mimo',
      name: 'Xiaomi MiMo',
      protocol: 'openai_compatible',
      base_url: 'https://api.xiaomimimo.com/v1',
      models: ['mimo-v2.6-pro', 'mimo-v2.6-flash', 'mimo-v2.6-pro-ultraspeed'],
      has_api_key: false,
      masked_key: null,
      builtin: true,
    },
    {
      id: 'openai',
      name: 'OpenAI / ChatGPT',
      protocol: 'openai_compatible',
      base_url: 'https://api.openai.com/v1',
      models: ['gpt-5', 'gpt-5-mini', 'gpt-5-nano'],
      has_api_key: true,
      masked_key: 'sk-****9a2f',
      builtin: true,
    },
  ],
};

let settingsState: SettingsData = structuredClone(INITIAL_SETTINGS_STATE);

let usageState: UsageSummary = {
  total_prompt_tokens: 124500,
  total_completion_tokens: 31800,
  estimated_cost_usd: 0.142,
  by_provider: [
    {
      provider_id: 'deepseek',
      prompt_tokens: 112000,
      completion_tokens: 29400,
      estimated_cost_usd: 0.068,
    },
    {
      provider_id: 'openai',
      prompt_tokens: 12500,
      completion_tokens: 2400,
      estimated_cost_usd: 0.074,
    },
  ],
};

const pptxTemplatesByNotebook = new Map<string, PptxTemplateItem[]>([
  [
    'nb_01JF0A11',
    [
      {
        id: 'tpl_academic_01',
        name: '学术论文汇报母版',
        filename: '学术论文汇报母版.pptx',
        rel_path: 'studio/templates/学术论文汇报母版.pptx',
        size_bytes: 142800,
        slide_width_in: 13.333,
        slide_height_in: 7.5,
        aspect_ratio: '16:9',
        is_widescreen: true,
        layout_count: 7,
        layout_names: ['Title Slide', 'Title Only', 'Title and Content', 'Blank'],
        created_at: '2026-12-06T08:00:00Z',
        updated_at: '2026-12-06T08:00:00Z',
      },
    ],
  ],
]);

const embeddingSyncedByNotebook = new Map<string, { model_id: string; count: number }>();

function computeMockEmbeddingStatus(notebookId: string): EmbeddingStatus {
  const zones = treesMap.get(notebookId);
  const allDocs = zones ? [...collectFiles(zones.sources), ...collectFiles(zones.notes)] : [];
  const totalUnits = allDocs.reduce((sum, f) => {
    const prev = previewsMap.get(f.id);
    return sum + (prev?.units.length ?? Math.max(1, f.page_count || 1));
  }, 0);
  const embSlot = settingsState.model_slots.embedding;
  const boundProvider = embSlot
    ? settingsState.providers.find((p) => p.id === embSlot.provider_id && p.has_api_key)
    : undefined;
  if (!embSlot || !embSlot.model || !boundProvider) {
    return {
      enabled: false,
      provider_id: null,
      model_id: null,
      total_units: totalUnits,
      embedded_units: 0,
      coverage: 0,
    };
  }
  const synced = embeddingSyncedByNotebook.get(notebookId);
  const embeddedUnits =
    synced && synced.model_id === embSlot.model ? Math.min(totalUnits, synced.count) : 0;
  return {
    enabled: true,
    provider_id: embSlot.provider_id,
    model_id: embSlot.model,
    total_units: totalUnits,
    embedded_units: embeddedUnits,
    coverage: totalUnits > 0 ? Number((embeddedUnits / totalUnits).toFixed(4)) : 0,
  };
}

const notebooksMap = new Map<string, NotebookSummary>([
  [
    'nb_01JF0A11',
    {
      id: 'nb_01JF0A11',
      title: 'AI 架构调研',
      description: '整合高可用网关规范、成本评估 Word 与季度技术评审 PPT，沉淀低幻觉架构决策笔记',
      icon: 'book-open',
      accent_color: '#47728A',
      cover_image: '/covers/misty-sea.jpg',
      tags: ['架构', '高可用', '研读'],
      pinned: true,
      archived: false,
      storage_mode: 'managed',
      root_path: 'notebooks/nb_01JF0A11',
      stats: { source_count: 4, note_count: 2, studio_count: 4 },
      created_at: '2026-12-04T09:10:00Z',
      updated_at: '2026-12-06T05:45:00Z',
    },
  ],
  [
    'nb_01JF0A12',
    {
      id: 'nb_01JF0A12',
      title: 'Transformer 论文精读',
      description: 'Attention 机制推导、缩放点积公式摘录与关键概念双链卡片',
      icon: 'cpu',
      accent_color: '#47728A',
      cover_image: '/covers/bamboo-stream.jpg',
      tags: ['论文', 'LLM'],
      pinned: true,
      archived: false,
      storage_mode: 'managed',
      root_path: 'notebooks/nb_01JF0A12',
      stats: { source_count: 1, note_count: 1, studio_count: 1 },
      created_at: '2026-12-02T11:20:00Z',
      updated_at: '2026-12-05T16:12:00Z',
    },
  ],
  [
    'nb_01JF0A13',
    {
      id: 'nb_01JF0A13',
      title: '2026 Q4 产品路线规划',
      description: '面向本地知识工程产品的季度路线图、用户访谈纪要与竞品拆解',
      icon: 'layers',
      accent_color: '#47728A',
      cover_image: '/covers/snowy-pines.jpg',
      tags: ['产品', '规划'],
      pinned: false,
      archived: false,
      storage_mode: 'mounted',
      root_path: './local_workspace/external_roadmap',
      stats: { source_count: 1, note_count: 1, studio_count: 0 },
      created_at: '2026-11-28T08:00:00Z',
      updated_at: '2026-12-03T10:30:00Z',
    },
  ],
]);

const treesMap = new Map<string, { sources: TreeNode[]; notes: TreeNode[]; studio: TreeNode[] }>([
  [
    'nb_01JF0A11',
    {
      sources: [
        {
          id: 'dir_sources_specs',
          name: 'specs',
          rel_path: 'sources/specs',
          node_type: 'folder',
          zone: 'sources',
          children: [
            {
              id: 'doc_arch_pdf',
              name: '架构方案.pdf',
              rel_path: 'sources/specs/架构方案.pdf',
              node_type: 'file',
              zone: 'sources',
              file_ext: '.pdf',
              size_bytes: 1842310,
              page_count: 4,
              token_count: 9600,
              index_status: 'ready',
              scanned_pages: [],
              error_message: null,
              selected_in_scope: true,
              updated_at: '2026-12-06T05:10:00Z',
            },
            {
              id: 'doc_cost_docx',
              name: '成本评估.docx',
              rel_path: 'sources/specs/成本评估.docx',
              node_type: 'file',
              zone: 'sources',
              file_ext: '.docx',
              size_bytes: 428190,
              page_count: 6,
              token_count: 5400,
              index_status: 'ready',
              scanned_pages: [],
              error_message: null,
              selected_in_scope: true,
              updated_at: '2026-12-06T05:18:00Z',
            },
            {
              id: 'doc_review_pptx',
              name: '季度评审汇报.pptx',
              rel_path: 'sources/specs/季度评审汇报.pptx',
              node_type: 'file',
              zone: 'sources',
              file_ext: '.pptx',
              size_bytes: 3120450,
              page_count: 4,
              token_count: 3500,
              index_status: 'ready',
              scanned_pages: [],
              error_message: null,
              selected_in_scope: true,
              updated_at: '2026-12-06T05:25:00Z',
            },
          ],
        },
        {
          id: 'doc_scanned_pdf',
          name: '竞品白皮书_扫描版.pdf',
          rel_path: 'sources/竞品白皮书_扫描版.pdf',
          node_type: 'file',
          zone: 'sources',
          file_ext: '.pdf',
          size_bytes: 5420100,
          page_count: 10,
          token_count: 1200,
          index_status: 'needs_vision',
          scanned_pages: [3, 4, 5, 6, 7, 8],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-06T04:50:00Z',
        },
      ],
      notes: [
        {
          id: 'note_overview',
          name: '00-项目总览.md',
          rel_path: 'notes/00-项目总览.md',
          node_type: 'file',
          zone: 'notes',
          file_ext: '.md',
          size_bytes: 1840,
          page_count: 1,
          token_count: 620,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-06T05:40:00Z',
        },
        {
          id: 'note_ha_metrics',
          name: '高可用指标摘录.md',
          rel_path: 'notes/高可用指标摘录.md',
          node_type: 'file',
          zone: 'notes',
          file_ext: '.md',
          size_bytes: 1260,
          page_count: 1,
          token_count: 440,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-06T05:45:00Z',
        },
      ],
      studio: [
        {
          id: 'studio_report_01',
          name: '系统架构综合评估报告.md',
          rel_path: 'studio/reports/系统架构综合评估报告.md',
          node_type: 'file',
          zone: 'studio',
          file_ext: '.md',
          size_bytes: 4120,
          page_count: 1,
          token_count: 1580,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-06T05:30:00Z',
        },
        {
          id: 'studio_deck_01',
          name: '季度评审.deck.json',
          rel_path: 'studio/decks/季度评审.deck.json',
          node_type: 'file',
          zone: 'studio',
          file_ext: '.json',
          size_bytes: 3200,
          page_count: 7,
          token_count: 980,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-06T05:35:00Z',
        },
        {
          id: 'studio_cards_01',
          name: '高可用核心概念闪卡.cards.json',
          rel_path: 'studio/cards/高可用核心概念闪卡.cards.json',
          node_type: 'file',
          zone: 'studio',
          file_ext: '.json',
          size_bytes: 2840,
          page_count: 6,
          token_count: 760,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-06T05:38:00Z',
        },
        {
          id: 'studio_mindmap_01',
          name: '高可用架构知识图谱.mindmap.json',
          rel_path: 'studio/cards/高可用架构知识图谱.mindmap.json',
          node_type: 'file',
          zone: 'studio',
          file_ext: '.json',
          size_bytes: 2150,
          page_count: 1,
          token_count: 620,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-06T05:40:00Z',
        },
      ],
    },
  ],
  [
    'nb_01JF0A12',
    {
      sources: [
        {
          id: 'doc_attention_pdf',
          name: 'attention_is_all_you_need.pdf',
          rel_path: 'sources/attention_is_all_you_need.pdf',
          node_type: 'file',
          zone: 'sources',
          file_ext: '.pdf',
          size_bytes: 2215244,
          page_count: 3,
          token_count: 11840,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: true,
          updated_at: '2026-12-05T15:00:00Z',
        },
      ],
      notes: [
        {
          id: 'note_attention',
          name: 'Scaled-Dot-Product推导.md',
          rel_path: 'notes/Scaled-Dot-Product推导.md',
          node_type: 'file',
          zone: 'notes',
          file_ext: '.md',
          size_bytes: 980,
          page_count: 1,
          token_count: 310,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-05T16:10:00Z',
        },
      ],
      studio: [],
    },
  ],
  [
    'nb_01JF0A13',
    {
      sources: [
        {
          id: 'doc_roadmap_docx',
          name: 'Q4路线图草案.docx',
          rel_path: 'sources/Q4路线图草案.docx',
          node_type: 'file',
          zone: 'sources',
          file_ext: '.docx',
          size_bytes: 215000,
          page_count: 3,
          token_count: 3800,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: true,
          updated_at: '2026-12-03T10:15:00Z',
        },
      ],
      notes: [
        {
          id: 'note_roadmap',
          name: 'Q4里程碑备忘.md',
          rel_path: 'notes/Q4里程碑备忘.md',
          node_type: 'file',
          zone: 'notes',
          file_ext: '.md',
          size_bytes: 640,
          page_count: 1,
          token_count: 200,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-03T10:30:00Z',
        },
      ],
      studio: [],
    },
  ],
]);

const previewsMap = new Map<string, Omit<SourcePreviewResponse, 'raw_url'> & { pdfType?: 'architecture' | 'attention'; customUrl?: string }>([
  [
    'doc_arch_pdf',
    {
      document_id: 'doc_arch_pdf',
      name: '架构方案.pdf',
      file_ext: '.pdf',
      pdfType: 'architecture',
      page_count: 4,
      scanned_pages: [],
      toc_nodes: [
        { id: 'toc_1', parent_id: null, title: '1 Executive Overview', level: 1, page_start: 1, page_end: 2, summary: '' },
        { id: 'toc_2', parent_id: 'toc_1', title: '2.3 High-Availability Metrics & Failover', level: 2, page_start: 3, page_end: 3, summary: '' },
        { id: 'toc_3', parent_id: null, title: '3.1 Credential Vault & Local Isolation', level: 1, page_start: 4, page_end: 4, summary: '' },
      ],
      media_images: [],
      units: [
        {
          unit_id: 'u_arch_01',
          anchor_code: 'S1-P1-B1',
          unit_type: 'paragraph',
          page_no: 1,
          heading_path: '1 Executive Overview',
          bbox: [0.084, 0.195, 0.916, 0.292],
          content:
            'This document defines the active-active gateway topology, failover SLA targets, token budget isolation, and strict grounding audit pipeline.',
        },
        {
          unit_id: 'u_arch_02',
          anchor_code: 'S1-P3-B1',
          unit_type: 'paragraph',
          page_no: 3,
          heading_path: '2.3 High-Availability Metrics & Failover',
          bbox: [0.084, 0.145, 0.916, 0.245],
          content:
            'The core gateway cluster MUST guarantee annual SLA >= 99.95% with Recovery Time Objective (RTO) <= 30 seconds and Recovery Point Objective (RPO) = 0 for committed metadata writes via sync replication.',
        },
        {
          unit_id: 'u_arch_03',
          anchor_code: 'S1-P3-B2',
          unit_type: 'paragraph',
          page_no: 3,
          heading_path: '2.3 High-Availability Metrics & Failover > Traffic Drain',
          bbox: [0.084, 0.281, 0.916, 0.361],
          content:
            'Three consecutive 500ms heartbeat failures isolate an unhealthy node and shift 100% of ingress traffic to the standby zone within 12 seconds.',
        },
        {
          unit_id: 'u_arch_04',
          anchor_code: 'S1-P4-B1',
          unit_type: 'paragraph',
          page_no: 4,
          heading_path: '3.1 Credential Vault & Local Isolation',
          bbox: [0.084, 0.145, 0.916, 0.245],
          content:
            'All provider API keys are delegated exclusively to Windows Credential Manager via OS keyring APIs. REST GET endpoints expose only masked last-4 suffixes.',
        },
      ],
    },
  ],
  [
    'doc_cost_docx',
    {
      document_id: 'doc_cost_docx',
      name: '成本评估.docx',
      file_ext: '.docx',
      page_count: 6,
      scanned_pages: [],
      units: [
        {
          unit_id: 'u_cost_01',
          anchor_code: 'S2-H1-P1',
          unit_type: 'paragraph',
          page_no: 1,
          heading_path: '一、部署模式与预算约束',
          bbox: null,
          content:
            '本评估覆盖同城双活与异地多活两种高可用拓扑。当前年度基础设施预算上限为 120 万元，要求在保障核心链路 SLA ≥ 99.95% 的前提下，优先控制跨地域带宽与同步延迟成本。',
        },
        {
          unit_id: 'u_cost_02',
          anchor_code: 'S2-H2-T1',
          unit_type: 'table',
          page_no: 2,
          heading_path: '二、两套容灾方案年度成本对比',
          bbox: null,
          content:
            '| 方案类型 | 计算与存储(万/年) | 专线带宽(万/年) | 预估总成本 | 典型 RTO |\n|---|---|---|---|---|\n| 同城双活 | 58 | 14 | 72 万元/年 | ≤ 30 秒 |\n| 异地多活 | 112 | 46 | 158 万元/年 | ≤ 15 秒 |',
        },
        {
          unit_id: 'u_cost_03',
          anchor_code: 'S2-H3-P1',
          unit_type: 'paragraph',
          page_no: 3,
          heading_path: '三、财务与架构建议',
          bbox: null,
          content:
            '综合成本效益分析，第一阶段优先落地「同城双活方案」（年成本 72 万元，较异地多活节省 54.4%），并预留跨城异步只读副本接口供次年扩展。',
        },
      ],
    },
  ],
  [
    'doc_review_pptx',
    {
      document_id: 'doc_review_pptx',
      name: '季度评审汇报.pptx',
      file_ext: '.pptx',
      page_count: 4,
      scanned_pages: [],
      toc_nodes: [],
      media_images: [
        {
          page_no: 2,
          filename: 'slide_2_img_1.svg',
          media_url:
            'data:image/svg+xml;utf8,' +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320"><rect width="640" height="320" rx="16" fill="#F6F4EF"/><rect x="36" y="42" width="160" height="92" rx="12" fill="#285973" fill-opacity="0.14" stroke="#285973" stroke-width="2"/><text x="116" y="94" font-family="serif" font-size="18" fill="#1C1D20" text-anchor="middle">网关集群 AZ-A</text><rect x="240" y="42" width="160" height="92" rx="12" fill="#285973" fill-opacity="0.14" stroke="#285973" stroke-width="2"/><text x="320" y="94" font-family="serif" font-size="18" fill="#1C1D20" text-anchor="middle">网关集群 AZ-B</text><rect x="444" y="42" width="160" height="92" rx="12" fill="#B83B33" fill-opacity="0.12" stroke="#B83B33" stroke-width="2"/><text x="524" y="94" font-family="serif" font-size="18" fill="#B83B33" text-anchor="middle">RTO ≤ 30s</text><path d="M196 88 H240 M400 88 H444" stroke="#285973" stroke-width="2.5" stroke-dasharray="6 4"/><text x="320" y="220" font-family="serif" font-size="22" fill="#285973" text-anchor="middle">同城双活架构拓扑示意图</text></svg>'
            ),
          width: 640,
          height: 320,
        },
      ],
      units: [
        {
          unit_id: 'u_ppt_01',
          anchor_code: 'S3-SL1',
          unit_type: 'slide',
          page_no: 1,
          heading_path: 'Slide 1 · 封面',
          bbox: null,
          content: 'Q4 架构评审汇报：本地优先与高可用演进路线\n汇报人：系统架构组 · 2026-12',
        },
        {
          unit_id: 'u_ppt_02',
          anchor_code: 'S3-SL2',
          unit_type: 'slide',
          page_no: 2,
          heading_path: 'Slide 2 · 当前痛点与目标',
          bbox: null,
          content:
            '• 单可用区部署在机房网络抖动期间存在 3 分钟级中断风险\n• 多厂商大模型 API 限流缺乏统一路由退避策略\n• 知识库检索缺乏原文坐标溯源，人工核对耗时长',
        },
        {
          unit_id: 'u_ppt_03',
          anchor_code: 'S3-SL3',
          unit_type: 'slide',
          page_no: 3,
          heading_path: 'Slide 3 · 分阶段落地里程碑',
          bbox: null,
          content:
            '• Milestone 1 (12 月)：完成同城双活网关切流演练，实测切流耗时 11.4 秒（优于 12 秒红线）\n• Milestone 2 (次年 Q1)：接入 DeepSeek + OpenAI 双通道熔断路由\n• Milestone 3 (次年 Q2)：全量推行零明文凭据托管与严苛核查审计',
        },
        {
          unit_id: 'u_ppt_03_notes',
          anchor_code: 'S3-SL3-N',
          unit_type: 'slide_notes',
          page_no: 3,
          heading_path: 'Slide 3 · 演讲者备注',
          bbox: null,
          content:
            '备注提醒：压测数据来源于 12 月 2 日双机房混沌演练报告，峰值 QPS 18,500 下零丢包。',
        },
        {
          unit_id: 'u_ppt_04',
          anchor_code: 'S3-SL4',
          unit_type: 'slide',
          page_no: 4,
          heading_path: 'Slide 4 · 风险清单与待拍板事项',
          bbox: null,
          content:
            '• 风险 1：扫描版历史 PDF 占比约 18%，需按页确认视觉识别费用预算\n• 拍板项：批准同城双活 72 万元年度预算与压测窗口期',
        },
      ],
    },
  ],
  [
    'doc_scanned_pdf',
    {
      document_id: 'doc_scanned_pdf',
      name: '竞品白皮书_扫描版.pdf',
      file_ext: '.pdf',
      pdfType: 'architecture',
      page_count: 10,
      scanned_pages: [3, 4, 5, 6, 7, 8],
      units: [
        {
          unit_id: 'u_scan_01',
          anchor_code: 'S4-P1-B1',
          unit_type: 'paragraph',
          page_no: 1,
          heading_path: '封面与目录（文本层）',
          bbox: [0.084, 0.145, 0.916, 0.245],
          content: '检测到第 3, 4, 5, 6, 7, 8 页为低文本密度扫描图像页，点击“启用视觉兜底解析”可调用多模态模型按 Hash 缓存识别。',
        },
      ],
    },
  ],
  [
    'doc_attention_pdf',
    {
      document_id: 'doc_attention_pdf',
      name: 'attention_is_all_you_need.pdf',
      file_ext: '.pdf',
      pdfType: 'attention',
      page_count: 3,
      scanned_pages: [],
      units: [
        {
          unit_id: 'u_att_01',
          anchor_code: 'S1-P2-B1',
          unit_type: 'paragraph',
          page_no: 2,
          heading_path: '3.2.1 Scaled Dot-Product Attention',
          bbox: [0.084, 0.147, 0.916, 0.271],
          content:
            'We compute the dot products of the query with all keys, divide each by sqrt(d_k), and apply a softmax function. For large values of d_k, dot products grow large in magnitude, pushing softmax into regions with extremely small gradients.',
        },
        {
          unit_id: 'u_att_02',
          anchor_code: 'S1-P3-B1',
          unit_type: 'paragraph',
          page_no: 3,
          heading_path: '3.2.2 Multi-Head Attention',
          bbox: [0.084, 0.147, 0.916, 0.21],
          content:
            'Multi-head attention allows the model to jointly attend to information from different representation subspaces at different positions simultaneously.',
        },
      ],
    },
  ],
  [
    'doc_roadmap_docx',
    {
      document_id: 'doc_roadmap_docx',
      name: 'Q4路线图草案.docx',
      file_ext: '.docx',
      page_count: 3,
      scanned_pages: [],
      units: [
        {
          unit_id: 'u_road_01',
          anchor_code: 'S1-H1-P1',
          unit_type: 'paragraph',
          page_no: 1,
          heading_path: '一、Q4 产品核心交付',
          bbox: null,
          content: 'Phase 1 聚焦极低幻觉原文溯源闭环；Phase 2 交付 Studio 深度报告、PPT 与知识卡片三件套。',
        },
      ],
    },
  ],
]);

const notesMap = new Map<string, { notebookId: string; rel_path: string; content: string; mtime_ns: number }>([
  [
    'note_overview',
    {
      notebookId: 'nb_01JF0A11',
      rel_path: 'notes/00-项目总览.md',
      mtime_ns: 1765000000000,
      content: `# AI 架构调研总览

本笔记本用于汇总分布式高可用网关与成本方案的研读结论，所有核心指标均以左侧勾选文档为唯一事实源。

## 关联笔记
- 详见 [[高可用指标摘录]] 获取 SLA / RTO / RPO 与切流压测指标。

## 当前决策备忘
1. **容灾拓扑**：优先采用「同城双活」，年预算 72 万元，符合 120 万元上限约束。
2. **安全基线**：API 密钥严格托管于 Windows Credential Manager，零磁盘明文。
3. **待确认事项**：针对 \`竞品白皮书_扫描版.pdf\` 的 6 页扫描图表，评估是否启用 Vision 模型按需解析。
`,
    },
  ],
  [
    'note_ha_metrics',
    {
      notebookId: 'nb_01JF0A11',
      rel_path: 'notes/高可用指标摘录.md',
      mtime_ns: 1765000100000,
      content: `# 高可用核心指标摘录

返回 [[00-项目总览]]。

## SLA 与故障恢复
- **全年可用性 SLA**：≥ 99.95%（源自《架构方案.pdf》第 3 页 \`S1-P3-B1\`）
- **恢复时间目标 RTO**：≤ 30 秒
- **恢复点目标 RPO**：0（同步复制提交元数据）
- **摘除与切流**：连续 3 次 500ms 心跳失败触发隔离，12 秒内完成 100% 流量切换；12 月 2 日混沌演练实测 11.4 秒。

> 提示：在编辑器中输入 \`[[\` 可自动补全当前 Notebook 内的 Markdown 笔记双链，按 \`Ctrl+S\` 立即原子保存。
`,
    },
  ],
  [
    'studio_report_01',
    {
      notebookId: 'nb_01JF0A11',
      rel_path: 'studio/reports/系统架构综合评估报告.md',
      mtime_ns: 1765000050000,
      content: `# 系统架构综合评估报告（Studio 预览样例）

> 基于勾选来源：《架构方案.pdf》《成本评估.docx》《季度评审汇报.pptx》

## 一、核心结论
综合 SLA 要求（≥ 99.95%，RTO ≤ 30 秒，RPO = 0）与年度预算上限（120 万元），推荐第一阶段落地**同城双活方案**（年度总成本 72 万元，较异地多活节省 54.4%）。

## 二、安全与密钥合规
所有大模型 API Key 由系统凭据管理器托管，前端仅展示脱敏尾号。
`,
    },
  ],
  [
    'note_attention',
    {
      notebookId: 'nb_01JF0A12',
      rel_path: 'notes/Scaled-Dot-Product推导.md',
      mtime_ns: 1765000020000,
      content: `# Scaled Dot-Product Attention 笔记

当键向量维度 $d_k$ 较大时，点积结果方差按 $d_k$ 线性放大，除以 $\\sqrt{d_k}$ 可避免 Softmax 进入梯度饱和区。
`,
    },
  ],
  [
    'note_roadmap',
    {
      notebookId: 'nb_01JF0A13',
      rel_path: 'notes/Q4里程碑备忘.md',
      mtime_ns: 1765000030000,
      content: `# Q4 里程碑备忘\n\n- Phase 1: MVP 核心闭环与低幻觉引用定位。\n`,
    },
  ],
]);

const sessionsByNotebook = new Map<string, ChatSession[]>([
  [
    'nb_01JF0A11',
    [
      {
        id: 'sess_arch_01',
        title: '高可用指标与容灾成本研读',
        created_at: '2026-12-06T05:30:00Z',
        updated_at: '2026-12-06T05:42:00Z',
      },
    ],
  ],
  [
    'nb_01JF0A12',
    [
      {
        id: 'sess_att_01',
        title: 'Attention 缩放因子研读',
        created_at: '2026-12-05T15:30:00Z',
        updated_at: '2026-12-05T15:35:00Z',
      },
    ],
  ],
]);

const messagesBySession = new Map<string, ChatMessage[]>([
  [
    'sess_arch_01',
    [
      {
        id: 'msg_init_u1',
        session_id: 'sess_arch_01',
        role: 'user',
        content: '根据勾选文档，总结系统高可用关键指标、切流时效及推荐容灾方案的成本优势。',
        citations: [],
        created_at: '2026-12-06T05:40:00Z',
      },
      {
        id: 'msg_init_a1',
        session_id: 'sess_arch_01',
        role: 'assistant',
        reasoning_content:
          '1. 检索《架构方案.pdf》第 3 页 2.3 节获取 SLA、RTO、RPO 与心跳隔离切流红线。\n2. 交叉核对《季度评审汇报.pptx》第 3 页混沌演练实测耗时。\n3. 提取《成本评估.docx》第 2~3 页同城双活与异地多活年度费用对比。\n4. 逐条绑定原文锚点 [1][2][3]，确认无超范围推测。',
        content:
          '基于当前勾选的 3 份来源文档，核心高可用与容灾成本结论如下：\n\n1. **高可用核心目标**：核心网关集群须保障全年 **SLA ≥ 99.95%**、**RTO ≤ 30 秒**，且同步复制提交元数据达到 **RPO = 0** [1]。\n2. **故障摘除与切流时效**：当节点连续 3 次 500ms 心跳检测失败时自动隔离，并在 **12 秒内**将 100% 入口流量切换至备用可用区 [2]；12 月 2 日双机房混沌演练实测切流耗时为 **11.4 秒**（优于 12 秒设计红线） [3]。\n3. **推荐方案与成本优势**：第一阶段推荐落地**同城双活方案**，年度总成本为 **72 万元**（计算与存储 58 万 + 专线带宽 14 万），符合 120 万元预算上限，较异地多活（158 万元/年）节省 **54.4%** [4]。',
        scoped_source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
        grounding_mode: 'zero_loss',
        provider_id: 'deepseek',
        model_id: 'deepseek-reasoner',
        prompt_tokens: 18500,
        completion_tokens: 342,
        critic_report: {
          passed: true,
          grounding_score: 1.0,
          revised: false,
          removed_claims: [],
        },
        citations: [
          {
            index: 1,
            anchor_code: 'S1-P3-B1',
            unit_id: 'u_arch_02',
            document_id: 'doc_arch_pdf',
            document_name: '架构方案.pdf',
            file_ext: '.pdf',
            page_no: 3,
            heading_path: '2.3 High-Availability Metrics & Failover',
            bbox: [0.084, 0.145, 0.916, 0.245],
            excerpt:
              'The core gateway cluster MUST guarantee annual SLA >= 99.95% with Recovery Time Objective (RTO) <= 30 seconds and RPO = 0.',
          },
          {
            index: 2,
            anchor_code: 'S1-P3-B2',
            unit_id: 'u_arch_03',
            document_id: 'doc_arch_pdf',
            document_name: '架构方案.pdf',
            file_ext: '.pdf',
            page_no: 3,
            heading_path: '2.3 High-Availability Metrics & Failover > Traffic Drain',
            bbox: [0.084, 0.281, 0.916, 0.361],
            excerpt:
              'Three consecutive 500ms heartbeat failures isolate an unhealthy node and shift 100% of ingress traffic within 12 seconds.',
          },
          {
            index: 3,
            anchor_code: 'S3-SL3',
            unit_id: 'u_ppt_03',
            document_id: 'doc_review_pptx',
            document_name: '季度评审汇报.pptx',
            file_ext: '.pptx',
            page_no: 3,
            heading_path: 'Slide 3 · 分阶段落地里程碑',
            bbox: null,
            excerpt:
              'Milestone 1 (12 月)：完成同城双活网关切流演练，实测切流耗时 11.4 秒（优于 12 秒红线）。',
          },
          {
            index: 4,
            anchor_code: 'S2-H3-P1',
            unit_id: 'u_cost_03',
            document_id: 'doc_cost_docx',
            document_name: '成本评估.docx',
            file_ext: '.docx',
            page_no: 3,
            heading_path: '三、财务与架构建议',
            bbox: null,
            excerpt:
              '第一阶段优先落地「同城双活方案」（年成本 72 万元，较异地多活节省 54.4%）。',
          },
        ],
        created_at: '2026-12-06T05:40:06Z',
      },
    ],
  ],
]);

const ARCH_CITATIONS: CitationObject[] = [
  {
    index: 1,
    anchor_code: 'S1-P3-B1',
    unit_id: 'u_arch_02',
    document_id: 'doc_arch_pdf',
    document_name: '架构方案.pdf',
    file_ext: '.pdf',
    page_no: 3,
    heading_path: '2.3 High-Availability Metrics & Failover',
    bbox: [0.084, 0.145, 0.916, 0.245],
    excerpt:
      'The core gateway cluster MUST guarantee annual SLA >= 99.95% with Recovery Time Objective (RTO) <= 30 seconds and RPO = 0.',
  },
  {
    index: 2,
    anchor_code: 'S1-P3-B2',
    unit_id: 'u_arch_03',
    document_id: 'doc_arch_pdf',
    document_name: '架构方案.pdf',
    file_ext: '.pdf',
    page_no: 3,
    heading_path: '2.3 High-Availability Metrics & Failover > Traffic Drain',
    bbox: [0.084, 0.281, 0.916, 0.361],
    excerpt:
      'Three consecutive 500ms heartbeat failures isolate an unhealthy node and shift 100% of ingress traffic within 12 seconds.',
  },
  {
    index: 3,
    anchor_code: 'S2-H2-T1',
    unit_id: 'u_cost_02',
    document_id: 'doc_cost_docx',
    document_name: '成本评估.docx',
    file_ext: '.docx',
    page_no: 2,
    heading_path: '二、两套容灾方案年度成本对比',
    bbox: null,
    excerpt: '同城双活预估总成本 72 万元/年（RTO ≤ 30s）；异地多活预估总成本 158 万元/年（RTO ≤ 15s）。',
  },
  {
    index: 4,
    anchor_code: 'S3-SL3',
    unit_id: 'u_ppt_03',
    document_id: 'doc_review_pptx',
    document_name: '季度评审汇报.pptx',
    file_ext: '.pptx',
    page_no: 3,
    heading_path: 'Slide 3 · 分阶段落地里程碑',
    bbox: null,
    excerpt: '12 月完成同城双活网关切流演练，实测切流耗时 11.4 秒（优于 12 秒红线），峰值 QPS 18,500 下零丢包。',
  },
  {
    index: 5,
    anchor_code: 'S1-P4-B1',
    unit_id: 'u_arch_04',
    document_id: 'doc_arch_pdf',
    document_name: '架构方案.pdf',
    file_ext: '.pdf',
    page_no: 4,
    heading_path: '3.1 Credential Vault & Local Isolation',
    bbox: [0.084, 0.145, 0.916, 0.245],
    excerpt: 'All provider API keys are delegated exclusively to Windows Credential Manager via OS keyring APIs.',
  },
];

const INITIAL_REPORT_MD = `# 系统架构综合评估报告

> 基于勾选来源：《架构方案.pdf》《成本评估.docx》《季度评审汇报.pptx》· 全部核心论断已绑定原文锚点。

## 一、高可用核心目标与切流红线
核心网关集群须满足全年 **SLA ≥ 99.95%**、**RTO ≤ 30 秒**，且针对已提交元数据通过同步复制实现 **RPO = 0** [1]。当节点连续 3 次 500ms 心跳检测异常时自动摘除故障节点，并在 **12 秒内**将 100% 入口流量平滑切换至备用可用区 [2]。

在 12 月 2 日双机房混沌演练中，同城双活网关实测切流耗时为 **11.4 秒**，在峰值 QPS 18,500 条件下实现零丢包 [4]。

## 二、容灾方案年度成本与性价比对比
根据年度预算上限（120 万元）要求，两套备选拓扑的年度基础设施投入对比如下 [3]：

| 方案类型 | 计算与存储 (万/年) | 专线带宽 (万/年) | 预估总成本 | 典型 RTO |
|---|---|---|---|---|
| 同城双活方案 | 58 | 14 | **72 万元/年** | ≤ 30 秒 |
| 异地多活方案 | 112 | 46 | **158 万元/年** | ≤ 15 秒 |

第一阶段推荐优先落地**同城双活方案**，较异地多活可节省 **54.4%** 年度基础设施成本，同时预留跨城异步只读副本扩展能力 [3]。

## 三、凭据安全与本地优先合规基线
系统所有大模型厂商 API Key 均交由 **Windows Credential Manager** 托管，后端磁盘零明文落盘，前端 REST 接口仅展示脱敏后四位尾号，彻底消除敏感密钥泄露风险 [5]。

## 四、落地里程碑与风险建议
1. **12 月（已完成）**：完成同城双活网关切流演练并验证 11.4 秒切流指标 [4]。
2. **次年 Q1**：接入 DeepSeek + OpenAI 双通道熔断退避路由，规避单厂商限流风险 [4]。
3. **风险提示**：扫描版历史文档占比约 18%，建议在触发视觉识别前按页数阈值弹窗确认成本预算。`;

const INITIAL_DECK_SCHEMA: DeckSchema = {
  schema_version: 1,
  title: '季度技术架构评审汇报',
  subtitle: '高可用网关拓扑、成本决策与分阶段演进路线',
  theme_preset: 'clean-editorial',
  aspect_ratio: '16:9',
  source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
  slides: [
    {
      slide_index: 1,
      layout: 'cover',
      title: '季度技术架构评审汇报',
      subtitle: '基于 3 份核心规格与财务文档的极低幻觉综合研判',
      bullets: [],
      columns: null,
      table: null,
      kpis: null,
      speaker_notes: '开场明确本次评审仅依据《架构方案.pdf》《成本评估.docx》与《季度评审汇报.pptx》三份权威来源。',
      citations: [ARCH_CITATIONS[0]],
    },
    {
      slide_index: 2,
      layout: 'agenda',
      title: '汇报议程与评审主线',
      subtitle: '围绕可靠性指标、年度预算约束与演进路线展开',
      bullets: [
        '01 · 核心高可用 SLA / RTO / RPO 指标基线 [1]',
        '02 · 同城双活 vs 异地多活拓扑与成本拆解 [3]',
        '03 · 12 月混沌演练实测与关键 KPI 达成 [4]',
        '04 · 安全凭据托管基线与 Q1/Q2 里程碑拍板 [5]',
      ],
      columns: null,
      table: null,
      kpis: null,
      speaker_notes: '快速过一遍四大部分，引导技术管理层聚焦 72 万年度预算拍板项。',
      citations: [ARCH_CITATIONS[0], ARCH_CITATIONS[2], ARCH_CITATIONS[3]],
    },
    {
      slide_index: 3,
      layout: 'kpi_cards',
      title: '高可用关键指标达成一览',
      subtitle: '设计红线与 12 月混沌演练实测数据',
      bullets: [],
      columns: null,
      table: null,
      kpis: [
        { label: '全年 SLA 目标', value: '≥ 99.95%', note: '核心网关集群红线 [1]', trend: '已锁定' },
        { label: '实测切流耗时', value: '11.4 秒', note: '优于 12 秒设计目标 [4]', trend: '↓ 0.6s' },
        { label: '元数据 RPO', value: '0 丢失', note: '同步复制提交保障 [1]', trend: '零损耗' },
        { label: '推荐方案年成本', value: '72 万元', note: '较异地多活省 54.4% [3]', trend: '预算内' },
      ],
      speaker_notes: '重点强调 11.4 秒切流实测数据与峰值 QPS 18,500 零丢包表现。',
      citations: [ARCH_CITATIONS[0], ARCH_CITATIONS[2], ARCH_CITATIONS[3]],
    },
    {
      slide_index: 4,
      layout: 'two_column',
      title: '两套容灾拓扑方案核心对比',
      subtitle: '在 120 万元年度预算约束下的架构权衡',
      bullets: [],
      columns: [
        {
          heading: '同城双活方案（一期推荐）',
          points: [
            '年度总投入 72 万元，完全契合 120 万预算上限 [3]',
            'RTO ≤ 30 秒，混沌演练实测 11.4 秒切流 [1][4]',
            '同步复制保障核心元数据 RPO = 0 [1]',
            '预留跨城异步只读副本扩展接口 [3]',
          ],
        },
        {
          heading: '异地多活方案（远期演进）',
          points: [
            '年度总投入 158 万元，超出预算 31.7% [3]',
            '专线带宽成本达 46 万元/年（3.3 倍于双活） [3]',
            '支持城市级极端容灾，典型 RTO ≤ 15 秒 [3]',
            '建议次年业务规模翻倍后再启动升级',
          ],
        },
      ],
      table: null,
      kpis: null,
      speaker_notes: '对比两种方案在预算、带宽成本与容灾级别之间的权衡，论证分阶段落地合理性。',
      citations: [ARCH_CITATIONS[0], ARCH_CITATIONS[2], ARCH_CITATIONS[3]],
    },
    {
      slide_index: 5,
      layout: 'table',
      title: '容灾方案分项成本测算明细',
      subtitle: '数据来源：《成本评估.docx》第 2 页成本测算表',
      bullets: [],
      columns: null,
      table: {
        headers: ['方案类型', '计算与存储 (万/年)', '专线带宽 (万/年)', '年度总成本', '典型 RTO'],
        rows: [
          ['同城双活方案', '58', '14', '72 万元/年', '≤ 30 秒'],
          ['异地多活方案', '112', '46', '158 万元/年', '≤ 15 秒'],
          ['预算红线基准', '—', '—', '≤ 120 万元/年', '≤ 30 秒'],
        ],
      },
      kpis: null,
      speaker_notes: '直接引用财务测算表，所有数字均可点击右下角溯源至 Word 原文档第 2 页。',
      citations: [ARCH_CITATIONS[2]],
    },
    {
      slide_index: 6,
      layout: 'bullets',
      title: '安全合规基线与分阶段演进路线',
      subtitle: '零明文凭据托管 + 双通道模型熔断',
      bullets: [
        '凭据隔离：全部 API Key 托管于 Windows Credential Manager，接口仅返回末 4 位掩码 [5]',
        '故障摘除：连续 3 次 500ms 心跳超时即隔离异常节点，12 秒内完成流量排空 [2]',
        'Milestone 2 (次年 Q1)：接入 DeepSeek + OpenAI 双通道熔断退避路由 [4]',
        'Milestone 3 (次年 Q2)：全量推行严苛核查审计与按页视觉兜底成本控制 [4]',
      ],
      columns: null,
      table: null,
      kpis: null,
      speaker_notes: '说明安全性与可观测性如何护航后续两个季度的演进。',
      citations: [ARCH_CITATIONS[1], ARCH_CITATIONS[3], ARCH_CITATIONS[4]],
    },
    {
      slide_index: 7,
      layout: 'summary',
      title: '评审结论与待拍板事项',
      subtitle: '请求技术委员会批准以下三项决策',
      bullets: [
        '批准一期落地「同城双活方案」及 72 万元年度基础设施预算 [3]',
        '确认全年 SLA ≥ 99.95% 与 12 秒自动切流作为生产级验收基线 [1][2]',
        '授权次年 Q1 启动多模型熔断路由与扫描件按需视觉解析预算审批 [4]',
      ],
      columns: null,
      table: null,
      kpis: null,
      speaker_notes: '收尾并开放 Q&A，所有数据均支持当场点击引用气泡回跳原文档核验。',
      citations: [ARCH_CITATIONS[0], ARCH_CITATIONS[1], ARCH_CITATIONS[2], ARCH_CITATIONS[3]],
    },
  ],
};

const INITIAL_CARDS_SCHEMA: CardsSchema = {
  schema_version: 1,
  mode: 'flashcard',
  title: '高可用网关与容灾架构核心闪卡',
  source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
  columns: ['同城双活方案', '异地多活方案', '设计红线/说明'],
  items: [
    {
      id: 'card_01',
      title: '核心网关 SLA / RTO / RPO 指标基线',
      front: '核心网关集群在《架构方案.pdf》中强制要求的 SLA、RTO 和 RPO 指标分别是什么？',
      back: '全年 SLA ≥ 99.95%，故障恢复时间目标 RTO ≤ 30 秒；已提交元数据通过同步复制实现 RPO = 0（零数据丢失）。',
      tags: ['高可用', 'SLA'],
      dimension: '可用性与恢复目标',
      values: {
        同城双活方案: 'SLA ≥ 99.95%，RTO ≤ 30 秒，RPO = 0',
        异地多活方案: '城市级容灾，典型 RTO ≤ 15 秒',
        '设计红线/说明': '同步复制保证元数据零丢失',
      },
      citations: [ARCH_CITATIONS[0]],
    },
    {
      id: 'card_02',
      title: '故障节点心跳隔离与自动切流机制',
      front: '网关节点在什么条件下会被自动隔离，入口流量需在多长时间内切换完毕？',
      back: '连续 3 次 500ms 心跳检测失败即触发不健康节点隔离，并在 12 秒内将 100% 入口流量平滑切至备用可用区。',
      tags: ['故障转移', '心跳检测'],
      dimension: '故障检测与切流时效',
      values: {
        同城双活方案: '3×500ms 隔离，12s 红线（实测 11.4s）',
        异地多活方案: '跨城 DNS/GSLB 调度，≤ 15s',
        '设计红线/说明': '12 月混沌演练 QPS 18,500 零丢包',
      },
      citations: [ARCH_CITATIONS[1], ARCH_CITATIONS[3]],
    },
    {
      id: 'card_03',
      title: '同城双活 vs 异地多活年度总成本对比',
      front: '在 120 万元年度预算上限下，两套容灾方案的年度费用及节约比例是多少？',
      back: '同城双活总成本 72 万元/年（计算存储 58 万 + 专线 14 万）；异地多活 158 万元/年（计算存储 112 万 + 专线 46 万）。一期选同城双活可节省 54.4%。',
      tags: ['成本评估', '财务决策'],
      dimension: '年度基础设施总成本',
      values: {
        同城双活方案: '72 万元/年（58 万计算 + 14 万专线）',
        异地多活方案: '158 万元/年（112 万计算 + 46 万专线）',
        '设计红线/说明': '预算上限 120 万/年，双活节省 54.4%',
      },
      citations: [ARCH_CITATIONS[2]],
    },
    {
      id: 'card_04',
      title: 'Windows Credential Manager 零明文凭据托管',
      front: '系统如何保障多厂商大模型 API Key 不泄露到前端或磁盘配置文件？',
      back: '所有 API Key 由 Python 后端通过 OS keyring 统一写入 Windows Credential Manager；磁盘零明文，REST GET 接口仅返回 has_api_key 与末 4 位脱敏尾号。',
      tags: ['安全合规', '密钥托管'],
      dimension: '凭据与密钥安全',
      values: {
        同城双活方案: 'Windows Credential Manager 托管',
        异地多活方案: '同上 + 跨区密钥轮换',
        '设计红线/说明': '磁盘零明文，GET 仅回传脱敏尾号',
      },
      citations: [ARCH_CITATIONS[4]],
    },
    {
      id: 'card_05',
      title: '12 月混沌演练实测验证结果',
      front: '12 月 2 日双机房混沌演练的核心实测数据有哪些？',
      back: '同城双活网关切流实测耗时 11.4 秒（优于 12 秒设计红线），在峰值 QPS 18,500 压力下实现零丢包。',
      tags: ['混沌演练', '里程碑'],
      dimension: '压测与演练验证',
      values: {
        同城双活方案: '已完成演练：11.4s 切流 / 18.5k QPS 零丢包',
        异地多活方案: '待次年规划验证',
        '设计红线/说明': '源自《季度评审汇报.pptx》第 3 页及备注',
      },
      citations: [ARCH_CITATIONS[3]],
    },
    {
      id: 'card_06',
      title: '扫描版历史文档的按需视觉识别护栏',
      front: '针对占比约 18% 的扫描版历史 PDF，系统采用什么成本控制策略？',
      back: '解析时先检测低文本密度扫描页并标为 needs_vision，不自动扣费；仅当用户确认页数与预估费用后才调用 Vision 模型并按 SHA-256 永久缓存复用。',
      tags: ['视觉兜底', '成本控制'],
      dimension: '扫描页视觉解析策略',
      values: {
        同城双活方案: '按页阈值弹窗确认 + SHA-256 缓存',
        异地多活方案: '同上',
        '设计红线/说明': '规避历史扫描件自动烧费风险',
      },
      citations: [ARCH_CITATIONS[3]],
    },
  ],
};

const INITIAL_MINDMAP_SCHEMA: MindmapSchema = {
  schema_version: 1,
  mode: 'mindmap',
  title: '高可用架构与容灾演进知识图谱',
  source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
  root: {
    id: 'mm_root',
    label: '高可用网关架构设计',
    citations: [],
    children: [
      {
        id: 'mm_ha',
        label: '核心可用性指标',
        citations: [ARCH_CITATIONS[0]],
        children: [
          {
            id: 'mm_ha_sla',
            label: '全年 SLA ≥ 99.95% · RTO ≤ 30s',
            citations: [ARCH_CITATIONS[0]],
            children: [],
          },
          {
            id: 'mm_ha_rpo',
            label: '元数据同步复制 · RPO = 0',
            citations: [ARCH_CITATIONS[0]],
            children: [],
          },
          {
            id: 'mm_ha_drain',
            label: '3×500ms 心跳隔离 · 12s 全量切流',
            citations: [ARCH_CITATIONS[1]],
            children: [],
          },
        ],
      },
      {
        id: 'mm_cost',
        label: '容灾方案与预算评估',
        citations: [ARCH_CITATIONS[2]],
        children: [
          {
            id: 'mm_cost_same',
            label: '同城双活：72 万/年（一期推荐）',
            citations: [ARCH_CITATIONS[2]],
            children: [
              {
                id: 'mm_cost_same_detail',
                label: '计算存储 58 万 + 专线 14 万（省 54.4%）',
                citations: [ARCH_CITATIONS[2]],
                children: [],
              },
            ],
          },
          {
            id: 'mm_cost_geo',
            label: '异地多活：158 万/年（超 120 万上限）',
            citations: [ARCH_CITATIONS[2]],
            children: [],
          },
        ],
      },
      {
        id: 'mm_sec',
        label: '本地安全与凭据隔离',
        citations: [ARCH_CITATIONS[4]],
        children: [
          {
            id: 'mm_sec_vault',
            label: 'Windows Credential Manager 托管 Key',
            citations: [ARCH_CITATIONS[4]],
            children: [],
          },
          {
            id: 'mm_sec_mask',
            label: '接口仅返回末 4 位脱敏掩码',
            citations: [ARCH_CITATIONS[4]],
            children: [],
          },
        ],
      },
      {
        id: 'mm_mile',
        label: '实测演练与演进路线',
        citations: [ARCH_CITATIONS[3]],
        children: [
          {
            id: 'mm_mile_m1',
            label: 'M1 混沌演练：11.4s 切流 · 18.5k QPS 零丢包',
            citations: [ARCH_CITATIONS[3]],
            children: [],
          },
          {
            id: 'mm_mile_m2',
            label: 'M2 (次年 Q1)：DeepSeek + OpenAI 熔断路由',
            citations: [ARCH_CITATIONS[3]],
            children: [],
          },
        ],
      },
    ],
  },
};

const studioArtifactDetails = new Map<string, StudioArtifactDetail>([
  [
    'studio_report_01',
    {
      id: 'studio_report_01',
      artifact_type: 'report',
      title: '系统架构综合评估报告',
      rel_path: 'studio/reports/系统架构综合评估报告.md',
      export_rel_path: 'studio/reports/系统架构综合评估报告.docx',
      source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
      status: 'ready',
      content: INITIAL_REPORT_MD,
      citations: ARCH_CITATIONS,
      critic_report: {
        passed: true,
        grounding_score: 0.98,
        revised: false,
        removed_claims: [],
      },
      created_at: '2026-12-06T05:30:00Z',
      updated_at: '2026-12-06T05:30:00Z',
    },
  ],
  [
    'studio_deck_01',
    {
      id: 'studio_deck_01',
      artifact_type: 'deck',
      title: '季度技术架构评审汇报 (7页)',
      rel_path: 'studio/decks/季度评审.deck.json',
      export_rel_path: 'studio/decks/季度评审.pptx',
      source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
      status: 'ready',
      content: INITIAL_DECK_SCHEMA,
      created_at: '2026-12-06T05:35:00Z',
      updated_at: '2026-12-06T05:35:00Z',
    },
  ],
  [
    'studio_cards_01',
    {
      id: 'studio_cards_01',
      artifact_type: 'cards',
      title: '高可用网关与容灾架构核心闪卡',
      rel_path: 'studio/cards/高可用核心概念闪卡.cards.json',
      export_rel_path: null,
      source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
      status: 'ready',
      content: INITIAL_CARDS_SCHEMA,
      created_at: '2026-12-06T05:38:00Z',
      updated_at: '2026-12-06T05:38:00Z',
    },
  ],
  [
    'studio_mindmap_01',
    {
      id: 'studio_mindmap_01',
      artifact_type: 'mindmap',
      title: '高可用架构与容灾演进知识图谱',
      rel_path: 'studio/cards/高可用架构知识图谱.mindmap.json',
      export_rel_path: null,
      source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
      status: 'ready',
      content: INITIAL_MINDMAP_SCHEMA,
      created_at: '2026-12-06T05:40:00Z',
      updated_at: '2026-12-06T05:40:00Z',
    },
  ],
]);

const studioArtifactsByNotebook = new Map<string, StudioArtifactSummary[]>([
  [
    'nb_01JF0A11',
    [
      {
        id: 'studio_report_01',
        artifact_type: 'report',
        title: '系统架构综合评估报告',
        rel_path: 'studio/reports/系统架构综合评估报告.md',
        export_rel_path: 'studio/reports/系统架构综合评估报告.docx',
        source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
        status: 'ready',
        created_at: '2026-12-06T05:30:00Z',
        updated_at: '2026-12-06T05:30:00Z',
      },
      {
        id: 'studio_deck_01',
        artifact_type: 'deck',
        title: '季度技术架构评审汇报 (7页)',
        rel_path: 'studio/decks/季度评审.deck.json',
        export_rel_path: 'studio/decks/季度评审.pptx',
        source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
        status: 'ready',
        created_at: '2026-12-06T05:35:00Z',
        updated_at: '2026-12-06T05:35:00Z',
      },
      {
        id: 'studio_cards_01',
        artifact_type: 'cards',
        title: '高可用网关与容灾架构核心闪卡',
        rel_path: 'studio/cards/高可用核心概念闪卡.cards.json',
        export_rel_path: null,
        source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
        status: 'ready',
        created_at: '2026-12-06T05:38:00Z',
        updated_at: '2026-12-06T05:38:00Z',
      },
      {
        id: 'studio_mindmap_01',
        artifact_type: 'mindmap',
        title: '高可用架构与容灾演进知识图谱',
        rel_path: 'studio/cards/高可用架构知识图谱.mindmap.json',
        export_rel_path: null,
        source_ids: ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx'],
        status: 'ready',
        created_at: '2026-12-06T05:40:00Z',
        updated_at: '2026-12-06T05:40:00Z',
      },
    ],
  ],
]);

// --- Tree Helpers ---

function collectFiles(nodes: TreeNode[]): TreeFileNode[] {
  const result: TreeFileNode[] = [];
  for (const node of nodes) {
    if (node.node_type === 'file') {
      result.push(node);
    } else {
      result.push(...collectFiles(node.children));
    }
  }
  return result;
}

function computeScopeSummary(notebookId: string): {
  selected_source_ids: string[];
  selected_count: number;
  total_tokens: number;
  recommended_mode: GroundingMode;
} {
  const zones = treesMap.get(notebookId);
  if (!zones) {
    return {
      selected_source_ids: [],
      selected_count: 0,
      total_tokens: 0,
      recommended_mode: 'zero_loss',
    };
  }
  const sourceFiles = collectFiles(zones.sources);
  const selected = sourceFiles.filter((f) => f.selected_in_scope);
  const totalTokens = selected.reduce((sum, f) => sum + f.token_count, 0);
  const recommended_mode: GroundingMode =
    totalTokens <= settingsState.grounding_defaults.zero_loss_token_limit
      ? 'zero_loss'
      : 'tree_hybrid';
  return {
    selected_source_ids: selected.map((f) => f.id),
    selected_count: selected.length,
    total_tokens: totalTokens,
    recommended_mode,
  };
}

function refreshNotebookStats(notebookId: string): void {
  const nb = notebooksMap.get(notebookId);
  const zones = treesMap.get(notebookId);
  if (!nb || !zones) return;
  nb.stats = {
    source_count: collectFiles(zones.sources).length,
    note_count: collectFiles(zones.notes).length,
    studio_count: collectFiles(zones.studio).length,
  };
  nb.updated_at = nowIso();
}

function parseWikilinks(content: string): string[] {
  const matches = content.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const raw = m[1].trim();
    if (raw && !seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  return out;
}

function findNoteByTitle(notebookId: string, rawTarget: string): string | null {
  const normalized = rawTarget.replace(/\.md$/i, '').toLowerCase();
  for (const [docId, entry] of notesMap.entries()) {
    if (entry.notebookId !== notebookId) continue;
    const baseName = entry.rel_path.split('/').pop()?.replace(/\.md$/i, '').toLowerCase();
    if (baseName === normalized || entry.rel_path.toLowerCase() === rawTarget.toLowerCase()) {
      return docId;
    }
  }
  return null;
}

function removeNodeByRelPath(nodes: TreeNode[], relPath: string): boolean {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.rel_path === relPath) {
      nodes.splice(i, 1);
      return true;
    }
    if (node.node_type === 'folder' && removeNodeByRelPath(node.children, relPath)) {
      return true;
    }
  }
  return false;
}

function renameNodeByRelPath(nodes: TreeNode[], oldPath: string, newPath: string): boolean {
  for (const node of nodes) {
    if (node.rel_path === oldPath) {
      node.rel_path = newPath;
      node.name = newPath.split('/').pop() || node.name;
      if (node.node_type === 'file') {
        node.updated_at = nowIso();
      }
      return true;
    }
    if (node.node_type === 'folder' && renameNodeByRelPath(node.children, oldPath, newPath)) {
      return true;
    }
  }
  return false;
}

function insertIntoZone(nodes: TreeNode[], targetDir: string, newNode: TreeNode): void {
  const parts = targetDir.split('/').filter(Boolean);
  // First segment is zone root ('sources' | 'notes' | 'studio')
  if (parts.length <= 1) {
    nodes.push(newNode);
    return;
  }
  let currentList = nodes;
  let accPath = parts[0];
  for (let i = 1; i < parts.length; i++) {
    accPath = `${accPath}/${parts[i]}`;
    let folder = currentList.find(
      (n): n is TreeFolderNode => n.node_type === 'folder' && n.rel_path === accPath
    );
    if (!folder) {
      folder = {
        id: uid('dir'),
        name: parts[i],
        rel_path: accPath,
        node_type: 'folder',
        zone: parts[0] as 'sources' | 'notes' | 'studio',
        children: [],
      };
      currentList.push(folder);
    }
    currentList = folder.children;
  }
  currentList.push(newNode);
}

// ============================================================================
// Exported Mock Adapter API
// ============================================================================

const mockNoteAssetsMap = new Map<string, string>();

export const mockAdapter = {
  async getHealth(): Promise<HealthData> {
    return {
      status: 'ok',
      version: '0.1.0-mock',
      python_version: '3.13.9 (Mock)',
      dev_mode: true,
      workspace_root: settingsState.workspace_root,
    };
  },

  resetSettings(): void {
    settingsState = structuredClone(INITIAL_SETTINGS_STATE);
    embeddingSyncedByNotebook.clear();
  },

  async getSettings(): Promise<SettingsData> {
    return structuredClone(settingsState);
  },

  async updateSettings(payload: SettingsUpdatePayload): Promise<SettingsData> {
    if (payload.workspace_root !== undefined) {
      settingsState.workspace_root = payload.workspace_root;
    }
    if (payload.theme !== undefined) {
      settingsState.theme = payload.theme;
    }
    if (payload.font_scale !== undefined) {
      settingsState.font_scale = payload.font_scale;
    }
    if (payload.font_family !== undefined) {
      settingsState.font_family = payload.font_family;
    }
    if (payload.language !== undefined) {
      settingsState.language = payload.language;
    }
    if (payload.grounding_defaults) {
      settingsState.grounding_defaults = {
        ...settingsState.grounding_defaults,
        ...payload.grounding_defaults,
      };
    }
    if (payload.model_slots) {
      settingsState.model_slots = {
        ...settingsState.model_slots,
        ...payload.model_slots,
      };
    }
    if (payload.providers) {
      const existingById = new Map(settingsState.providers.map((p) => [p.id, p]));
      settingsState.providers = payload.providers.map((p) => {
        const prev = existingById.get(p.id);
        return {
          ...p,
          has_api_key: prev?.has_api_key ?? false,
          masked_key: prev?.masked_key ?? null,
        };
      });
    }
    return structuredClone(settingsState);
  },

  async setProviderSecret(providerId: string, apiKey: string): Promise<ProviderSecretResponse> {
    const provider = settingsState.providers.find((p) => p.id === providerId);
    if (!provider) {
      throw new ApiError({
        status: 404,
        code: 'VALIDATION_ERROR',
        message: `未找到厂商配置：${providerId}`,
      });
    }
    if (!apiKey.trim()) {
      throw new ApiError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'API Key 不能为空',
      });
    }
    provider.has_api_key = true;
    provider.masked_key = maskKey(apiKey);
    return {
      provider_id: providerId,
      has_api_key: true,
      masked_key: provider.masked_key,
    };
  },

  async deleteProviderSecret(providerId: string): Promise<ProviderSecretResponse> {
    const provider = settingsState.providers.find((p) => p.id === providerId);
    if (provider) {
      provider.has_api_key = false;
      provider.masked_key = null;
    }
    return { provider_id: providerId, has_api_key: false };
  },

  async fetchProviderModels(
    providerId: string,
    payload: ProviderFetchModelsRequest = {}
  ): Promise<ProviderFetchModelsResponse> {
    await sleep(100);
    const provider = settingsState.providers.find((p) => p.id === providerId);
    const keyOverride = payload.api_key_override?.trim() || '';
    const urlOverride = payload.base_url_override?.trim() || '';

    if (!provider) {
      if (payload.persist || !keyOverride || !urlOverride) {
        throw new ApiError({
          status: 400,
          code: 'PROVIDER_NOT_CONFIGURED',
          message: `未找到厂商配置：${providerId}`,
        });
      }
    } else {
      const hasKey = Boolean(keyOverride) || Boolean(provider.has_api_key);
      if (!hasKey) {
        throw new ApiError({
          status: 400,
          code: 'PROVIDER_NOT_CONFIGURED',
          message: `厂商 ${provider.name} 未配置 API Key`,
        });
      }
    }

    const effectiveBaseUrl = urlOverride || provider?.base_url || '';
    if (!effectiveBaseUrl) {
      throw new ApiError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Base URL 不能为空',
      });
    }

    const catalogByVendor: Record<string, FetchedProviderModel[]> = {
      deepseek: [
        { id: 'deepseek-chat', category: 'chat', owned_by: 'deepseek' },
        { id: 'deepseek-reasoner', category: 'reasoning', owned_by: 'deepseek' },
      ],
      qwen: [
        { id: 'qwen-max', category: 'chat', owned_by: 'alibaba' },
        { id: 'qwen-plus', category: 'chat', owned_by: 'alibaba' },
        { id: 'qwen-vl-max', category: 'chat', owned_by: 'alibaba' },
        { id: 'qwq-plus', category: 'reasoning', owned_by: 'alibaba' },
        { id: 'text-embedding-v4', category: 'embedding', owned_by: 'alibaba' },
        { id: 'cosyvoice-v2', category: 'audio', owned_by: 'alibaba' },
      ],
      doubao: [
        { id: 'doubao-seed-1-6-250615', category: 'chat', owned_by: 'volcengine' },
        { id: 'doubao-1-5-pro-32k-250115', category: 'chat', owned_by: 'volcengine' },
        { id: 'doubao-1-5-thinking-pro-250415', category: 'reasoning', owned_by: 'volcengine' },
        { id: 'doubao-embedding-large-text-250515', category: 'embedding', owned_by: 'volcengine' },
      ],
      zhipu: [
        { id: 'glm-4.5', category: 'chat', owned_by: 'zhipu' },
        { id: 'glm-4.5-air', category: 'chat', owned_by: 'zhipu' },
        { id: 'glm-4v-plus', category: 'chat', owned_by: 'zhipu' },
        { id: 'glm-z1-air', category: 'reasoning', owned_by: 'zhipu' },
        { id: 'embedding-3', category: 'embedding', owned_by: 'zhipu' },
      ],
      kimi: [
        { id: 'kimi-k2.5', category: 'chat', owned_by: 'moonshot' },
        { id: 'kimi-k2-0905-preview', category: 'chat', owned_by: 'moonshot' },
        { id: 'kimi-k2-thinking', category: 'reasoning', owned_by: 'moonshot' },
      ],
      minimax: [
        { id: 'MiniMax-M2.5', category: 'chat', owned_by: 'minimax' },
        { id: 'MiniMax-M2.5-highspeed', category: 'chat', owned_by: 'minimax' },
        { id: 'MiniMax-M1', category: 'reasoning', owned_by: 'minimax' },
      ],
      mimo: [
        { id: 'mimo-v2.6-pro', category: 'chat', owned_by: 'xiaomi' },
        { id: 'mimo-v2.6-flash', category: 'chat', owned_by: 'xiaomi' },
        { id: 'mimo-v2.6-pro-ultraspeed', category: 'chat', owned_by: 'xiaomi' },
        { id: 'mimo-v2-tts', category: 'audio', owned_by: 'xiaomi' },
        { id: 'mimo-v2-asr', category: 'audio', owned_by: 'xiaomi' },
      ],
      hunyuan: [
        { id: 'hunyuan-turbos-latest', category: 'chat', owned_by: 'tencent' },
        { id: 'hunyuan-vision', category: 'chat', owned_by: 'tencent' },
        { id: 'hunyuan-t1-latest', category: 'reasoning', owned_by: 'tencent' },
      ],
      qianfan: [
        { id: 'ernie-4.5-turbo-128k', category: 'chat', owned_by: 'baidu' },
        { id: 'ernie-4.5-turbo-vl-32k', category: 'chat', owned_by: 'baidu' },
        { id: 'ernie-x1-turbo-32k', category: 'reasoning', owned_by: 'baidu' },
      ],
      spark: [
        { id: '4.0Ultra', category: 'chat', owned_by: 'iflytek' },
        { id: 'generalv3.5', category: 'chat', owned_by: 'iflytek' },
        { id: 'spark-x1', category: 'reasoning', owned_by: 'iflytek' },
      ],
      siliconflow: [
        { id: 'deepseek-ai/DeepSeek-V3', category: 'chat', owned_by: 'siliconflow' },
        { id: 'deepseek-ai/DeepSeek-R1', category: 'reasoning', owned_by: 'siliconflow' },
        { id: 'BAAI/bge-m3', category: 'embedding', owned_by: 'siliconflow' },
      ],
      openai: [
        { id: 'gpt-5', category: 'chat', owned_by: 'openai' },
        { id: 'gpt-5-mini', category: 'chat', owned_by: 'openai' },
        { id: 'gpt-5-nano', category: 'chat', owned_by: 'openai' },
        { id: 'o4-mini', category: 'reasoning', owned_by: 'openai' },
        { id: 'text-embedding-3-large', category: 'embedding', owned_by: 'openai' },
        { id: 'whisper-1', category: 'audio', owned_by: 'openai' },
        { id: 'gpt-4o-mini-tts', category: 'audio', owned_by: 'openai' },
        { id: 'gpt-image-1', category: 'other', owned_by: 'openai' },
      ],
      gemini: [
        { id: 'gemini-2.5-pro', category: 'chat', owned_by: 'google' },
        { id: 'gemini-2.5-flash', category: 'chat', owned_by: 'google' },
        { id: 'gemini-embedding-001', category: 'embedding', owned_by: 'google' },
        { id: 'imagen-3.0-generate-002', category: 'other', owned_by: 'google' },
      ],
    };

    const pidLower = providerId.toLowerCase();
    const urlLower = effectiveBaseUrl.toLowerCase();
    const matchedVendor =
      pidLower === 'mimo' || pidLower.startsWith('mimo-') || urlLower.includes('xiaomimimo.com')
        ? 'mimo'
        : pidLower === 'deepseek' ||
            pidLower.startsWith('deepseek-') ||
            urlLower.includes('deepseek.com')
          ? 'deepseek'
          : pidLower === 'qwen' ||
              pidLower.startsWith('qwen-') ||
              urlLower.includes('dashscope') ||
              urlLower.includes('maas.aliyuncs.com')
            ? 'qwen'
            : pidLower === 'doubao' || pidLower.startsWith('doubao-') || urlLower.includes('volces.com')
              ? 'doubao'
              : pidLower === 'zhipu' ||
                  pidLower.startsWith('zhipu-') ||
                  urlLower.includes('bigmodel.cn') ||
                  urlLower.includes('api.z.ai')
                ? 'zhipu'
                : pidLower === 'kimi' ||
                    pidLower.startsWith('kimi-') ||
                    urlLower.includes('moonshot.')
                  ? 'kimi'
                  : pidLower === 'minimax' ||
                      pidLower.startsWith('minimax-') ||
                      urlLower.includes('minimax')
                    ? 'minimax'
                    : pidLower === 'hunyuan' ||
                        pidLower.startsWith('hunyuan-') ||
                        urlLower.includes('hunyuan.cloud.tencent.com')
                      ? 'hunyuan'
                      : pidLower === 'qianfan' ||
                          pidLower.startsWith('qianfan-') ||
                          urlLower.includes('qianfan.baidubce.com')
                        ? 'qianfan'
                        : pidLower === 'spark' ||
                            pidLower.startsWith('spark-') ||
                            urlLower.includes('xf-yun.com')
                          ? 'spark'
                          : pidLower === 'siliconflow' ||
                              pidLower.startsWith('siliconflow-') ||
                              urlLower.includes('siliconflow.')
                            ? 'siliconflow'
                            : pidLower === 'gemini' ||
                                pidLower.startsWith('gemini-') ||
                                urlLower.includes('generativelanguage.googleapis.com')
                              ? 'gemini'
                              : pidLower === 'openai' ||
                                  pidLower.startsWith('openai-') ||
                                  urlLower.includes('api.openai.com')
                                ? 'openai'
                                : null;

    const models: FetchedProviderModel[] = matchedVendor
      ? structuredClone(catalogByVendor[matchedVendor])
      : provider && provider.models.length > 0
        ? provider.models.map((id) => ({ id, category: 'chat', owned_by: providerId }))
        : [
            { id: `${providerId}-chat`, category: 'chat', owned_by: providerId },
            { id: `${providerId}-reasoner`, category: 'reasoning', owned_by: providerId },
            { id: `${providerId}-embed`, category: 'embedding', owned_by: providerId },
          ];

    if (payload.persist && provider && models.length > 0) {
      const preferred = models
        .filter((m) => m.category === 'chat' || m.category === 'reasoning')
        .map((m) => m.id);
      provider.models = preferred.length > 0 ? preferred : models.map((m) => m.id);
    }

    return {
      provider_id: providerId,
      models,
      raw_count: models.length,
    };
  },

  async testProvider(
    providerId: string,
    payload: ProviderTestRequest
  ): Promise<ProviderTestResponse> {
    await sleep(140);
    const provider = settingsState.providers.find((p) => p.id === providerId);
    const keyOverride = payload.api_key_override?.trim() || '';
    const urlOverride = payload.base_url_override?.trim() || '';
    if (!provider && (!keyOverride || !urlOverride)) {
      throw new ApiError({
        status: 400,
        code: 'PROVIDER_NOT_CONFIGURED',
        message: `未找到厂商配置：${providerId}`,
      });
    }
    const hasKey = Boolean(keyOverride) || Boolean(provider?.has_api_key);
    if (!hasKey) {
      throw new ApiError({
        status: 400,
        code: 'PROVIDER_NOT_CONFIGURED',
        message: `尚未为 ${provider?.name || providerId} 配置 API Key`,
      });
    }
    const targetModel = (payload.model || '').trim();
    if (!targetModel) {
      throw new ApiError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: '请先选择待测试的模型',
      });
    }
    return {
      reachable: true,
      latency_ms: 280 + Math.floor(Math.random() * 140),
      model: targetModel,
    };
  },

  async getUsageSummary(params?: { notebookId?: string; days?: number }): Promise<UsageSummary> {
    const days = params?.days ?? 30;
    const dayScale = days <= 7 ? 0.34 : days <= 30 ? 1 : 2.15;
    const allNotebooks = Array.from(notebooksMap.values()).filter((nb) => !nb.archived);
    const nbShareWeights = [0.56, 0.28, 0.16];
    const targetIdx = params?.notebookId
      ? Math.max(
          0,
          allNotebooks.findIndex((nb) => nb.id === params.notebookId)
        )
      : -1;
    const nbScale =
      params?.notebookId && targetIdx >= 0
        ? nbShareWeights[targetIdx % nbShareWeights.length]
        : params?.notebookId
          ? 0.45
          : 1;
    const factor = dayScale * nbScale;

    const by_provider = usageState.by_provider.map((row, idx) => ({
      provider_id: row.provider_id,
      request_count: Math.max(1, Math.round((idx === 0 ? 34 : 11) * factor)),
      prompt_tokens: Math.round(row.prompt_tokens * factor),
      completion_tokens: Math.round(row.completion_tokens * factor),
      estimated_cost_usd: Number((row.estimated_cost_usd * factor).toFixed(4)),
    }));
    const total_prompt_tokens = by_provider.reduce((s, r) => s + r.prompt_tokens, 0);
    const total_completion_tokens = by_provider.reduce((s, r) => s + r.completion_tokens, 0);
    const request_count = by_provider.reduce((s, r) => s + (r.request_count ?? 0), 0);
    const estimated_cost_usd = Number(
      by_provider.reduce((s, r) => s + r.estimated_cost_usd, 0).toFixed(4)
    );
    const grand = total_prompt_tokens + total_completion_tokens;
    const chat_tokens = Math.round(grand * 0.68);
    const studio_tokens = Math.max(0, grand - chat_tokens);

    const scopedNotebooks = params?.notebookId
      ? allNotebooks.filter((nb) => nb.id === params.notebookId)
      : allNotebooks;
    const activeNbs =
      scopedNotebooks.length > 0
        ? scopedNotebooks
        : [
            {
              id: params?.notebookId || 'nb_01JF0A11',
              title: '默认笔记本',
            },
          ];
    const rawWeights = activeNbs.map((_, i) => nbShareWeights[i % nbShareWeights.length]);
    const weightSum = rawWeights.reduce((s, w) => s + w, 0) || 1;
    const by_notebook = activeNbs.map((nb, i) => {
      const share = rawWeights[i] / weightSum;
      const nbPrompt = Math.round(total_prompt_tokens * share);
      const nbComp = Math.round(total_completion_tokens * share);
      const nbTotal = nbPrompt + nbComp;
      const nbChat = Math.round(nbTotal * 0.68);
      return {
        notebook_id: nb.id,
        notebook_title: nb.title,
        request_count: Math.max(1, Math.round(request_count * share)),
        prompt_tokens: nbPrompt,
        completion_tokens: nbComp,
        total_tokens: nbTotal,
        chat_tokens: nbChat,
        studio_tokens: Math.max(0, nbTotal - nbChat),
      };
    });

    const span = Math.min(days, 90);
    const now = new Date();
    const weights = [0.75, 1.15, 0.55, 1.45, 0.9, 1.3, 1.1, 0.35, 1.6, 0.8];
    const daily = Array.from({ length: span }, (_, idx) => {
      const d = new Date(now.getTime() - (span - 1 - idx) * 86_400_000);
      const date = d.toISOString().slice(0, 10);
      const w = weights[idx % weights.length];
      const dayChat = Math.round((chat_tokens / span) * w);
      const dayStudio = Math.round((studio_tokens / span) * (idx % 2 === 0 ? 1.25 : 0.75));
      const dayTotal = dayChat + dayStudio;
      const dayNbMap: Record<string, number> = {};
      activeNbs.forEach((nb, nbIdx) => {
        const share = rawWeights[nbIdx] / weightSum;
        const jitter = ((idx + nbIdx) % 3 === 0 ? 1.15 : 0.92) * share;
        const val = Math.round(dayTotal * jitter);
        if (val > 0) dayNbMap[nb.id] = val;
      });
      return {
        date,
        chat_prompt_tokens: Math.round(dayChat * 0.78),
        chat_completion_tokens: Math.round(dayChat * 0.22),
        chat_tokens: dayChat,
        studio_prompt_tokens: Math.round(dayStudio * 0.72),
        studio_completion_tokens: Math.round(dayStudio * 0.28),
        studio_tokens: dayStudio,
        total_tokens: dayTotal,
        request_count: Math.max(dayTotal > 0 ? 1 : 0, Math.round((request_count / span) * w)),
        by_notebook: dayNbMap,
      };
    });
    return {
      total_prompt_tokens,
      total_completion_tokens,
      estimated_cost_usd,
      request_count,
      chat_prompt_tokens: Math.round(chat_tokens * 0.78),
      chat_completion_tokens: Math.round(chat_tokens * 0.22),
      chat_tokens,
      studio_prompt_tokens: Math.round(studio_tokens * 0.72),
      studio_completion_tokens: Math.round(studio_tokens * 0.28),
      studio_tokens,
      by_provider,
      by_notebook,
      daily,
    };
  },

  async listNotebooks(params?: {
    q?: string;
    tag?: string;
    archived?: boolean;
  }): Promise<{ items: NotebookSummary[] }> {
    let items = Array.from(notebooksMap.values());
    const showArchived = params?.archived ?? false;
    items = items.filter((nb) => nb.archived === showArchived);
    if (params?.q?.trim()) {
      const kw = params.q.trim().toLowerCase();
      items = items.filter(
        (nb) =>
          nb.title.toLowerCase().includes(kw) ||
          nb.description.toLowerCase().includes(kw) ||
          nb.tags.some((t) => t.toLowerCase().includes(kw))
      );
    }
    if (params?.tag?.trim()) {
      items = items.filter((nb) => nb.tags.includes(params.tag!));
    }
    items.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updated_at.localeCompare(a.updated_at);
    });
    return { items: structuredClone(items) };
  },

  async createNotebook(payload: CreateNotebookRequest): Promise<NotebookSummary> {
    const title = payload.title.trim();
    if (!title) {
      throw new ApiError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: '笔记本名称不能为空',
      });
    }
    const id = uid('nb');
    const now = nowIso();
    const isMounted = Boolean(payload.mount_path?.trim());
    const nb: NotebookSummary = {
      id,
      title,
      description: payload.description?.trim() || '',
      icon: payload.icon || 'book-open',
      accent_color: payload.accent_color || '#47728A',
      cover_image: payload.cover_image ?? null,
      tags: payload.tags || [],
      pinned: false,
      archived: false,
      storage_mode: isMounted ? 'mounted' : 'managed',
      root_path: isMounted ? payload.mount_path!.trim() : `notebooks/${id}`,
      stats: { source_count: 0, note_count: 1, studio_count: 0 },
      created_at: now,
      updated_at: now,
    };
    notebooksMap.set(id, nb);

    const welcomeId = uid('note');
    treesMap.set(id, {
      sources: [],
      notes: [
        {
          id: welcomeId,
          name: '00-笔记本首页.md',
          rel_path: 'notes/00-笔记本首页.md',
          node_type: 'file',
          zone: 'notes',
          file_ext: '.md',
          size_bytes: 256,
          page_count: 1,
          token_count: 85,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: now,
        },
      ],
      studio: [],
    });
    notesMap.set(welcomeId, {
      notebookId: id,
      rel_path: 'notes/00-笔记本首页.md',
      mtime_ns: Date.now() * 1000,
      content: `# ${title}\n\n${nb.description || '在这里整理您的研究笔记，从左侧导入 PDF / Word / PPT 来源并勾选后即可开始低幻觉溯源问答。'}\n`,
    });
    sessionsByNotebook.set(id, [
      { id: uid('sess'), title: '新对话', created_at: now, updated_at: now },
    ]);
    return structuredClone(nb);
  },

  async getNotebook(notebookId: string): Promise<NotebookDetail> {
    const nb = notebooksMap.get(notebookId);
    if (!nb) {
      throw new ApiError({
        status: 404,
        code: 'NOTEBOOK_NOT_FOUND',
        message: `未找到 Notebook: ${notebookId}`,
      });
    }
    const scope = computeScopeSummary(notebookId);
    return {
      ...structuredClone(nb),
      selected_source_ids: scope.selected_source_ids,
      scope_token_estimate: {
        total_tokens: scope.total_tokens,
        recommended_mode: scope.recommended_mode,
      },
      embedding_status: computeMockEmbeddingStatus(notebookId),
    };
  },

  async updateNotebook(notebookId: string, payload: UpdateNotebookRequest): Promise<NotebookSummary> {
    const nb = notebooksMap.get(notebookId);
    if (!nb) {
      throw new ApiError({
        status: 404,
        code: 'NOTEBOOK_NOT_FOUND',
        message: '笔记本不存在',
      });
    }
    Object.assign(nb, payload, { updated_at: nowIso() });
    return structuredClone(nb);
  },

  async deleteNotebook(notebookId: string): Promise<{ deleted: boolean }> {
    const zones = treesMap.get(notebookId);
    if (zones) {
      const files = [
        ...collectFiles(zones.sources),
        ...collectFiles(zones.notes),
        ...collectFiles(zones.studio),
      ];
      for (const f of files) {
        const preview = previewsMap.get(f.id);
        if (preview?.customUrl?.startsWith('blob:') && typeof URL !== 'undefined') {
          try {
            URL.revokeObjectURL(preview.customUrl);
          } catch {
            // Ignore in non-DOM test env
          }
        }
        previewsMap.delete(f.id);
        notesMap.delete(f.id);
      }
    }
    notebooksMap.delete(notebookId);
    treesMap.delete(notebookId);
    sessionsByNotebook.delete(notebookId);
    return { deleted: true };
  },

  async globalSearch(query: string, limit = 30): Promise<{ items: GlobalSearchItem[] }> {
    const kw = query.trim().toLowerCase();
    const results: GlobalSearchItem[] = [];
    for (const [nbId, nb] of notebooksMap.entries()) {
      if (nb.archived) continue;
      const zones = treesMap.get(nbId);
      if (!zones) continue;
      const allFiles = [
        ...collectFiles(zones.sources),
        ...collectFiles(zones.notes),
        ...collectFiles(zones.studio),
      ];
      for (const file of allFiles) {
        const noteEntry = notesMap.get(file.id);
        const preview = previewsMap.get(file.id);
        const matchedName = !kw || file.name.toLowerCase().includes(kw);
        const matchedNote = noteEntry && kw && noteEntry.content.toLowerCase().includes(kw);
        const matchedUnit = preview?.units.find(
          (u) => kw && (u.content.toLowerCase().includes(kw) || u.heading_path.toLowerCase().includes(kw))
        );
        if (matchedName || matchedNote || matchedUnit) {
          let snippet = file.rel_path;
          let pageNo: number | null = null;
          if (matchedUnit) {
            snippet = matchedUnit.content.slice(0, 120);
            pageNo = matchedUnit.page_no;
          } else if (noteEntry) {
            snippet = noteEntry.content.replace(/[#>*`]/g, '').slice(0, 120);
          }
          results.push({
            notebook_id: nbId,
            notebook_title: nb.title,
            document_id: file.id,
            zone: file.zone,
            rel_path: file.rel_path,
            title: file.name,
            snippet,
            page_no: pageNo,
          });
        }
        if (results.length >= limit) break;
      }
      if (results.length >= limit) break;
    }
    return { items: results };
  },

  async getTree(notebookId: string): Promise<NotebookTreeResponse> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({
        status: 404,
        code: 'NOTEBOOK_NOT_FOUND',
        message: `未找到 Notebook 目录树: ${notebookId}`,
      });
    }
    const scope = computeScopeSummary(notebookId);
    return {
      notebook_id: notebookId,
      zones: structuredClone(zones),
      scope_summary: {
        selected_count: scope.selected_count,
        total_tokens: scope.total_tokens,
        recommended_mode: scope.recommended_mode,
      },
      embedding_status: computeMockEmbeddingStatus(notebookId),
    };
  },

  async updateScope(notebookId: string, sourceIds: string[]): Promise<UpdateScopeResponse> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    const idSet = new Set(sourceIds);
    for (const file of collectFiles(zones.sources)) {
      file.selected_in_scope = idSet.has(file.id);
    }
    const summary = computeScopeSummary(notebookId);
    return {
      selected_source_ids: summary.selected_source_ids,
      total_tokens: summary.total_tokens,
      recommended_mode: summary.recommended_mode,
    };
  },

  async importSources(
    notebookId: string,
    payload: ImportSourcesRequest
  ): Promise<ImportSourcesResponse> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    const targetDir = payload.target_dir || 'sources';
    const imported: ImportSourcesResponse['imported'] = [];
    const skipped: ImportSourcesResponse['skipped'] = [];

    for (const filePath of payload.file_paths) {
      const name = filePath.split(/[/\\]/).pop() || 'untitled.pdf';
      const ext = getExtension(name);
      if (!['.pdf', '.docx', '.pptx', '.md', '.txt'].includes(ext)) {
        skipped.push({ path: filePath, name, reason: `不支持的文件格式 (${ext || '未知'})` });
        continue;
      }
      const docId = uid('doc');
      const relPath = `${targetDir.replace(/\/$/, '')}/${name}`;
      const newNode: TreeFileNode = {
        id: docId,
        name,
        rel_path: relPath,
        node_type: 'file',
        zone: 'sources',
        file_ext: ext,
        size_bytes: 284000,
        page_count: ext === '.pdf' ? 4 : 3,
        token_count: 3200,
        index_status: 'ready',
        scanned_pages: [],
        error_message: null,
        selected_in_scope: true,
        updated_at: nowIso(),
      };
      insertIntoZone(zones.sources, targetDir, newNode);
      previewsMap.set(docId, {
        document_id: docId,
        name,
        file_ext: ext,
        pdfType: ext === '.pdf' ? 'architecture' : undefined,
        page_count: newNode.page_count,
        scanned_pages: [],
        units: [
          {
            unit_id: uid('u'),
            anchor_code: 'S9-P1-B1',
            unit_type: ext === '.pptx' ? 'slide' : 'paragraph',
            page_no: 1,
            heading_path: `${name} · 第 1 节`,
            bbox: ext === '.pdf' ? [0.084, 0.145, 0.916, 0.245] : null,
            content: `已成功解析并索引《${name}》（Mock 导入样例内容）。`,
          },
        ],
      });
      imported.push({ document_id: docId, rel_path: relPath, index_status: 'ready' });
    }
    refreshNotebookStats(notebookId);
    return { job_id: uid('job'), imported, skipped };
  },

  async uploadSources(
    notebookId: string,
    files: File[],
    targetDir = 'sources'
  ): Promise<ImportSourcesResponse> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    const imported: ImportSourcesResponse['imported'] = [];
    const skipped: ImportSourcesResponse['skipped'] = [];

    for (const file of files) {
      const ext = getExtension(file.name);
      if (!['.pdf', '.docx', '.pptx', '.md', '.txt'].includes(ext)) {
        skipped.push({ name: file.name, reason: `不支持的文件格式 (${ext || '未知'})` });
        continue;
      }
      const docId = uid('doc');
      const relPath = `${targetDir.replace(/\/$/, '')}/${file.name}`;
      let customUrl: string | undefined;
      let textContent = `已通过浏览器上传并解析《${file.name}》（大小 ${file.size} 字节）。`;
      if (ext === '.pdf') {
        customUrl = URL.createObjectURL(file);
      } else if (ext === '.md' || ext === '.txt') {
        try {
          textContent = await file.text();
        } catch {
          // keep fallback
        }
      }
      const newNode: TreeFileNode = {
        id: docId,
        name: file.name,
        rel_path: relPath,
        node_type: 'file',
        zone: 'sources',
        file_ext: ext,
        size_bytes: file.size || 102400,
        page_count: ext === '.pdf' ? 4 : 1,
        token_count: Math.max(400, Math.round((file.size || 8000) / 4)),
        index_status: 'ready',
        scanned_pages: [],
        error_message: null,
        selected_in_scope: true,
        updated_at: nowIso(),
      };
      insertIntoZone(zones.sources, targetDir, newNode);
      previewsMap.set(docId, {
        document_id: docId,
        name: file.name,
        file_ext: ext,
        customUrl,
        pdfType: !customUrl && ext === '.pdf' ? 'architecture' : undefined,
        page_count: newNode.page_count,
        scanned_pages: [],
        units: [
          {
            unit_id: uid('u'),
            anchor_code: 'S9-P1-B1',
            unit_type: ext === '.md' ? 'md_section' : ext === '.pptx' ? 'slide' : 'paragraph',
            page_no: 1,
            heading_path: `${file.name} · 章节 1`,
            bbox: ext === '.pdf' ? [0.084, 0.145, 0.916, 0.245] : null,
            content: textContent.slice(0, 1200),
          },
        ],
      });
      imported.push({ document_id: docId, rel_path: relPath, index_status: 'ready' });
    }
    refreshNotebookStats(notebookId);
    return { job_id: uid('job'), imported, skipped };
  },

  async reindexSource(
    notebookId: string,
    documentId: string,
    payload: ReindexSourceRequest
  ): Promise<ReindexSourceResponse> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    const file = collectFiles(zones.sources).find((f) => f.id === documentId);
    if (!file) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '来源文件不存在' });
    }
    if (
      !payload.enable_vision &&
      file.scanned_pages.length > settingsState.grounding_defaults.vision_confirm_page_threshold
    ) {
      throw new ApiError({
        status: 409,
        code: 'VISION_CONFIRMATION_REQUIRED',
        message: `检测到 ${file.scanned_pages.length} 页扫描图像超过阈值 (${settingsState.grounding_defaults.vision_confirm_page_threshold} 页)，需确认后再启用多模态视觉解析`,
        details: {
          document_id: documentId,
          scanned_pages: file.scanned_pages,
        },
        retryable: false,
      });
    }

    await sleep(400);
    file.index_status = 'ready';
    file.token_count = Math.max(file.token_count, 7400);
    file.scanned_pages = [];
    file.updated_at = nowIso();
    const preview = previewsMap.get(documentId);
    if (preview) {
      preview.scanned_pages = [];
      preview.units.push({
        unit_id: uid('u_vis'),
        anchor_code: 'S4-P3-V1',
        unit_type: 'vision_desc',
        page_no: 3,
        heading_path: '视觉兜底识别 · 第 3 页架构对比图',
        bbox: [0.084, 0.145, 0.916, 0.245],
        content: '多模态视觉模型识别结果：竞品白皮书核心对比指标已按 SHA-256 缓存入库，可直接纳入 Agent 问答作用域。',
      });
    }
    return {
      job_id: uid('job'),
      document_id: documentId,
      index_status: 'ready',
      scanned_pages: [],
    };
  },

  async getSourcePreview(_notebookId: string, documentId: string): Promise<SourcePreviewResponse> {
    const entry = previewsMap.get(documentId);
    if (!entry) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '文档预览数据不存在' });
    }
    let raw_url = entry.customUrl || '';
    if (!raw_url && entry.pdfType) {
      raw_url = getMockPdfUrl(entry.pdfType);
    }
    const rendered_pdf_url =
      entry.rendered_pdf_url ??
      (entry.file_ext === '.pptx' ? getMockPdfUrl('architecture') : null);
    return {
      document_id: entry.document_id,
      name: entry.name,
      file_ext: entry.file_ext,
      raw_url,
      rendered_pdf_url,
      render_engine: entry.render_engine ?? (rendered_pdf_url ? 'libreoffice' : null),
      page_count: entry.page_count,
      scanned_pages: [...entry.scanned_pages],
      toc_nodes: entry.toc_nodes ? structuredClone(entry.toc_nodes) : [],
      media_images: entry.media_images ? structuredClone(entry.media_images) : [],
      units: structuredClone(entry.units),
    };
  },

  async getNote(notebookId: string, documentId: string): Promise<NoteDetailResponse> {
    const note = notesMap.get(documentId);
    if (!note) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '笔记不存在' });
    }
    const outgoingRaw = parseWikilinks(note.content);
    const outgoing_links = outgoingRaw.map((raw) => ({
      target_raw: raw,
      target_doc_id: findNoteByTitle(notebookId, raw),
    }));

    const thisTitle = note.rel_path.split('/').pop()?.replace(/\.md$/i, '') || '';
    const backlinks: NoteDetailResponse['backlinks'] = [];
    for (const [otherId, other] of notesMap.entries()) {
      if (otherId === documentId || other.notebookId !== notebookId) continue;
      const otherLinks = parseWikilinks(other.content);
      if (otherLinks.some((l) => l.replace(/\.md$/i, '').toLowerCase() === thisTitle.toLowerCase())) {
        const line =
          other.content
            .split('\n')
            .find((ln) => ln.toLowerCase().includes(thisTitle.toLowerCase())) || '';
        backlinks.push({
          source_doc_id: otherId,
          source_title: other.rel_path.split('/').pop() || other.rel_path,
          snippet: line.trim().slice(0, 140),
        });
      }
    }

    return {
      document_id: documentId,
      rel_path: note.rel_path,
      content: note.content,
      frontmatter: {},
      mtime_ns: note.mtime_ns,
      outgoing_links,
      backlinks,
    };
  },

  async createNote(notebookId: string, payload: CreateNoteRequest): Promise<NoteDetailResponse> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    if (payload.rel_path.includes('..') || payload.rel_path.startsWith('/')) {
      throw new ApiError({
        status: 400,
        code: 'PATH_TRAVERSAL_DENIED',
        message: '非法相对路径：严禁包含 .. 或绝对路径',
      });
    }
    const docId = uid('note');
    const relPath = payload.rel_path.endsWith('.md') ? payload.rel_path : `${payload.rel_path}.md`;
    const name = relPath.split('/').pop() || '新笔记.md';
    const parentDir = relPath.split('/').slice(0, -1).join('/') || 'notes';
    const newNode: TreeFileNode = {
      id: docId,
      name,
      rel_path: relPath,
      node_type: 'file',
      zone: 'notes',
      file_ext: '.md',
      size_bytes: payload.content.length,
      page_count: 1,
      token_count: Math.max(20, Math.round(payload.content.length / 3)),
      index_status: 'ready',
      scanned_pages: [],
      error_message: null,
      selected_in_scope: false,
      updated_at: nowIso(),
    };
    insertIntoZone(zones.notes, parentDir, newNode);
    notesMap.set(docId, {
      notebookId,
      rel_path: relPath,
      content: payload.content,
      mtime_ns: Date.now() * 1000,
    });
    refreshNotebookStats(notebookId);
    return this.getNote(notebookId, docId);
  },

  async updateNote(
    notebookId: string,
    documentId: string,
    payload: UpdateNoteRequest
  ): Promise<NoteDetailResponse> {
    const note = notesMap.get(documentId);
    if (!note) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '笔记不存在' });
    }
    note.content = payload.content;
    note.mtime_ns = Date.now() * 1000;
    return this.getNote(notebookId, documentId);
  },

  async uploadNoteAttachment(
    notebookId: string,
    documentId: string,
    file: File
  ): Promise<{
    filename: string;
    rel_path: string;
    markdown_rel_path: string;
    is_image: boolean;
    size_bytes: number;
    asset_url: string;
  }> {
    const note = notesMap.get(documentId);
    const zones = treesMap.get(notebookId);
    if (!note || !zones) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '笔记不存在' });
    }
    const parentDir = note.rel_path.split('/').slice(0, -1).join('/') || 'notes';
    const rawName = (file.name || '').trim();
    const ext = rawName.includes('.') ? rawName.slice(rawName.lastIndexOf('.')).toLowerCase() : '.png';
    const safeName =
      !rawName || /^(image|blob|clipboard|paste)(\.[^.]+)?$/i.test(rawName)
        ? `paste_${Date.now().toString(36)}${ext}`
        : rawName;
    const attachDir = `${parentDir}/附件`;
    const relPath = `${attachDir}/${safeName}`;
    const isImage = /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(safeName);
    const objUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : '';
    mockNoteAssetsMap.set(`${notebookId}::${relPath}`, objUrl);

    const existing = collectFiles(zones.notes).find((f) => f.rel_path === relPath);
    if (!existing) {
      insertIntoZone(zones.notes, attachDir, {
        id: uid('att'),
        name: safeName,
        rel_path: relPath,
        node_type: 'file',
        zone: 'notes',
        file_ext: ext,
        size_bytes: file.size || 0,
        page_count: 1,
        token_count: 0,
        index_status: 'ready',
        scanned_pages: [],
        error_message: null,
        selected_in_scope: false,
        updated_at: nowIso(),
      });
    }

    return {
      filename: safeName,
      rel_path: relPath,
      markdown_rel_path: `附件/${safeName}`,
      is_image: isImage,
      size_bytes: file.size || 0,
      asset_url: objUrl,
    };
  },

  async getNoteAssetUrl(notebookId: string, relPath: string): Promise<string | null> {
    const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    return mockNoteAssetsMap.get(`${notebookId}::${clean}`) ?? null;
  },

  async exportNotePdf(
    notebookId: string,
    documentId: string,
    _content?: string
  ): Promise<{
    document_id: string;
    name: string;
    rel_path: string;
    abs_path: string;
    page_count: number;
    size_bytes: number;
  }> {
    const note = notesMap.get(documentId);
    const zones = treesMap.get(notebookId);
    if (!note || !zones) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '笔记不存在' });
    }
    const relPdf = note.rel_path.replace(/\.md$/i, '.pdf');
    const name = relPdf.split('/').pop() || 'note.pdf';
    const parentDir = relPdf.split('/').slice(0, -1).join('/') || 'notes';
    let pdfNode = collectFiles(zones.notes).find((f) => f.rel_path === relPdf);
    if (!pdfNode) {
      pdfNode = {
        id: uid('doc_pdf'),
        name,
        rel_path: relPdf,
        node_type: 'file',
        zone: 'notes',
        file_ext: '.pdf',
        size_bytes: 28_600,
        page_count: 1,
        token_count: 240,
        index_status: 'ready',
        scanned_pages: [],
        error_message: null,
        selected_in_scope: false,
        updated_at: nowIso(),
      };
      insertIntoZone(zones.notes, parentDir, pdfNode);
      previewsMap.set(pdfNode.id, {
        document_id: pdfNode.id,
        name,
        file_ext: '.pdf',
        page_count: 1,
        scanned_pages: [],
        units: [
          {
            unit_id: uid('u'),
            anchor_code: 'S1-P1',
            unit_type: 'paragraph',
            page_no: 1,
            heading_path: name.replace(/\.pdf$/i, ''),
            bbox: null,
            content: note.content.slice(0, 600),
          },
        ],
      });
    }
    return {
      document_id: pdfNode.id,
      name,
      rel_path: relPdf,
      abs_path: `local_workspace/notebooks/${notebookId}/${relPdf}`,
      page_count: 1,
      size_bytes: pdfNode.size_bytes,
    };
  },

  async resolveNodePath(
    notebookId: string,
    relPath: string
  ): Promise<{ rel_path: string; abs_path: string; is_dir: boolean }> {
    const nb = notebooksMap.get(notebookId);
    const root = nb?.root_path || `local_workspace/notebooks/${notebookId}`;
    return {
      rel_path: relPath,
      abs_path: `${root.replace(/[\\/]+$/, '')}/${relPath.replace(/^\/+/, '')}`,
      is_dir: false,
    };
  },

  async createFolder(notebookId: string, relPath: string): Promise<{ rel_path: string }> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    const clean = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean || clean.includes('..')) {
      throw new ApiError({ status: 400, code: 'PATH_TRAVERSAL_DENIED', message: '非法目录路径' });
    }
    const zoneKey = (clean.split('/')[0] as 'sources' | 'notes' | 'studio') || 'sources';
    const targetList = zones[zoneKey] ?? zones.sources;
    const parts = clean.split('/');
    const parentDir = parts.slice(0, -1).join('/');
    const folderName = parts[parts.length - 1];
    const folderNode: TreeFolderNode = {
      id: uid('dir'),
      name: folderName,
      rel_path: clean,
      node_type: 'folder',
      zone: zoneKey,
      children: [],
    };
    insertIntoZone(targetList, parentDir, folderNode);
    return { rel_path: clean };
  },

  async renameNode(
    notebookId: string,
    oldRelPath: string,
    newRelPath: string
  ): Promise<{ rel_path: string }> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    const ok =
      renameNodeByRelPath(zones.sources, oldRelPath, newRelPath) ||
      renameNodeByRelPath(zones.notes, oldRelPath, newRelPath) ||
      renameNodeByRelPath(zones.studio, oldRelPath, newRelPath);
    if (!ok) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '目标节点不存在' });
    }
    for (const note of notesMap.values()) {
      if (note.notebookId === notebookId && note.rel_path === oldRelPath) {
        note.rel_path = newRelPath;
      }
    }
    return { rel_path: newRelPath };
  },

  async deleteNode(notebookId: string, relPath: string): Promise<{ deleted: boolean }> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    const allBefore = [
      ...collectFiles(zones.sources),
      ...collectFiles(zones.notes),
      ...collectFiles(zones.studio),
    ];
    for (const f of allBefore) {
      if (f.rel_path === relPath || f.rel_path.startsWith(`${relPath}/`)) {
        const preview = previewsMap.get(f.id);
        if (preview?.customUrl?.startsWith('blob:') && typeof URL !== 'undefined') {
          try {
            URL.revokeObjectURL(preview.customUrl);
          } catch {
            // Ignore in non-DOM test env
          }
        }
        previewsMap.delete(f.id);
        notesMap.delete(f.id);
      }
    }
    removeNodeByRelPath(zones.sources, relPath);
    removeNodeByRelPath(zones.notes, relPath);
    removeNodeByRelPath(zones.studio, relPath);
    refreshNotebookStats(notebookId);
    return { deleted: true };
  },

  async listSessions(notebookId: string): Promise<{ items: ChatSession[] }> {
    let list = sessionsByNotebook.get(notebookId);
    if (!list) {
      const now = nowIso();
      list = [{ id: uid('sess'), title: '新对话', created_at: now, updated_at: now }];
      sessionsByNotebook.set(notebookId, list);
    }
    return { items: structuredClone(list) };
  },

  async createSession(notebookId: string, title?: string): Promise<ChatSession> {
    const now = nowIso();
    const sess: ChatSession = {
      id: uid('sess'),
      title: title?.trim() || '新对话',
      created_at: now,
      updated_at: now,
    };
    const list = sessionsByNotebook.get(notebookId) || [];
    list.unshift(sess);
    sessionsByNotebook.set(notebookId, list);
    return structuredClone(sess);
  },

  async deleteSession(notebookId: string, sessionId: string): Promise<{ deleted: boolean }> {
    const list = sessionsByNotebook.get(notebookId) || [];
    sessionsByNotebook.set(
      notebookId,
      list.filter((s) => s.id !== sessionId)
    );
    messagesBySession.delete(sessionId);
    return { deleted: true };
  },

  async getSessionMessages(_notebookId: string, sessionId: string): Promise<{ items: ChatMessage[] }> {
    return { items: structuredClone(messagesBySession.get(sessionId) || []) };
  },

  async saveMessageAsNote(
    notebookId: string,
    messageId: string,
    payload: SaveMessageAsNoteRequest
  ): Promise<SaveMessageAsNoteResponse> {
    let found: ChatMessage | undefined;
    for (const list of messagesBySession.values()) {
      found = list.find((m) => m.id === messageId);
      if (found) break;
    }
    if (!found) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '消息记录不存在' });
    }
    const cleanTitle = (payload.title || `AI研读摘录-${new Date().toISOString().slice(11, 16).replace(':', '')}`).replace(
      /[\\/:*?"<>|]/g,
      '-'
    );
    const targetDir = payload.target_dir || 'notes';
    const relPath = `${targetDir}/${cleanTitle}.md`;
    const footnoteLines = found.citations.map(
      (c) => `- [${c.index}] 《${c.document_name}》第 ${c.page_no} 页（\`${c.anchor_code}\` · ${c.heading_path}）：${c.excerpt}`
    );
    const md = [
      `# ${cleanTitle}`,
      '',
      `> 生成时间：${nowIso()} · 模型：\`${found.model_id || 'deepseek-chat'}\``,
      '',
      found.content,
      '',
      ...(footnoteLines.length > 0 ? ['## 参考出处', ...footnoteLines] : []),
    ].join('\n');

    const created = await this.createNote(notebookId, { rel_path: relPath, content: md });
    return { document_id: created.document_id, rel_path: created.rel_path };
  },

  async streamChat(
    notebookId: string,
    sessionId: string,
    payload: ChatStreamRequest,
    onEvent: (evt: ChatSseEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const scope = computeScopeSummary(notebookId);
    const activeIds = payload.source_ids;
    const messageId = uid('msg');
    const slot = settingsState.model_slots.reasoning || settingsState.model_slots.chat;
    const providerId = payload.model_override?.provider_id || slot?.provider_id || 'deepseek';
    const modelId = payload.model_override?.model || slot?.model || 'deepseek-chat';

    const userMsg: ChatMessage = {
      id: uid('msg_u'),
      session_id: sessionId,
      role: 'user',
      content: payload.query,
      scoped_source_ids: activeIds,
      citations: [],
      created_at: nowIso(),
    };
    const existing = messagesBySession.get(sessionId) || [];
    if (existing.length === 0) {
      const sessList = sessionsByNotebook.get(notebookId) || [];
      const targetSess = sessList.find((s) => s.id === sessionId);
      if (targetSess && (!targetSess.title || targetSess.title === '新对话')) {
        const cleaned = payload.query
          .replace(/^[\s"'“”《》【】]+|[\s"'“”《》【】.。!！?？,，;；:：]+$/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        targetSess.title =
          cleaned.length > 14 ? `${cleaned.slice(0, 13)}…` : cleaned || '知识研读对话';
        targetSess.updated_at = nowIso();
      }
    }
    existing.push(userMsg);
    messagesBySession.set(sessionId, existing);

    onEvent({
      event: 'meta',
      data: {
        message_id: messageId,
        grounding_mode: scope.recommended_mode,
        scoped_count: activeIds.length,
        provider_id: providerId,
        model: modelId,
      },
    });

    await sleep(160, signal);
    onEvent({
      event: 'status',
      data: {
        stage: scope.recommended_mode === 'zero_loss' ? 'retrieving' : 'reading_tree',
        detail:
          activeIds.length === 0
            ? '当前未勾选任何来源文档，检查作用域边界...'
            : `正在全量载入已勾选的 ${activeIds.length} 份来源并建立段落锚点索引...`,
      },
    });
    await sleep(220, signal);

    const qLower = payload.query.toLowerCase();
    const isOutOfScope =
      activeIds.length === 0 ||
      /(天气|明天|股票|比特币|火星|足球|菜谱|weather|stock|bitcoin|无关)/i.test(qLower);

    let fullReasoning = '';
    let fullText = '';
    let citations: CitationObject[] = [];
    let critic: ChatMessage['critic_report'] = null;

    if (isOutOfScope) {
      fullReasoning =
        activeIds.length === 0
          ? '作用域 source_ids 为空，依据极低幻觉规则直接拒答并提示用户勾选来源。'
          : '检索已勾选的全部文档单元，未发现与提问主题相关的任何证据段落，触发严格拒答策略。';

      onEvent({ event: 'reasoning', data: { delta: fullReasoning } });
      await sleep(140, signal);
      onEvent({
        event: 'status',
        data: { stage: 'generating', detail: '未找到支持证据，输出严格拒答说明...' },
      });

      const refusalText =
        activeIds.length === 0
          ? '**【依据不足 · 已拒答】** 当前左侧工程树未勾选任何来源文档（Source Scope 为空）。为防止模型凭记忆产生幻觉，请先在左栏勾选至少一份参考资料后再提问。'
          : `**【依据不足 · 已拒答】** 我已完整检索当前勾选的 ${activeIds.length} 份来源文档，其中**未包含**与「${payload.query.slice(0, 40)}」相关的事实或数据。\n\n依据 NotebookAssistant 极低幻觉约束，我不会编造文档外的回答。您可以：\n- 在左栏补充导入并勾选相关资料后重试；\n- 或围绕已勾选文档（如高可用 SLA、容灾成本、凭据安全或演练里程碑）继续提问。`;

      for (let i = 0; i < refusalText.length; i += 14) {
        await sleep(24, signal);
        const chunk = refusalText.slice(i, i + 14);
        fullText += chunk;
        onEvent({ event: 'token', data: { delta: chunk } });
      }
      onEvent({ event: 'citations', data: { items: [] } });
      if (payload.strict_verify) {
        critic = { passed: true, grounding_score: 1.0, revised: false, removed_claims: [] };
        onEvent({ event: 'critic', data: critic });
      }
    } else {
      // Build citations strictly from selected source_ids
      const hasArch = activeIds.includes('doc_arch_pdf');
      const hasCost = activeIds.includes('doc_cost_docx');
      const hasPpt = activeIds.includes('doc_review_pptx');
      const hasAtt = activeIds.includes('doc_attention_pdf');

      const reasoningSteps = [
        `核对当前作用域共 ${activeIds.length} 份来源（${scope.recommended_mode === 'zero_loss' ? '全量原文直注' : '目录树+FTS5 检索'}）。\n`,
        '定位与用户问题最匹配的原文原子单元与页码 bbox 坐标。\n',
        '起草回答并为每条事实断言标注引用编号，准备进入后置引用 ID 校验。',
      ];
      for (const step of reasoningSteps) {
        await sleep(110, signal);
        fullReasoning += step;
        onEvent({ event: 'reasoning', data: { delta: step } });
      }

      onEvent({
        event: 'status',
        data: { stage: 'generating', detail: '正在基于原文锚点流式生成溯源回答...' },
      });

      let answerText = '';
      if (hasAtt && !hasArch) {
        citations = [
          {
            index: 1,
            anchor_code: 'S1-P2-B1',
            unit_id: 'u_att_01',
            document_id: 'doc_attention_pdf',
            document_name: 'attention_is_all_you_need.pdf',
            file_ext: '.pdf',
            page_no: 2,
            heading_path: '3.2.1 Scaled Dot-Product Attention',
            bbox: [0.084, 0.147, 0.916, 0.271],
            excerpt:
              'We compute the dot products of the query with all keys, divide each by sqrt(d_k), and apply softmax to avoid extremely small gradients.',
          },
          {
            index: 2,
            anchor_code: 'S1-P3-B1',
            unit_id: 'u_att_02',
            document_id: 'doc_attention_pdf',
            document_name: 'attention_is_all_you_need.pdf',
            file_ext: '.pdf',
            page_no: 3,
            heading_path: '3.2.2 Multi-Head Attention',
            bbox: [0.084, 0.147, 0.916, 0.21],
            excerpt:
              'Multi-head attention allows the model to jointly attend to information from different representation subspaces simultaneously.',
          },
        ];
        answerText =
          '根据已勾选的《attention_is_all_you_need.pdf》：\n\n- **缩放因子原因**：在 Scaled Dot-Product Attention 中将点积除以 $\\sqrt{d_k}$，可防止 $d_k$ 较大时点积幅值过大导致 Softmax 陷入梯度极小的饱和区 [1]。\n- **多头注意力作用**：Multi-Head Attention 使模型能够并行关注不同位置来自不同表示子空间的特征信息 [2]。';
      } else {
        const pickedCitations: CitationObject[] = [];
        const parts: string[] = [];

        if (hasArch) {
          pickedCitations.push({
            index: pickedCitations.length + 1,
            anchor_code: 'S1-P3-B1',
            unit_id: 'u_arch_02',
            document_id: 'doc_arch_pdf',
            document_name: '架构方案.pdf',
            file_ext: '.pdf',
            page_no: 3,
            heading_path: '2.3 High-Availability Metrics & Failover',
            bbox: [0.084, 0.145, 0.916, 0.245],
            excerpt:
              'The core gateway cluster MUST guarantee annual SLA >= 99.95% with RTO <= 30 seconds and RPO = 0.',
          });
          const c1 = pickedCitations.length;
          pickedCitations.push({
            index: pickedCitations.length + 1,
            anchor_code: 'S1-P4-B1',
            unit_id: 'u_arch_04',
            document_id: 'doc_arch_pdf',
            document_name: '架构方案.pdf',
            file_ext: '.pdf',
            page_no: 4,
            heading_path: '3.1 Credential Vault & Local Isolation',
            bbox: [0.084, 0.145, 0.916, 0.245],
            excerpt:
              'All provider API keys are delegated exclusively to Windows Credential Manager via OS keyring APIs.',
          });
          const c2 = pickedCitations.length;
          parts.push(
            `- **可用性与安全基线**：核心网关须保障全年 **SLA ≥ 99.95%**、**RTO ≤ 30 秒**且 **RPO = 0** [${c1}]；同时所有模型 API Key 均交由 Windows Credential Manager 托管，绝不回传明文至 WebView [${c2}]。`
          );
        }

        if (hasCost) {
          pickedCitations.push({
            index: pickedCitations.length + 1,
            anchor_code: 'S2-H3-P1',
            unit_id: 'u_cost_03',
            document_id: 'doc_cost_docx',
            document_name: '成本评估.docx',
            file_ext: '.docx',
            page_no: 3,
            heading_path: '三、财务与架构建议',
            bbox: null,
            excerpt: '第一阶段优先落地同城双活方案，年度总成本 72 万元，较异地多活节省 54.4%。',
          });
          parts.push(
            `- **预算与方案选型**：同城双活年成本 **72 万元**（远低于 120 万预算上限），相较异地多活（158 万/年）可节约 **54.4%** [${pickedCitations.length}]。`
          );
        }

        if (hasPpt) {
          pickedCitations.push({
            index: pickedCitations.length + 1,
            anchor_code: 'S3-SL3',
            unit_id: 'u_ppt_03',
            document_id: 'doc_review_pptx',
            document_name: '季度评审汇报.pptx',
            file_ext: '.pptx',
            page_no: 3,
            heading_path: 'Slide 3 · 分阶段落地里程碑',
            bbox: null,
            excerpt: '12 月同城双活网关切流演练实测切流耗时 11.4 秒，优于 12 秒设计红线。',
          });
          parts.push(
            `- **演练验证进度**：12 月双机房切流混沌演练实测耗时 **11.4 秒**，满足 12 秒以内自动切流目标 [${pickedCitations.length}]。`
          );
        }

        if (pickedCitations.length === 0) {
          const firstDocId = activeIds[0];
          const firstPreview = previewsMap.get(firstDocId);
          const firstUnit = firstPreview?.units[0];
          if (firstPreview && firstUnit) {
            pickedCitations.push({
              index: 1,
              anchor_code: firstUnit.anchor_code,
              unit_id: firstUnit.unit_id,
              document_id: firstPreview.document_id,
              document_name: firstPreview.name,
              file_ext: firstPreview.file_ext,
              page_no: firstUnit.page_no,
              heading_path: firstUnit.heading_path,
              bbox: firstUnit.bbox,
              excerpt: firstUnit.content.slice(0, 140),
            });
            parts.push(`- 根据《${firstPreview.name}》第 ${firstUnit.page_no} 页内容：${firstUnit.content.slice(0, 120)} [1]`);
          }
        }

        citations = pickedCitations;
        answerText = `基于当前勾选的 ${activeIds.length} 份来源文档，针对您的问题整理溯源要点如下：\n\n${parts.join('\n')}\n\n> 点击任意蓝色编号气泡（如 \`[1]\`）即可在中栏自动切换文档并精准高亮原文定位框。`;
      }

      for (let i = 0; i < answerText.length; i += 12) {
        await sleep(22, signal);
        const chunk = answerText.slice(i, i + 12);
        fullText += chunk;
        onEvent({ event: 'token', data: { delta: chunk } });
      }

      onEvent({
        event: 'status',
        data: { stage: 'verifying_citations', detail: '正在校验引用锚点与原文片段一致性...' },
      });
      await sleep(160, signal);
      onEvent({ event: 'citations', data: { items: citations } });

      if (payload.strict_verify) {
        onEvent({
          event: 'status',
          data: { stage: 'critic_checking', detail: '严苛核查模式：逐句审计断言蕴含关系...' },
        });
        await sleep(240, signal);
        const triggerRevision = /(修订|核查|预测|推断|critic)/i.test(payload.query);
        critic = triggerRevision
          ? {
              passed: false,
              grounding_score: 0.84,
              revised: true,
              removed_claims: [
                '次年下半年硬件采购单价预计再下降 15%（勾选来源文档中无此预测依据，已自动剔除）',
                '默认建议同步采购第三方商业 APM 监控套件（原文档未提及该组件，已移除）',
              ],
            }
          : {
              passed: true,
              grounding_score: 0.98,
              revised: false,
              removed_claims: [],
            };
        onEvent({ event: 'critic', data: critic });
      }
    }

    const promptTokens = Math.max(1200, scope.total_tokens);
    const completionTokens = Math.max(90, Math.round(fullText.length * 0.8));
    const cost = Number(((promptTokens * 0.00014 + completionTokens * 0.00028) / 1000).toFixed(4));

    usageState.total_prompt_tokens += promptTokens;
    usageState.total_completion_tokens += completionTokens;
    usageState.estimated_cost_usd = Number((usageState.estimated_cost_usd + cost).toFixed(4));

    const assistantMsg: ChatMessage = {
      id: messageId,
      session_id: sessionId,
      role: 'assistant',
      content: fullText,
      reasoning_content: fullReasoning || null,
      scoped_source_ids: activeIds,
      grounding_mode: scope.recommended_mode,
      citations,
      critic_report: critic,
      provider_id: providerId,
      model_id: modelId,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      created_at: nowIso(),
    };
    existing.push(assistantMsg);

    // Update session title on first prompt
    const sessList = sessionsByNotebook.get(notebookId);
    const sess = sessList?.find((s) => s.id === sessionId);
    if (sess && sess.title === '新对话') {
      sess.title = payload.query.slice(0, 18);
      sess.updated_at = nowIso();
    }

    onEvent({
      event: 'done',
      data: {
        message_id: messageId,
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          estimated_cost_usd: cost,
        },
      },
    });
  },

  async listStudioArtifacts(
    notebookId: string,
    type?: StudioArtifactType
  ): Promise<{ items: StudioArtifactSummary[] }> {
    const all = studioArtifactsByNotebook.get(notebookId) || [];
    const items = type ? all.filter((a) => a.artifact_type === type) : all;
    return { items: structuredClone(items) };
  },

  async getStudioArtifact(notebookId: string, artifactId: string): Promise<StudioArtifactDetail> {
    const direct = studioArtifactDetails.get(artifactId);
    if (direct) return structuredClone(direct);
    const list = studioArtifactsByNotebook.get(notebookId) || [];
    const byRel = list.find((a) => a.id === artifactId || a.rel_path === artifactId);
    if (byRel) {
      const detail = studioArtifactDetails.get(byRel.id);
      if (detail) return structuredClone(detail);
    }
    throw new ApiError({
      status: 404,
      code: 'SOURCE_NOT_FOUND',
      message: `未找到 Studio 产物：${artifactId}`,
    });
  },

  async deleteStudioArtifact(notebookId: string, artifactId: string): Promise<{ deleted: boolean }> {
    const list = studioArtifactsByNotebook.get(notebookId) || [];
    const target = list.find((a) => a.id === artifactId);
    studioArtifactsByNotebook.set(
      notebookId,
      list.filter((a) => a.id !== artifactId)
    );
    studioArtifactDetails.delete(artifactId);
    if (target) {
      const zones = treesMap.get(notebookId);
      if (zones) {
        removeNodeByRelPath(zones.studio, target.rel_path);
      }
      refreshNotebookStats(notebookId);
    }
    return { deleted: true };
  },

  async promoteArtifactToNote(
    notebookId: string,
    artifactId: string
  ): Promise<{ document_id: string; rel_path: string }> {
    const detail = await this.getStudioArtifact(notebookId, artifactId);
    const safeTitle = detail.title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 42);
    let mdContent = `# ${detail.title}\n\n> 由 Studio 产物 \`${detail.rel_path}\` 一键沉淀为 Obsidian 笔记。\n\n`;

    if (detail.artifact_type === 'report' && typeof detail.content === 'string') {
      mdContent = detail.content;
    } else if (detail.artifact_type === 'deck' && detail.content && typeof detail.content === 'object') {
      const deck = detail.content as DeckSchema;
      mdContent += deck.slides
        .map((s) => {
          const lines = [`## Slide ${s.slide_index} · ${s.title}`];
          if (s.subtitle) lines.push(`> ${s.subtitle}`);
          for (const b of s.bullets) lines.push(`- ${b}`);
          if (s.columns) {
            for (const col of s.columns) {
              lines.push(`### ${col.heading}`);
              for (const p of col.points) lines.push(`- ${p}`);
            }
          }
          if (s.speaker_notes) lines.push(`\n> [!note] 演讲者备注\n> ${s.speaker_notes}`);
          return lines.join('\n');
        })
        .join('\n\n');
    } else if (detail.artifact_type === 'cards' && detail.content && typeof detail.content === 'object') {
      const cards = detail.content as CardsSchema;
      mdContent += cards.items
        .map(
          (c, i) =>
            `## ${i + 1}. ${c.title}\n\n> [!question] 问题 / 提示\n> ${c.front}\n\n**要点解析**：${c.back}\n\n标签：${c.tags.map((t) => `#${t}`).join(' ')}`
        )
        .join('\n\n');
    } else if (detail.artifact_type === 'mindmap' && detail.content && typeof detail.content === 'object') {
      const mm = detail.content as MindmapSchema;
      const walk = (node: MindmapNode, depth: number): string[] => {
        const prefix = `${'  '.repeat(depth)}- `;
        const citeText =
          node.citations.length > 0
            ? ` (${node.citations.map((c) => `${c.document_name} P.${c.page_no}`).join(', ')})`
            : '';
        return [`${prefix}${node.label}${citeText}`, ...node.children.flatMap((ch) => walk(ch, depth + 1))];
      };
      mdContent += walk(mm.root, 0).join('\n');
    }

    const note = await this.createNote(notebookId, {
      rel_path: `notes/${safeTitle}.md`,
      content: mdContent,
    });
    return { document_id: note.document_id, rel_path: note.rel_path };
  },

  async generateReportOutline(
    notebookId: string,
    payload: ReportOutlineRequest
  ): Promise<ReportOutlineResponse> {
    await sleep(220);
    const activeIds =
      payload.source_ids.length > 0 ? payload.source_ids : computeScopeSummary(notebookId).selected_source_ids;
    const first = activeIds[0] ? [activeIds[0]] : ['doc_arch_pdf'];
    const second = activeIds[1] ? [activeIds[1]] : first;
    const third = activeIds[2] ? [activeIds[2]] : first;
    return {
      outline_id: uid('out'),
      title: payload.title.trim() || '系统架构深度研读报告',
      sections: [
        {
          id: 'sec_1',
          heading: '一、核心架构目标与 SLA/RTO 红线',
          brief: `梳理核心可用性基线、同步复制 RPO 约束与故障自动切流机制${payload.instruction ? `（侧重：${payload.instruction}）` : ''}。`,
          mapped_source_ids: first,
        },
        {
          id: 'sec_2',
          heading: '二、同城双活与异地多活成本收益对比',
          brief: '结合年度预算上限拆解计算存储与专线带宽投入，论证分阶段落地性价比。',
          mapped_source_ids: second,
        },
        {
          id: 'sec_3',
          heading: '三、压测演练验证与安全合规基线',
          brief: '汇总混沌演练切流实测数据、Windows Credential Manager 密钥托管策略与扫描件识别风险。',
          mapped_source_ids: Array.from(new Set([...first, ...third])),
        },
      ],
    };
  },

  async streamReportGenerate(
    notebookId: string,
    payload: ReportGenerateRequest,
    onEvent: (evt: ReportSseEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    onEvent({
      event: 'status',
      data: { stage: 'retrieving', detail: '正在按大纲章节映射组装原文证据包...', progress: 0.1 },
    });
    await sleep(180, signal);

    const sectionsMd = payload.sections.map((sec, idx) => {
      if (idx === 0) {
        return `## ${sec.heading}\n核心网关集群须保障全年 **SLA ≥ 99.95%**、**RTO ≤ 30 秒**，同步复制元数据实现 **RPO = 0** [1]。连续 3 次 500ms 心跳异常触发节点隔离，并在 **12 秒内**完成 100% 入口切流 [2]。\n`;
      }
      if (idx === 1) {
        return `## ${sec.heading}\n在 120 万元年度预算约束下，**同城双活方案**年度总成本 **72 万元**（计算存储 58 万 + 专线带宽 14 万），相较**异地多活方案**（158 万元/年）节省 **54.4%** [3]。\n\n| 方案类型 | 计算存储 (万/年) | 专线带宽 (万/年) | 总成本 | 典型 RTO |\n|---|---|---|---|---|\n| 同城双活 | 58 | 14 | 72 万 | ≤ 30 秒 |\n| 异地多活 | 112 | 46 | 158 万 | ≤ 15 秒 |\n`;
      }
      return `## ${sec.heading}\n${sec.brief}\n\n12 月混沌演练实测切流耗时 **11.4 秒**，峰值 QPS 18,500 下零丢包 [4]；同时所有 API Key 托管于 Windows Credential Manager，零磁盘明文落盘 [5]。\n`;
    });

    const fullMd = `# ${payload.title}\n\n> 基于 ${payload.source_ids.length} 份已勾选来源生成 · 支持点击内联编号 \`[1]\` 直达原文档坐标。\n\n${sectionsMd.join('\n')}`;

    let streamed = '';
    for (let idx = 0; idx < payload.sections.length; idx++) {
      onEvent({
        event: 'status',
        data: {
          stage: 'generating',
          detail: `正在撰写第 ${idx + 1}/${payload.sections.length} 节：${payload.sections[idx].heading}`,
          progress: 0.15 + (idx / Math.max(1, payload.sections.length)) * 0.65,
        },
      });
      await sleep(100, signal);
    }

    for (let i = 0; i < fullMd.length; i += 24) {
      await sleep(18, signal);
      const chunk = fullMd.slice(i, i + 24);
      streamed += chunk;
      onEvent({ event: 'token', data: { delta: chunk } });
    }

    onEvent({
      event: 'status',
      data: { stage: 'verifying_citations', detail: '正在运行后置引用校验器并绑定原文坐标...', progress: 0.88 },
    });
    await sleep(160, signal);
    onEvent({ event: 'citations', data: { items: ARCH_CITATIONS } });

    let criticReport: CriticReport | null = null;
    if (payload.strict_verify) {
      onEvent({
        event: 'status',
        data: { stage: 'critic_checking', detail: '严苛核查节点：逐句审计报告断言与证据一致性...', progress: 0.94 },
      });
      await sleep(180, signal);
      criticReport = {
        passed: true,
        grounding_score: 0.99,
        revised: false,
        removed_claims: [],
      };
      onEvent({ event: 'critic', data: criticReport });
    }

    const artifactId = uid('art_rep');
    const safeSlug = payload.title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 32) || '深度研读报告';
    const relPath = `studio/reports/${safeSlug}-${artifactId.slice(-4)}.md`;
    const now = nowIso();
    const summary: StudioArtifactSummary = {
      id: artifactId,
      artifact_type: 'report',
      title: payload.title,
      rel_path: relPath,
      export_rel_path: null,
      source_ids: payload.source_ids,
      status: 'ready',
      created_at: now,
      updated_at: now,
    };
    const list = studioArtifactsByNotebook.get(notebookId) || [];
    list.unshift(summary);
    studioArtifactsByNotebook.set(notebookId, list);
    studioArtifactDetails.set(artifactId, {
      ...summary,
      content: streamed,
      citations: ARCH_CITATIONS,
      critic_report: criticReport,
    });

    const zones = treesMap.get(notebookId);
    if (zones) {
      zones.studio.unshift({
        id: artifactId,
        name: relPath.split('/').pop() || `${safeSlug}.md`,
        rel_path: relPath,
        node_type: 'file',
        zone: 'studio',
        file_ext: '.md',
        size_bytes: streamed.length,
        page_count: 1,
        token_count: Math.round(streamed.length / 2),
        index_status: 'ready',
        scanned_pages: [],
        error_message: null,
        selected_in_scope: false,
        updated_at: now,
      });
      refreshNotebookStats(notebookId);
    }

    usageState.total_prompt_tokens += 6400;
    usageState.total_completion_tokens += 1450;
    usageState.estimated_cost_usd = Number((usageState.estimated_cost_usd + 0.0042).toFixed(4));

    onEvent({
      event: 'done',
      data: {
        artifact_id: artifactId,
        rel_path: relPath,
        title: payload.title,
        critic_report: criticReport,
        usage: { prompt_tokens: 6400, completion_tokens: 1450, estimated_cost_usd: 0.0042 },
      },
    });
  },

  async exportReport(
    notebookId: string,
    artifactId: string,
    format: 'docx' | 'pdf'
  ): Promise<ReportExportResponse> {
    await sleep(260);
    const detail = await this.getStudioArtifact(notebookId, artifactId);
    const base = detail.rel_path.replace(/\.md$/i, '');
    const exportRelPath = `${base}.${format}`;
    detail.export_rel_path = exportRelPath;
    studioArtifactDetails.set(detail.id, detail);
    const list = studioArtifactsByNotebook.get(notebookId) || [];
    const target = list.find((a) => a.id === detail.id);
    if (target) target.export_rel_path = exportRelPath;
    return {
      export_rel_path: exportRelPath,
      abs_path: `./local_workspace/notebooks/${notebookId}/${exportRelPath}`,
    };
  },

  async streamDeckGenerate(
    notebookId: string,
    payload: DeckGenerateRequest,
    onEvent: (evt: DeckSseEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    onEvent({
      event: 'status',
      data: {
        stage: 'planning',
        detail: `正在为「${payload.audience || '技术评审'}」规划 ${payload.slide_count} 页 DeckSchema...`,
      },
    });
    await sleep(180, signal);

    const templateSlides = structuredClone(INITIAL_DECK_SCHEMA.slides);
    templateSlides[0].title = payload.title || templateSlides[0].title;
    templateSlides[0].subtitle = `面向 ${payload.audience || '核心干系人'} · 基于 ${payload.source_ids.length} 份勾选来源`;

    const count = Math.max(3, Math.min(12, payload.slide_count || 7));
    const slides: DeckSlide[] = [];
    for (let i = 0; i < count; i++) {
      await sleep(180, signal);
      const base = structuredClone(templateSlides[i % templateSlides.length]);
      base.slide_index = i + 1;
      if (i >= templateSlides.length) {
        base.layout = 'bullets';
        base.title = `专题补充分析 #${i + 1}`;
      }
      slides.push(base);
      onEvent({ event: 'slide_ready', data: base });
    }

    const artifactId = uid('art_deck');
    const safeSlug = (payload.title || '演示文稿').replace(/[\\/:*?"<>|]/g, '-').slice(0, 28);
    const relPath = `studio/decks/${safeSlug}-${artifactId.slice(-4)}.deck.json`;
    const now = nowIso();
    const deck: DeckSchema = {
      schema_version: 1,
      title: payload.title || '季度技术评审汇报',
      subtitle: payload.audience ? `面向 ${payload.audience}` : '',
      theme_preset: payload.theme_preset,
      aspect_ratio: '16:9',
      source_ids: payload.source_ids,
      slides,
    };
    const summary: StudioArtifactSummary = {
      id: artifactId,
      artifact_type: 'deck',
      title: `${deck.title} (${slides.length}页)`,
      rel_path: relPath,
      export_rel_path: null,
      source_ids: payload.source_ids,
      status: 'ready',
      created_at: now,
      updated_at: now,
    };
    const list = studioArtifactsByNotebook.get(notebookId) || [];
    list.unshift(summary);
    studioArtifactsByNotebook.set(notebookId, list);
    studioArtifactDetails.set(artifactId, { ...summary, content: deck });

    const zones = treesMap.get(notebookId);
    if (zones) {
      zones.studio.unshift({
        id: artifactId,
        name: relPath.split('/').pop() || `${safeSlug}.deck.json`,
        rel_path: relPath,
        node_type: 'file',
        zone: 'studio',
        file_ext: '.json',
        size_bytes: JSON.stringify(deck).length,
        page_count: slides.length,
        token_count: 1100,
        index_status: 'ready',
        scanned_pages: [],
        error_message: null,
        selected_in_scope: false,
        updated_at: now,
      });
      refreshNotebookStats(notebookId);
    }

    usageState.total_prompt_tokens += 5200;
    usageState.total_completion_tokens += 1860;
    usageState.estimated_cost_usd = Number((usageState.estimated_cost_usd + 0.0051).toFixed(4));

    onEvent({
      event: 'done',
      data: {
        artifact_id: artifactId,
        rel_path: relPath,
        deck,
        usage: { prompt_tokens: 5200, completion_tokens: 1860, estimated_cost_usd: 0.0051 },
      },
    });
  },

  async saveDeck(notebookId: string, artifactId: string, deck: DeckSchema): Promise<DeckSchema> {
    await sleep(140);
    const detail = await this.getStudioArtifact(notebookId, artifactId);
    detail.content = structuredClone(deck);
    detail.updated_at = nowIso();
    studioArtifactDetails.set(detail.id, detail);
    const list = studioArtifactsByNotebook.get(notebookId) || [];
    const target = list.find((a) => a.id === detail.id);
    if (target) {
      target.title = `${deck.title} (${deck.slides.length}页)`;
      target.updated_at = detail.updated_at;
    }
    return structuredClone(deck);
  },

  async regenerateDeckSlide(
    notebookId: string,
    artifactId: string,
    payload: RegenerateSlideRequest
  ): Promise<DeckSlide> {
    await sleep(260);
    const detail = await this.getStudioArtifact(notebookId, artifactId);
    const deck = structuredClone(detail.content as DeckSchema);
    const idx = deck.slides.findIndex((s) => s.slide_index === payload.slide_index);
    if (idx === -1) {
      throw new ApiError({ status: 404, code: 'SOURCE_NOT_FOUND', message: '目标幻灯片页码不存在' });
    }
    const curr = deck.slides[idx];
    const hint = payload.instruction.trim();
    const updated: DeckSlide = {
      ...curr,
      subtitle: hint ? `AI 重写重点：${hint.slice(0, 36)}` : curr.subtitle,
      bullets:
        curr.bullets.length > 0
          ? [
              `[精简强化] ${curr.bullets[0]}`,
              '核心结论：同城双活 72 万/年实现 SLA ≥ 99.95% 与 11.4s 切流 [1][3][4]',
              `执行动作：${hint || '聚焦管理层决策要点与成本优势'} [3]`,
            ]
          : curr.bullets,
      speaker_notes: `${curr.speaker_notes}\n（已按指令「${hint || '精简提炼'}」完成 AI 重写并保留原文锚点。）`,
    };
    deck.slides[idx] = updated;
    detail.content = deck;
    detail.updated_at = nowIso();
    studioArtifactDetails.set(detail.id, detail);
    return structuredClone(updated);
  },

  async exportDeckPptx(
    notebookId: string,
    artifactId: string,
    options?: ExportPptxRequest
  ): Promise<ExportPptxResponse> {
    await sleep(320);
    const detail = await this.getStudioArtifact(notebookId, artifactId);
    const exportRelPath = detail.rel_path.replace(/\.deck\.json$/i, '.pptx');
    detail.export_rel_path = exportRelPath;
    studioArtifactDetails.set(detail.id, detail);
    const list = studioArtifactsByNotebook.get(notebookId) || [];
    const target = list.find((a) => a.id === detail.id);
    if (target) target.export_rel_path = exportRelPath;
    const templates = pptxTemplatesByNotebook.get(notebookId) || [];
    const matchedTpl = options?.template_id
      ? templates.find((t) => t.id === options.template_id)
      : options?.template_path
        ? templates.find((t) => t.rel_path === options.template_path)
        : undefined;
    return {
      export_rel_path: exportRelPath,
      abs_path: `./local_workspace/notebooks/${notebookId}/${exportRelPath}`,
      template_id: matchedTpl?.id ?? null,
      template_name: matchedTpl?.name ?? null,
    };
  },

  async listPptxTemplates(notebookId: string): Promise<{ items: PptxTemplateItem[] }> {
    const items = pptxTemplatesByNotebook.get(notebookId) || [];
    return { items: structuredClone(items) };
  },

  async uploadPptxTemplate(
    notebookId: string,
    file: File,
    name?: string
  ): Promise<PptxTemplateItem> {
    await sleep(140);
    if (!file.name.toLowerCase().endsWith('.pptx')) {
      throw new ApiError({
        status: 400,
        code: 'UNSUPPORTED_FILE_FORMAT',
        message: '自定义母版仅支持 .pptx 格式',
      });
    }
    const now = nowIso();
    const displayName = (name || '').trim() || file.name.replace(/\.pptx$/i, '');
    const item: PptxTemplateItem = {
      id: uid('tpl'),
      name: displayName,
      filename: file.name,
      rel_path: `studio/templates/${file.name}`,
      size_bytes: file.size || 96000,
      slide_width_in: 13.333,
      slide_height_in: 7.5,
      aspect_ratio: '16:9',
      is_widescreen: true,
      layout_count: 8,
      layout_names: ['Title Slide', 'Title Only', 'Title and Content', 'Blank'],
      created_at: now,
      updated_at: now,
    };
    const list = pptxTemplatesByNotebook.get(notebookId) || [];
    const filtered = list.filter((t) => t.rel_path !== item.rel_path);
    filtered.unshift(item);
    pptxTemplatesByNotebook.set(notebookId, filtered);
    return structuredClone(item);
  },

  async importPptxTemplate(
    notebookId: string,
    filePath: string,
    name?: string
  ): Promise<PptxTemplateItem> {
    const filename = filePath.split(/[/\\]/).pop() || 'custom_master.pptx';
    const fakeFile = new File([new Uint8Array([80, 75, 3, 4])], filename, {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
    return this.uploadPptxTemplate(notebookId, fakeFile, name);
  },

  async deletePptxTemplate(
    notebookId: string,
    templateId: string
  ): Promise<{ id: string; deleted: boolean }> {
    await sleep(100);
    const list = pptxTemplatesByNotebook.get(notebookId) || [];
    const next = list.filter((t) => t.id !== templateId);
    if (next.length === list.length) {
      throw new ApiError({
        status: 404,
        code: 'SOURCE_NOT_FOUND',
        message: `未找到自定义母版: ${templateId}`,
      });
    }
    pptxTemplatesByNotebook.set(notebookId, next);
    return { id: templateId, deleted: true };
  },

  async getGraph(
    notebookId: string,
    params?: {
      include_sources?: boolean;
      include_studio?: boolean;
      include_unresolved?: boolean;
    }
  ): Promise<GraphResponse> {
    const zones = treesMap.get(notebookId);
    if (!zones) {
      throw new ApiError({ status: 404, code: 'NOTEBOOK_NOT_FOUND', message: '笔记本不存在' });
    }
    const includeSources = params?.include_sources ?? true;
    const includeStudio = params?.include_studio ?? true;
    const includeUnresolved = params?.include_unresolved ?? true;

    const nodesMap = new Map<string, GraphNode>();
    const byStemLower = new Map<string, string>();
    const sourceFiles = collectFiles(zones.sources);
    const noteFiles = collectFiles(zones.notes);
    const artifacts = studioArtifactsByNotebook.get(notebookId) || [];

    for (const f of noteFiles) {
      const stem = f.name.replace(/\.md$/i, '');
      nodesMap.set(f.id, {
        id: f.id,
        label: stem,
        title: f.name,
        kind: 'note',
        zone: 'notes',
        rel_path: f.rel_path,
        file_ext: f.file_ext,
        artifact_id: null,
        artifact_type: null,
        degree: 0,
        in_degree: 0,
        out_degree: 0,
        exists: true,
      });
      byStemLower.set(stem.toLowerCase(), f.id);
      byStemLower.set(f.name.toLowerCase(), f.id);
    }

    for (const f of sourceFiles) {
      const stem = f.name.replace(/\.[^.]+$/, '');
      nodesMap.set(f.id, {
        id: f.id,
        label: stem,
        title: f.name,
        kind: 'source',
        zone: 'sources',
        rel_path: f.rel_path,
        file_ext: f.file_ext,
        artifact_id: null,
        artifact_type: null,
        degree: 0,
        in_degree: 0,
        out_degree: 0,
        exists: true,
      });
      byStemLower.set(stem.toLowerCase(), f.id);
      byStemLower.set(f.name.toLowerCase(), f.id);
    }

    for (const art of artifacts) {
      nodesMap.set(art.id, {
        id: art.id,
        label: art.title,
        title: art.title,
        kind: 'studio',
        zone: 'studio',
        rel_path: art.rel_path,
        file_ext: getExtension(art.rel_path) || '.json',
        artifact_id: art.id,
        artifact_type: art.artifact_type,
        degree: 0,
        in_degree: 0,
        out_degree: 0,
        exists: true,
      });
    }

    const edges: GraphEdge[] = [];
    const seenEdge = new Set<string>();
    const addEdge = (
      source: string,
      target: string,
      kind: GraphEdge['kind'],
      targetRaw: string | null,
      snippet: string
    ) => {
      if (!source || !target || source === target) return;
      const key = `${source}->${target}:${kind}`;
      if (seenEdge.has(key)) return;
      seenEdge.add(key);
      edges.push({
        id: `edge_${kind}_${edges.length + 1}`,
        source,
        target,
        kind,
        target_raw: targetRaw,
        context_snippet: snippet.slice(0, 200),
      });
    };

    const unresolvedKeyMap = new Map<string, string>();
    for (const f of noteFiles) {
      const note = notesMap.get(f.id);
      if (!note) continue;
      for (const line of note.content.split('\n')) {
        const matches = Array.from(line.matchAll(/\[\[([^\[\]\r\n]+?)\]\]/g));
        for (const m of matches) {
          const raw = m[1].trim();
          const clean = raw.split('|')[0].split('#')[0].trim();
          if (!clean) continue;
          const resolvedId = byStemLower.get(clean.toLowerCase());
          if (resolvedId) {
            const targetNode = nodesMap.get(resolvedId);
            const isCitation =
              targetNode?.kind === 'source' && /第\s*\d+\s*页|\[\d+\]|\*\*/.test(line);
            addEdge(f.id, resolvedId, isCitation ? 'note_citation' : 'wikilink', raw, line.trim());
          } else {
            const normKey = clean.toLowerCase();
            let uId = unresolvedKeyMap.get(normKey);
            if (!uId) {
              uId = `unresolved:${clean}`;
              unresolvedKeyMap.set(normKey, uId);
              nodesMap.set(uId, {
                id: uId,
                label: clean,
                title: clean,
                kind: 'unresolved',
                zone: 'notes',
                rel_path: null,
                file_ext: '.md',
                artifact_id: null,
                artifact_type: null,
                degree: 0,
                in_degree: 0,
                out_degree: 0,
                exists: false,
              });
            }
            addEdge(f.id, uId, 'wikilink', raw, line.trim());
          }
        }
        // Bold source doc refs in notes
        for (const src of sourceFiles) {
          if (line.includes(src.name)) {
            addEdge(f.id, src.id, 'note_citation', src.name, line.trim());
          }
        }
      }
    }

    for (const art of artifacts) {
      for (const sid of art.source_ids || []) {
        if (nodesMap.has(sid)) {
          addEdge(
            art.id,
            sid,
            'studio_source',
            null,
            `Studio 产物（${art.artifact_type}）基于该来源生成`
          );
        }
      }
    }

    const visibleMap = new Map<string, GraphNode>();
    for (const node of nodesMap.values()) {
      if (node.kind === 'source' && !includeSources) continue;
      if (node.kind === 'studio' && !includeStudio) continue;
      if (node.kind === 'unresolved' && !includeUnresolved) continue;
      visibleMap.set(node.id, { ...node, degree: 0, in_degree: 0, out_degree: 0 });
    }

    const visibleEdges = edges.filter((e) => visibleMap.has(e.source) && visibleMap.has(e.target));
    for (const e of visibleEdges) {
      const s = visibleMap.get(e.source)!;
      const t = visibleMap.get(e.target)!;
      s.out_degree += 1;
      t.in_degree += 1;
    }
    const visibleNodes = Array.from(visibleMap.values()).map((n) => ({
      ...n,
      degree: n.in_degree + n.out_degree,
    }));

    return {
      notebook_id: notebookId,
      nodes: visibleNodes,
      edges: visibleEdges,
      summary: {
        total_nodes: visibleNodes.length,
        total_edges: visibleEdges.length,
        note_count: visibleNodes.filter((n) => n.kind === 'note').length,
        source_count: visibleNodes.filter((n) => n.kind === 'source').length,
        studio_count: visibleNodes.filter((n) => n.kind === 'studio').length,
        unresolved_count: visibleNodes.filter((n) => n.kind === 'unresolved').length,
        wikilink_edge_count: visibleEdges.filter((e) => e.kind === 'wikilink').length,
        studio_source_edge_count: visibleEdges.filter((e) => e.kind === 'studio_source').length,
        note_citation_edge_count: visibleEdges.filter((e) => e.kind === 'note_citation').length,
      },
    };
  },

  async syncEmbeddings(
    notebookId: string,
    payload: EmbeddingSyncRequest = {}
  ): Promise<EmbeddingSyncResponse> {
    await sleep(160);
    const embSlot = settingsState.model_slots.embedding;
    const provider = embSlot
      ? settingsState.providers.find((p) => p.id === embSlot.provider_id && p.has_api_key)
      : undefined;
    if (!embSlot || !embSlot.model || !provider) {
      throw new ApiError({
        status: 400,
        code: 'PROVIDER_NOT_CONFIGURED',
        message: "模型槽位 'embedding' 尚未配置厂商或 API Key，请先在AI设置中完成绑定",
      });
    }
    const before = computeMockEmbeddingStatus(notebookId);
    const newly = payload.force
      ? before.total_units
      : Math.max(0, before.total_units - before.embedded_units);
    embeddingSyncedByNotebook.set(notebookId, {
      model_id: embSlot.model,
      count: before.total_units,
    });
    const promptTokens = newly * 140;
    const cost = Number(((promptTokens * 0.02) / 1_000_000).toFixed(6));
    usageState.total_prompt_tokens += promptTokens;
    return {
      notebook_id: notebookId,
      enabled: true,
      provider_id: embSlot.provider_id,
      model_id: embSlot.model,
      total_units: before.total_units,
      embedded_units: before.total_units,
      newly_embedded: newly,
      skipped_existing: payload.force ? 0 : before.embedded_units,
      dim: 1536,
      prompt_tokens: promptTokens,
      estimated_cost_usd: cost,
    };
  },

  async streamCardsGenerate(
    notebookId: string,
    payload: CardsGenerateRequest,
    onEvent: (evt: CardsSseEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const now = nowIso();
    if (payload.mode === 'mindmap') {
      onEvent({
        event: 'status',
        data: { stage: 'generating', detail: '正在抽取文档主题层级并扩展思维导图分支...' },
      });
      await sleep(160, signal);

      const templateRoot = structuredClone(INITIAL_MINDMAP_SCHEMA.root);
      templateRoot.label = payload.title || templateRoot.label;

      const builtChildren: MindmapNode[] = [];
      for (const branch of templateRoot.children) {
        await sleep(180, signal);
        builtChildren.push(branch);
        onEvent({
          event: 'item_ready',
          data: {
            kind: 'mindmap_node',
            node: branch,
            parent_id: templateRoot.id,
          },
        });
      }

      const artifactId = uid('art_mm');
      const safeSlug = (payload.title || '知识导图').replace(/[\\/:*?"<>|]/g, '-').slice(0, 28);
      const relPath = `studio/cards/${safeSlug}-${artifactId.slice(-4)}.mindmap.json`;
      const mindmap: MindmapSchema = {
        schema_version: 1,
        mode: 'mindmap',
        title: payload.title || '知识图谱',
        source_ids: payload.source_ids,
        root: { ...templateRoot, children: builtChildren },
      };
      const summary: StudioArtifactSummary = {
        id: artifactId,
        artifact_type: 'mindmap',
        title: mindmap.title,
        rel_path: relPath,
        export_rel_path: null,
        source_ids: payload.source_ids,
        status: 'ready',
        created_at: now,
        updated_at: now,
      };
      const list = studioArtifactsByNotebook.get(notebookId) || [];
      list.unshift(summary);
      studioArtifactsByNotebook.set(notebookId, list);
      studioArtifactDetails.set(artifactId, { ...summary, content: mindmap });

      const zones = treesMap.get(notebookId);
      if (zones) {
        zones.studio.unshift({
          id: artifactId,
          name: relPath.split('/').pop() || `${safeSlug}.mindmap.json`,
          rel_path: relPath,
          node_type: 'file',
          zone: 'studio',
          file_ext: '.json',
          size_bytes: JSON.stringify(mindmap).length,
          page_count: 1,
          token_count: 680,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: now,
        });
        refreshNotebookStats(notebookId);
      }

      onEvent({
        event: 'done',
        data: {
          artifact_id: artifactId,
          rel_path: relPath,
          usage: { prompt_tokens: 3100, completion_tokens: 720, estimated_cost_usd: 0.0021 },
        },
      });
      return;
    }

    const mockQuizPool: CardItem[] = [
      {
        id: 'quiz_01',
        question_type: 'single_choice',
        title: '核心网关全年 SLA 指标',
        front: '根据《架构方案.pdf》，核心网关集群要求的全年可用性 SLA 目标是多少？',
        options: ['A. ≥ 99.9%', 'B. ≥ 99.95%', 'C. ≥ 99.99%', 'D. ≥ 99.5%'],
        correct_answers: ['B'],
        back: '原文明确规定核心网关集群须保障全年 SLA ≥ 99.95%、RTO ≤ 30 秒且 RPO = 0。',
        tags: [],
        citations: [ARCH_CITATIONS[0]],
      },
      {
        id: 'quiz_02',
        question_type: 'multiple_choice',
        title: '同城双活核心特征（多选）',
        front: '关于同城双活容灾架构，以下哪些表述符合来源文档结论？（多选）',
        options: [
          'A. 年度总成本约 72 万元，低于 120 万元预算上限',
          'B. 12 月混沌演练实测入口切流耗时 11.4 秒',
          'C. 相较异地多活方案成本节省 54.4%',
          'D. 需要投入 158 万元/年专线与算力成本',
        ],
        correct_answers: ['A', 'B', 'C'],
        back: '同城双活年度总成本 72 万（节省 54.4%），混沌演练 11.4 秒完成切流；158 万/年对应的是异地多活方案。',
        tags: [],
        citations: [ARCH_CITATIONS[2], ARCH_CITATIONS[3]],
      },
      {
        id: 'quiz_03',
        question_type: 'fill_blank',
        title: '故障隔离与切流时限',
        front: '当核心节点连续 3 次 500ms 心跳异常触发隔离后，系统将在 ____ 秒内完成 100% 入口切流。',
        options: [],
        correct_answers: ['12', '12秒'],
        back: '原文指出连续 3 次 500ms 心跳异常会触发节点隔离，并在 12 秒内完成 100% 入口流量切换。',
        tags: [],
        citations: [ARCH_CITATIONS[1]],
      },
    ];

    onEvent({
      event: 'status',
      data: {
        stage: 'generating',
        detail:
          payload.mode === 'quiz'
            ? `正在生成 ${payload.count} 道带溯源解析的问答自测题...`
            : `正在生成 ${payload.count} 张带出处溯源的概念知识卡...`,
      },
    });
    await sleep(160, signal);

    const allowedTypes =
      payload.mode === 'quiz' && payload.question_types && payload.question_types.length > 0
        ? new Set(payload.question_types)
        : null;
    const filteredQuizPool =
      allowedTypes
        ? mockQuizPool.filter((q) => q.question_type && allowedTypes.has(q.question_type))
        : mockQuizPool;
    const templateItems =
      payload.mode === 'quiz'
        ? filteredQuizPool.length > 0
          ? filteredQuizPool
          : mockQuizPool
        : structuredClone(INITIAL_CARDS_SCHEMA.items);
    const count = Math.max(1, Math.min(20, payload.count || 6));
    const items: CardItem[] = [];
    for (let i = 0; i < count; i++) {
      await sleep(140, signal);
      const item = structuredClone(templateItems[i % templateItems.length]);
      item.id = `${payload.mode === 'quiz' ? 'quiz' : 'card'}_${Date.now()}_${i + 1}`;
      items.push(item);
      onEvent({
        event: 'item_ready',
        data: { kind: 'card', item },
      });
    }

    const artifactId = uid('art_cards');
    const safeSlug = (payload.title || (payload.mode === 'quiz' ? '问答自测' : '概念知识卡'))
      .replace(/[\\/:*?"<>|]/g, '-')
      .slice(0, 28);
    const relPath = `studio/cards/${safeSlug}-${artifactId.slice(-4)}.cards.json`;
    const cardsSchema: CardsSchema = {
      schema_version: 1,
      mode: payload.mode,
      title: payload.title || (payload.mode === 'quiz' ? '知识点问答自测' : '核心概念知识卡'),
      source_ids: payload.source_ids,
      columns: INITIAL_CARDS_SCHEMA.columns,
      items,
    };
    const summary: StudioArtifactSummary = {
      id: artifactId,
      artifact_type: 'cards',
      title: cardsSchema.title,
      rel_path: relPath,
      export_rel_path: null,
      source_ids: payload.source_ids,
      status: 'ready',
      meta: { mode: payload.mode, item_count: items.length },
      created_at: now,
      updated_at: now,
    };
    const list = studioArtifactsByNotebook.get(notebookId) || [];
    list.unshift(summary);
    studioArtifactsByNotebook.set(notebookId, list);
    studioArtifactDetails.set(artifactId, { ...summary, content: cardsSchema });

    const zones = treesMap.get(notebookId);
    if (zones) {
      zones.studio.unshift({
        id: artifactId,
        name: relPath.split('/').pop() || `${safeSlug}.cards.json`,
        rel_path: relPath,
        node_type: 'file',
        zone: 'studio',
        file_ext: '.json',
        size_bytes: JSON.stringify(cardsSchema).length,
        page_count: items.length,
        token_count: 840,
        index_status: 'ready',
        scanned_pages: [],
        error_message: null,
        selected_in_scope: false,
        updated_at: now,
      });
      refreshNotebookStats(notebookId);
    }

    usageState.total_prompt_tokens += 3600;
    usageState.total_completion_tokens += 980;
    usageState.estimated_cost_usd = Number((usageState.estimated_cost_usd + 0.0028).toFixed(4));

    onEvent({
      event: 'done',
      data: {
        artifact_id: artifactId,
        rel_path: relPath,
        usage: { prompt_tokens: 3600, completion_tokens: 980, estimated_cost_usd: 0.0028 },
      },
    });
  },
};
