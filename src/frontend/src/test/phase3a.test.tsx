import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mockAdapter } from '@/api/mockAdapter';
import * as tauriBridge from '@/api/tauriBridge';
import * as studioApi from '@/api/endpoints/studio';
import { useAppStore } from '@/stores/useAppStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { GraphView } from '@/views/Workbench/CenterCanvasPane/GraphView';
import { PptxTemplateSelector } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/PptxTemplateSelector';
import { ModelSettingsModal } from '@/components/ModelSettingsModal/ModelSettingsModal';
import { AskTab } from '@/views/Workbench/RightAgentPane/AskTab';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe('Phase 3A: Graph View, Custom PPTX Templates, and Embedding Slot UI', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    tauriBridge.resetBackendConfigCache();
    mockAdapter.resetSettings();
    act(() => {
      useWorkbenchStore.getState().resetForNotebook();
      useStudioStore.getState().resetForNotebook();
      useAppStore.getState().setModelSettingsOpen(false);
      useAppStore.getState().openNotebook('nb_01JF0A11');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    mockAdapter.resetSettings();
    vi.unstubAllEnvs();
    tauriBridge.resetBackendConfigCache();
  });

  it('renders GraphView with filter toggles, hover inspector, unresolved note creation, and click-to-open', async () => {
    // Seed a note with an explicit unresolved wikilink in Mock store
    const seededNote = await mockAdapter.createNote('nb_01JF0A11', {
      rel_path: 'notes/图谱联调测试.md',
      content: '# 图谱联调测试\n\n关联未建节点 [[待建架构主题]]。\n',
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <GraphView notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );

    const svg = await screen.findByTestId('graph-svg-canvas');
    expect(svg).toBeInTheDocument();

    // Unresolved node appears, uses circular SVG geometry (zero <rect> nodes), and toggling filter hides/shows it
    const unresolvedNode = await screen.findByTestId('graph-node-unresolved:待建架构主题');
    expect(unresolvedNode).toHaveAttribute('data-node-kind', 'unresolved');
    expect(svg.querySelectorAll('[data-graph-node="true"] rect')).toHaveLength(0);
    expect(svg.querySelectorAll('[data-graph-node="true"] circle').length).toBeGreaterThan(0);

    // Hovering a node highlights it without popping up the detail card (preventing drag/inspector conflict)
    fireEvent.mouseEnter(unresolvedNode);
    expect(screen.queryByTestId('graph-node-detail-card')).not.toBeInTheDocument();
    fireEvent.mouseLeave(unresolvedNode);

    const unresolvedToggle = screen.getByTestId('graph-filter-unresolved');
    fireEvent.click(unresolvedToggle);
    await waitFor(() => {
      expect(screen.queryByTestId('graph-node-unresolved:待建架构主题')).not.toBeInTheDocument();
    });
    fireEvent.click(unresolvedToggle);
    const restoredUnresolved = await screen.findByTestId('graph-node-unresolved:待建架构主题');

    // Click unresolved node -> opens detail card with one-click create button
    fireEvent.pointerDown(restoredUnresolved, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(restoredUnresolved, { button: 0, clientX: 10, clientY: 10 });

    const detailCard = await screen.findByTestId('graph-node-detail-card');
    const createBtn = within(detailCard).getByTestId('graph-create-unresolved-btn');
    fireEvent.click(createBtn);

    // After creating notes/待建架构主题.md, unresolved node disappears from graph
    await waitFor(() => {
      expect(screen.queryByTestId('graph-node-unresolved:待建架构主题')).not.toBeInTheDocument();
    });

    // Clicking an existing source/note node directly opens its Tab in useWorkbenchStore
    const existingNoteNode = await screen.findByTestId(`graph-node-${seededNote.document_id}`);
    fireEvent.pointerDown(existingNoteNode, { button: 0, clientX: 20, clientY: 20 });
    fireEvent.pointerUp(existingNoteNode, { button: 0, clientX: 20, clientY: 20 });

    expect(useWorkbenchStore.getState().activeTabId).toBe(seededNote.document_id);
  });

  it('imports, selects, exports with, and deletes custom .pptx master templates', async () => {
    const mockFile = new File([new Uint8Array([80, 75, 3, 4])], '清华大学学术母版.pptx', {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
    vi.spyOn(tauriBridge, 'pickFiles').mockResolvedValue({
      mode: 'browser',
      files: [mockFile],
    });

    const onSelect = vi.fn();
    const qc = makeQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <PptxTemplateSelector
          notebookId="nb_01JF0A11"
          selectedTemplateId={null}
          onSelectTemplateId={onSelect}
          variant="panel"
        />
      </QueryClientProvider>
    );

    const select = (await screen.findByTestId('pptx-template-select')) as HTMLSelectElement;
    await waitFor(() => {
      expect(select.options.length).toBeGreaterThanOrEqual(2);
    });

    // Click import -> uploads .pptx and auto-selects newly created template
    fireEvent.click(screen.getByTestId('import-pptx-template-btn'));
    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
    const importedId = onSelect.mock.calls[0][0] as string;
    expect(importedId).toMatch(/^tpl_/);

    // Rerender with importedId selected and verify exportDeckPptx passes template_id
    rerender(
      <QueryClientProvider client={qc}>
        <PptxTemplateSelector
          notebookId="nb_01JF0A11"
          selectedTemplateId={importedId}
          onSelectTemplateId={onSelect}
          variant="panel"
        />
      </QueryClientProvider>
    );
    const deckList = await studioApi.listStudioArtifacts('nb_01JF0A11', 'deck');
    expect(deckList.items.length).toBeGreaterThan(0);
    const deckId = deckList.items[0].id;
    const expRes = await studioApi.exportDeckPptx('nb_01JF0A11', deckId, {
      template_id: importedId,
    });
    expect(expRes.template_id).toBe(importedId);
    expect(expRes.template_name).toBe('清华大学学术母版');

    // Delete template resets selection back to null
    fireEvent.click(screen.getByRole('button', { name: /删除母版/ }));
    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith(null);
    });
  });

  it('binds optional embedding slot, syncs notebook vectors, and reflects status in AskTab', async () => {
    // First ensure OpenAI has an embedding model enabled in mock settings
    const current = await mockAdapter.getSettings();
    const updatedProviders = current.providers.map((p) =>
      p.id === 'openai'
        ? { ...p, models: [...p.models, 'text-embedding-3-large'] }
        : p
    );
    await mockAdapter.updateSettings({
      providers: updatedProviders.map(({ has_api_key: _h, masked_key: _m, ...rest }) => rest),
    });

    const qc = makeQueryClient();

    // When embedding slot is null, AskTab renders zero embedding chip clutter
    const askRender = render(
      <QueryClientProvider client={qc}>
        <AskTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );
    await waitFor(() => {
      expect(screen.queryByTestId('ask-embedding-sync-chip')).not.toBeInTheDocument();
    });
    askRender.unmount();

    // Open ModelSettingsModal -> Slots tab -> bind embedding slot to OpenAI -> auto-picks text-embedding-3-large
    act(() => {
      useAppStore.getState().openModelSettings('slots');
    });
    render(
      <QueryClientProvider client={qc}>
        <ModelSettingsModal />
        <AskTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );

    const embProviderSelect = (await screen.findByLabelText(
      '可选向量槽位 (Embedding) 厂商'
    )) as HTMLSelectElement;
    fireEvent.change(embProviderSelect, { target: { value: 'openai' } });

    const embModelSelect = screen.getByLabelText(
      '可选向量槽位 (Embedding) 模型'
    ) as HTMLSelectElement;
    expect(embModelSelect.value).toBe('text-embedding-3-large');

    // Save slots -> activates embedding sync button & AskTab chip
    fireEvent.click(screen.getByRole('button', { name: /保存槽位路由/ }));
    const syncBtn = await screen.findByTestId('slots-sync-embeddings-btn');
    fireEvent.click(syncBtn);

    await waitFor(() => {
      expect(screen.getByTestId('embedding-slot-panel').textContent).toContain('100%');
    });

    // AskTab now displays the lightweight hybrid semantic chip with 100% coverage
    const chip = await screen.findByTestId('ask-embedding-sync-chip');
    expect(chip.textContent).toContain('混合语义 100%');

    // Unbind embedding slot -> chip disappears cleanly
    fireEvent.change(embProviderSelect, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /保存槽位路由/ }));
    await waitFor(() => {
      expect(screen.queryByTestId('ask-embedding-sync-chip')).not.toBeInTheDocument();
    });
  });
});
