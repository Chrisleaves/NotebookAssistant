import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FileTypeBadgeIcon, resolveFileBadgeKind } from '@/components/FileTypeBadgeIcon';
import { AppSettingsModal } from '@/components/AppSettingsModal/AppSettingsModal';
import { OfficePreviewer } from '@/views/Workbench/CenterCanvasPane/OfficePreviewer';
import { AiThinkingStage } from '@/views/Workbench/RightAgentPane/AiThinkingStage';
import { BlueRobotMascot } from '@/views/Workbench/RightAgentPane/BlueRobotMascot';
import {
  AFTERNOON_GREETINGS,
  EVENING_GREETINGS,
  getGreetingPeriod,
  MORNING_GREETINGS,
  pickTimeGreeting,
} from '@/views/Workbench/RightAgentPane/greetings';
import { ChatComposer } from '@/views/Workbench/RightAgentPane/ChatComposer';
import { AskTab } from '@/views/Workbench/RightAgentPane/AskTab';
import { NotebookCard } from '@/views/HomeHub/NotebookCard';
import { WorkbenchTopBar } from '@/views/Workbench/WorkbenchTopBar';
import * as treeApi from '@/api/endpoints/tree';
import { mockAdapter } from '@/api/mockAdapter';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import { useAppStore } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';

