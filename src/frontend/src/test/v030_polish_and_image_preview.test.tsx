import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { resolveFileBadgeKind } from '@/components/FileTypeBadgeIcon';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { CenterCanvasPane } from '@/views/Workbench/CenterCanvasPane/CenterCanvasPane';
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
});
