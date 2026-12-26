import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  listenNativeFileDrop,
  partitionSupportedSourcePaths,
  resetBackendConfigCache,
} from '@/api/tauriBridge';
import { mockAdapter } from '@/api/mockAdapter';
import type { CitationObject, NotebookSummary, SettingsData, TreeFileNode } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import * as chatApi from '@/api/endpoints/chat';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/menu';
import { ApiKeyMissingDialog } from '@/components/ApiKeyMissingDialog';
import {
  NotebookTransitionOverlay,
  WorkbenchExitStage,
} from '@/components/NotebookTransitionOverlay';
import { NotebookCard } from '@/views/HomeHub/NotebookCard';
import { TreeNodeRow } from '@/views/Workbench/LeftTreePane/TreeNodeRow';
import { ChatComposer } from '@/views/Workbench/RightAgentPane/ChatComposer';
import { AskTab, dedupeCitationsByPage } from '@/views/Workbench/RightAgentPane/AskTab';
import { StudioTab } from '@/views/Workbench/RightAgentPane/StudioTab';
import { OfficePreviewer } from '@/views/Workbench/CenterCanvasPane/OfficePreviewer';
import { PdfCitationViewer } from '@/views/Workbench/CenterCanvasPane/PdfCitationViewer';

// Mock pdfjs-dist so we can test 50-page PDF virtualization deterministically in jsdom
const mockDestroyPdf = vi.fn().mockResolvedValue(undefined);
const mockPageCleanup = vi.fn();
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn(() => ({
    promise: Promise.resolve({
      numPages: 50,
      getPage: vi.fn(async () => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 600 * scale,
          height: 800 * scale,
        }),
        render: () => ({
          cancel: vi.fn(),
          promise: Promise.resolve(),
        }),
        cleanup: mockPageCleanup,
      })),
      destroy: mockDestroyPdf,
    }),
  })),
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function makeUnconfiguredSettings(): SettingsData {
  return {
    workspace_root: './local_workspace',
    theme: 'light',
    grounding_defaults: {
      zero_loss_token_limit: 48000,
      strict_verify_default: false,
      vision_confirm_page_threshold: 5,
      vision_render_dpi: 150,
    },
    model_slots: {
      chat: { provider_id: '', model: '' },
      reasoning: { provider_id: '', model: '' },
      vision: { provider_id: '', model: '' },
      embedding: { provider_id: '', model: '' },
    },
    providers: [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        protocol: 'openai_compatible',
        base_url: 'https://api.deepseek.com/v1',
        models: ['deepseek-chat'],
        has_api_key: false,
        masked_key: null,
        builtin: true,
      },
    ],
  };
}

