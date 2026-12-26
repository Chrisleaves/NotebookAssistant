// ============================================================================
// 1:1 TypeScript Contract matching Design/01-API-CONTRACT.md & 02-DATA-STORAGE-SPEC.md
// ============================================================================

export interface ApiMeta {
  request_id: string;
  timestamp: string;
}

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'VALIDATION_ERROR'
  | 'PATH_TRAVERSAL_DENIED'
  | 'UNSUPPORTED_FILE_FORMAT'
  | 'NOTEBOOK_NOT_FOUND'
  | 'SOURCE_NOT_FOUND'
  | 'NOTEBOOK_ALREADY_EXISTS'
  | 'VISION_CONFIRMATION_REQUIRED'
  | 'ENCRYPTED_DOCUMENT'
  | 'FILE_PARSE_FAILED'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PROVIDER_AUTH_FAILED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_UPSTREAM_ERROR'
  | 'CONTEXT_OVERFLOW'
  | 'STUDIO_GENERATION_FAILED'
  | 'INTERNAL_ERROR';

export interface ApiErrorDetail {
  code: ApiErrorCode | string;
  message: string;
  details?: Record<string, unknown>;
  retryable: boolean;
}

export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorResponse {
  ok: false;
  error: ApiErrorDetail;
  meta: ApiMeta;
}

export type ApiEnvelope<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | string;
  readonly details?: Record<string, unknown>;
  readonly retryable: boolean;
  readonly requestId?: string;

  constructor(params: {
    status: number;
    code: ApiErrorCode | string;
    message: string;
    details?: Record<string, unknown>;
    retryable?: boolean;
    requestId?: string;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.retryable = params.retryable ?? false;
    this.requestId = params.requestId;
  }
}

// --- 3.1 Health, Settings & Usage ---

export interface HealthData {
  status: 'ok' | string;
  version: string;
  python_version: string;
  dev_mode: boolean;
  workspace_root: string;
}

export type ThemeMode = 'light' | 'dark' | 'system';
export type FontScaleMode = 'standard' | 'comfortable' | 'large';
export type FontFamilyId =
  | 'songti'
  | 'noto-sans'
  | 'noto-serif'
  | 'yahei'
  | 'heiti'
  | 'kaiti'
  | 'fangsong'
  | 'lxgw-wenkai'
  | 'inter'
  | 'roboto';
export type LanguageCode = 'zh-CN' | 'zh-TW' | 'en' | 'ja';

export interface GroundingDefaults {
  zero_loss_token_limit: number;
  strict_verify_default: boolean;
  vision_confirm_page_threshold: number;
  vision_render_dpi: number;
}

export interface ModelSlotConfig {
  provider_id: string;
  model: string;
}

export interface ModelSlots {
  chat: ModelSlotConfig | null;
  reasoning: ModelSlotConfig | null;
  vision: ModelSlotConfig | null;
  embedding: ModelSlotConfig | null;
}

export interface ProviderConfig {
  id: string;
  name: string;
  protocol: 'openai_compatible';
  base_url: string;
  models: string[];
  has_api_key: boolean;
  masked_key: string | null;
  builtin: boolean;
}

export interface SettingsData {
  workspace_root: string;
  theme: ThemeMode;
  font_scale?: FontScaleMode;
  font_family?: FontFamilyId;
  language?: LanguageCode;
  grounding_defaults: GroundingDefaults;
  model_slots: ModelSlots;
  providers: ProviderConfig[];
}

export interface SettingsUpdatePayload {
  workspace_root?: string;
  theme?: ThemeMode;
  font_scale?: FontScaleMode;
  font_family?: FontFamilyId;
  language?: LanguageCode;
  grounding_defaults?: Partial<GroundingDefaults>;
  model_slots?: Partial<ModelSlots>;
  providers?: Array<Omit<ProviderConfig, 'has_api_key' | 'masked_key'>>;
}

export interface ProviderSecretResponse {
  provider_id: string;
  has_api_key: boolean;
  masked_key?: string | null;
}

