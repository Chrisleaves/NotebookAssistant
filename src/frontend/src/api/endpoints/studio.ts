import { apiRequest } from '@/api/client';
import { streamSse } from '@/api/sse';
import { getBackendConfig } from '@/api/tauriBridge';
import { getMockAdapter } from '@/api/loadMockAdapter';
import type {
  CardItem,
  CardsGenerateRequest,
  CardsSchema,
  CardsSseEvent,
  CitationObject,
  CriticReport,
  DeckGenerateRequest,
  DeckSchema,
  DeckSlide,
  DeckSseEvent,
  ExportPptxRequest,
  ExportPptxResponse,
  MindmapNode,
  MindmapSchema,
  PptxTemplateItem,
  RegenerateSlideRequest,
  ReportExportResponse,
  ReportGenerateRequest,
  ReportOutlineRequest,
  ReportOutlineResponse,
  ReportSseEvent,
  StudioArtifactDetail,
  StudioArtifactSummary,
  StudioArtifactType,
  StudioCitation,
} from '@/api/types';

// --- Defensive Normalizers for Parallel Backend Compatibility ---

export function normalizeSlide(raw: unknown, fallbackIndex = 1): DeckSlide {
  const obj =
    raw && typeof raw === 'object' && 'slide' in (raw as Record<string, unknown>)
      ? ((raw as Record<string, unknown>).slide as Record<string, unknown>)
      : ((raw ?? {}) as Record<string, unknown>);

  const layoutRaw = String(obj.layout || 'bullets');
  const validLayouts = new Set([
    'cover',
    'agenda',
    'bullets',
    'two_column',
    'table',
    'kpi_cards',
    'summary',
  ]);
  const layout = (validLayouts.has(layoutRaw) ? layoutRaw : 'bullets') as DeckSlide['layout'];

  const rawKpis = Array.isArray(obj.kpi_cards)
    ? obj.kpi_cards
    : Array.isArray(obj.kpis)
      ? obj.kpis
      : null;
  const normalizedKpis = rawKpis
    ? rawKpis
        .filter((k): k is Record<string, unknown> => Boolean(k) && typeof k === 'object')
        .map((k) => {
          const detailStr =
            typeof k.detail === 'string'
              ? k.detail
              : typeof k.note === 'string'
                ? k.note
                : '';
          return {
            label: String(k.label ?? '核心指标'),
            value: String(k.value ?? '-'),
            detail: detailStr,
            note: typeof k.note === 'string' ? k.note : detailStr,
            trend: typeof k.trend === 'string' ? k.trend : undefined,
          };
        })
    : null;

  return {
    slide_index: Number(obj.slide_index ?? fallbackIndex),
    layout,
    title: String(obj.title ?? ''),
    subtitle: typeof obj.subtitle === 'string' ? obj.subtitle : '',
    bullets: Array.isArray(obj.bullets) ? obj.bullets.map(String) : [],
    columns: Array.isArray(obj.columns)
      ? (obj.columns as DeckSlide['columns'])
      : null,
    table:
      obj.table && typeof obj.table === 'object'
        ? (obj.table as DeckSlide['table'])
        : null,
    kpis: normalizedKpis,
    kpi_cards: normalizedKpis,
    speaker_notes: String(obj.speaker_notes ?? ''),
    citations: Array.isArray(obj.citations) ? (obj.citations as StudioCitation[]) : [],
  };
}

