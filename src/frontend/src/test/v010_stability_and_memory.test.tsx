import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorView } from '@codemirror/view';
import {
  applyFontFamilyToDom,
  getFontFamilyOption,
  preloadGoogleFontPreviews,
} from '@/lib/fonts';
import { CenterCanvasPane } from '@/views/Workbench/CenterCanvasPane/CenterCanvasPane';
import { MarkdownEditor } from '@/views/Workbench/CenterCanvasPane/MarkdownEditor';
import { CitationPopover } from '@/views/Workbench/RightAgentPane/CitationPopover';
import { NotebookCard } from '@/views/HomeHub/NotebookCard';
import { ModelConfigEditorStep } from '@/components/ModelSettingsModal/ModelConfigEditorStep';
import { ApiError, type TreeFileNode } from '@/api/types';
import * as treeApi from '@/api/endpoints/tree';
import * as settingsApi from '@/api/endpoints/settings';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useAppStore } from '@/stores/useAppStore';
import { resetBackendConfigCache } from '@/api/tauriBridge';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

const SAMPLE_NOTE_FILE: TreeFileNode = {
  id: 'note_1',
  name: '架构研读.md',
  rel_path: 'notes/架构研读.md',
  zone: 'notes',
  node_type: 'file',
  file_ext: '.md',
  index_status: 'ready',
  selected_in_scope: false,
  token_count: 120,
  page_count: 1,
  scanned_pages: [],
  size_bytes: 256,
  error_message: null,
  updated_at: '2026-12-20T00:00:00Z',
};