vi.mock('@/views/Workbench/CenterCanvasPane/PdfCitationViewer', () => ({
  PdfCitationViewer: ({
    engineBadge,
    toolbarExtra,
  }: {
    engineBadge?: string | null;
    toolbarExtra?: React.ReactNode;
  }) => (
    <div data-testid="pptx-native-slide-viewer">
      {engineBadge ? <span data-testid="pptx-render-engine-badge">{engineBadge}</span> : null}
      {toolbarExtra}
    </div>
  ),
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe('3D Vector FileTypeBadgeIcon, 3-Tier Font Scale & Bundled Engine Badge', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    mockAdapter.resetSettings();
    window.localStorage.removeItem('na_font_scale');
    delete document.documentElement.dataset.fontScale;
    act(() => {
      useAppStore.getState().setFontScale('comfortable');
      useAppStore.getState().setAppSettingsOpen(false);
    });
  });

  afterEach(() => {
    act(() => {
      useAppStore.getState().setFontScale('comfortable');
      useAppStore.getState().setAppSettingsOpen(false);
    });
    mockAdapter.resetSettings();
    window.localStorage.removeItem('na_font_scale');
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('renders high-fidelity vector 3D file badges with unique SVG gradient IDs for all file types', () => {
    expect(resolveFileBadgeKind({ ext: '.pdf' })).toBe('pdf');
    expect(resolveFileBadgeKind({ ext: '.docx' })).toBe('docx');
    expect(resolveFileBadgeKind({ ext: '.pptx' })).toBe('pptx');
    expect(resolveFileBadgeKind({ ext: '.md' })).toBe('md');
    expect(resolveFileBadgeKind({ ext: '.xlsx' })).toBe('xlsx');
    expect(resolveFileBadgeKind({ zone: 'studio', studioType: 'deck' })).toBe('deck');

    const { container } = render(
      <div>
        <FileTypeBadgeIcon ext=".docx" />
        <FileTypeBadgeIcon ext=".pdf" />
        <FileTypeBadgeIcon ext=".pptx" />
        <FileTypeBadgeIcon ext=".md" />
        <FileTypeBadgeIcon ext=".xlsx" />
      </div>
    );

    const svgs = container.querySelectorAll('svg[data-testid^="file-badge-icon-"]');
    expect(svgs).toHaveLength(5);
    expect(Array.from(svgs).map((el) => el.getAttribute('data-testid'))).toEqual([
      'file-badge-icon-docx',
      'file-badge-icon-pdf',
      'file-badge-icon-pptx',
      'file-badge-icon-md',
      'file-badge-icon-xlsx',
    ]);

    // Verify gradient IDs are globally collision-free across sibling icons
    const gradientIds = Array.from(container.querySelectorAll('linearGradient, radialGradient')).map(
      (g) => g.getAttribute('id')
    );
    expect(gradientIds.length).toBeGreaterThanOrEqual(10);
    expect(new Set(gradientIds).size).toBe(gradientIds.length);

    expect(container.textContent).toContain('DOCX');
    expect(container.textContent).toContain('PDF');
    expect(container.textContent).toContain('PPTX');
    expect(container.textContent).toContain('MD');
    expect(container.textContent).toContain('XLSX');
  });

  it('switches 3-tier font scale live in AppSettingsModal and persists on save', async () => {
    act(() => {
      useAppStore.getState().openAppSettings('general');
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AppSettingsModal />
      </QueryClientProvider>
    );

    const modal = await screen.findByTestId('app-settings-modal');
    const group = await within(modal).findByTestId('app-font-scale-group');
    const stdBtn = within(group).getByTestId('font-scale-standard');
    const comfBtn = within(group).getByTestId('font-scale-comfortable');
    const largeBtn = within(group).getByTestId('font-scale-large');

    // Default tier is comfortable
    expect(comfBtn).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.dataset.fontScale).toBe('comfortable');

    // Switch to large -> immediately updates DOM & localStorage
    fireEvent.click(largeBtn);
    expect(largeBtn).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.dataset.fontScale).toBe('large');
    expect(window.localStorage.getItem('na_font_scale')).toBe('large');

    // Save persists to mock backend settings
    fireEvent.click(within(modal).getByRole('button', { name: '保存应用设置' }));
    await waitFor(async () => {
      const saved = await mockAdapter.getSettings();
      expect(saved.font_scale).toBe('large');
    });

    // Switch to standard
    act(() => {
      useAppStore.getState().openAppSettings('general');
    });
    fireEvent.click(stdBtn);
    expect(document.documentElement.dataset.fontScale).toBe('standard');
  });

  it('renders streamlined PPTX viewer without clutter controls and shows explicit render-failed state when unavailable', async () => {
    vi.spyOn(treeApi, 'fetchSourcePreview').mockResolvedValueOnce({
      document_id: 'doc_bundled_pptx',
      name: '第1章_物联网概述.pptx',
      file_ext: '.pptx',
      raw_url: '/api/v1/notebooks/nb_1/sources/doc_bundled_pptx/raw',
      abs_path: 'E:/local_workspace/notebooks/nb_1/sources/第1章_物联网概述.pptx',
      rendered_pdf_url: '/api/v1/notebooks/nb_1/sources/doc_bundled_pptx/rendered-pdf',
      render_engine: 'libreoffice',
      page_count: 27,
      scanned_pages: [],
      toc_nodes: [],
      units: [],
      media_images: [],
    });

    const qc = makeQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <OfficePreviewer notebookId="nb_1" documentId="doc_bundled_pptx" fileExt=".pptx" />
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('pptx-native-slide-viewer')).toBeInTheDocument();
    expect(screen.queryByTestId('pptx-render-engine-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pptx-view-switcher')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pptx-open-external')).not.toBeInTheDocument();
    unmount();

    // When PPTX cannot be rendered -> explicit 渲染失败 state with 重新渲染 button
    vi.spyOn(treeApi, 'fetchSourcePreview').mockResolvedValueOnce({
      document_id: 'doc_failed_pptx',
      name: '损坏课件.pptx',
      file_ext: '.pptx',
      raw_url: '/api/v1/notebooks/nb_1/sources/doc_failed_pptx/raw',
      rendered_pdf_url: null,
      render_engine: 'fallback',
      page_count: 3,
      scanned_pages: [],
      toc_nodes: [],
      units: [],
      media_images: [],
    });

    render(
      <QueryClientProvider client={qc}>
        <OfficePreviewer notebookId="nb_1" documentId="doc_failed_pptx" fileExt=".pptx" />
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('pptx-render-failed')).toBeInTheDocument();
    expect(screen.getByText('渲染失败')).toBeInTheDocument();
    expect(screen.getByTestId('pptx-retry-render-btn')).toBeInTheDocument();
  });

  it('replaces 测试拒答 with live model switcher in ChatComposer, renders Xiao Moling thinking carousel, and hides bottom citation wall in AskTab', async () => {
    // 1. ChatComposer: no 测试拒答, has live model switcher
    const onSelectModel = vi.fn();
    const { unmount: unmountComposer } = render(
      <ChatComposer
        selectedCount={2}
        totalTokens={12000}
        recommendedMode="zero_loss"
        syncingEmbeddings={false}
        strictVerify={false}
        isStreaming={false}
        modelGroups={[
          {
            providerId: 'deepseek',
            providerName: 'DeepSeek',
            baseUrl: 'https://api.deepseek.com/v1',
            models: ['deepseek-chat', 'deepseek-reasoner'],
          },
          {
            providerId: 'gemini',
            providerName: 'Google Gemini',
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
            models: ['gemini-2.5-pro'],
          },
        ]}
        activeModel={{ provider_id: 'deepseek', model: 'deepseek-chat' }}
        onSelectModel={onSelectModel}
        onOpenModelSettings={() => {}}
        onStrictVerifyChange={() => {}}
        onSyncEmbeddings={() => {}}
        onSend={async () => true}
        onAbort={() => {}}
      />
    );

    expect(screen.queryByText('测试拒答')).not.toBeInTheDocument();
    const switcher = screen.getByTestId('chat-model-switcher');
    expect(switcher).toHaveTextContent('deepseek-chat');
    fireEvent.click(switcher);
    const menu = screen.getByTestId('chat-model-switcher-menu');
    fireEvent.click(within(menu).getByTestId('model-option-gemini-gemini-2.5-pro'));
    expect(onSelectModel).toHaveBeenCalledWith({
      provider_id: 'gemini',
      model: 'gemini-2.5-pro',
    });
    unmountComposer();

    // 2. Greetings library has 15 time-aware warm phrases (5 morning / 5 afternoon / 5 evening)
    expect(MORNING_GREETINGS).toHaveLength(5);
    expect(AFTERNOON_GREETINGS).toHaveLength(5);
    expect(EVENING_GREETINGS).toHaveLength(5);
    expect(getGreetingPeriod(new Date(2026, 0, 1, 8, 30))).toBe('morning');
    expect(getGreetingPeriod(new Date(2026, 0, 1, 14, 30))).toBe('afternoon');
    expect(getGreetingPeriod(new Date(2026, 0, 1, 21, 30))).toBe('evening');
    expect(MORNING_GREETINGS).toContain(pickTimeGreeting(new Date(2026, 0, 1, 9, 0)));
    expect(AFTERNOON_GREETINGS).toContain(pickTimeGreeting(new Date(2026, 0, 1, 15, 0)));
    expect(EVENING_GREETINGS).toContain(pickTimeGreeting(new Date(2026, 0, 1, 22, 0)));

    // 3. BluePixelCatMascot (Claude Code 8-bit pixel style) idle (bare cat) & AiThinkingStage (puts on pixel graduation cap)
    const { unmount: unmountIdle } = render(<BlueRobotMascot mode="idle" />);
    expect(screen.getByTestId('robot-mascot-idle')).toBeInTheDocument();
    expect(screen.queryByTestId('pixel-cat-grad-cap')).not.toBeInTheDocument();
    unmountIdle();

    const { unmount: unmountThink } = render(
      <AiThinkingStage
        stageDetail="正在分析《第3章_定位系统.pptx》的章节目录树..."
        reasoningContent="先定位第 3 章定位技术定义。再提取关键测距算法。"
      />
    );
    expect(screen.getByTestId('robot-mascot-thinking')).toBeInTheDocument();
    expect(screen.getByTestId('pixel-cat-grad-cap')).toBeInTheDocument();
    expect(screen.getByTestId('robot-loading-spinner')).toBeInTheDocument();
    expect(screen.getByTestId('robot-thought-carousel')).toBeInTheDocument();
    unmountThink();

    // 4. AskTab defaults to a fresh frameless centered new chat (not old history),
    //    while preserving historical sessions in the dropdown for on-demand switching
    act(() => {
      useChatStore.getState().resetForNotebook();
      useScopeStore.getState().setScope(['src_arch_01'], 12000, 'zero_loss');
    });
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AskTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('ask-empty-welcome')).toBeInTheDocument();
    expect(screen.getByTestId('robot-mascot-idle')).toBeInTheDocument();
    expect(screen.getByTestId('ask-time-greeting').textContent?.trim().length).toBeGreaterThan(5);

    const sessionSelect = screen.getByLabelText('切换对话会话') as HTMLSelectElement;
    expect(sessionSelect.value).toBe('');
    await waitFor(() => {
      expect(sessionSelect.options.length).toBeGreaterThan(1);
    });

    // Switching to historical session loads its frameless message with prominent model name,
    // beautified ReasoningBlock ("思考过程"), and no bottom citation wall
    const historySessionId = sessionSelect.options[1].value;
    fireEvent.change(sessionSelect, { target: { value: historySessionId } });
    const modelHeading = await screen.findByTestId('assistant-model-name');
    expect(modelHeading).toBeInTheDocument();
    expect(screen.queryByTestId('citation-footer-chips')).not.toBeInTheDocument();

    const reasoningBlock = screen.queryByTestId('reasoning-block');
    if (reasoningBlock) {
      expect(reasoningBlock).toHaveTextContent('思考过程');
      const toggleBtn = within(reasoningBlock).getByRole('button');
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggleBtn);
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    }

    // Verify smart non-forcing stream scroll: wheeling upward detaches auto-scroll and shows jump-to-bottom button
    const feedEl = screen.getByTestId('ask-messages-feed');
    Object.defineProperty(feedEl, 'scrollHeight', { value: 900, configurable: true });
    Object.defineProperty(feedEl, 'clientHeight', { value: 300, configurable: true });
    feedEl.scrollTop = 120;
    fireEvent.wheel(feedEl, { deltaY: -120 });
    expect(screen.getByTestId('ask-scroll-to-bottom')).toBeInTheDocument();

    // Streaming delta while detached must NOT yank scrollTop back to scrollHeight
    act(() => {
      useChatStore.getState().beginStream(new AbortController(), {
        provider_id: 'deepseek',
        model_id: 'deepseek-chat',
      });
      useChatStore.getState().appendStreamDeltas('新增流式文字', '');
    });
    expect(feedEl.scrollTop).toBe(120);
    act(() => {
      useChatStore.getState().endStream();
    });
    fireEvent.click(screen.getByTestId('ask-scroll-to-bottom'));
    expect(screen.queryByTestId('ask-scroll-to-bottom')).not.toBeInTheDocument();

    // 5. Starting a fresh chat and sending the first message keeps the newly created session
    //    selected (no race reset back to "") and shows its auto-named title in the dropdown
    fireEvent.click(screen.getByTitle('新建对话'));
    expect(await screen.findByTestId('ask-empty-welcome')).toBeInTheDocument();
    expect(sessionSelect.value).toBe('');

    const textarea = screen.getByTestId('ask-composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '请总结核心架构指标与容灾成本对比' } });
    fireEvent.click(screen.getByTestId('ask-send-btn'));

    await waitFor(
      () => {
        expect(sessionSelect.value).not.toBe('');
        expect(sessionSelect.value).not.toBe(historySessionId);
        const selectedOption = Array.from(sessionSelect.options).find(
          (opt) => opt.value === sessionSelect.value
        );
        expect(selectedOption?.textContent).toContain('请总结核心架构指标');
      },
      { timeout: 6000 }
    );
    expect(screen.queryByTestId('ask-empty-welcome')).not.toBeInTheDocument();
  });

  it('guards WorkbenchTopBar stacking, AskTab streaming session lock, and NotebookCard keyboard & +N tag overflow', async () => {
    const sampleNotebook = {
      id: 'nb_reg_1',
      title: '回归校验笔记本',
      description: '验证 z-index 叠层、标签溢出与嵌套按钮键盘隔离',
      icon: 'book-open',
      accent_color: '#475569',
      tags: ['标签1', '标签2', '标签3', '标签4', '标签5', '标签6', '标签7', '标签8'],
      pinned: false,
      archived: false,
      storage_mode: 'managed' as const,
      root_path: 'notebooks/nb_reg_1',
      created_at: '2026-12-20T00:00:00Z',
      updated_at: '2026-12-20T00:00:00Z',
      stats: { source_count: 2, note_count: 1, studio_count: 1 },
    };

    // 1. WorkbenchTopBar header uses z-30 so inline global search dropdown paints above Workbench panes
    const qc = makeQueryClient();
    const { container: topbarContainer, unmount: unmountTopbar } = render(
      <QueryClientProvider client={qc}>
        <WorkbenchTopBar notebook={sampleNotebook} allNotebooks={[sampleNotebook]} />
      </QueryClientProvider>
    );
    const header = topbarContainer.querySelector('header');
    expect(header?.className).toContain('z-30');
    unmountTopbar();

    // 2. NotebookCard renders +2 overflow pill for >6 tags & ignores Enter pressed on nested More button
    const onOpen = vi.fn();
    const { unmount: unmountCard } = render(
      <NotebookCard
        notebook={sampleNotebook}
        onOpen={onOpen}
        onTogglePin={() => {}}
        onEdit={() => {}}
        onToggleArchive={() => {}}
        onDelete={() => {}}
      />
    );
    expect(screen.getByTestId('notebook-card-tags-overflow')).toHaveTextContent('+2');
    const moreBtn = screen.getByLabelText('回归校验笔记本 更多操作');
    fireEvent.keyDown(moreBtn, { key: 'Enter' });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId('notebook-card-nb_reg_1'), { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledTimes(1);
    unmountCard();

    // 3. AskTab disables session switcher and delete button while streaming
    act(() => {
      useChatStore.getState().resetForNotebook();
      useChatStore.getState().setActiveSession('sess_arch_01');
      useChatStore.getState().beginStream(new AbortController(), {
        provider_id: 'deepseek',
        model_id: 'deepseek-chat',
      });
    });
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <AskTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );
    expect(screen.getByLabelText('切换对话会话')).toBeDisabled();
    expect(screen.getByLabelText('删除当前会话')).toBeDisabled();
    act(() => {
      useChatStore.getState().endStream();
    });
  });
});