export function normalizeDeckSchema(raw: unknown, fallback?: Partial<DeckSchema>): DeckSchema {
  const container = (raw ?? {}) as Record<string, unknown>;
  const obj =
    container.deck && typeof container.deck === 'object'
      ? (container.deck as Record<string, unknown>)
      : container;
  const slides = Array.isArray(obj.slides)
    ? obj.slides.map((s, idx) => normalizeSlide(s, idx + 1))
    : fallback?.slides ?? [];
  return {
    schema_version: Number(obj.schema_version ?? fallback?.schema_version ?? 1),
    title: String(obj.title ?? fallback?.title ?? '演示文稿'),
    subtitle: typeof obj.subtitle === 'string' ? obj.subtitle : fallback?.subtitle ?? '',
    theme_preset:
      (obj.theme_preset as DeckSchema['theme_preset']) ||
      fallback?.theme_preset ||
      'clean-editorial',
    aspect_ratio: String(obj.aspect_ratio ?? fallback?.aspect_ratio ?? '16:9'),
    source_ids: Array.isArray(obj.source_ids)
      ? obj.source_ids.map(String)
      : fallback?.source_ids ?? [],
    slides,
  };
}

export function normalizeCardItem(raw: unknown, fallbackIdx = 1): CardItem {
  const obj =
    raw && typeof raw === 'object' && 'item' in (raw as Record<string, unknown>)
      ? ((raw as Record<string, unknown>).item as Record<string, unknown>)
      : ((raw ?? {}) as Record<string, unknown>);

  const rawQType = typeof obj.question_type === 'string' ? obj.question_type.trim().toLowerCase() : '';
  const question_type =
    rawQType === 'single_choice' || rawQType === 'multiple_choice' || rawQType === 'fill_blank'
      ? rawQType
      : undefined;
  return {
    id: String(obj.id ?? `card_${fallbackIdx}`),
    title: String(obj.title ?? ''),
    front: String(obj.front ?? obj.question ?? ''),
    back: String(obj.back ?? obj.answer ?? obj.summary ?? ''),
    tags: Array.isArray(obj.tags) ? obj.tags.map(String) : [],
    citations: Array.isArray(obj.citations) ? (obj.citations as StudioCitation[]) : [],
    dimension: typeof obj.dimension === 'string' ? obj.dimension : undefined,
    values:
      obj.values && typeof obj.values === 'object' && !Array.isArray(obj.values)
        ? (obj.values as Record<string, string>)
        : undefined,
    question_type,
    options: Array.isArray(obj.options) ? obj.options.map(String) : undefined,
    correct_answers: Array.isArray(obj.correct_answers) ? obj.correct_answers.map(String) : undefined,
  };
}

export function normalizeMindmapNode(raw: unknown, fallbackId = 'mm_node'): MindmapNode {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const childrenRaw = Array.isArray(obj.children) ? obj.children : [];
  return {
    id: String(obj.id ?? fallbackId),
    label: String(obj.label ?? obj.title ?? '未命名节点'),
    citations: Array.isArray(obj.citations) ? (obj.citations as StudioCitation[]) : [],
    children: childrenRaw.map((child, idx) => normalizeMindmapNode(child, `${fallbackId}_${idx}`)),
  };
}