describe('v0.0.6 UX Fixes, Apple × Ink Motion & Performance', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    mockAdapter.resetSettings();
    mockDestroyPdf.mockClear();
    mockPageCleanup.mockClear();
    act(() => {
      useAppStore.getState().closeApiKeyAlert();
      useAppStore.getState().goHome();
      useAppStore.getState().setModelSettingsOpen(false);
      useWorkbenchStore.getState().resetForNotebook();
      useChatStore.getState().resetForNotebook();
      useStudioStore.getState().resetForNotebook();
      useScopeStore.getState().setScope(['doc_arch_pdf'], 9600, 'zero_loss');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('partitions OS dropped file paths by supported extension and degrades listenNativeFileDrop safely in browser mode', async () => {
    const res = partitionSupportedSourcePaths([
      'C:\\docs\\Lecture1.PDF',
      'C:\\docs\\Slides.pptx',
      'C:\\docs\\Report.docx',
      'C:\\docs\\Notes.md',
      'C:\\docs\\setup.exe',
      'C:\\docs\\photo.png',
    ]);
    expect(res.supported).toEqual([
      'C:\\docs\\Lecture1.PDF',
      'C:\\docs\\Slides.pptx',
      'C:\\docs\\Report.docx',
      'C:\\docs\\Notes.md',
    ]);
    expect(res.unsupported).toEqual(['C:\\docs\\setup.exe', 'C:\\docs\\photo.png']);

    const unlisten = await listenNativeFileDrop(() => {});
    expect(typeof unlisten).toBe('function');
    unlisten();
  });

  it('blocks AskTab send with prominent ApiKeyMissingDialog when unconfigured, keeping draft and avoiding fake user bubble', async () => {
    const qc = makeQueryClient();
    qc.setQueryData(['settings'], makeUnconfiguredSettings());

    render(
      <QueryClientProvider client={qc}>
        <AskTab notebookId="nb_01JF0A11" />
        <ApiKeyMissingDialog />
      </QueryClientProvider>
    );

    const textarea = screen.getByTestId('ask-composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '请总结高可用架构 SLA' } });
    fireEvent.click(screen.getByTestId('ask-send-btn'));

    const dialog = await screen.findByTestId('api-key-missing-dialog');
    expect(within(dialog).getByText('尚未配置大模型 API Key')).toBeInTheDocument();
    // User draft must be preserved so they don't lose their typed question
    expect(textarea.value).toBe('请总结高可用架构 SLA');
    // Only the textarea holds the draft text; no fake optimistic user bubble was appended
    expect(screen.getAllByText('请总结高可用架构 SLA')).toHaveLength(1);

    // Primary CTA jumps directly to ModelSettingsModal
    fireEvent.click(within(dialog).getByTestId('api-key-missing-go-settings'));
    expect(useAppStore.getState().modelSettingsOpen).toBe(true);
    expect(useAppStore.getState().apiKeyAlert).toBeNull();
  });

  it('keeps Studio modals empty by default, supports free backspace numeric typing, and blocks unconfigured generation before opening draft tabs', async () => {
    const qc = makeQueryClient();
    qc.setQueryData(['settings'], makeUnconfiguredSettings());

    render(
      <QueryClientProvider client={qc}>
        <StudioTab notebookId="nb_01JF0A11" />
        <ApiKeyMissingDialog />
      </QueryClientProvider>
    );

    // 1. Concept Cards modal defaults empty (title & count blank) & includes 侧重内容 + 选择来源
    fireEvent.click(screen.getByTestId('studio-launch-concept'));
    const conceptTitleInput = (await screen.findByLabelText(/标题/)) as HTMLInputElement;
    const conceptFocusInput = screen.getByLabelText('侧重内容（可选）') as HTMLTextAreaElement;
    const conceptCountInput = screen.getByLabelText(/卡片数量/) as HTMLInputElement;
    expect(conceptTitleInput.value).toBe('');
    expect(conceptFocusInput.value).toBe('');
    expect(conceptCountInput.value).toBe('');
    expect(screen.getByTestId('studio-source-picker-toggle')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    // 2. Quiz modal defaults blank + free numeric backspace/typing (1-20 range validated on blur)
    fireEvent.click(screen.getByTestId('studio-launch-quiz'));
    const quizTitleInput = (await screen.findByLabelText(/标题/)) as HTMLInputElement;
    const quizFocusInput = screen.getByLabelText('侧重内容（可选）') as HTMLTextAreaElement;
    const quizCountInput = screen.getByLabelText(/题目数量/) as HTMLInputElement;
    expect(quizTitleInput.value).toBe('');
    expect(quizFocusInput.value).toBe('');
    expect(quizCountInput.value).toBe('');
    expect(screen.getByTestId('studio-source-picker-toggle')).toBeInTheDocument();

    // Free numeric typing & backspace without forced reset
    fireEvent.change(quizCountInput, { target: { value: '1' } });
    expect(quizCountInput.value).toBe('1');
    fireEvent.change(quizCountInput, { target: { value: '' } });
    expect(quizCountInput.value).toBe('');
    fireEvent.change(quizCountInput, { target: { value: '15' } });
    expect(quizCountInput.value).toBe('15');

    // Out-of-range check on blur
    fireEvent.change(quizCountInput, { target: { value: '99' } });
    fireEvent.blur(quizCountInput);
    expect(screen.getByRole('alert')).toHaveTextContent('1–20');

    // Fill valid title + count + select sources and submit -> preflight catches missing API key BEFORE starting background job or opening tabs
    fireEvent.change(quizTitleInput, { target: { value: '高可用自测' } });
    fireEvent.change(quizCountInput, { target: { value: '5' } });
    fireEvent.click(await screen.findByTestId('studio-source-select-all-btn'));
    fireEvent.click(screen.getByRole('button', { name: '开始生成问答' }));

    await screen.findByTestId('api-key-missing-dialog');
    expect(useWorkbenchStore.getState().tabs).toHaveLength(0);
  });

  it('guards Chinese IME Enter inside ChatComposer and keeps typing isolated from parent re-renders', async () => {
    const onSend = vi.fn().mockResolvedValue(true);
    render(
      <ChatComposer
        selectedCount={1}
        totalTokens={1200}
        recommendedMode="zero_loss"
        syncingEmbeddings={false}
        isStreaming={false}
        onSyncEmbeddings={() => {}}
        onSend={onSend}
        onAbort={() => {}}
      />
    );

    const textarea = screen.getByTestId('ask-composer-textarea') as HTMLTextAreaElement;
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: '物联网架构' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.compositionEnd(textarea);
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        '物联网架构',
        expect.objectContaining({ onAccepted: expect.any(Function) })
      );
    });
    expect(textarea.value).toBe('');
  });

  it('clears AskTab ChatComposer draft immediately once accepted even while streamChatMessage is still in flight', async () => {
    let releaseStream!: () => void;
    const pendingStream = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    vi.spyOn(chatApi, 'streamChatMessage').mockImplementation(
      async (_nbId, _sid, _req, onEvent) => {
        onEvent({ event: 'token', data: { delta: '正在流式输出回答...' } });
        await pendingStream;
      }
    );

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AskTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );

    const textarea = screen.getByTestId('ask-composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '请解释同城双活 RTO 目标' } });
    fireEvent.click(screen.getByTestId('ask-send-btn'));

    // Draft MUST be cleared synchronously as soon as stream begins, while stream is still pending!
    await waitFor(() => {
      expect(useChatStore.getState().isStreaming).toBe(true);
      expect(textarea.value).toBe('');
    });
    expect(screen.getByRole('button', { name: /停止生成/ })).toBeInTheDocument();

    // Finish pending stream cleanly
    await act(async () => {
      releaseStream();
      await pendingStream;
    });
    await waitFor(() => {
      expect(useChatStore.getState().isStreaming).toBe(false);
    });
  });

  it('removes scanned-page nag badges from TreeNodeRow and deduplicates page citations cleanly', () => {
    const scannedFile: TreeFileNode = {
      id: 'doc_scanned_pdf',
      name: '扫描课件.pdf',
      rel_path: 'sources/扫描课件.pdf',
      node_type: 'file',
      zone: 'sources',
      file_ext: '.pdf',
      size_bytes: 1024,
      page_count: 10,
      token_count: 500,
      index_status: 'needs_vision',
      scanned_pages: [3, 4, 5, 6, 7, 8, 9],
      error_message: null,
      selected_in_scope: true,
      updated_at: '2026-12-07T00:00:00Z',
    };

    render(
      <TreeNodeRow
        node={scannedFile}
        depth={0}
        expanded={false}
        activeDocumentId={null}
        onToggleExpand={() => {}}
        onOpenFile={() => {}}
        onToggleScope={() => {}}
        onReindex={() => {}}
        onCreateNoteInDir={() => {}}
        onCreateFolderInDir={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
      />
    );

    expect(screen.queryByText('7页')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/启用视觉识别/)).not.toBeInTheDocument();

    const rawCitations: CitationObject[] = [
      {
        index: 1,
        anchor_code: 'S1-P45',
        unit_id: 'u1',
        document_id: 'doc_1',
        document_name: '1-Introduction.pdf',
        file_ext: '.pdf',
        page_no: 45,
        heading_path: 'Ch 1',
        bbox: null,
        excerpt: 'excerpt A',
      },
      {
        index: 2,
        anchor_code: 'S1-P45-B2',
        unit_id: 'u2',
        document_id: 'doc_1',
        document_name: '1-Introduction.pdf',
        file_ext: '.pdf',
        page_no: 45,
        heading_path: 'Ch 1',
        bbox: null,
        excerpt: 'excerpt B',
      },
      {
        index: 3,
        anchor_code: 'S1-P48',
        unit_id: 'u3',
        document_id: 'doc_1',
        document_name: '1-Introduction.pdf',
        file_ext: '.pdf',
        page_no: 48,
        heading_path: 'Ch 1',
        bbox: null,
        excerpt: 'excerpt C',
      },
    ];
    const deduped = dedupeCitationsByPage(rawCitations);
    expect(deduped).toHaveLength(2);
    expect(deduped.map((c) => c.page_no)).toEqual([45, 48]);
  });

  it('virtualizes 50-page PdfCitationViewer canvases, defaults to Fit-Width, omits scanned banner, and highlights whole page without bbox', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      setTransform: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const qc = makeQueryClient();
    qc.setQueryData(['preview', 'nb_01JF0A11', 'doc_scanned_pdf'], {
      document_id: 'doc_scanned_pdf',
      name: '竞品白皮书_扫描版.pdf',
      file_ext: '.pdf',
      raw_url: 'blob:mock-50-page-pdf',
      page_count: 50,
      scanned_pages: [3, 4, 5, 6, 7, 8],
      toc_nodes: [
        { id: 't1', parent_id: null, title: '第一章 概述', level: 1, page_start: 1, page_end: 15, summary: '' },
        { id: 't2', parent_id: null, title: '第二章 架构', level: 1, page_start: 16, page_end: 50, summary: '' },
      ],
      media_images: [],
      units: [
        {
          unit_id: 'u_12',
          anchor_code: 'S1-P12',
          unit_type: 'paragraph',
          page_no: 12,
          heading_path: '第一章 概述',
          bbox: null,
          content: '测试正文内容',
        },
      ],
    });
    const { container, unmount } = render(
      <QueryClientProvider client={qc}>
        <PdfCitationViewer notebookId="nb_01JF0A11" documentId="doc_scanned_pdf" />
      </QueryClientProvider>
    );

    await screen.findByTestId('pdf-pages-list');

    // No scanned-page yellow warning banner even on doc_scanned_pdf
    expect(screen.queryByText(/扫描图像页/)).not.toBeInTheDocument();
    // Default Fit-Width is active (Free Operation Mode starts off)
    expect(screen.getByTestId('pdf-free-mode-btn')).toHaveAttribute('aria-pressed', 'false');
    // Concise outline button replaces noisy "锚点目录"
    expect(screen.getByTestId('pdf-outline-toggle')).toHaveTextContent('页码/章节目录');
    expect(screen.queryByText(/锚点目录/)).not.toBeInTheDocument();

    // Virtualization: 50 page slots mounted, but only initial window canvases (<= 6) exist!
    const allSlots = container.querySelectorAll('[data-pdf-page]');
    const activeCanvases = container.querySelectorAll('canvas');
    expect(allSlots.length).toBe(50);
    expect(activeCanvases.length).toBeLessThanOrEqual(6);
    expect(activeCanvases.length).toBeGreaterThanOrEqual(1);

    // Trigger page-level citation jump -> shows whole-page highlight badge, NO bbox overlay
    act(() => {
      useWorkbenchStore.getState().jumpToCitation({
        index: 2,
        anchor_code: 'S1-P12',
        unit_id: 'u_12',
        document_id: 'doc_scanned_pdf',
        document_name: '竞品白皮书_扫描版.pdf',
        file_ext: '.pdf',
        page_no: 12,
        heading_path: '第 12 页',
        bbox: null,
        excerpt: 'summary',
      });
    });

    const badge = await screen.findByTestId('pdf-page-highlight-badge');
    expect(badge).toHaveTextContent('引用 [2] · 第 12 页');
    expect(screen.queryByTestId('pdf-bbox-highlight')).not.toBeInTheDocument();

    unmount();
    expect(mockDestroyPdf).toHaveBeenCalled();
  });

  it('renders explicit PPTX render-failed state with retry button when rendered_pdf_url is missing', async () => {
    const qc = makeQueryClient();
    qc.setQueryData(['preview', 'nb_01JF0A11', 'doc_pptx_media'], {
      document_id: 'doc_pptx_media',
      name: '工业互联网导论.pptx',
      file_ext: '.pptx',
      raw_url: '/api/v1/notebooks/nb_01JF0A11/sources/doc_pptx_media/raw',
      rendered_pdf_url: null,
      render_engine: 'fallback',
      page_count: 2,
      scanned_pages: [],
      toc_nodes: [],
      units: [
        {
          unit_id: 'u_sl1',
          anchor_code: 'S1-SL1',
          unit_type: 'slide',
          page_no: 1,
          heading_path: 'Slide 1 · 物联网概述',
          bbox: null,
          content: '感知层、网络层与应用层三层架构。',
        },
      ],
      media_images: [],
    });

    render(
      <QueryClientProvider client={qc}>
        <OfficePreviewer notebookId="nb_01JF0A11" documentId="doc_pptx_media" fileExt=".pptx" />
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('pptx-render-failed')).toBeInTheDocument();
    expect(screen.getByText('渲染失败')).toBeInTheDocument();
    expect(screen.getByText('工业互联网导论.pptx')).toBeInTheDocument();
    expect(screen.getByTestId('pptx-retry-render-btn')).toBeInTheDocument();
  });

  it('defaults PPTX OfficePreviewer to WYSIWYG native slides view when rendered_pdf_url exists, toggles views, and shows speaker notes', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      setTransform: vi.fn(),
    } as unknown as CanvasRenderingContext2D);

    const qc = makeQueryClient();
    qc.setQueryData(['preview', 'nb_01JF0A11', 'doc_pptx_wysiwyg'], {
      document_id: 'doc_pptx_wysiwyg',
      name: '第1章_物联网概述.pptx',
      file_ext: '.pptx',
      raw_url: '/api/v1/notebooks/nb_01JF0A11/sources/doc_pptx_wysiwyg/raw',
      abs_path: 'E:/ws/sources/第1章_物联网概述.pptx',
      rendered_pdf_url: 'blob:mock-pptx-slides-pdf',
      render_engine: 'powerpoint',
      page_count: 50,
      scanned_pages: [],
      toc_nodes: [
        { id: 't1', parent_id: null, title: '物联网概述', level: 1, page_start: 1, page_end: 1, summary: '' },
      ],
      units: [
        {
          unit_id: 'u_sl1',
          anchor_code: 'S1-SL1',
          unit_type: 'slide',
          page_no: 1,
          heading_path: '物联网概述',
          bbox: null,
          content: '物联网与工业互联网核心导论。',
        },
        {
          unit_id: 'u_sl1_notes',
          anchor_code: 'S1-SL1-N',
          unit_type: 'slide_notes',
          page_no: 1,
          heading_path: '物联网概述 (演讲者备注)',
          bbox: null,
          content: '重点讲解三层体系架构。',
        },
      ],
      media_images: [],
    });

    render(
      <QueryClientProvider client={qc}>
        <OfficePreviewer notebookId="nb_01JF0A11" documentId="doc_pptx_wysiwyg" fileExt=".pptx" />
      </QueryClientProvider>
    );

    // Defaults to streamlined high-fidelity native slide view without cluttered engine/view/open-external buttons
    expect(await screen.findByTestId('pptx-native-slide-viewer')).toBeInTheDocument();
    expect(screen.queryByTestId('pptx-render-engine-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pptx-view-switcher')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pptx-open-external')).not.toBeInTheDocument();

    // Collapsible speaker notes bar expands cleanly
    fireEvent.click(screen.getByTestId('pptx-speaker-notes-toggle'));
    expect(
      within(screen.getByTestId('pptx-speaker-notes-body')).getByText('重点讲解三层体系架构。')
    ).toBeInTheDocument();

    // Citation jump highlights target slide with cinnabar badge
    act(() => {
      useWorkbenchStore.getState().jumpToCitation({
        index: 1,
        anchor_code: 'S1-SL3',
        unit_id: 'u_sl3',
        document_id: 'doc_pptx_wysiwyg',
        document_name: '第1章_物联网概述.pptx',
        file_ext: '.pptx',
        page_no: 3,
        heading_path: 'Slide 3',
        bbox: null,
        excerpt: 'summary',
      });
    });
    expect(await screen.findByTestId('pdf-page-highlight-badge')).toHaveTextContent('引用 [1] · 第 3 页');

    // Explicit render-failed state with retry button when rendered_pdf_url is null
    qc.setQueryData(['preview', 'nb_01JF0A11', 'doc_pptx_fallback'], {
      document_id: 'doc_pptx_fallback',
      name: '渲染异常课件.pptx',
      file_ext: '.pptx',
      raw_url: '/api/v1/notebooks/nb_01JF0A11/sources/doc_pptx_fallback/raw',
      rendered_pdf_url: null,
      render_engine: 'fallback',
      page_count: 1,
      scanned_pages: [],
      toc_nodes: [],
      units: [],
      media_images: [],
    });
    render(
      <QueryClientProvider client={qc}>
        <OfficePreviewer notebookId="nb_01JF0A11" documentId="doc_pptx_fallback" fileExt=".pptx" />
      </QueryClientProvider>
    );
    expect(await screen.findByTestId('pptx-render-failed')).toBeInTheDocument();
    expect(screen.getByText('渲染失败')).toBeInTheDocument();
    expect(screen.getByTestId('pptx-retry-render-btn')).toBeInTheDocument();
  });

  it('enlarges DropdownMenu/ContextMenu primitives to Songti-comfortable dimensions', () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger asChild>
          <button type="button">触发菜单</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent data-testid="enlarged-menu-content">
          <DropdownMenuItem data-testid="enlarged-menu-item">打开工作台</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive>移除笔记本...</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    const content = screen.getByTestId('enlarged-menu-content');
    const item = screen.getByTestId('enlarged-menu-item');
    expect(content.className).toContain('min-w-[216px]');
    expect(content.className).toContain('rounded-xl');
    expect(content.className).toContain('p-1.5');
    expect(content.className).toContain('shadow-modal');
    expect(content.className).toContain('bg-elevated');
    expect(content.className).not.toContain('bg-elevated/96');
    expect(item.className).toContain('min-h-[36px]');
    expect(item.className).toContain('text-[14px]');
    expect(item.className).toContain('px-3');
    expect(item.className).toContain('py-2');
  });

  it('runs strict two-stage sequential notebook transition: keeps activeNotebookId untouched during expanding, mounts behind opaque curtain, then reveals', async () => {
    const nb: NotebookSummary = {
      id: 'nb_01JF0A11',
      title: 'AI 架构调研',
      description: '宣纸素墨书案测试',
      icon: 'book-open',
      accent_color: '#285973',
      tags: ['架构'],
      pinned: true,
      archived: false,
      storage_mode: 'managed',
      root_path: 'notebooks/nb_01JF0A11',
      stats: { source_count: 2, note_count: 1, studio_count: 1 },
      created_at: '2026-12-06T00:00:00Z',
      updated_at: '2026-12-07T00:00:00Z',
    };

    const onOpen = vi.fn((id, meta) => {
      useAppStore.getState().openNotebook(id, meta);
    });

    const qc = makeQueryClient();
    const { container } = render(
      <QueryClientProvider client={qc}>
        <NotebookCard
          notebook={nb}
          onOpen={onOpen}
          onTogglePin={() => {}}
          onEdit={() => {}}
          onToggleArchive={() => {}}
          onDelete={() => {}}
        />
        <NotebookTransitionOverlay />
      </QueryClientProvider>
    );

    const card = container.querySelector('[data-testid="notebook-card-nb_01JF0A11"]')!;
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
      top: 120,
      left: 80,
      width: 320,
      height: 210,
      right: 400,
      bottom: 330,
      x: 80,
      y: 120,
      toJSON: () => ({}),
    } as DOMRect);

    fireEvent.click(card);

    // Stage 1 ('expanding'): Workbench MUST NOT mount yet (activeNotebookId stays null) & curtain is 100% opaque
    expect(useAppStore.getState().activeNotebookId).toBeNull();
    const transition = useAppStore.getState().notebookTransition;
    expect(transition).not.toBeNull();
    expect(transition?.stage).toBe('expanding');
    expect(transition?.originRect).toEqual({ top: 120, left: 80, width: 320, height: 210 });
    const overlay = screen.getByTestId('notebook-transition-overlay');
    expect(overlay).toHaveAttribute('data-stage', 'expanding');
    expect(screen.getByTestId('notebook-transition-curtain')).toHaveStyle({ opacity: '1' });

    // Stage 2 ('mounting'): After expansion completes, activeNotebookId commits behind the opaque curtain
    await waitFor(
      () => {
        expect(useAppStore.getState().activeNotebookId).toBe('nb_01JF0A11');
      },
      { timeout: 1500 }
    );

    // Stage 3 ('revealing' -> null): Overlay completes cleanly
    await waitFor(
      () => {
        expect(useAppStore.getState().notebookTransition).toBeNull();
      },
      { timeout: 2500 }
    );
    expect(useAppStore.getState().activeNotebookId).toBe('nb_01JF0A11');
  });

  it('shrinks the live Workbench directly back into its HomeHub NotebookCard with zero intermediate loading curtain', async () => {
    const nb: NotebookSummary = {
      id: 'nb_01JF0A11',
      title: 'AI 架构调研',
      description: '宣纸素墨书案测试',
      icon: 'book-open',
      accent_color: '#285973',
      tags: ['架构'],
      pinned: true,
      archived: false,
      storage_mode: 'managed',
      root_path: 'notebooks/nb_01JF0A11',
      stats: { source_count: 2, note_count: 1, studio_count: 1 },
      created_at: '2026-12-06T00:00:00Z',
      updated_at: '2026-12-07T00:00:00Z',
    };

    const onBeforeUnmountWorkbench = vi.fn();

    function ExitHarness() {
      const activeId = useAppStore((s) => s.activeNotebookId);
      const transition = useAppStore((s) => s.notebookTransition);
      const goHome = useAppStore((s) => s.goHome);
      const isExiting = Boolean(activeId && transition?.direction === 'exit');
      const showHome = !activeId || isExiting;
      return (
        <>
          {showHome && (
            <NotebookCard
              notebook={nb}
              onOpen={() => {}}
              onTogglePin={() => {}}
              onEdit={() => {}}
              onToggleArchive={() => {}}
              onDelete={() => {}}
            />
          )}
          {activeId && (
            <WorkbenchExitStage notebookId={activeId}>
              <div data-testid="mock-workbench-view">
                <button
                  type="button"
                  data-testid="trigger-return-home"
                  onClick={() =>
                    goHome({
                      notebookId: nb.id,
                      title: nb.title,
                      accentColor: nb.accent_color,
                      onBeforeUnmountWorkbench,
                    })
                  }
                >
                  返回大厅
                </button>
              </div>
            </WorkbenchExitStage>
          )}
          <NotebookTransitionOverlay />
        </>
      );
    }

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.getAttribute?.('data-testid') === 'notebook-card-nb_01JF0A11') {
        return {
          top: 140,
          left: 96,
          width: 320,
          height: 210,
          right: 416,
          bottom: 350,
          x: 96,
          y: 140,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return {
        top: 0,
        left: 0,
        width: 0,
        height: 0,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    });

    useAppStore.setState({ activeNotebookId: 'nb_01JF0A11', notebookTransition: null });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ExitHarness />
      </QueryClientProvider>
    );

    expect(screen.getByTestId('mock-workbench-view')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('trigger-return-home'));

    // ZERO intermediate loading screen curtain during exit!
    expect(screen.queryByTestId('notebook-transition-overlay')).not.toBeInTheDocument();
    // Live Workbench stays intact on top while HomeHub mounts silently behind it
    expect(useAppStore.getState().activeNotebookId).toBe('nb_01JF0A11');
    expect(onBeforeUnmountWorkbench).not.toHaveBeenCalled();
    expect(screen.getByTestId('notebook-card-nb_01JF0A11')).toBeInTheDocument();
    expect(screen.getByTestId('workbench-exit-stage')).toHaveAttribute('data-exit-phase', 'preparing');

    // Enters direct GPU shrink toward the live card rect
    await waitFor(
      () => {
        expect(screen.getByTestId('workbench-exit-stage')).toHaveAttribute('data-exit-phase', 'shrinking');
        expect(useAppStore.getState().notebookTransition?.originRect).toEqual({
          top: 140,
          left: 96,
          width: 320,
          height: 210,
        });
      },
      { timeout: 1000 }
    );

    // Finishes cleanly: resets Workbench stores, unmounts Workbench, and highlights landed card
    await waitFor(
      () => {
        expect(useAppStore.getState().activeNotebookId).toBeNull();
        expect(useAppStore.getState().notebookTransition).toBeNull();
        expect(onBeforeUnmountWorkbench).toHaveBeenCalledTimes(1);
      },
      { timeout: 1500 }
    );

    expect(useAppStore.getState().recentlyReturnedNotebookId).toBe('nb_01JF0A11');
    expect(screen.getByTestId('notebook-card-nb_01JF0A11')).toHaveAttribute(
      'data-recently-returned',
      'true'
    );

    await waitFor(
      () => {
        expect(useAppStore.getState().recentlyReturnedNotebookId).toBeNull();
      },
      { timeout: 1200 }
    );

    rectSpy.mockRestore();
  });
});
