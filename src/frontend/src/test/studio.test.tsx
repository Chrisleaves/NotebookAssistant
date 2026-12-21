import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  deleteStudioArtifact,
  exportDeckPptx,
  exportReport,
  generateReportOutline,
  getStudioArtifact,
  normalizeCardItem,
  normalizeDeckSchema,
  normalizeSlide,
  parseArtifactDetailContent,
  promoteArtifactToNote,
  regenerateDeckSlide,
  saveDeck,
  streamCardsGenerate,
  streamDeckGenerate,
  streamReportGenerate,
} from '@/api/endpoints/studio';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import type {
  CardsSseEvent,
  DeckSchema,
  DeckSseEvent,
  ReportSseEvent,
} from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { ReportCanvas } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/ReportCanvas';
import {
  canFetchArtifactDetail,
  inferStudioTypeFromPath,
} from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { DeckSlideEditor } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/DeckSlideEditor';
import { CardsWall } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/CardsWall';
import { MindmapView } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/MindmapView';
import { AskTab } from '@/views/Workbench/RightAgentPane/AskTab';
import { VisionConfirmDialog } from '@/views/Workbench/LeftTreePane/VisionConfirmDialog';
import { ModelSettingsModal } from '@/components/ModelSettingsModal/ModelSettingsModal';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe('Phase 2 Studio API Contracts & Streaming', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    useWorkbenchStore.getState().resetForNotebook();
    useStudioStore.getState().resetForNotebook();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('normalizes wrapped slide/card payloads and stringified artifact JSON safely', () => {
    const slide = normalizeSlide(
      {
        slide: {
          slide_index: 2,
          layout: 'two_column',
          title: '容灾对比',
          columns: [{ heading: 'A', points: ['p1'] }],
          speaker_notes: '备注',
          citations: [],
        },
      },
      2
    );
    expect(slide.slide_index).toBe(2);
    expect(slide.layout).toBe('two_column');
    expect(slide.columns?.[0].heading).toBe('A');

    const card = normalizeCardItem({
      item: {
        id: 'c_1',
        title: '核心概念',
        question: '什么是 RPO?',
        answer: '恢复点目标',
        tags: ['HA'],
      },
    });
    expect(card.front).toBe('什么是 RPO?');
    expect(card.back).toBe('恢复点目标');

    const parsed = parseArtifactDetailContent({
      id: 'art_1',
      artifact_type: 'mindmap',
      title: '导图',
      rel_path: 'studio/cards/test.mindmap.json',
      source_ids: ['doc_1'],
      status: 'ready',
      content: JSON.stringify({
        schema_version: 1,
        mode: 'mindmap',
        title: '导图',
        source_ids: ['doc_1'],
        root: { id: 'r', label: '根节点', citations: [], children: [] },
      }),
      created_at: '2026-12-06T00:00:00Z',
      updated_at: '2026-12-06T00:00:00Z',
    });
    expect((parsed.content as { root: { label: string } }).root.label).toBe('根节点');
  });

  it('executes two-stage report outline -> streaming -> export -> promote -> delete', async () => {
    const nbId = 'nb_01JF0A11';
    const outline = await generateReportOutline(nbId, {
      title: '单测深度评估报告',
      instruction: '关注高可用与预算',
      source_ids: ['doc_arch_pdf', 'doc_cost_docx'],
    });
    expect(outline.sections.length).toBeGreaterThanOrEqual(2);

    const events: ReportSseEvent[] = [];
    await streamReportGenerate(
      nbId,
      {
        title: outline.title,
        source_ids: ['doc_arch_pdf', 'doc_cost_docx'],
        sections: outline.sections,
        strict_verify: true,
      },
      (evt) => events.push(evt)
    );

    expect(events.some((e) => e.event === 'token')).toBe(true);
    expect(events.some((e) => e.event === 'citations')).toBe(true);
    expect(events.some((e) => e.event === 'critic')).toBe(true);

    const doneEvt = events.find((e) => e.event === 'done');
    expect(doneEvt?.event).toBe('done');
    if (doneEvt?.event !== 'done') return;

    const exported = await exportReport(nbId, doneEvt.data.artifact_id, 'docx');
    expect(exported.export_rel_path.endsWith('.docx')).toBe(true);

    const promoted = await promoteArtifactToNote(nbId, doneEvt.data.artifact_id);
    expect(promoted.rel_path.startsWith('notes/')).toBe(true);

    const deleted = await deleteStudioArtifact(nbId, doneEvt.data.artifact_id);
    expect(deleted.deleted).toBe(true);
  });

  it('streams slide_ready events, saves edits, regenerates a slide, and exports .pptx', async () => {
    const nbId = 'nb_01JF0A11';
    const events: DeckSseEvent[] = [];
    await streamDeckGenerate(
      nbId,
      {
        title: '单测技术评审 PPT',
        audience: '架构委员会',
        slide_count: 5,
        theme_preset: 'modern-slate',
        source_ids: ['doc_arch_pdf', 'doc_cost_docx'],
      },
      (evt) => events.push(evt)
    );

    const readySlides = events.filter((e) => e.event === 'slide_ready');
    expect(readySlides).toHaveLength(5);

    const doneEvt = events.find((e) => e.event === 'done');
    expect(doneEvt?.event).toBe('done');
    if (doneEvt?.event !== 'done') return;

    const detail = await getStudioArtifact(nbId, doneEvt.data.artifact_id);
    const deck = detail.content as DeckSchema;
    expect(deck.theme_preset).toBe('modern-slate');

    deck.slides[0].title = '已微调的封面标题';
    const saved = await saveDeck(nbId, doneEvt.data.artifact_id, deck);
    expect(saved.slides[0].title).toBe('已微调的封面标题');

    const rewritten = await regenerateDeckSlide(nbId, doneEvt.data.artifact_id, {
      slide_index: 2,
      instruction: '突出成本节约 54.4%',
    });
    expect(rewritten.speaker_notes).toContain('突出成本节约 54.4%');

    const pptx = await exportDeckPptx(nbId, doneEvt.data.artifact_id, null);
    expect(pptx.export_rel_path.endsWith('.pptx')).toBe(true);

    await deleteStudioArtifact(nbId, doneEvt.data.artifact_id);
  });

  it('streams item_ready for cards and mindmap modes', async () => {
    const nbId = 'nb_01JF0A11';
    const cardEvents: CardsSseEvent[] = [];
    await streamCardsGenerate(
      nbId,
      {
        mode: 'flashcard',
        title: '单测闪卡集',
        count: 4,
        source_ids: ['doc_arch_pdf'],
      },
      (evt) => cardEvents.push(evt)
    );
    expect(cardEvents.filter((e) => e.event === 'item_ready')).toHaveLength(4);
    const cardsDone = cardEvents.find((e) => e.event === 'done');
    expect(cardsDone?.event).toBe('done');
    if (cardsDone?.event === 'done') {
      expect(cardsDone.data.rel_path.endsWith('.cards.json')).toBe(true);
      await deleteStudioArtifact(nbId, cardsDone.data.artifact_id);
    }

    const mmEvents: CardsSseEvent[] = [];
    await streamCardsGenerate(
      nbId,
      {
        mode: 'mindmap',
        title: '单测知识导图',
        count: 4,
        source_ids: ['doc_arch_pdf'],
      },
      (evt) => mmEvents.push(evt)
    );
    expect(mmEvents.filter((e) => e.event === 'item_ready').length).toBeGreaterThanOrEqual(3);
    const mmDone = mmEvents.find((e) => e.event === 'done');
    expect(mmDone?.event).toBe('done');
    if (mmDone?.event === 'done') {
      expect(mmDone.data.rel_path.endsWith('.mindmap.json')).toBe(true);
      await deleteStudioArtifact(nbId, mmDone.data.artifact_id);
    }
  });
});

