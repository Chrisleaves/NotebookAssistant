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
import { CitationPopover } from '@/views/Workbench/RightAgentPane/CitationPopover';
import { AskTab } from '@/views/Workbench/RightAgentPane/AskTab';
import { NotebookCard } from '@/views/HomeHub/NotebookCard';
import { CreateNotebookModal } from '@/views/HomeHub/CreateNotebookModal';
import { NOTEBOOK_COVERS } from '@/views/HomeHub/notebookIcons';
import { APP_DISPLAY_VERSION } from '@/lib/appVersion';
import { HomeHeader } from '@/views/HomeHub/HomeHeader';
import { WorkbenchTopBar } from '@/views/Workbench/WorkbenchTopBar';
import { RightAgentPane } from '@/views/Workbench/RightAgentPane/RightAgentPane';
import { Toaster, pushToast, useToastStore } from '@/components/ui/toast';
import { WindowControls } from '@/components/WindowControls';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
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

    // 10-font family picker: verify all 10 options exist and switch live to Noto Sans SC (Google Fonts)
    const fontGroup = within(modal).getByTestId('app-font-family-group');
    expect(within(fontGroup).getAllByRole('radio')).toHaveLength(10);
    const notoBtn = within(fontGroup).getByTestId('font-family-noto-sans');
    fireEvent.click(notoBtn);
    expect(notoBtn).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.dataset.fontFamily).toBe('noto-sans');
    expect(window.localStorage.getItem('na_font_family')).toBe('noto-sans');
    expect(document.getElementById('na-gfont-noto-sans')).toBeInTheDocument();

    // 4-language picker: verify zh-CN / zh-TW / en / ja switch live and translate modal labels
    const langGroup = within(modal).getByTestId('app-language-group');
    expect(within(langGroup).getAllByRole('radio')).toHaveLength(4);
    fireEvent.click(within(langGroup).getByTestId('lang-option-en'));
    expect(document.documentElement.lang).toBe('en');
    expect(window.localStorage.getItem('na_locale')).toBe('en');
    expect(within(modal).getByText('App Settings')).toBeInTheDocument();

    // Persist font_family + language to mock backend
    fireEvent.click(within(modal).getByRole('button', { name: 'Save Settings' }));
    await waitFor(async () => {
      const saved = await mockAdapter.getSettings();
      expect(saved.font_family).toBe('noto-sans');
      expect(saved.language).toBe('en');
    });

    // Switch to Japanese and Traditional Chinese, then reset back to zh-CN / songti so sibling tests stay clean
    fireEvent.click(within(langGroup).getByTestId('lang-option-ja'));
    expect(within(modal).getByText('アプリ設定')).toBeInTheDocument();
    fireEvent.click(within(langGroup).getByTestId('lang-option-zh-TW'));
    expect(within(modal).getByText('應用程式設定')).toBeInTheDocument();
    fireEvent.click(within(langGroup).getByTestId('lang-option-zh-CN'));
    fireEvent.click(within(fontGroup).getByTestId('font-family-songti'));
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(document.documentElement.dataset.fontFamily).toBe('songti');
    // Local workspace root section and clutter hints are removed from AppSettingsModal
    expect(within(modal).queryByLabelText(/工作区根目录/)).not.toBeInTheDocument();
    expect(within(modal).queryByText(/切换后立即生效/)).not.toBeInTheDocument();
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

    const { unmount: unmountFailed } = render(
      <QueryClientProvider client={qc}>
        <OfficePreviewer notebookId="nb_1" documentId="doc_failed_pptx" fileExt=".pptx" />
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('pptx-render-failed')).toBeInTheDocument();
    expect(screen.getByText('渲染失败')).toBeInTheDocument();
    expect(screen.getByTestId('pptx-retry-render-btn')).toBeInTheDocument();
    unmountFailed();

    // When NO host PPT renderer is installed -> clear install prompt naming PowerPoint/WPS/LibreOffice
    vi.spyOn(treeApi, 'fetchSourcePreview').mockResolvedValueOnce({
      document_id: 'doc_no_engine_pptx',
      name: '课件预览.pptx',
      file_ext: '.pptx',
      raw_url: '/api/v1/notebooks/nb_1/sources/doc_no_engine_pptx/raw',
      rendered_pdf_url: null,
      render_engine: 'fallback',
      render_missing_engine: true,
      page_count: 12,
      scanned_pages: [],
      toc_nodes: [],
      units: [],
      media_images: [],
    });

    const { unmount: unmountMissing } = render(
      <QueryClientProvider client={qc}>
        <OfficePreviewer notebookId="nb_1" documentId="doc_no_engine_pptx" fileExt=".pptx" />
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('pptx-missing-engine')).toBeInTheDocument();
    expect(screen.getByText('未检测到可用的 PPT 渲染软件')).toBeInTheDocument();
    expect(screen.getByText('Microsoft PowerPoint')).toBeInTheDocument();
    expect(screen.getByText('WPS Office')).toBeInTheDocument();
    expect(screen.getByText('LibreOffice')).toBeInTheDocument();
    unmountMissing();

    // CitationPopover renders modern 3D FileTypeBadgeIcon and strips legacy 图像页/图像型页面 boilerplate
    render(
      <CitationPopover
        citation={{
          index: 6,
          anchor_code: 'S2-SL14',
          unit_id: 'u_doc_2_img_p14',
          document_id: 'doc_2',
          document_name: '第2章_识别技术.pptx',
          file_ext: '.pptx',
          page_no: 14,
          heading_path: '第 14 页（图像页）',
          bbox: null,
          excerpt: '（该页为图像型页面，已随附第 14 页原图供直接阅读理解）',
        }}
      />
    );
    fireEvent.mouseEnter(screen.getByRole('button', { name: /引用 \[6\]/ }));
    expect(await screen.findByTestId('file-badge-icon-pptx')).toBeInTheDocument();
    expect(screen.getByText('第2章_识别技术.pptx')).toBeInTheDocument();
    expect(screen.queryByText(/图像页/)).not.toBeInTheDocument();
    expect(screen.queryByText(/图像型页面/)).not.toBeInTheDocument();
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
        onSyncEmbeddings={() => {}}
        onSend={async () => true}
        onAbort={() => {}}
      />
    );

    expect(screen.queryByText('测试拒答')).not.toBeInTheDocument();
    expect(screen.queryByText('严苛核查')).not.toBeInTheDocument();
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

    // 2. Greetings library has 24 time-aware warm phrases (8 morning / 8 afternoon / 8 evening)
    expect(MORNING_GREETINGS).toHaveLength(8);
    expect(AFTERNOON_GREETINGS).toHaveLength(8);
    expect(EVENING_GREETINGS).toHaveLength(8);
    expect(getGreetingPeriod(new Date(2026, 0, 1, 8, 30))).toBe('morning');
    expect(getGreetingPeriod(new Date(2026, 0, 1, 14, 30))).toBe('afternoon');
    expect(getGreetingPeriod(new Date(2026, 0, 1, 21, 30))).toBe('evening');
    expect(MORNING_GREETINGS).toContain(pickTimeGreeting(new Date(2026, 0, 1, 9, 0)));
    expect(AFTERNOON_GREETINGS).toContain(pickTimeGreeting(new Date(2026, 0, 1, 15, 0)));
    expect(EVENING_GREETINGS).toContain(pickTimeGreeting(new Date(2026, 0, 1, 22, 0)));
    // Localized greetings return Japanese / English phrases cleanly
    expect(pickTimeGreeting(new Date(2026, 0, 1, 15, 0), undefined, 'ja')).toMatch(/[ぁ-んァ-ン]/);
    expect(pickTimeGreeting(new Date(2026, 0, 1, 9, 0), undefined, 'en')).toMatch(/[A-Za-z]/);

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

    // 1. WorkbenchTopBar header uses z-30, places App Settings + Theme on left right of switcher, and AI设置 with visible label on right
    const qc = makeQueryClient();
    const { container: topbarContainer, unmount: unmountTopbar } = render(
      <QueryClientProvider client={qc}>
        <WorkbenchTopBar notebook={sampleNotebook} allNotebooks={[sampleNotebook]} />
      </QueryClientProvider>
    );
    const header = topbarContainer.querySelector('header');
    expect(header?.className).toContain('z-30');
    const wbButtons = Array.from(header!.querySelectorAll('button'));
    const wbLabels = wbButtons.map((b) => b.getAttribute('aria-label') || b.textContent?.trim());
    const idxSettings = wbLabels.indexOf('应用设置');
    const idxTheme = wbLabels.findIndex((l) => l === '切换深色模式' || l === '切换浅色模式');
    const idxAi = wbLabels.indexOf('AI设置');
    expect(idxSettings).toBeGreaterThan(0);
    expect(idxTheme).toBe(idxSettings + 1);
    expect(idxAi).toBeGreaterThan(idxTheme);
    expect(wbButtons[idxAi]?.textContent).toContain('AI设置');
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

  it('renders single-bar frameless HomeHeader version popover, left settings/theme + right labeled AI设置, and rounded desktop WindowControls', () => {
    const qc = makeQueryClient();
    const { container, unmount } = render(
      <QueryClientProvider client={qc}>
        <HomeHeader />
      </QueryClientProvider>
    );
    const header = container.querySelector('header');
    expect(header).toHaveAttribute('data-tauri-drag-region');
    const allButtons = Array.from(header!.querySelectorAll('button'));
    const btnLabels = allButtons.map((b) => b.getAttribute('aria-label'));
    expect(btnLabels.slice(0, 3)).toEqual([
      'NotebookAssistant 版本信息',
      '应用设置',
      '切换深色模式',
    ]);
    // AI设置 sits on the right side with visible text label
    const aiBtn = allButtons.find((b) => b.getAttribute('aria-label') === 'AI设置');
    expect(aiBtn).toBeDefined();
    expect(aiBtn!.textContent).toContain('AI设置');

    // Clicking NA brand icon smoothly expands the version popover without redundant subtitle
    const trigger = screen.getByTestId('brand-version-trigger');
    const popover = screen.getByTestId('brand-version-popover');
    expect(popover).toHaveAttribute('data-state', 'closed');
    fireEvent.click(trigger);
    expect(popover).toHaveAttribute('data-state', 'open');
    expect(screen.getByTestId('app-version-badge')).toHaveTextContent(APP_DISPLAY_VERSION);
    expect(popover).not.toHaveTextContent('本地优先 · 知识工程工作台');
    expect(popover).not.toHaveTextContent('本地服务');
    expect(popover).not.toHaveTextContent('Windows');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(popover).toHaveAttribute('data-state', 'closed');

    // Window controls stay hidden in pure browser runtime
    expect(screen.queryByTestId('window-controls')).not.toBeInTheDocument();
    unmount();

    // When visible in Tauri desktop runtime, renders all 3 rounded window control buttons
    render(<WindowControls forceVisible />);
    expect(screen.getByTestId('window-controls')).toBeInTheDocument();
    expect(screen.getByTestId('window-minimize-btn')).toBeInTheDocument();
    expect(screen.getByTestId('window-maximize-btn')).toBeInTheDocument();
    expect(screen.getByTestId('window-close-btn')).toBeInTheDocument();
  });

  it('redesigns CreateNotebookModal with 5 scenic covers (no mount/color stripe) and splits Studio into 5 independent launchers with silent background UX & top-right toasts', async () => {
    const onCreate = vi.fn();
    const { unmount: unmountModal } = render(
      <CreateNotebookModal
        open
        onOpenChange={() => {}}
        onCreate={onCreate}
        onUpdate={() => {}}
      />
    );

    const modal = screen.getByTestId('create-notebook-modal');
    expect(within(modal).getByText('新建笔记本')).toBeInTheDocument();
    expect(within(modal).queryByText(/新建本地 Notebook/)).not.toBeInTheDocument();
    expect(within(modal).queryByText(/每个笔记本拥有独立隔离/)).not.toBeInTheDocument();
    expect(within(modal).queryByText(/挂载本地已有文件夹/)).not.toBeInTheDocument();
    expect(within(modal).queryByText(/封面色条/)).not.toBeInTheDocument();

    // All 5 scenic presets + custom upload button are available with distinct country captions
    expect(NOTEBOOK_COVERS).toHaveLength(5);
    for (const preset of NOTEBOOK_COVERS) {
      const btn = within(modal).getByTestId(`cover-preset-${preset.id}`);
      expect(btn).toBeInTheDocument();
      expect(btn).toHaveTextContent(preset.name);
    }
    expect(within(modal).getByTestId('cover-custom-upload-btn')).toBeInTheDocument();

    // Pick 3rd preset (japan-fuji), enter title, and submit
    fireEvent.click(within(modal).getByTestId('cover-preset-japan-fuji'));
    fireEvent.change(within(modal).getByLabelText(/笔记本标题/), {
      target: { value: '富士山研究笔记' },
    });
    fireEvent.click(within(modal).getByRole('button', { name: '创建并进入' }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '富士山研究笔记',
        cover_image: '/covers/japan-fuji.jpg',
        mount_path: null,
      })
    );
    unmountModal();

    // StudioTab renders 5 independent launchers with Studio 生成 / Studio 产物 titles & zero 跨文档对比矩阵
    act(() => {
      useScopeStore.getState().setScope(['doc_arch_pdf'], 9600, 'zero_loss');
      useStudioStore.getState().resetForNotebook();
      useWorkbenchStore.getState().resetForNotebook();
    });
    const qc = makeQueryClient();
    const { unmount: unmountStudio } = render(
      <QueryClientProvider client={qc}>
        <RightAgentPane notebookId="nb_01JF0A11" />
        <Toaster />
      </QueryClientProvider>
    );

    act(() => {
      useWorkbenchStore.getState().setRightTab('studio');
    });

    expect(screen.getByText('Studio 生成')).toBeInTheDocument();
    expect(screen.queryByText('Studio 产物引擎')).not.toBeInTheDocument();
    expect(screen.queryByTestId('studio-launch-report')).not.toBeInTheDocument();
    expect(screen.queryByTestId('studio-launch-deck')).not.toBeInTheDocument();
    expect(screen.getByTestId('studio-launch-concept')).toBeInTheDocument();
    expect(screen.getByTestId('studio-launch-quiz')).toBeInTheDocument();
    expect(screen.getByTestId('studio-launch-mindmap')).toBeInTheDocument();
    expect(screen.queryByText(/跨文档对比矩阵/)).not.toBeInTheDocument();

    // Clicking mindmap, typing inputs, closing, then opening quiz MUST reset title & focus cleanly (no stale form leak)
    fireEvent.click(screen.getByTestId('studio-launch-mindmap'));
    const mmModal = screen.getByTestId('studio-direct-cards-modal');
    fireEvent.change(within(mmModal).getByLabelText(/标题/), { target: { value: '古典密码' } });
    fireEvent.change(within(mmModal).getByLabelText('侧重内容（可选）'), {
      target: { value: '按照古典密码的内容来生成' },
    });
    fireEvent.click(within(mmModal).getByRole('button', { name: '取消' }));

    fireEvent.click(screen.getByTestId('studio-launch-quiz'));
    const quizModal = screen.getByTestId('studio-direct-cards-modal');
    expect(within(quizModal).getByText('生成问答自测')).toBeInTheDocument();
    expect((within(quizModal).getByLabelText(/标题/) as HTMLInputElement).value).toBe('');
    expect(
      (within(quizModal).getByLabelText('侧重内容（可选）') as HTMLTextAreaElement).value
    ).toBe('');
    // Quiz starts with blank count (no default 6), supports 1 or 2 questions and selectable question types
    const countInput = within(quizModal).getByLabelText(/题目数量/) as HTMLInputElement;
    expect(countInput.value).toBe('');
    fireEvent.change(countInput, { target: { value: '2' } });
    fireEvent.blur(countInput);
    expect(within(quizModal).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(quizModal).getByTestId('quiz-type-selector')).toBeInTheDocument();
    const multiToggle = within(quizModal).getByTestId('quiz-type-toggle-multiple_choice');
    expect(multiToggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(multiToggle);
    expect(multiToggle).toHaveAttribute('aria-pressed', 'false');
    expect(within(quizModal).getByTestId('studio-source-picker-toggle')).toBeInTheDocument();
    fireEvent.click(within(quizModal).getByRole('button', { name: '取消' }));

    // Active aurora card has shrink-0 so it never gets compressed by sibling flex items
    act(() => {
      useStudioStore.getState().startBackgroundJob({
        tabId: 'bg_test_aurora',
        type: 'cards',
        typeLabel: '概念知识卡',
        title: '古典密码',
        stageDetail: '正在生成概念知识卡...',
        current: 0,
        total: 6,
        abortController: new AbortController(),
      });
    });
    const auroraCard = screen.getByTestId('studio-active-progress');
    expect(auroraCard.className).toContain('studio-aurora-card');
    expect(auroraCard.className).toContain('shrink-0');
    act(() => {
      useStudioStore.getState().clearActiveJob('bg_test_aurora');
    });

    // Global toaster renders at top-right with right-to-left slide-in and left-to-right slide-out animations
    act(() => {
      useToastStore.getState().clearAll();
      pushToast('测试右上角通知', 'success');
    });
    const toaster = screen.getByTestId('global-toaster');
    expect(toaster.className).toContain('top-14');
    expect(toaster.className).toContain('right-4');
    expect(toaster.className).not.toContain('bottom-4');
    const toastEl = within(toaster).getByTestId('toast-item-success');
    expect(toastEl).toHaveAttribute('data-state', 'open');
    expect(toastEl.className).toContain('toast-item-enter');
    fireEvent.click(within(toastEl).getByRole('button', { name: '关闭通知' }));
    expect(toastEl).toHaveAttribute('data-state', 'closing');
    expect(toastEl.className).toContain('toast-item-exit');
    await waitFor(
      () => {
        expect(screen.queryByTestId('toast-item-success')).not.toBeInTheDocument();
      },
      { timeout: 1000 }
    );

    // Unseen newly-generated artifact highlights Studio tab dot & card, clears on first click, and opens friendly title (no .json)
    act(() => {
      useStudioStore.getState().markArtifactUnseen('studio_cards_01');
    });
    expect(screen.getByTestId('studio-tab-unseen-dot')).toBeInTheDocument();
    const unseenCard = await screen.findByTestId('studio-artifact-studio_cards_01');
    expect(unseenCard).toHaveAttribute('data-unseen', 'true');
    expect(screen.getByTestId('studio-artifact-unseen-studio_cards_01')).toBeInTheDocument();
    // File path small text (studio/cards/...) is removed from artifact cards
    expect(unseenCard.textContent).not.toContain('studio/cards/');

    // First click opens tab with friendly title (no .json) and clears both card & tab highlights
    fireEvent.click(within(unseenCard).getByRole('button', { name: '打开' }));
    expect(screen.queryByTestId('studio-tab-unseen-dot')).not.toBeInTheDocument();
    expect(screen.queryByTestId('studio-artifact-unseen-studio_cards_01')).not.toBeInTheDocument();
    const openedTab = useWorkbenchStore.getState().tabs.find((t) => t.id === 'studio_cards_01');
    expect(openedTab).toBeTruthy();
    expect(openedTab!.title).not.toContain('.json');
    expect(openedTab!.title).toContain('·');
    unmountStudio();
  });
});
