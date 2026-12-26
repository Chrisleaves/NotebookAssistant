import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NOTEBOOK_COVERS, resolveNotebookCover } from '@/views/HomeHub/notebookIcons';
import { GroundedMarkdown } from '@/views/Workbench/RightAgentPane/GroundedMarkdown';
import { MathText } from '@/components/MathText';
import { UsageModal } from '@/components/UsageModal';
import { ModelSlotsTab } from '@/components/ModelSettingsModal/ModelSlotsTab';
import { MindmapView } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/MindmapView';
import { useAppStore } from '@/stores/useAppStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import type { MindmapSchema } from '@/api/types';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe('v1.1.0 Upgrades: Country Covers, KaTeX Math, 3 Slots, Standalone Usage & Mindmap State', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    useAppStore.setState({
      language: 'zh-CN',
      activeNotebookId: null,
      usageModalOpen: false,
    });
    useStudioStore.getState().resetForNotebook();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('provides 5 HD country scenic covers and maps legacy preset URLs seamlessly', () => {
    expect(NOTEBOOK_COVERS).toHaveLength(5);
    expect(NOTEBOOK_COVERS.map((c) => c.id)).toEqual([
      'china-guilin',
      'usa-yosemite',
      'japan-fuji',
      'switzerland-alps',
      'norway-fjord',
    ]);
    expect(resolveNotebookCover('/covers/misty-sea.jpg')).toBe('/covers/china-guilin.jpg');
    expect(resolveNotebookCover('/covers/snowy-pines.jpg')).toBe('/covers/usa-yosemite.jpg');
  });

  it('renders inline and display LaTeX math formulas via KaTeX in GroundedMarkdown and MathText', () => {
    const { container } = render(
      <>
        <GroundedMarkdown
          content={'莫尔-库仑强度理论：$\\tau_f = c + \\sigma\\tan\\varphi$，转角 \\(2\\alpha\\) [1]。'}
          citations={[
            {
              index: 1,
              anchor_code: 'S1-P6',
              unit_id: 'u_1',
              document_id: 'doc_1',
              document_name: '土力学.pdf',
              file_ext: '.pdf',
              page_no: 6,
              heading_path: '抗剪强度',
              bbox: null,
              excerpt: '莫尔-库仑公式',
            },
          ]}
        />
        <MathText text={'摩擦强度 ($\\sigma\\tan\\varphi$)'} />
      </>
    );

    const katexHtmlNodes = container.querySelectorAll('.katex-html');
    expect(katexHtmlNodes.length).toBeGreaterThanOrEqual(3);
    const renderedHtmlText = Array.from(katexHtmlNodes)
      .map((el) => el.textContent ?? '')
      .join(' ');
    expect(renderedHtmlText).toContain('tan');
    expect(renderedHtmlText).not.toContain('\\sigma');
    expect(container.innerHTML).not.toContain('$\\tau_f');
  });

  it('renders only 3 task slots (chat, reasoning, vision) with default follow-chat fallback', () => {
    render(
      <ModelSlotsTab
        configuredProviders={[
          {
            id: 'mimo',
            name: 'Xiaomi MiMo',
            protocol: 'openai_compatible',
            base_url: 'https://api.xiaomimimo.com/v1',
            models: ['mimo-v2.6-flash', 'mimo-v2.6-pro'],
            builtin: true,
            has_api_key: true,
            masked_key: 'sk-****t1j1',
          },
        ]}
        slots={{
          chat: { provider_id: 'mimo', model: 'mimo-v2.6-flash' },
          reasoning: null,
          vision: null,
          embedding: null,
        }}
        dirty={false}
        saving={false}
        onChangeSlots={vi.fn()}
        onSaveSlots={vi.fn()}
        onJumpToCreateModel={vi.fn()}
      />
    );

    expect(screen.getByTestId('slot-card-chat')).toBeInTheDocument();
    expect(screen.getByTestId('slot-card-reasoning')).toBeInTheDocument();
    expect(screen.getByTestId('slot-card-vision')).toBeInTheDocument();
    expect(screen.queryByTestId('slot-card-embedding')).not.toBeInTheDocument();
    expect(screen.getByTestId('slot-card-reasoning')).toHaveTextContent('默认跟随主对话槽位');
  });

  it('renders standalone UsageModal with daily Chat/Studio bar chart and zero USD cost text', async () => {
    useAppStore.setState({ usageModalOpen: true, activeNotebookId: null });
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <UsageModal />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('usage-daily-chart')).toBeInTheDocument();
    });
    const modal = screen.getByTestId('usage-modal');
    expect(screen.getByTestId('usage-chat-tokens')).toBeInTheDocument();
    expect(screen.getByTestId('usage-studio-tokens')).toBeInTheDocument();
    expect(modal.textContent).not.toContain('预估总费用');
    expect(modal.textContent).not.toContain('USD');
  });

  it('persists Mindmap expanded state across unmount/remount tab switches', async () => {
    const sampleMindmap: MindmapSchema = {
      schema_version: 1,
      mode: 'mindmap',
      title: '同余式核心总结',
      source_ids: ['doc_1'],
      root: {
        id: 'mm_root',
        label: '同余式知识树',
        citations: [],
        children: [
          {
            id: 'mm_1',
            label: '一次同余式求解公式',
            citations: [],
            children: [],
          },
        ],
      },
    };
    useStudioStore.setState({
      mindmapStreams: {
        art_mm_persist: {
          tabId: 'art_mm_persist',
          artifactId: 'art_mm_persist',
          status: 'ready',
          mindmap: sampleMindmap,
          expectedCount: 2,
          receivedBranches: 1,
          stageDetail: 'done',
        },
      },
    });

    const qc = makeQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MindmapView
          notebookId="nb_1"
          tabId="art_mm_persist"
          artifactId="art_mm_persist"
          relPath="studio/mm.json"
        />
      </QueryClientProvider>
    );

    // Initially collapsed: child node not rendered yet
    expect(screen.queryByTestId('mindmap-node-mm_1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mindmap-toggle-mm_root'));
    expect(await screen.findByTestId('mindmap-node-mm_1')).toBeInTheDocument();

    // Simulate switching away to PDF tab (unmount) and coming back (remount)
    unmount();

    render(
      <QueryClientProvider client={qc}>
        <MindmapView
          notebookId="nb_1"
          tabId="art_mm_persist"
          artifactId="art_mm_persist"
          relPath="studio/mm.json"
        />
      </QueryClientProvider>
    );

    // Child node stays expanded without resetting!
    expect(screen.getByTestId('mindmap-node-mm_1')).toBeInTheDocument();
  });
});