export type ProviderModelCategory = 'chat' | 'reasoning' | 'audio' | 'embedding' | 'other';

export interface FetchedProviderModel {
  id: string;
  category: ProviderModelCategory;
  owned_by: string;
}

export interface ProviderFetchModelsRequest {
  api_key_override?: string | null;
  base_url_override?: string | null;
  persist?: boolean;
}

export interface ProviderFetchModelsResponse {
  provider_id: string;
  models: FetchedProviderModel[];
  raw_count: number;
}

export interface ProviderTestRequest {
  model: string;
  api_key_override?: string | null;
  base_url_override?: string | null;
}

export interface ProviderTestResponse {
  reachable: boolean;
  latency_ms: number;
  model: string;
}

export interface UsageByProvider {
  provider_id: string;
  request_count?: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
}

export interface UsageByNotebook {
  notebook_id: string;
  notebook_title: string;
  request_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  chat_tokens: number;
  studio_tokens: number;
}

export interface DailyUsagePoint {
  date: string;
  chat_prompt_tokens: number;
  chat_completion_tokens: number;
  chat_tokens: number;
  studio_prompt_tokens: number;
  studio_completion_tokens: number;
  studio_tokens: number;
  total_tokens: number;
  request_count?: number;
  by_notebook?: Record<string, number>;
}

export interface UsageSummary {
  total_prompt_tokens: number;
  total_completion_tokens: number;
  estimated_cost_usd: number;
  request_count?: number;
  chat_prompt_tokens?: number;
  chat_completion_tokens?: number;
  chat_tokens?: number;
  studio_prompt_tokens?: number;
  studio_completion_tokens?: number;
  studio_tokens?: number;
  by_provider: UsageByProvider[];
  by_notebook?: UsageByNotebook[];
  daily?: DailyUsagePoint[];
}

// --- 3.2 Notebook Home Hub ---

export type GroundingMode = 'zero_loss' | 'tree_hybrid';

export interface NotebookStats {
  source_count: number;
  note_count: number;
  studio_count: number;
}

export interface NotebookSummary {
  id: string;
  title: string;
  description: string;
  icon: string;
  accent_color: string;
  cover_image?: string | null;
  tags: string[];
  pinned: boolean;
  archived: boolean;
  storage_mode: 'managed' | 'mounted';
  root_path: string;
  stats: NotebookStats;
  created_at: string;
  updated_at: string;
}

export interface ScopeTokenEstimate {
  total_tokens: number;
  recommended_mode: GroundingMode;
}

export interface EmbeddingStatus {
  enabled: boolean;
  provider_id: string | null;
  model_id: string | null;
  total_units: number;
  embedded_units: number;
  coverage: number;
}

export interface EmbeddingSyncRequest {
  source_ids?: string[] | null;
  force?: boolean;
}

export interface EmbeddingSyncResponse {
  notebook_id: string;
  enabled: boolean;
  provider_id: string | null;
  model_id: string | null;
  total_units: number;
  embedded_units: number;
  newly_embedded: number;
  skipped_existing: number;
  dim: number;
  prompt_tokens: number;
  estimated_cost_usd: number;
}

export interface NotebookDetail extends NotebookSummary {
  selected_source_ids: string[];
  scope_token_estimate: ScopeTokenEstimate;
  embedding_status?: EmbeddingStatus;
}

export interface CreateNotebookRequest {
  title: string;
  description?: string;
  icon?: string;
  accent_color?: string;
  cover_image?: string | null;
  tags?: string[];
  mount_path?: string | null;
}

export interface UpdateNotebookRequest {
  title?: string;
  description?: string;
  icon?: string;
  accent_color?: string;
  cover_image?: string | null;
  tags?: string[];
  pinned?: boolean;
  archived?: boolean;
}

export type TreeZone = 'sources' | 'notes' | 'studio';

export interface GlobalSearchItem {
  notebook_id: string;
  notebook_title: string;
  document_id: string;
  zone: TreeZone;
  rel_path: string;
  title: string;
  snippet: string;
  page_no?: number | null;
}

