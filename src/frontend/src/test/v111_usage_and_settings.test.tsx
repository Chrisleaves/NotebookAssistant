import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UsageModal } from '@/components/UsageModal';
import { AppSettingsModal } from '@/components/AppSettingsModal/AppSettingsModal';
import { WorkbenchTopBar } from '@/views/Workbench/WorkbenchTopBar';
import { ChatComposer } from '@/views/Workbench/RightAgentPane/ChatComposer';
import { useAppStore } from '@/stores/useAppStore';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import { mockAdapter } from '@/api/mockAdapter';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe('v1.1.1 Fixes: Settings Save Safety, Animated Usage Slider, Notebook Breakdown & Composer Entry', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    useAppStore.setState({
      language: 'zh-CN',
      activeNotebookId: null,
      usageModalOpen: false,
      appSettingsOpen: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('omits workspace_root when saving AppSettingsModal so installed apps never switch to an empty workspace', async () => {
    const updateSpy = vi.spyOn(mockAdapter, 'updateSettings');
    useAppStore.setState({ appSettingsOpen: true });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AppSettingsModal />
      </QueryClientProvider>
    );

    // Wait for settings draft to finish loading before clicking save
    await screen.findByTestId('app-language-group');
    const saveBtn = screen.getByRole('button', { name: /保存应用设置/ });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
    const sentPayload = updateSpy.mock.calls[0][0];
    expect(sentPayload).not.toHaveProperty('workspace_root');
  });

  it('shows Overview & Notebook Details tabs in HomeHub UsageModal with Chinese headers, bar hover tooltip, and 30d/90d horizontal slider', async () => {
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
    // Chinese headers (no English Prompt Tokens / Completion Tokens)
    expect(modal.textContent).toContain('输入 Tokens');
    expect(modal.textContent).toContain('输出 Tokens');
    expect(modal.textContent).not.toContain('Prompt Tokens');
    expect(modal.textContent).not.toContain('Completion Tokens');

    // HomeHub displays Overview | Notebook Details tabs beside the title
    expect(screen.getByTestId('usage-tab-overview')).toBeInTheDocument();
    expect(screen.getByTestId('usage-tab-notebooks')).toBeInTheDocument();

    // 90d renders 90 day columns inside the sleek draggable horizontal scrollbar track (NO redundant range slider)
    fireEvent.click(screen.getByTestId('usage-days-90'));
    await waitFor(() => {
      const scrollEl = screen.getByTestId('usage-chart-scroll');
      expect(scrollEl.className).toContain('na-chart-scrollbar');
    });
    expect(screen.queryByTestId('usage-chart-slider')).not.toBeInTheDocument();

    // Hovering a specific Chat bar reveals the cursor-adjacent floating card (and NO redundant header summary pill)
    const chatBars = modal.querySelectorAll('[data-testid^="usage-bar-chat-"]');
    expect(chatBars.length).toBe(90);
    fireEvent.mouseEnter(chatBars[chatBars.length - 1], { clientX: 600, clientY: 320 });
    const tooltip = await screen.findByTestId('usage-bar-tooltip');
    expect(tooltip.textContent).toContain('Chat 对话');
    expect(tooltip.textContent).toContain('Studio 产物');
    expect(screen.queryByTestId('usage-hover-summary')).not.toBeInTheDocument();

    // Switch to Notebook Details tab: shows 2 clean KPI cards (no Chat/Studio card), notebook dropdown, request count, and breakdown table
    fireEvent.click(screen.getByTestId('usage-tab-notebooks'));
    await waitFor(() => {
      expect(screen.getByTestId('usage-notebook-select')).toBeInTheDocument();
      expect(screen.getByTestId('usage-request-count')).toBeInTheDocument();
      expect(screen.getByTestId('usage-notebook-breakdown')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('usage-chat-tokens')).not.toBeInTheDocument();
    expect(screen.queryByTestId('usage-studio-tokens')).not.toBeInTheDocument();
    expect(modal.textContent).not.toContain('预估总费用');
    expect(modal.textContent).not.toContain('API Key');
  });

  it('locks UsageModal strictly to the current notebook in Workbench and places Usage button in ChatComposer instead of WorkbenchTopBar', async () => {
    const qc = makeQueryClient();
    const onOpenUsage = vi.fn();

    render(
      <QueryClientProvider client={qc}>
        <WorkbenchTopBar notebook={undefined} allNotebooks={[]} />
        <ChatComposer
          selectedCount={1}
          totalTokens={1200}
          recommendedMode="zero_loss"
          syncingEmbeddings={false}
          isStreaming={false}
          onOpenUsage={onOpenUsage}
          onSyncEmbeddings={() => {}}
          onSend={async () => true}
          onAbort={() => {}}
        />
      </QueryClientProvider>
    );

    // WorkbenchTopBar no longer shows topbar-usage-btn; ChatComposer shows composer-usage-btn right beside Send
    expect(screen.queryByTestId('topbar-usage-btn')).not.toBeInTheDocument();
    const composerUsageBtn = screen.getByTestId('composer-usage-btn');
    expect(composerUsageBtn).toBeInTheDocument();
    fireEvent.click(composerUsageBtn);
    expect(onOpenUsage).toHaveBeenCalledTimes(1);

    cleanup();

    // Opening UsageModal while inside a notebook hides tabs and hides global scope toggle
    act(() => {
      useAppStore.setState({ usageModalOpen: true, activeNotebookId: 'nb_01JF0A11' });
    });
    render(
      <QueryClientProvider client={qc}>
        <UsageModal />
      </QueryClientProvider>
    );
    const modal = await screen.findByTestId('usage-modal');
    await waitFor(() => {
      expect(within(modal).getByTestId('usage-daily-chart')).toBeInTheDocument();
    });
    expect(within(modal).queryByTestId('usage-modal-tabs')).not.toBeInTheDocument();
    expect(within(modal).queryByText('全部笔记本')).not.toBeInTheDocument();
  });
});