describe('v0.1.0 Stability, UX & Memory Regression Guards', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    act(() => {
      useWorkbenchStore.getState().resetForNotebook();
      useAppStore.getState().setLanguage('zh-CN');
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
    document.querySelectorAll('link[id^="na-gfont"]').forEach((el) => el.remove());
  });

  it('uses valid LXGW WenKai TC Google Font URL, subsets preview links, and evicts unused active fonts', () => {
    const lxgw = getFontFamilyOption('lxgw-wenkai');
    expect(lxgw.googleFontsUrl).toContain('LXGW+WenKai+TC');
    expect(lxgw.googleFontsUrl).not.toMatch(/family=LXGW\+WenKai:/);

    // Preview preloader injects subsetted &text= stylesheets (no crossOrigin) and cleans up on dispose
    const disposePreviews = preloadGoogleFontPreviews('zh-CN');
    const previewLinks = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[data-na-gfont-kind="preview"]')
    );
    expect(previewLinks.length).toBeGreaterThanOrEqual(4);
    for (const link of previewLinks) {
      expect(link.href).toContain('text=');
      expect(link.getAttribute('crossorigin')).toBeNull();
    }
    disposePreviews();
    expect(document.querySelectorAll('link[data-na-gfont-kind="preview"]')).toHaveLength(0);

    // Switching active Google Fonts removes the previous active stylesheet to avoid CJK RAM accumulation
    applyFontFamilyToDom('noto-sans', 'zh-CN');
    expect(document.getElementById('na-gfont-noto-sans')).toBeInTheDocument();
    applyFontFamilyToDom('inter', 'zh-CN');
    expect(document.getElementById('na-gfont-inter')).toBeInTheDocument();
    expect(document.getElementById('na-gfont-noto-sans')).not.toBeInTheDocument();
  });

  it('keeps primaryTab mounted with identical DOM identity when toggling split view in CenterCanvasPane', async () => {
    vi.spyOn(treeApi, 'fetchNoteDetail').mockImplementation(async (_nb, docId) => ({
      document_id: docId,
      rel_path: `notes/${docId}.md`,
      frontmatter: {},
      content: `# ${docId}\n\n初始正文`,
      mtime_ns: 1000,
      outgoing_links: [],
      backlinks: [],
    }));

    act(() => {
      const wb = useWorkbenchStore.getState();
      wb.openDocumentTab({
        documentId: 'note_primary',
        title: '主笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: 'notes/主笔记.md',
      });
      wb.openDocumentTab({
        documentId: 'note_secondary',
        title: '副笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: 'notes/副笔记.md',
      });
      wb.setActiveTab('note_primary');
    });

    const qc = makeQueryClient();
    const { container } = render(
      <QueryClientProvider client={qc}>
        <CenterCanvasPane notebookId="nb_split" availableNotes={[SAMPLE_NOTE_FILE]} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(container.querySelector('[data-testid="center-primary-pane"] .cm-editor')).not.toBeNull();
    });
    const cmBefore = container.querySelector('[data-testid="center-primary-pane"] .cm-editor');

    // Enable split view -> primary editor instance MUST remain the exact same DOM node
    act(() => {
      useWorkbenchStore.getState().toggleSplitView('note_secondary');
    });
    await waitFor(() => {
      expect(screen.getByTestId('center-secondary-pane')).toBeInTheDocument();
    });
    const cmDuringSplit = container.querySelector('[data-testid="center-primary-pane"] .cm-editor');
    expect(cmDuringSplit).toBe(cmBefore);

    // Disable split view -> primary editor instance STILL must not remount
    act(() => {
      useWorkbenchStore.getState().toggleSplitView();
    });
    expect(screen.queryByTestId('center-secondary-pane')).not.toBeInTheDocument();
    const cmAfter = container.querySelector('[data-testid="center-primary-pane"] .cm-editor');
    expect(cmAfter).toBe(cmBefore);
  });

  it('prevents duplicate Ctrl+S saves and actually reloads external content on 409 conflict in MarkdownEditor', async () => {
    // jsdom lacks Range.prototype.getClientRects used by CodeMirror 6 layout measurement
    const origGetClientRects = Range.prototype.getClientRects;
    const origGetBoundingClientRect = Range.prototype.getBoundingClientRect;
    Range.prototype.getClientRects = (() => ({
      length: 0,
      item: () => null,
      [Symbol.iterator]: function* () {},
    })) as unknown as typeof Range.prototype.getClientRects;
    Range.prototype.getBoundingClientRect = () =>
      ({ top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    try {
      const fetchSpy = vi
        .spyOn(treeApi, 'fetchNoteDetail')
        .mockResolvedValueOnce({
          document_id: 'note_1',
          rel_path: 'notes/架构研读.md',
          frontmatter: {},
          content: '# 初始内容',
          mtime_ns: 100,
          outgoing_links: [],
          backlinks: [],
        })
        .mockResolvedValueOnce({
          document_id: 'note_1',
          rel_path: 'notes/架构研读.md',
          frontmatter: {},
          content: '# 外部编辑器最新内容',
          mtime_ns: 200,
          outgoing_links: [],
          backlinks: [],
        });

      const saveSpy = vi.spyOn(treeApi, 'saveNoteContent').mockRejectedValueOnce(
        new ApiError({
          status: 409,
          code: 'CONFLICT',
          message: 'External file changed',
        })
      );

      const qc = makeQueryClient();
      const { container, unmount } = render(
        <QueryClientProvider client={qc}>
          <MarkdownEditor
            notebookId="nb_md"
            documentId="note_1"
            availableNotes={[SAMPLE_NOTE_FILE]}
          />
        </QueryClientProvider>
      );

      await waitFor(() => {
        expect(container.querySelector('.cm-editor')).not.toBeNull();
      });

      // Ctrl+S while clean MUST NOT fire PUT
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
      expect(saveSpy).not.toHaveBeenCalled();

      // Mutate CodeMirror doc via official EditorView.findFromDOM
      const cmEditorEl = container.querySelector('.cm-editor') as HTMLElement;
      const cmView = EditorView.findFromDOM(cmEditorEl);
      expect(cmView).not.toBeNull();
      act(() => {
        cmView!.dispatch({
          changes: { from: 0, to: cmView!.state.doc.length, insert: '# 本地未保存修改' },
        });
      });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled();
      });

      // Fire Ctrl+S on window twice synchronously — savingRef must collapse to 1 call
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
      await waitFor(() => {
        expect(saveSpy).toHaveBeenCalledTimes(1);
      });

      // 409 conflict banner appears -> click "加载外部最新版" -> MUST replace dirty buffer with remote content
      const reloadBtn = await screen.findByRole('button', { name: '加载外部最新版' });
      fireEvent.click(reloadBtn);

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole('button', { name: '加载外部最新版' })).not.toBeInTheDocument();
        expect(container.textContent).toContain('外部编辑器最新内容');
      });
      unmount();
    } finally {
      Range.prototype.getClientRects = origGetClientRects;
      Range.prototype.getBoundingClientRect = origGetBoundingClientRect;
    }
  });

  it('keeps CitationPopover open during 150ms hover bridge from trigger to popover content', async () => {
    vi.useFakeTimers();
    render(
      <CitationPopover
        citation={{
          index: 1,
          anchor_code: 'S1-P3',
          unit_id: 'u_1',
          document_id: 'doc_1',
          document_name: '测试讲义.pdf',
          file_ext: '.pdf',
          page_no: 3,
          heading_path: '核心原理',
          bbox: null,
          excerpt: '关键原文摘录内容',
        }}
      />
    );

    const trigger = screen.getByRole('button', { name: /引用 \[1\]/ });
    fireEvent.mouseEnter(trigger);
    expect(screen.getByText('测试讲义.pdf')).toBeInTheDocument();

    // Mouse leaves trigger to cross the 6px gap into popover
    fireEvent.mouseLeave(trigger);
    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(screen.getByText('测试讲义.pdf')).toBeInTheDocument();

    // Mouse enters popover content -> cancels scheduled close
    const content = screen.getByText('测试讲义.pdf').closest('[role="dialog"]') ?? screen.getByText('测试讲义.pdf');
    fireEvent.mouseEnter(content);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByText('测试讲义.pdf')).toBeInTheDocument();

    // Leaving popover closes after grace delay
    fireEvent.mouseLeave(content);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByText('测试讲义.pdf')).not.toBeInTheDocument();
  });

  it('differentiates Open vs Open Containing Folder in NotebookCard and allows keyless custom gateway fetch/test', async () => {
    // 1. NotebookCard context menu distinguishes "打开" vs "打开所在文件夹"
    const nb = {
      id: 'nb_card_1',
      title: '测试本',
      description: 'desc',
      icon: 'book-open',
      accent_color: '#47728A',
      tags: ['测试'],
      pinned: false,
      archived: false,
      storage_mode: 'managed' as const,
      root_path: 'notebooks/nb_card_1',
      created_at: '2026-12-20T00:00:00Z',
      updated_at: '2026-12-20T00:00:00Z',
      stats: { source_count: 1, note_count: 1, studio_count: 0 },
    };
    const { unmount } = render(
      <NotebookCard
        notebook={nb}
        onOpen={() => {}}
        onTogglePin={() => {}}
        onEdit={() => {}}
        onToggleArchive={() => {}}
        onDelete={() => {}}
      />
    );
    fireEvent.contextMenu(screen.getByTestId('notebook-card-nb_card_1'));
    expect(await screen.findByText('打开所在文件夹')).toBeInTheDocument();
    expect(screen.getAllByText('打开').length).toBe(1);
    unmount();

    // 2. ModelConfigEditorStep allows keyless vendorKey="custom" (e.g. Ollama) to fetch & test
    const fetchModelsSpy = vi.spyOn(settingsApi, 'fetchProviderModels').mockResolvedValueOnce({
      provider_id: 'custom_ollama',
      raw_count: 1,
      models: [{ id: 'qwen2.5:7b', category: 'chat', owned_by: 'ollama' }],
    });
    const testConnSpy = vi.spyOn(settingsApi, 'testProviderConnection').mockResolvedValueOnce({
      reachable: true,
      latency_ms: 42,
      model: 'qwen2.5:7b',
    });

    render(
      <ModelConfigEditorStep
        isNew
        vendorKey="custom"
        initialConfig={{
          id: 'custom_ollama',
          name: '本地 Ollama',
          protocol: 'openai_compatible',
          base_url: 'http://127.0.0.1:11434/v1',
          models: [],
          builtin: false,
          has_api_key: false,
          masked_key: null,
        }}
        suggestSetAsDefaultChat={false}
        saving={false}
        onBack={() => {}}
        onCancel={() => {}}
        onSave={async () => {}}
      />
    );

    const step = screen.getByTestId('model-config-editor-step');
    fireEvent.click(within(step).getByRole('button', { name: '拉取可用模型' }));
    await waitFor(() => {
      expect(fetchModelsSpy).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(within(step).getByRole('button', { name: '测试连通' }));
    await waitFor(() => {
      expect(testConnSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('editor-test-result')).toHaveTextContent('连通正常');
    });
  });
});
