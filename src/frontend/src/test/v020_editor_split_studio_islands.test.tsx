import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { CenterCanvasPane } from '@/views/Workbench/CenterCanvasPane/CenterCanvasPane';
import { MarkdownEditor } from '@/views/Workbench/CenterCanvasPane/MarkdownEditor';
import { ProjectTree } from '@/views/Workbench/LeftTreePane/ProjectTree';
import { StudioTab } from '@/views/Workbench/RightAgentPane/StudioTab';
import { mockAdapter } from '@/api/mockAdapter';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe('v0.2.0 Obsidian Live Preview, VSCode Split Tabs, Draggable Tabs, Study Studio & Islands', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    useWorkbenchStore.getState().resetForNotebook();
    useScopeStore.getState().reset();
    useStudioStore.getState().resetForNotebook();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('reorders tabs via drag-and-drop inside a group and splits into independent VSCode-style tab bars', () => {
    const store = useWorkbenchStore.getState();
    store.openDocumentTab({
      documentId: 'doc_a',
      title: '第1章.pptx',
      zone: 'sources',
      fileExt: '.pptx',
      relPath: 'sources/第1章.pptx',
    });
    store.openDocumentTab({
      documentId: 'doc_b',
      title: '第2章.pptx',
      zone: 'sources',
      fileExt: '.pptx',
      relPath: 'sources/第2章.pptx',
    });
    store.openDocumentTab({
      documentId: 'note_c',
      title: '对比笔记.md',
      zone: 'notes',
      fileExt: '.md',
      relPath: 'notes/对比笔记.md',
    });

    // Notes tabs strip .md extension cleanly
    expect(useWorkbenchStore.getState().editorGroups[0].tabs[2].title).toBe('对比笔记');

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <CenterCanvasPane notebookId="nb_01JF0A11" availableNotes={[]} availableSources={[]} />
      </QueryClientProvider>
    );

    // Drag tab doc_b onto note_c via Pointer Events (Tauri WebView2 compatible!)
    const tabB = screen.getByTestId('workbench-tab-doc_b');
    const tabC = screen.getByTestId('workbench-tab-note_c');
    vi.spyOn(tabB, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      right: 200,
      top: 0,
      bottom: 40,
      width: 100,
      height: 40,
      x: 100,
      y: 0,
      toJSON: () => {},
    });
    vi.spyOn(tabC, 'getBoundingClientRect').mockReturnValue({
      left: 200,
      right: 300,
      top: 0,
      bottom: 40,
      width: 100,
      height: 40,
      x: 200,
      y: 0,
      toJSON: () => {},
    });

    fireEvent.mouseDown(tabB, { button: 0, clientX: 150, clientY: 20 });
    fireEvent.mouseMove(window, { clientX: 260, clientY: 20 });
    fireEvent.mouseUp(window, { clientX: 260, clientY: 20 });

    const idsAfterReorder = useWorkbenchStore.getState().editorGroups[0].tabs.map((t) => t.id);
    expect(idsAfterReorder).toEqual(['doc_a', 'note_c', 'doc_b']);

    // Click VSCode split button -> creates independent editor groups with separate TabBars
    fireEvent.click(screen.getByTestId('toggle-split-view-btn'));
    expect(useWorkbenchStore.getState().editorGroups).toHaveLength(2);
    expect(screen.getByTestId('tabbar-group-0')).toBeInTheDocument();
    expect(screen.getByTestId('tabbar-group-1')).toBeInTheDocument();
    expect(screen.getByTestId('center-primary-pane')).toBeInTheDocument();
    expect(screen.getByTestId('center-secondary-pane')).toBeInTheDocument();
  });

  it('renders unified Obsidian Live Preview MarkdownEditor with clean title (no path/.md) and no Edit/Split/Preview mode buttons', async () => {
    const qc = makeQueryClient();
    const tree = await mockAdapter.getTree('nb_01JF0A11');
    const notes = tree.zones.notes.filter((n) => n.node_type === 'file');
    const firstNote = notes[0];
    expect(firstNote).toBeDefined();

    render(
      <QueryClientProvider client={qc}>
        <MarkdownEditor
          notebookId="nb_01JF0A11"
          documentId={firstNote.id}
          availableNotes={notes}
        />
      </QueryClientProvider>
    );

    const titleEl = await screen.findByTestId('note-editor-title');
    expect(titleEl.textContent).not.toContain('notes/');
    expect(titleEl.textContent).not.toContain('.md');
    expect(screen.getByTestId('obsidian-live-editor-surface')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '分屏' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '阅读' })).not.toBeInTheDocument();
    expect(screen.getByTestId('note-toolbar-export-pdf')).toBeInTheDocument();
  });

  it('renames ProjectTree header to 笔记目录, hides .md on notes, and cleans Create Note modal', async () => {
    const qc = makeQueryClient();
    const tree = await mockAdapter.getTree('nb_01JF0A11');

    render(
      <QueryClientProvider client={qc}>
        <ProjectTree
          notebookId="nb_01JF0A11"
          tree={tree}
          isLoading={false}
          onRefresh={() => {}}
        />
      </QueryClientProvider>
    );

    expect(screen.getByText('笔记目录')).toBeInTheDocument();
    expect(screen.queryByText('工程目录树')).not.toBeInTheDocument();

    // Notes items hide .md extension
    expect(screen.queryByText(/\.md$/)).not.toBeInTheDocument();

    // Open Create Note modal -> no "目标目录：notes/" and no "例如：" placeholder
    fireEvent.click(screen.getByRole('button', { name: '新建 Markdown 笔记' }));
    const modal = await screen.findByTestId('tree-prompt-modal');
    expect(modal).not.toHaveTextContent('目标目录');
    const input = within(modal).getByRole('textbox') as HTMLInputElement;
    expect(input.placeholder).not.toContain('例如');
  });

  it('removes Report and PPT from Studio and enforces blank count, required title (no 例如), and animated source drawer', async () => {
    const qc = makeQueryClient();
    const tree = await mockAdapter.getTree('nb_01JF0A11');
    const sourceIds = tree.zones.sources
      .filter((n) => n.node_type === 'file')
      .map((n) => n.id);
    act(() => {
      useScopeStore.getState().setScope(sourceIds, 4200, 'zero_loss');
    });

    render(
      <QueryClientProvider client={qc}>
        <StudioTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );

    // Report and PPT launchers are completely removed
    expect(screen.queryByTestId('studio-launch-report')).not.toBeInTheDocument();
    expect(screen.queryByTestId('studio-launch-deck')).not.toBeInTheDocument();
    expect(screen.getByTestId('studio-launch-concept')).toBeInTheDocument();
    expect(screen.getByTestId('studio-launch-quiz')).toBeInTheDocument();
    expect(screen.getByTestId('studio-launch-mindmap')).toBeInTheDocument();

    // Open Quiz modal -> title blank & required, count blank (NOT 6), no "例如" placeholders
    fireEvent.click(screen.getByTestId('studio-launch-quiz'));
    const modal = await screen.findByTestId('studio-direct-cards-modal');
    const titleInput = within(modal).getByLabelText(/标题/) as HTMLInputElement;
    const countInput = within(modal).getByLabelText(/题目数量/) as HTMLInputElement;
    const focusInput = within(modal).getByLabelText(/侧重内容/) as HTMLTextAreaElement;
    const submitBtn = within(modal).getByTestId('studio-modal-submit-btn');

    expect(titleInput.value).toBe('');
    expect(titleInput.placeholder).not.toContain('例如');
    expect(countInput.value).toBe('');
    expect(focusInput.placeholder).not.toContain('例如');
    // Cannot submit while title or count is empty
    expect(submitBtn).toBeDisabled();

    // Animated source picker drawer toggles cleanly via data-state
    const pickerToggle = within(modal).getByTestId('studio-source-picker-toggle');
    const drawer = within(modal).getByTestId('studio-source-picker-drawer');
    expect(drawer).toHaveAttribute('data-state', 'closed');
    fireEvent.click(pickerToggle);
    expect(drawer).toHaveAttribute('data-state', 'open');

    // Fill title + count + select sources -> submit button enables
    fireEvent.change(titleInput, { target: { value: '物联网核心测验' } });
    fireEvent.change(countInput, { target: { value: '4' } });
    fireEvent.click(await within(modal).findByTestId('studio-source-select-all-btn'));
    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });
  });
});