export function parseArtifactDetailContent(detail: StudioArtifactDetail): StudioArtifactDetail {
  let content = detail.content;
  if (typeof content === 'string' && detail.artifact_type !== 'report') {
    try {
      content = JSON.parse(content);
    } catch {
      // keep raw string if not valid JSON
    }
  }
  const metaCitations =
    detail.meta && Array.isArray(detail.meta.citations)
      ? (detail.meta.citations as StudioCitation[])
      : undefined;
  const metaCritic =
    detail.meta && detail.meta.critic_report && typeof detail.meta.critic_report === 'object'
      ? (detail.meta.critic_report as CriticReport)
      : undefined;

  if (detail.artifact_type === 'deck' && content && typeof content === 'object') {
    const rawDeck = content as Record<string, unknown>;
    const slides = Array.isArray(rawDeck.slides)
      ? rawDeck.slides.map((s, idx) => normalizeSlide(s, idx + 1))
      : [];
    const deck: DeckSchema = {
      schema_version: Number(rawDeck.schema_version ?? 1),
      title: String(rawDeck.title ?? detail.title),
      subtitle: typeof rawDeck.subtitle === 'string' ? rawDeck.subtitle : '',
      theme_preset: (rawDeck.theme_preset as DeckSchema['theme_preset']) || 'clean-editorial',
      aspect_ratio: String(rawDeck.aspect_ratio ?? '16:9'),
      source_ids: Array.isArray(rawDeck.source_ids)
        ? rawDeck.source_ids.map(String)
        : detail.source_ids,
      slides,
    };
    return { ...detail, content: deck };
  }

  if (detail.artifact_type === 'cards' && content && typeof content === 'object') {
    const rawCards = content as Record<string, unknown>;
    const items = Array.isArray(rawCards.items)
      ? rawCards.items.map((it, idx) => normalizeCardItem(it, idx + 1))
      : [];
    const cards: CardsSchema = {
      schema_version: Number(rawCards.schema_version ?? 1),
      mode: (rawCards.mode as CardsSchema['mode']) || 'concept',
      title: String(rawCards.title ?? detail.title),
      source_ids: Array.isArray(rawCards.source_ids)
        ? rawCards.source_ids.map(String)
        : detail.source_ids,
      items,
      columns: Array.isArray(rawCards.columns) ? rawCards.columns.map(String) : undefined,
    };
    return { ...detail, content: cards };
  }

  if (detail.artifact_type === 'mindmap' && content && typeof content === 'object') {
    const rawMap = content as Record<string, unknown>;
    const mindmap: MindmapSchema = {
      schema_version: Number(rawMap.schema_version ?? 1),
      mode: 'mindmap',
      title: String(rawMap.title ?? detail.title),
      source_ids: Array.isArray(rawMap.source_ids)
        ? rawMap.source_ids.map(String)
        : detail.source_ids,
      root: normalizeMindmapNode(rawMap.root ?? rawMap, 'mm_root'),
    };
    return { ...detail, content: mindmap };
  }

  return {
    ...detail,
    content,
    citations: detail.citations ?? metaCitations ?? [],
    critic_report: detail.critic_report ?? metaCritic ?? null,
  };
}

// --- General Studio Artifacts CRUD ---

export async function listStudioArtifacts(
  notebookId: string,
  type?: StudioArtifactType
): Promise<{ items: StudioArtifactSummary[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).listStudioArtifacts(notebookId, type);
  const qs = type ? `?type=${encodeURIComponent(type)}` : '';
  return apiRequest<{ items: StudioArtifactSummary[] }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/artifacts${qs}`
  );
}

export async function getStudioArtifact(
  notebookId: string,
  artifactId: string
): Promise<StudioArtifactDetail> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    const raw = await (await getMockAdapter()).getStudioArtifact(notebookId, artifactId);
    return parseArtifactDetailContent(raw);
  }
  const raw = await apiRequest<StudioArtifactDetail>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/artifacts/${encodeURIComponent(artifactId)}`
  );
  return parseArtifactDetailContent(raw);
}

export async function deleteStudioArtifact(
  notebookId: string,
  artifactId: string
): Promise<{ deleted: boolean }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).deleteStudioArtifact(notebookId, artifactId);
  return apiRequest<{ deleted: boolean }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/artifacts/${encodeURIComponent(artifactId)}`,
    { method: 'DELETE' }
  );
}

export async function promoteArtifactToNote(
  notebookId: string,
  artifactId: string
): Promise<{ document_id: string; rel_path: string }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).promoteArtifactToNote(notebookId, artifactId);
  return apiRequest<{ document_id: string; rel_path: string }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/artifacts/${encodeURIComponent(artifactId)}/promote-to-note`,
    { method: 'POST' }
  );
}

// --- ① Deep Report (Two-Stage) ---

