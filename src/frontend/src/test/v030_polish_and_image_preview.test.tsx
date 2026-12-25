import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { resolveFileBadgeKind } from '@/components/FileTypeBadgeIcon';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { CenterCanvasPane } from '@/views/Workbench/CenterCanvasPane/CenterCanvasPane';
import {
  createObsidianLivePreviewExtension,
  revealedImageRangeField,
} from '@/views/Workbench/CenterCanvasPane/obsidianLivePreview';
import { ProjectTree } from '@/views/Workbench/LeftTreePane/ProjectTree';
import type { NotebookTreeResponse } from '@/api/types';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import { translate } from '@/i18n';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe('v0.3.0 Image Badges, ImagePreviewer, N-Group Multi-Split, Empty State & Clean Labels', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    useWorkbenchStore.getState().resetForNotebook();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('resolves dedicated image file badge kinds (png/jpg/img) even under notes/附件/ instead of MD', () => {
    expect(resolveFileBadgeKind({ ext: '.png', name: 'paste_abc.png', zone: 'notes' })).toBe('png');
    expect(resolveFileBadgeKind({ ext: '.jpg', name: 'photo.jpg', zone: 'notes' })).toBe('jpg');
    expect(resolveFileBadgeKind({ ext: '.jpeg', name: 'shot.jpeg', zone: 'notes' })).toBe('jpg');
    expect(resolveFileBadgeKind({ ext: '.webp', name: 'pic.webp', zone: 'notes' })).toBe('img');
    expect(resolveFileBadgeKind({ ext: '.md', name: '对比笔记.md', zone: 'notes' })).toBe('md');
  });

  it('routes image tabs to ImagePreviewer instead of MarkdownEditor and shows empty prompt when last tab closes', async () => {
    useWorkbenchStore.getState().openDocumentTab({
      documentId: 'att_img_1',
      title: 'paste_123.png',
      zone: 'notes',
      fileExt: '.png',
      relPath: 'notes/附件/paste_123.png',
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <CenterCanvasPane notebookId="nb_01JF0A11" availableNotes={[]} availableSources={[]} />
      </QueryClientProvider>
    );

    const previewer = await screen.findByTestId('image-previewer');
    expect(previewer).toBeInTheDocument();
    expect(screen.getByTestId('image-previewer-title')).toHaveTextContent('paste_123.png');

    // Closing the sole remaining tab displays the clean selection prompt
    fireEvent.click(screen.getByRole('button', { name: '关闭 paste_123.png' }));
    const emptyState = await screen.findByTestId('center-empty-state');
    expect(emptyState).toHaveTextContent('请选择左侧的来源文档或双链笔记');
  });

  it('supports splitting into 3+ independent windows and closes a split only when its tabs are closed', () => {
    const store = useWorkbenchStore.getState();
    store.openDocumentTab({
      documentId: 'doc_1',
      title: 'a.pdf',
      zone: 'sources',
      fileExt: '.pdf',
      relPath: 'sources/a.pdf',
    });
    store.openDocumentTab({
      documentId: 'doc_2',
      title: 'b.pdf',
      zone: 'sources',
      fileExt: '.pdf',
      relPath: 'sources/b.pdf',
    });
    store.openDocumentTab({
      documentId: 'doc_3',
      title: 'c.pdf',
      zone: 'sources',
      fileExt: '.pdf',
      relPath: 'sources/c.pdf',
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <CenterCanvasPane notebookId="nb_01JF0A11" availableNotes={[]} availableSources={[]} />
      </QueryClientProvider>
    );

    // First split -> 2 groups (group-0 has 2 tabs, group-1 has 1 tab)
    fireEvent.click(screen.getByTestId('toggle-split-view-btn'));
    expect(useWorkbenchStore.getState().editorGroups).toHaveLength(2);
    expect(useWorkbenchStore.getState().editorGroups[0].tabs).toHaveLength(2);

    // Clicking split on group-0 again splits further into 3 independent windows (NEVER collapses!)
    fireEvent.click(screen.getByTestId('toggle-split-view-btn'));
    expect(useWorkbenchStore.getState().editorGroups).toHaveLength(3);
    expect(screen.getByTestId('center-primary-pane')).toBeInTheDocument();
    expect(screen.getByTestId('center-secondary-pane')).toBeInTheDocument();
    expect(screen.getByTestId('center-pane-2')).toBeInTheDocument();

    // Once every window has only 1 tab, no split button is shown; closing a tab removes its split window
    const middleGroup = useWorkbenchStore.getState().editorGroups[1];
    useWorkbenchStore.getState().closeTab(middleGroup.tabs[0].id, middleGroup.id);
    expect(useWorkbenchStore.getState().editorGroups).toHaveLength(2);
  });

  it('removes English suffix from HomeHub section headers across Chinese locales', () => {
    expect(translate('zh-CN', 'home.allSection')).toBe('全部笔记本');
    expect(translate('zh-CN', 'home.pinnedSection')).toBe('置顶笔记本');
    expect(translate('zh-TW', 'home.allSection')).toBe('全部筆記本');
  });

  it('toggles pure image <-> pure syntax exclusively on double-click and collapses on blank click or blur (v0.3.1)', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const mdText = '前缀文字![demo.png](data:image/png;base64,iVBORw0KGgo=)后缀文字';
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: mdText,
        extensions: [
          createObsidianLivePreviewExtension({
            notebookId: 'nb_test',
            getNoteDir: () => 'notes',
            onOpenWikilink: () => {},
            onOpenAttachment: () => {},
          }),
        ],
      }),
    });

    try {
      // Initially: pure image widget is shown, raw markdown image syntax is NOT visible
      const imgCard = host.querySelector('[data-testid="cm-live-image"]') as HTMLElement;
      expect(imgCard).not.toBeNull();
      expect(view.contentDOM.textContent).not.toContain('![demo.png]');

      // Double-click image: pure syntax ONLY (image widget disappears!)
      fireEvent.doubleClick(imgCard);
      expect(view.state.field(revealedImageRangeField)).not.toBeNull();
      expect(host.querySelector('[data-testid="cm-live-image"]')).toBeNull();
      expect(view.contentDOM.textContent).toContain('![demo.png]');

      // Clicking blank scrollDOM whitespace immediately collapses back to pure image ONLY
      fireEvent.mouseDown(view.scrollDOM, { clientX: 9999, clientY: 9999 });
      expect(view.state.field(revealedImageRangeField)).toBeNull();
      expect(host.querySelector('[data-testid="cm-live-image"]')).not.toBeNull();
      expect(view.contentDOM.textContent).not.toContain('![demo.png]');

      // Double-click again, then move cursor to text on the SAME line outside image span -> collapses back to pure image
      fireEvent.doubleClick(host.querySelector('[data-testid="cm-live-image"]') as HTMLElement);
      expect(host.querySelector('[data-testid="cm-live-image"]')).toBeNull();
      view.dispatch({ selection: { anchor: 0 } });
      expect(view.state.field(revealedImageRangeField)).toBeNull();
      expect(host.querySelector('[data-testid="cm-live-image"]')).not.toBeNull();

      // Double-click again, then blur editor -> collapses back to pure image
      fireEvent.doubleClick(host.querySelector('[data-testid="cm-live-image"]') as HTMLElement);
      expect(host.querySelector('[data-testid="cm-live-image"]')).toBeNull();
      fireEvent.blur(view.contentDOM);
      expect(view.state.field(revealedImageRangeField)).toBeNull();
      expect(host.querySelector('[data-testid="cm-live-image"]')).not.toBeNull();
    } finally {
      view.destroy();
      host.remove();
    }
  });

  it('supports batch-selecting and one-click deleting items in ProjectTree via trash toolbar button (v0.3.1)', async () => {
    const sampleTree: NotebookTreeResponse = {
      notebook_id: 'nb_01JF0A11',
      scope_summary: {
        selected_count: 1,
        total_tokens: 2000,
        recommended_mode: 'zero_loss',
      },
      zones: {
        sources: [
          {
            id: 'doc_src_1',
            name: '第1章.pptx',
            rel_path: 'sources/第1章.pptx',
            zone: 'sources',
            node_type: 'file',
            file_ext: '.pptx',
            size_bytes: 1024,
            index_status: 'ready',
            token_count: 1000,
            selected_in_scope: true,
            page_count: 10,
            scanned_pages: [],
            error_message: null,
            updated_at: '2026-12-25T10:00:00Z',
          },
          {
            id: 'doc_src_2',
            name: '第2章.pptx',
            rel_path: 'sources/第2章.pptx',
            zone: 'sources',
            node_type: 'file',
            file_ext: '.pptx',
            size_bytes: 1024,
            index_status: 'ready',
            token_count: 1000,
            selected_in_scope: false,
            page_count: 10,
            scanned_pages: [],
            error_message: null,
            updated_at: '2026-12-25T10:00:00Z',
          },
        ],
        notes: [
          {
            id: 'doc_note_1',
            name: '对比笔记.md',
            rel_path: 'notes/对比笔记.md',
            zone: 'notes',
            node_type: 'file',
            file_ext: '.md',
            size_bytes: 256,
            index_status: 'ready',
            token_count: 120,
            selected_in_scope: false,
            page_count: 1,
            scanned_pages: [],
            error_message: null,
            updated_at: '2026-12-25T10:00:00Z',
          },
        ],
        studio: [],
      },
    };

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ProjectTree
          notebookId="nb_01JF0A11"
          tree={sampleTree}
          isLoading={false}
          onRefresh={() => {}}
        />
      </QueryClientProvider>
    );

    // Enter batch delete mode via top toolbar trash button
    fireEvent.click(screen.getByTestId('tree-batch-delete-toggle'));
    expect(screen.getByTestId('tree-batch-delete-bar')).toHaveTextContent('已选 0 项');
    expect(screen.getByTestId('tree-batch-delete-submit')).toBeDisabled();

    // Check one source + one note
    fireEvent.click(screen.getByRole('checkbox', { name: '选择删除 第2章.pptx' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择删除 对比笔记' }));
    expect(screen.getByTestId('tree-batch-delete-bar')).toHaveTextContent('已选 2 项');
    expect(screen.getByTestId('tree-batch-delete-submit')).toBeEnabled();

    // Open confirm modal and execute batch delete
    fireEvent.click(screen.getByTestId('tree-batch-delete-submit'));
    const dialog = await screen.findByTestId('tree-batch-delete-dialog');
    expect(dialog).toHaveTextContent('确认将选中的 2 个项目移入系统回收站');

    fireEvent.click(screen.getByTestId('tree-batch-delete-confirm-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('tree-batch-delete-bar')).not.toBeInTheDocument();
    });
  });
});