describe('Phase 2 Studio Canvases & Enhanced Interactions UI', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    useWorkbenchStore.getState().resetForNotebook();
    useStudioStore.getState().resetForNotebook();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('renders ReportCanvas Stage 1 outline editor and Stage 2 grounded reader with citation jump', async () => {
    const qc = makeQueryClient();
    const tabId = 'draft_report_test';
    useStudioStore.getState().initReportOutline({
      tabId,
      outlineId: 'out_test',
      title: '测试报告大纲',
      instruction: '关注高可用',
      sourceIds: ['doc_arch_pdf'],
      strictVerify: true,
      sections: [
        { id: 's1', heading: '一、核心目标', brief: 'SLA 指标说明', mapped_source_ids: ['doc_arch_pdf'] },
      ],
    });

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <ReportCanvas notebookId="nb_01JF0A11" tabId={tabId} relPath="studio/reports/test.md" />
      </QueryClientProvider>
    );

    expect(screen.getByText('深度报告 · 阶段一大纲审阅')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /新增章节/ }));
    expect(useStudioStore.getState().reportDrafts[tabId].sections).toHaveLength(2);
    unmount();

    // Persisted report reader
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ReportCanvas
          notebookId="nb_01JF0A11"
          tabId="studio_report_01"
          artifactId="studio_report_01"
          relPath="studio/reports/系统架构综合评估报告.md"
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: '系统架构综合评估报告', level: 1 })
      ).toBeInTheDocument();
    });
    const citeBtn = screen.getAllByRole('button', { name: /跳转至出处/ })[0];
    fireEvent.click(citeBtn);
    expect(useWorkbenchStore.getState().targetCitation?.document_id).toBe('doc_arch_pdf');
  });

  it('renders DeckSlideEditor across 7 layouts, supports inline editing, theme switching, and citation jump', async () => {
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <DeckSlideEditor
          notebookId="nb_01JF0A11"
          tabId="studio_deck_01"
          artifactId="studio_deck_01"
          relPath="studio/decks/季度评审.deck.json"
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('deck-active-slide')).toBeInTheDocument();
    });
    expect(screen.getByTestId('deck-active-slide')).toHaveAttribute('data-layout', 'cover');

    // Navigate to KPI cards (P.3), two_column (P.4), table (P.5)
    fireEvent.click(screen.getByRole('button', { name: /P\.3/ }));
    expect(screen.getByTestId('deck-active-slide')).toHaveAttribute('data-layout', 'kpi_cards');
    expect(screen.getByText('≥ 99.95%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /P\.5/ }));
    expect(screen.getByTestId('deck-active-slide')).toHaveAttribute('data-layout', 'table');

    // Inline edit slide title marks dirty and enables save
    const titleInput = screen.getByLabelText('幻灯片标题');
    fireEvent.change(titleInput, { target: { value: '容灾方案成本测算（已修订）' } });
    expect(screen.getByText('未保存')).toBeInTheDocument();

    // Citation chip triggers jumpToCitation
    const citeBtns = screen.getAllByRole('button', { name: /跳转至出处/ });
    fireEvent.click(citeBtns[0]);
    expect(useWorkbenchStore.getState().targetCitation?.document_id).toBe('doc_cost_docx');
  });

  it('renders CardsWall with 3D flashcard flip, concept grid (without compare matrix), and citation jump', async () => {
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <CardsWall
          notebookId="nb_01JF0A11"
          tabId="studio_cards_01"
          artifactId="studio_cards_01"
          relPath="studio/cards/高可用核心概念闪卡.cards.json"
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('flashcard-card_01')).toBeInTheDocument();
    });

    const card = screen.getByTestId('flashcard-card_01');
    expect(card).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(card);
    expect(card).toHaveAttribute('aria-pressed', 'true');
    expect(card.className).toContain('is-flipped');

    // Cross-document comparison matrix tab has been removed
    expect(screen.queryByRole('tab', { name: /对比矩阵/ })).not.toBeInTheDocument();

    // Switch to concept card grid and verify citation jump
    fireEvent.click(screen.getByRole('tab', { name: /概念卡/ }));
    expect(screen.queryByTestId('flashcard-card_01')).not.toBeInTheDocument();

    const citeBtn = screen.getAllByRole('button', { name: /跳转至出处/ })[0];
    fireEvent.click(citeBtn);
    expect(useWorkbenchStore.getState().targetCitation?.document_id).toBe('doc_arch_pdf');
  });

  it('renders MindmapView with branch collapse/expand and node citation jump', async () => {
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MindmapView
          notebookId="nb_01JF0A11"
          tabId="studio_mindmap_01"
          artifactId="studio_mindmap_01"
          relPath="studio/cards/高可用架构知识图谱.mindmap.json"
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('mindmap-node-mm_ha_sla')).toBeInTheDocument();
    });

    // Collapse branch mm_ha -> hides child mm_ha_sla
    fireEvent.click(screen.getByTestId('mindmap-toggle-mm_ha'));
    expect(screen.queryByTestId('mindmap-node-mm_ha_sla')).not.toBeInTheDocument();

    // Expand again -> restores child
    fireEvent.click(screen.getByTestId('mindmap-toggle-mm_ha'));
    expect(screen.getByTestId('mindmap-node-mm_ha_sla')).toBeInTheDocument();

    // Zoom in updates percentage
    fireEvent.click(screen.getByRole('button', { name: '放大导图' }));
    expect(screen.getByText('115%')).toBeInTheDocument();
  });

  it('dedupes SSE vision_needed confirms and toggles scanned pages in VisionConfirmDialog', () => {
    const store = useWorkbenchStore.getState();
    store.openVisionConfirm({
      documentId: 'doc_scanned_pdf',
      documentName: '竞品白皮书_扫描版.pdf',
      scannedPages: [3, 4, 5],
      source: 'sse',
    });
    expect(useWorkbenchStore.getState().visionConfirmTarget?.documentId).toBe('doc_scanned_pdf');
    store.closeVisionConfirm();
    // Duplicate SSE event for same doc+pages is deduped
    store.openVisionConfirm({
      documentId: 'doc_scanned_pdf',
      documentName: '竞品白皮书_扫描版.pdf',
      scannedPages: [3, 4, 5],
      source: 'sse',
    });
    expect(useWorkbenchStore.getState().visionConfirmTarget).toBeNull();

    const onConfirm = vi.fn();
    render(
      <VisionConfirmDialog
        target={{
          documentId: 'doc_scanned_pdf',
          documentName: '竞品白皮书_扫描版.pdf',
          scannedPages: [3, 4, 5],
          source: 'sse',
        }}
        submitting={false}
        onClose={() => {}}
        onConfirm={onConfirm}
      />
    );

    // Deselect page 4 -> confirm submits [3, 5]
    fireEvent.click(screen.getByRole('button', { name: 'P.4' }));
    fireEvent.click(screen.getByRole('button', { name: /确认调用视觉识别 \(2 页\)/ }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 'doc_scanned_pdf' }),
      [3, 5]
    );
  });

  it('displays /usage/summary stats tab in ModelSettingsModal with day range switching', async () => {
    useAppStore.getState().openModelSettings('usage');
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ModelSettingsModal />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('settings-usage-panel')).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText('按模型厂商消耗分布（降序）')).toBeInTheDocument();
    });
    expect(screen.getAllByText('DeepSeek').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: '近 7 天' }));
    await waitFor(() => {
      expect(screen.getByText('预估总费用')).toBeInTheDocument();
    });
    act(() => {
      useAppStore.getState().setModelSettingsOpen(false);
    });
  });

  it('renders AskTab critic score and collapsible revision details for removed_claims', async () => {
    const chatStore = useChatStore.getState();
    chatStore.resetForNotebook();
    chatStore.beginStream(new AbortController());
    chatStore.applySseEvent({
      event: 'meta',
      data: {
        message_id: 'msg_critic_test',
        grounding_mode: 'zero_loss',
        scoped_count: 2,
        provider_id: 'deepseek',
        model: 'deepseek-reasoner',
      },
    });
    chatStore.applySseEvent({
      event: 'token',
      data: { delta: '同城双活年成本 72 万元。' },
    });
    chatStore.applySseEvent({
      event: 'critic',
      data: {
        passed: false,
        grounding_score: 0.84,
        revised: true,
        removed_claims: ['原文档未提及的硬件降价预测已剔除'],
      },
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <AskTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByTestId('critic-audit-card').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getAllByText('84%').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('原文档未提及的硬件降价预测已剔除')).toBeInTheDocument();

    // Collapse the revised critic card -> hides removed claim detail
    const toggleBtn = screen.getByRole('button', { name: /已修订 1 条无依据断言/ });
    fireEvent.click(toggleBtn);
    expect(screen.queryByText('原文档未提及的硬件降价预测已剔除')).not.toBeInTheDocument();

    act(() => {
      chatStore.resetForNotebook();
    });
  });

  it('opens a fresh Stage 1 outline draft tab even when a persisted report with the same title is open', () => {
    const wb = useWorkbenchStore.getState();
    wb.resetForNotebook();
    wb.openDocumentTab({
      documentId: 'studio_report_01',
      artifactId: 'studio_report_01',
      title: '系统架构综合评估报告.md',
      zone: 'studio',
      fileExt: '.md',
      relPath: 'studio/reports/系统架构综合评估报告.md',
      studioType: 'report',
    });
    wb.openDocumentTab({
      documentId: 'draft_report_999',
      title: '[大纲] 系统架构综合评估报告',
      zone: 'studio',
      fileExt: '.md',
      relPath: 'studio/reports/draft_report_999.draft.md',
      studioType: 'report',
    });

    const next = useWorkbenchStore.getState();
    expect(next.tabs).toHaveLength(2);
    expect(next.activeTabId).toBe('draft_report_999');
  });

  it('normalizes wrapped PUT deck responses and kpi_cards/detail aliases cleanly', () => {
    const slide = normalizeSlide({
      slide_index: 2,
      layout: 'kpi_cards',
      title: '指标卡片',
      bullets: [],
      kpi_cards: [{ label: '安全属性', value: 'CIA 三要素', detail: '机密性与完整性 [1]' }],
      speaker_notes: '',
      citations: [],
    });
    expect(slide.kpi_cards?.[0].detail).toBe('机密性与完整性 [1]');
    expect(slide.kpis?.[0].note).toBe('机密性与完整性 [1]');

    const unwrapped = normalizeDeckSchema({
      artifact_id: 'art_deck_1',
      rel_path: 'studio/decks/demo.deck.json',
      deck: {
        title: '保存后的演示文稿',
        theme_preset: 'clean-editorial',
        slides: [slide],
      },
    });
    expect(unwrapped.title).toBe('保存后的演示文稿');
    expect(unwrapped.slides).toHaveLength(1);
    expect(unwrapped.slides[0].kpi_cards?.[0].value).toBe('CIA 三要素');
  });

  it('prevents cold-cache doc_* artifact fetches and avoids misrouting exported binaries', () => {
    expect(inferStudioTypeFromPath('studio/decks/report.pptx', '.pptx')).toBeNull();
    expect(inferStudioTypeFromPath('studio/reports/report.docx', '.docx')).toBeNull();
    expect(inferStudioTypeFromPath('studio/reports/report.pdf', '.pdf')).toBeNull();
    expect(inferStudioTypeFromPath('studio/decks/demo.deck.json', '.json')).toBe('deck');
    expect(inferStudioTypeFromPath('studio/reports/demo.md', '.md')).toBe('report');

    expect(canFetchArtifactDetail('doc_123456', false)).toBe(false);
    expect(canFetchArtifactDetail('doc_123456', true)).toBe(false);
    expect(canFetchArtifactDetail('draft_report_1', true)).toBe(false);
    expect(canFetchArtifactDetail('art_123456', false)).toBe(true);
  });

  it('transitions ReportCanvas Stage 1 -> Stage 2 -> Abort Recovery -> Ready without Hooks crash and exposes .pdf export', () => {
    const qc = makeQueryClient();
    const tabId = 'draft_hooks_regression';
    useStudioStore.getState().initReportOutline({
      tabId,
      outlineId: 'out_hooks',
      title: 'Hooks 顺序回归测试报告',
      instruction: '测试流式切换',
      sourceIds: ['doc_arch_pdf'],
      strictVerify: true,
      sections: [
        { id: 's1', heading: '一、概述', brief: '要点一', mapped_source_ids: ['doc_arch_pdf'] },
      ],
    });

    render(
      <QueryClientProvider client={qc}>
        <ReportCanvas
          notebookId="nb_01JF0A11"
          tabId={tabId}
          relPath="studio/reports/hooks.draft.md"
        />
      </QueryClientProvider>
    );

    expect(screen.getByText('深度报告 · 阶段一大纲审阅')).toBeInTheDocument();

    // Live transition Stage 1 -> Stage 2 streaming on the same mounted component
    act(() => {
      useStudioStore.getState().startReportStream(tabId, new AbortController());
      useStudioStore.getState().appendReportToken(tabId, '# Hooks 顺序回归测试报告\n\n正文内容 [1]。');
    });
    expect(screen.getByText('流式撰写中')).toBeInTheDocument();

    // Abort mid-stream -> error recovery banner with 返回大纲重试
    act(() => {
      useStudioStore.getState().failReportStream(tabId, '已手动中止报告撰写');
    });
    expect(screen.getByText('已手动中止报告撰写')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '返回大纲重试' }));
    expect(screen.getByText('深度报告 · 阶段一大纲审阅')).toBeInTheDocument();

    // Resume & finish -> both .docx and .pdf export buttons present
    act(() => {
      useStudioStore.getState().startReportStream(tabId, new AbortController());
      useStudioStore.getState().appendReportToken(tabId, '# 完成稿\n\n内容 [1]。');
      useStudioStore.getState().finishReportStream(tabId, 'art_hooks_done', 'studio/reports/完成稿.md');
    });
    expect(screen.getByRole('button', { name: /导出 \.docx/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /导出 \.pdf/ })).toBeInTheDocument();
  });

  it('prevents self-nesting when appendMindmapBranch receives root id', () => {
    const store = useStudioStore.getState();
    store.startMindmapStream({
      tabId: 'mm_tab_1',
      title: '导图测试',
      sourceIds: ['doc_arch_pdf'],
      expectedCount: 3,
      controller: new AbortController(),
    });
    store.appendMindmapBranch('mm_tab_1', {
      parentId: 'mm_root',
      node: {
        id: 'mm_root',
        label: '真实根节点标题',
        citations: [],
        children: [],
      },
    });
    const root = useStudioStore.getState().mindmapStreams['mm_tab_1'].mindmap.root;
    expect(root.label).toBe('真实根节点标题');
    expect(root.children).toHaveLength(0);
  });
});