// --- 3.3 Project Tree, Sources, Scope, Preview & Notes ---

export type IndexStatus = 'pending' | 'indexing' | 'ready' | 'needs_vision' | 'failed';

export interface TreeFolderNode {
  id: string;
  name: string;
  rel_path: string;
  node_type: 'folder';
  zone?: TreeZone;
  children: TreeNode[];
}

export interface TreeFileNode {
  id: string;
  name: string;
  rel_path: string;
  node_type: 'file';
  zone: TreeZone;
  file_ext: string;
  size_bytes: number;
  page_count: number;
  token_count: number;
  index_status: IndexStatus;
  scanned_pages: number[];
  error_message: string | null;
  selected_in_scope: boolean;
  updated_at: string;
}

export type TreeNode = TreeFolderNode | TreeFileNode;

export interface ScopeSummary {
  selected_count: number;
  total_tokens: number;
  recommended_mode: GroundingMode;
}

export interface NotebookTreeResponse {
  notebook_id: string;
  zones: {
    sources: TreeNode[];
    notes: TreeNode[];
    studio: TreeNode[];
  };
  scope_summary: ScopeSummary;
  embedding_status?: EmbeddingStatus;
}

export interface ImportSourcesRequest {
  file_paths: string[];
  target_dir?: string;
  copy_into_notebook?: boolean;
}

export interface ImportedSourceItem {
  document_id: string;
  rel_path: string;
  index_status: IndexStatus;
}

export interface ImportSourcesResponse {
  job_id: string;
  imported: ImportedSourceItem[];
  skipped: Array<{
    file_path?: string;
    filename?: string;
    rel_path?: string;
    path?: string;
    name?: string;
    reason: string;
  }>;
}

export interface ReindexSourceRequest {
  enable_vision: boolean;
  vision_pages?: number[];
  skip_vision_confirm?: boolean;
}

export interface ReindexSourceResponse {
  job_id?: string;
  document_id: string;
  rel_path?: string;
  index_status: IndexStatus;
  page_count?: number;
  token_count?: number;
  scanned_pages?: number[];
  vision_processed_pages?: number[];
  vision_cache_hits?: number;
  vision_api_calls?: number;
}

export interface UpdateScopeResponse {
  selected_source_ids: string[];
  total_tokens: number;
  recommended_mode: GroundingMode;
}

export type BBox = [number, number, number, number];

export type SourceUnitType =
  | 'paragraph'
  | 'table'
  | 'slide'
  | 'slide_notes'
  | 'vision_desc'
  | 'md_section';

export interface SourceUnit {
  unit_id: string;
  anchor_code: string;
  unit_type: SourceUnitType;
  page_no: number;
  heading_path: string;
  bbox: BBox | null;
  content: string;
}

export interface SourceMediaImage {
  page_no: number;
  filename: string;
  media_url: string;
  width: number;
  height: number;
}

export interface SourceTocNode {
  id: string;
  parent_id: string | null;
  title: string;
  level: number;
  page_start: number;
  page_end: number;
  summary: string;
}

export type PptxRenderEngine = 'powerpoint' | 'wps' | 'libreoffice' | 'fallback';

export interface SourcePreviewResponse {
  document_id: string;
  name: string;
  file_ext: string;
  raw_url: string;
  abs_path?: string | null;
  rendered_pdf_url?: string | null;
  render_engine?: PptxRenderEngine | null;
  render_missing_engine?: boolean;
  page_count: number;
  scanned_pages: number[];
  units: SourceUnit[];
  toc_nodes?: SourceTocNode[];
  media_images?: SourceMediaImage[];
}

export interface NoteOutgoingLink {
  target_raw: string;
  target_doc_id: string | null;
}

export interface NoteBacklink {
  source_doc_id: string;
  source_title: string;
  snippet: string;
}