export async function generateReportOutline(
  notebookId: string,
  payload: ReportOutlineRequest,
  signal?: AbortSignal
): Promise<ReportOutlineResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).generateReportOutline(notebookId, payload);
  return apiRequest<ReportOutlineResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/reports/outline`,
    { method: 'POST', body: payload, signal }
  );
}

export async function streamReportGenerate(
  notebookId: string,
  payload: ReportGenerateRequest,
  onEvent: (evt: ReportSseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    return (await getMockAdapter()).streamReportGenerate(notebookId, payload, onEvent, signal);
  }
  const url = `${cfg.base_url.replace(/\/$/, '')}/api/v1/notebooks/${encodeURIComponent(
    notebookId
  )}/studio/reports/generate/stream`;
  return streamSse({
    url,
    method: 'POST',
    token: cfg.token,
    body: payload,
    signal,
    onEvent: (frame) => {
      if (frame.event === 'citations' && frame.data && typeof frame.data === 'object') {
        const items = Array.isArray((frame.data as Record<string, unknown>).items)
          ? ((frame.data as Record<string, unknown>).items as CitationObject[])
          : [];
        onEvent({ event: 'citations', data: { items } });
        return;
      }
      onEvent({
        event: frame.event,
        data: frame.data,
      } as ReportSseEvent);
    },
  });
}

export async function exportReport(
  notebookId: string,
  artifactId: string,
  format: 'docx' | 'pdf' = 'docx'
): Promise<ReportExportResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).exportReport(notebookId, artifactId, format);
  return apiRequest<ReportExportResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/reports/${encodeURIComponent(
      artifactId
    )}/export`,
    { method: 'POST', body: { format } }
  );
}

// --- ② Presentation Deck (PPT) ---

export async function streamDeckGenerate(
  notebookId: string,
  payload: DeckGenerateRequest,
  onEvent: (evt: DeckSseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    return (await getMockAdapter()).streamDeckGenerate(notebookId, payload, onEvent, signal);
  }
  const url = `${cfg.base_url.replace(/\/$/, '')}/api/v1/notebooks/${encodeURIComponent(
    notebookId
  )}/studio/decks/generate/stream`;
  let slideCounter = 0;
  return streamSse({
    url,
    method: 'POST',
    token: cfg.token,
    body: payload,
    signal,
    onEvent: (frame) => {
      if (frame.event === 'slide_ready') {
        slideCounter += 1;
        onEvent({ event: 'slide_ready', data: normalizeSlide(frame.data, slideCounter) });
        return;
      }
      onEvent({
        event: frame.event,
        data: frame.data,
      } as DeckSseEvent);
    },
  });
}

export async function saveDeck(
  notebookId: string,
  artifactId: string,
  deck: DeckSchema
): Promise<DeckSchema> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).saveDeck(notebookId, artifactId, deck);
  const payload = {
    ...deck,
    slides: deck.slides.map((s) => {
      const kpiList = s.kpi_cards ?? s.kpis ?? null;
      return {
        slide_index: s.slide_index,
        layout: s.layout,
        title: s.title,
        subtitle: s.subtitle ?? '',
        bullets: s.bullets ?? [],
        columns: s.columns ?? null,
        table: s.table ?? null,
        kpi_cards: kpiList
          ? kpiList.map((k) => ({
              label: k.label,
              value: k.value,
              detail: k.detail ?? k.note ?? '',
            }))
          : null,
        speaker_notes: s.speaker_notes ?? '',
        citations: s.citations ?? [],
      };
    }),
  };
  const raw = await apiRequest<unknown>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/decks/${encodeURIComponent(artifactId)}`,
    { method: 'PUT', body: payload }
  );
  return normalizeDeckSchema(raw, deck);
}

export async function regenerateDeckSlide(
  notebookId: string,
  artifactId: string,
  payload: RegenerateSlideRequest
): Promise<DeckSlide> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).regenerateDeckSlide(notebookId, artifactId, payload);
  const raw = await apiRequest<unknown>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/decks/${encodeURIComponent(
      artifactId
    )}/regenerate-slide`,
    { method: 'POST', body: payload }
  );
  return normalizeSlide(raw, payload.slide_index);
}

