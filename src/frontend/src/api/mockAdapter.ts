import {
  ApiError,
  type ChatMessage,
  type ChatSession,
  type ChatSseEvent,
  type ChatStreamRequest,
  type CitationObject,
  type CreateNotebookRequest,
  type CreateNoteRequest,
  type GlobalSearchItem,
  type GroundingMode,
  type HealthData,
  type ImportSourcesRequest,
  type ImportSourcesResponse,
  type NotebookDetail,
  type NotebookSummary,
  type NotebookTreeResponse,
  type NoteDetailResponse,
  type ProviderSecretResponse,
  type ProviderTestRequest,
  type ProviderTestResponse,
  type ReindexSourceRequest,
  type ReindexSourceResponse,
  type SaveMessageAsNoteRequest,
  type SaveMessageAsNoteResponse,
  type SettingsData,
  type SettingsUpdatePayload,
  type SourcePreviewResponse,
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
  const prefix = trimmed.startsWith('sk-') ? 'sk-' : trimmed.slice(0, 2);
  return `${prefix}****${trimmed.slice(-4)}`;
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

let settingsState: SettingsData = {
  workspace_root: './local_workspace',
  theme: 'light',
  grounding_defaults: {
    zero_loss_token_limit: 48000,
    strict_verify_default: false,
    vision_confirm_page_threshold: 5,
    vision_render_dpi: 150,
  },
  model_slots: {
    chat: { provider_id: 'deepseek', model: 'deepseek-chat' },
    reasoning: { provider_id: 'deepseek', model: 'deepseek-reasoner' },
    vision: { provider_id: 'openai', model: 'gpt-4o' },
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
      models: ['mimo-v2-flash'],
      has_api_key: false,
      masked_key: null,
      builtin: true,
    },
    {
      id: 'openai',
      name: 'OpenAI / ChatGPT',
      protocol: 'openai_compatible',
      base_url: 'https://api.openai.com/v1',
      models: ['gpt-4o', 'gpt-4.1', 'o3-mini'],
      has_api_key: true,
      masked_key: 'sk-****9a2f',
      builtin: true,
    },
  ],
};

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

const notebooksMap = new Map<string, NotebookSummary>([
  [
    'nb_01JF0A11',
    {
      id: 'nb_01JF0A11',
      title: 'AI 架构调研',
      description: '整合高可用网关规范、成本评估 Word 与季度技术评审 PPT，沉淀低幻觉架构决策笔记',
      icon: 'book-open',
      accent_color: '#2563EB',
      tags: ['架构', '高可用', '研读'],
      pinned: true,
      archived: false,
      storage_mode: 'managed',
      root_path: 'notebooks/nb_01JF0A11',
      stats: { source_count: 4, note_count: 2, studio_count: 2 },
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
      accent_color: '#059669',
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
      accent_color: '#7C3AED',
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
          page_count: 8,
          token_count: 980,
          index_status: 'ready',
          scanned_pages: [],
          error_message: null,
          selected_in_scope: false,
          updated_at: '2026-12-06T05:35:00Z',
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
        title: '季度技术评审汇报 (8页)',
        rel_path: 'studio/decks/季度评审.deck.json',
        export_rel_path: 'studio/decks/季度评审.pptx',
        source_ids: ['doc_arch_pdf', 'doc_cost_docx'],
        status: 'ready',
        created_at: '2026-12-06T05:35:00Z',
        updated_at: '2026-12-06T05:35:00Z',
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

  async testProvider(
    providerId: string,
    payload: ProviderTestRequest
  ): Promise<ProviderTestResponse> {
    await sleep(320);
    const provider = settingsState.providers.find((p) => p.id === providerId);
    const hasKey = Boolean(payload.api_key_override?.trim()) || Boolean(provider?.has_api_key);
    if (!hasKey) {
      throw new ApiError({
        status: 400,
        code: 'PROVIDER_NOT_CONFIGURED',
        message: `尚未为 ${provider?.name || providerId} 配置 API Key`,
      });
    }
    return {
      reachable: true,
      latency_ms: 280 + Math.floor(Math.random() * 140),
      model: payload.model,
    };
  },

  async getUsageSummary(): Promise<UsageSummary> {
    return structuredClone(usageState);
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
      accent_color: payload.accent_color || '#2563EB',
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
    return {
      document_id: entry.document_id,
      name: entry.name,
      file_ext: entry.file_ext,
      raw_url,
      page_count: entry.page_count,
      scanned_pages: [...entry.scanned_pages],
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
        critic = {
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
};