export interface NoteDetailResponse {
  document_id: string;
  rel_path: string;
  content: string;
  frontmatter: Record<string, unknown>;
  mtime_ns?: number;
  outgoing_links: NoteOutgoingLink[];
  backlinks: NoteBacklink[];
}

export interface NoteAttachmentUploadResponse {
  filename: string;
  rel_path: string;
  markdown_rel_path: string;
  is_image: boolean;
  size_bytes: number;
  asset_url: string;
}

export interface NoteExportPdfResponse {
  document_id: string;
  name: string;
  rel_path: string;
  abs_path: string;
  page_count: number;
  size_bytes: number;
}

export interface ResolveNodePathResponse {
  rel_path: string;
  abs_path: string;
  is_dir: boolean;
}

export interface CreateNoteRequest {
  rel_path: string;
  content: string;
}

export interface UpdateNoteRequest {
  content: string;
  expected_mtime_ns?: number;
}

export type GraphNodeKind = 'note' | 'source' | 'studio' | 'unresolved';
export type GraphEdgeKind = 'wikilink' | 'studio_source' | 'note_citation';

export interface GraphNode {
  id: string;
  label: string;
  title: string;
  kind: GraphNodeKind;
  zone: TreeZone;
  rel_path: string | null;
  file_ext: string;
  artifact_id?: string | null;
  artifact_type?: StudioArtifactType | null;
  degree: number;
  in_degree: number;
  out_degree: number;
  exists: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  target_raw?: string | null;
  context_snippet: string;
}

export interface GraphSummary {
  total_nodes: number;
  total_edges: number;
  note_count: number;
  source_count: number;
  studio_count: number;
  unresolved_count: number;
  wikilink_edge_count: number;
  studio_source_edge_count: number;
  note_citation_edge_count: number;
}

export interface GraphResponse {
  notebook_id: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  summary: GraphSummary;
}

// --- 3.4 Grounded Agent Chat & SSE ---