export async function exportDeckPptx(
  notebookId: string,
  artifactId: string,
  templateOption: string | null | ExportPptxRequest = null
): Promise<ExportPptxResponse> {
  const body: ExportPptxRequest =
    typeof templateOption === 'string'
      ? { template_path: templateOption, template_id: null }
      : templateOption
        ? {
            template_id: templateOption.template_id ?? null,
            template_path: templateOption.template_path ?? null,
          }
        : { template_id: null, template_path: null };
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).exportDeckPptx(notebookId, artifactId, body);
  return apiRequest<ExportPptxResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/decks/${encodeURIComponent(
      artifactId
    )}/export-pptx`,
    { method: 'POST', body }
  );
}

// --- ②-b Custom PPTX Master Templates ---

export async function listPptxTemplates(
  notebookId: string
): Promise<{ items: PptxTemplateItem[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).listPptxTemplates(notebookId);
  return apiRequest<{ items: PptxTemplateItem[] }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/templates`
  );
}

export async function uploadPptxTemplate(
  notebookId: string,
  file: File,
  name?: string
): Promise<PptxTemplateItem> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).uploadPptxTemplate(notebookId, file, name);
  const formData = new FormData();
  formData.append('file', file);
  if (name?.trim()) formData.append('name', name.trim());
  return apiRequest<PptxTemplateItem>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/templates/upload`,
    { method: 'POST', formData }
  );
}

export async function importPptxTemplate(
  notebookId: string,
  filePath: string,
  name?: string
): Promise<PptxTemplateItem> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).importPptxTemplate(notebookId, filePath, name);
  return apiRequest<PptxTemplateItem>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/templates/import`,
    {
      method: 'POST',
      body: { file_path: filePath, name: name?.trim() || null },
    }
  );
}

export async function deletePptxTemplate(
  notebookId: string,
  templateId: string,
  permanent = false
): Promise<{ id: string; deleted: boolean }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).deletePptxTemplate(notebookId, templateId);
  return apiRequest<{ id: string; deleted: boolean }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/templates/${encodeURIComponent(
      templateId
    )}?permanent=${String(permanent)}`,
    { method: 'DELETE' }
  );
}

// --- ③ Knowledge Cards & Mindmap ---

export async function streamCardsGenerate(
  notebookId: string,
  payload: CardsGenerateRequest,
  onEvent: (evt: CardsSseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    return (await getMockAdapter()).streamCardsGenerate(notebookId, payload, onEvent, signal);
  }
  const url = `${cfg.base_url.replace(/\/$/, '')}/api/v1/notebooks/${encodeURIComponent(
    notebookId
  )}/studio/cards/generate/stream`;
  let itemCounter = 0;
  return streamSse({
    url,
    method: 'POST',
    token: cfg.token,
    body: payload,
    signal,
    onEvent: (frame) => {
      if (frame.event === 'item_ready') {
        itemCounter += 1;
        const d = (frame.data ?? {}) as Record<string, unknown>;
        if (payload.mode === 'mindmap' || d.kind === 'mindmap_node' || 'label' in d || 'root' in d || 'node' in d) {
          const rootRaw = d.root ? normalizeMindmapNode(d.root, 'mm_root') : undefined;
          const nodeRaw = d.node
            ? normalizeMindmapNode(d.node, `mm_${itemCounter}`)
            : normalizeMindmapNode(d, `mm_${itemCounter}`);
          onEvent({
            event: 'item_ready',
            data: {
              kind: 'mindmap_node',
              node: nodeRaw,
              parent_id: typeof d.parent_id === 'string' ? d.parent_id : null,
              root: rootRaw,
            },
          });
        } else {
          onEvent({
            event: 'item_ready',
            data: {
              kind: 'card',
              item: normalizeCardItem(d, itemCounter),
            },
          });
        }
        return;
      }
      onEvent({
        event: frame.event,
        data: frame.data,
      } as CardsSseEvent);
    },
  });
}