export interface ChatSession {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface CitationObject {
  index: number;
  anchor_code: string;
  unit_id: string;
  document_id: string;
  document_name: string;
  file_ext: string;
  page_no: number;
  heading_path: string;
  bbox: BBox | null;
  excerpt: string;
}

export interface CriticReport {
  passed: boolean;
  grounding_score: number;
  revised: boolean;
  removed_claims: string[];
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoning_content?: string | null;
  scoped_source_ids?: string[];
  grounding_mode?: GroundingMode | null;
  citations: CitationObject[];
  critic_report?: CriticReport | null;
  provider_id?: string | null;
  model_id?: string | null;
  prompt_tokens?: number;
  completion_tokens?: number;
  created_at: string;
}

export interface ChatStreamRequest {
  query: string;
  source_ids: string[];
  strict_verify: boolean;
  model_override?: ModelSlotConfig | null;
}

export type ChatStreamStage =
  | 'retrieving'
  | 'reading_tree'
  | 'generating'
  | 'verifying_citations'
  | 'critic_checking';

export type RetrievalStrategy = 'zero_loss' | 'tree_fts' | 'tree_fts_vector_rrf';

export type ChatSseEvent =
  | {
      event: 'meta';
      data: {
        message_id: string;
        grounding_mode: GroundingMode;
        retrieval_strategy?: RetrievalStrategy;
        scoped_count: number;
        provider_id: string;
        model: string;
      };
    }
  | {
      event: 'status';
      data: {
        stage: ChatStreamStage;
        detail: string;
      };
    }
  | {
      event: 'reasoning';
      data: { delta: string };
    }
  | {
      event: 'token';
      data: { delta: string };
    }
  | {
      event: 'citations';
      data: { items: CitationObject[] };
    }
  | {
      event: 'critic';
      data: CriticReport;
    }
  | {
      event: 'done';
      data: {
        message_id: string;
        usage: {
          prompt_tokens: number;
          completion_tokens: number;
          estimated_cost_usd: number;
        };
      };
    }
  | {
      event: 'error';
      data: {
        code: string;
        message: string;
        retryable: boolean;
      };
    };

export interface SaveMessageAsNoteRequest {
  title?: string;
  target_dir?: string;
}

export interface SaveMessageAsNoteResponse {
  document_id: string;
  rel_path: string;
}

// --- 3.5 Studio Artifacts ---

export type StudioArtifactType = 'report' | 'deck' | 'cards' | 'mindmap';

export interface StudioCitation {
  index: number;
  anchor_code: string;
  document_id: string;
  document_name: string;
  page_no: number;
  unit_id?: string;
  file_ext?: string;
  heading_path?: string;
  bbox?: BBox | null;
  excerpt?: string;
}

export interface StudioArtifactSummary {
  id: string;
  artifact_type: StudioArtifactType;
  title: string;
  rel_path: string;
  export_rel_path?: string | null;
  source_ids: string[];
  status: 'generating' | 'ready' | 'failed';
  meta?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface StudioUsageInfo {
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
}

// ① Deep Report (Two-Stage)
export interface ReportOutlineSection {
  id: string;
  heading: string;
  brief: string;
  mapped_source_ids: string[];
}

export interface ReportOutlineRequest {
  title: string;
  instruction: string;
  source_ids: string[];
}

export interface ReportOutlineResponse {
  outline_id: string;
  title: string;
  sections: ReportOutlineSection[];
}

export interface ReportGenerateRequest {
  title: string;
  source_ids: string[];
  sections: ReportOutlineSection[];
  strict_verify: boolean;
}

export interface ReportExportRequest {
  format: 'docx' | 'pdf';
}

export interface ReportExportResponse {
  export_rel_path: string;
  abs_path: string;
}

export type ReportSseEvent =
  | { event: 'status'; data: { stage: string; detail: string; progress?: number } }
  | { event: 'token'; data: { delta: string } }
  | { event: 'citations'; data: { items: CitationObject[] } }
  | { event: 'critic'; data: CriticReport }
  | {
      event: 'done';
      data: {
        artifact_id: string;
        rel_path: string;
        title?: string;
        usage?: StudioUsageInfo;
        critic_report?: CriticReport | null;
      };
    }
  | { event: 'error'; data: { code: string; message: string; retryable: boolean } };

// ② Presentation Deck (DeckSchema -> HTML Live Editor -> python-pptx)
export type DeckThemePreset = 'clean-editorial' | 'modern-slate' | 'minimal-warm';

export type DeckSlideLayout =
  | 'cover'
  | 'agenda'
  | 'bullets'
  | 'two_column'
  | 'table'
  | 'kpi_cards'
  | 'summary';

export interface DeckSlideColumn {
  heading: string;
  points: string[];
}

export interface DeckSlideTable {
  headers: string[];
  rows: string[][];
}

export interface DeckSlideKpi {
  label: string;
  value: string;
  detail?: string;
  note?: string;
  trend?: string;
}

export interface DeckSlide {
  slide_index: number;
  layout: DeckSlideLayout;
  title: string;
  subtitle?: string;
  bullets: string[];
  columns: DeckSlideColumn[] | null;
  table: DeckSlideTable | null;
  kpis?: DeckSlideKpi[] | null;
  kpi_cards?: DeckSlideKpi[] | null;
  speaker_notes: string;
  citations: StudioCitation[];
}

export interface DeckSchema {
  schema_version: number;
  title: string;
  subtitle?: string;
  theme_preset: DeckThemePreset;
  aspect_ratio: '16:9' | string;
  source_ids: string[];
  slides: DeckSlide[];
}

export interface DeckGenerateRequest {
  title: string;
  audience?: string;
  focus?: string;
  slide_count: number;
  theme_preset: DeckThemePreset;
  source_ids: string[];
}

export interface RegenerateSlideRequest {
  slide_index: number;
  instruction: string;
}

export interface PptxTemplateItem {
  id: string;
  name: string;
  filename: string;
  rel_path: string;
  size_bytes: number;
  slide_width_in: number;
  slide_height_in: number;
  aspect_ratio: string;
  is_widescreen: boolean;
  layout_count: number;
  layout_names: string[];
  created_at: string;
  updated_at: string;
}

export interface ExportPptxRequest {
  template_id?: string | null;
  template_path?: string | null;
}

export interface ExportPptxResponse {
  export_rel_path: string;
  abs_path: string;
  template_id?: string | null;
  template_name?: string | null;
}

export type DeckSseEvent =
  | { event: 'status'; data: { stage: string; detail: string; progress?: number } }
  | { event: 'slide_ready'; data: DeckSlide }
  | {
      event: 'done';
      data: {
        artifact_id: string;
        rel_path: string;
        deck?: DeckSchema;
        usage?: StudioUsageInfo;
      };
    }
  | { event: 'error'; data: { code: string; message: string; retryable: boolean } };

// ③ Knowledge Cards, Quiz & Mindmap
export type CardsMode = 'concept' | 'flashcard' | 'compare' | 'quiz' | 'mindmap';
export type QuizQuestionType = 'single_choice' | 'multiple_choice' | 'fill_blank';

export interface CardItem {
  id: string;
  title: string;
  front: string;
  back: string;
  tags: string[];
  citations: StudioCitation[];
  dimension?: string;
  values?: Record<string, string>;
  question_type?: QuizQuestionType | null;
  options?: string[];
  correct_answers?: string[];
}

export interface CardsSchema {
  schema_version: number;
  mode: 'concept' | 'flashcard' | 'compare' | 'quiz';
  title: string;
  source_ids: string[];
  items: CardItem[];
  columns?: string[];
}

export interface MindmapNode {
  id: string;
  label: string;
  citations: StudioCitation[];
  children: MindmapNode[];
}

export interface MindmapSchema {
  schema_version: number;
  mode: 'mindmap';
  title: string;
  source_ids: string[];
  root: MindmapNode;
}

export interface CardsGenerateRequest {
  mode: CardsMode;
  title: string;
  focus?: string;
  count?: number;
  question_types?: QuizQuestionType[];
  source_ids: string[];
}

export type CardsSseEvent =
  | { event: 'status'; data: { stage: string; detail: string; progress?: number } }
  | {
      event: 'item_ready';
      data:
        | { kind: 'card'; item: CardItem }
        | { kind: 'mindmap_node'; node: MindmapNode; parent_id?: string | null; root?: MindmapNode };
    }
  | {
      event: 'done';
      data: {
        artifact_id: string;
        rel_path: string;
        usage?: StudioUsageInfo;
      };
    }
  | { event: 'error'; data: { code: string; message: string; retryable: boolean } };

export interface StudioArtifactDetail extends StudioArtifactSummary {
  content: string | DeckSchema | CardsSchema | MindmapSchema | Record<string, unknown> | null;
  citations?: StudioCitation[];
  critic_report?: CriticReport | null;
}

// --- 3.6 Background Jobs & Notebook Events ---

export interface JobStatusResponse {
  job_id: string;
  job_type: string;
  status: 'running' | 'completed' | 'failed';
  progress: number;
  message: string;
  result?: unknown;
}

export type NotebookEventFrame =
  | {
      event: 'index_progress';
      data: { job_id: string; document_id: string; rel_path: string; progress: number };
    }
  | {
      event: 'index_completed';
      data: {
        document_id: string;
        rel_path: string;
        index_status: IndexStatus;
        page_count: number;
        token_count: number;
        scanned_pages: number[];
      };
    }
  | {
      event: 'index_failed';
      data: { document_id: string; rel_path: string; code?: string; error: string };
    }
  | {
      event: 'vision_needed';
      data: { document_id: string; rel_path: string; scanned_pages: number[] };
    }
  | {
      event: 'fs_external_change';
      data: { rel_paths?: string[]; paths?: string[] };
    }
  | {
      event: 'embedding_synced';
      data: EmbeddingSyncResponse;
    };

export interface BackendConnectionConfig {
  base_url: string;
  token: string;
  dev_mode: boolean;
  use_mock: boolean;
}
