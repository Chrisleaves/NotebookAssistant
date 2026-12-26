import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mockAdapter } from '@/api/mockAdapter';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import { useAppStore } from '@/stores/useAppStore';
import { HomeHeader } from '@/views/HomeHub/HomeHeader';
import { AppSettingsModal } from '@/components/AppSettingsModal/AppSettingsModal';
import { ModelSettingsModal } from '@/components/ModelSettingsModal/ModelSettingsModal';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe('Split AppSettingsModal & ModelSettingsModal progressive wizard', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    mockAdapter.resetSettings();
    act(() => {
      useAppStore.getState().setAppSettingsOpen(false);
      useAppStore.getState().setModelSettingsOpen(false);
    });
  });

  afterEach(() => {
    act(() => {
      useAppStore.getState().setAppSettingsOpen(false);
      useAppStore.getState().setModelSettingsOpen(false);
    });
    mockAdapter.resetSettings();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('opens AppSettingsModal and ModelSettingsModal independently from HomeHeader', async () => {
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <HomeHeader onCreateClick={() => {}} />
        <AppSettingsModal />
        <ModelSettingsModal />
      </QueryClientProvider>
    );

    // Click "应用设置" -> opens streamlined AppSettingsModal (no 研读与低幻觉 / 严苛核查 controls)
    fireEvent.click(screen.getByRole('button', { name: '应用设置' }));
    const appModal = await screen.findByTestId('app-settings-modal');
    expect(await within(appModal).findByTestId('app-language-group')).toBeInTheDocument();
    expect(within(appModal).getByTestId('app-font-family-group')).toBeInTheDocument();
    expect(within(appModal).getByTestId('app-font-scale-group')).toBeInTheDocument();
    expect(within(appModal).queryByText(/研读与低幻觉/)).not.toBeInTheDocument();
    expect(within(appModal).queryByText(/严苛核查/)).not.toBeInTheDocument();
    expect(within(appModal).queryByLabelText('全量直注 Token 上限')).not.toBeInTheDocument();
    expect(within(appModal).queryByText('已建模型')).not.toBeInTheDocument();
    expect(screen.queryByTestId('model-settings-modal')).not.toBeInTheDocument();

    // Close AppSettingsModal and click "AI设置" -> opens ModelSettingsModal
    fireEvent.click(within(appModal).getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: 'AI设置' }));
    const modelModal = await screen.findByTestId('model-settings-modal');
    expect(within(modelModal).getByRole('tab', { name: /已建模型/ })).toBeInTheDocument();
    expect(within(modelModal).getByRole('tab', { name: /任务槽位/ })).toBeInTheDocument();
    expect(within(modelModal).queryByRole('tab', { name: /用量与费用/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('topbar-usage-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('app-settings-modal')).not.toBeInTheDocument();
  });

  it('lists only configured models by default and runs full new-model wizard + multi-instance + slot sync', async () => {
    useAppStore.getState().openModelSettings('models');
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ModelSettingsModal />
      </QueryClientProvider>
    );

    // View 1: Default list hides unconfigured built-in `mimo`, shows configured `deepseek` & `openai`
    const listView = await screen.findByTestId('configured-models-list');
    expect(within(listView).getByTestId('configured-card-deepseek')).toBeInTheDocument();
    expect(within(listView).getByTestId('configured-card-openai')).toBeInTheDocument();
    expect(within(listView).queryByTestId('configured-card-mimo')).not.toBeInTheDocument();
    expect(
      within(within(listView).getByTestId('configured-card-deepseek')).getByText('主对话')
    ).toBeInTheDocument();

    // View 2: Click "+ 新建大模型设置" -> pick Xiaomi MiMo
    fireEvent.click(within(listView).getByTestId('new-model-config-btn'));
    const picker = await screen.findByTestId('provider-picker-step');
    expect(within(picker).getByTestId('pick-vendor-deepseek')).toBeInTheDocument();
    expect(within(picker).getByTestId('pick-vendor-mimo')).toBeInTheDocument();
    expect(within(picker).getByTestId('pick-vendor-openai')).toBeInTheDocument();
    expect(within(picker).getByTestId('pick-vendor-custom')).toBeInTheDocument();
    fireEvent.click(within(picker).getByTestId('pick-vendor-mimo'));

    // View 3: Switch to Token Plan, name it, enter key, fetch models, filter audio/search, select model & test
    const editor = await screen.findByTestId('model-config-editor-step');
    const nameInput = within(editor).getByLabelText('配置名称') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: '小米 MiMo Token Plan' } });

    const baseUrlInput = within(editor).getByLabelText('Base URL') as HTMLInputElement;
    expect(baseUrlInput.value).toBe('https://api.xiaomimimo.com/v1');
    fireEvent.click(within(editor).getByRole('button', { name: 'Token Plan' }));
    expect(baseUrlInput.value).toBe('https://token-plan-cn.xiaomimimo.com/v1');

    fireEvent.change(within(editor).getByLabelText(/API Key/), {
      target: { value: 'tp-tokenplan-7788' },
    });
    fireEvent.click(within(editor).getByRole('button', { name: /拉取可用模型/ }));

    // Fetched list hides audio models by default, shows them when toggled
    const fetchedBox = await within(editor).findByTestId('editor-fetched-models');
    expect(within(fetchedBox).getByText('mimo-v2.6-pro')).toBeInTheDocument();
    expect(within(fetchedBox).queryByText('mimo-v2-tts')).not.toBeInTheDocument();
    fireEvent.click(within(fetchedBox).getByLabelText('显示全部模型'));
    expect(within(fetchedBox).getByText('mimo-v2-tts')).toBeInTheDocument();
    expect(within(fetchedBox).getByText('mimo-v2-asr')).toBeInTheDocument();

    // Search filters visible list
    const searchInput = within(fetchedBox).getByLabelText('搜索拉取的模型');
    fireEvent.change(searchInput, { target: { value: 'ultraspeed' } });
    expect(within(fetchedBox).getByText('mimo-v2.6-pro-ultraspeed')).toBeInTheDocument();
    expect(within(fetchedBox).queryByText('mimo-v2-tts')).not.toBeInTheDocument();
    fireEvent.change(searchInput, { target: { value: '' } });

    // Select specific model and test connectivity before saving
    const testSelect = within(editor).getByLabelText('选择要测试的具体模型') as HTMLSelectElement;
    fireEvent.change(testSelect, { target: { value: 'mimo-v2.6-pro-ultraspeed' } });
    fireEvent.click(within(editor).getByRole('button', { name: /测试连通/ }));
    await waitFor(() => {
      const res = within(editor).getByTestId('editor-test-result');
      expect(res.textContent).toContain('连通正常');
      expect(res.textContent).toContain('mimo-v2.6-pro-ultraspeed');
    });

    // Save config -> returns to list with new MiMo card
    fireEvent.click(within(editor).getByTestId('save-model-config-btn'));
    const updatedList = await screen.findByTestId('configured-models-list');
    const mimoCard = await within(updatedList).findByTestId('configured-card-mimo');
    expect(within(mimoCard).getByText('小米 MiMo Token Plan')).toBeInTheDocument();
    expect(within(mimoCard).getByText(/已托管 tp-\*\*\*\*7788/)).toBeInTheDocument();

    // Create a SECOND MiMo configuration (Pay-as-you-go) -> auto-allocates `mimo-2`
    fireEvent.click(within(updatedList).getByTestId('new-model-config-btn'));
    const picker2 = await screen.findByTestId('provider-picker-step');
    expect(within(within(picker2).getByTestId('pick-vendor-mimo')).getByText('已有 1 份配置')).toBeInTheDocument();
    fireEvent.click(within(picker2).getByTestId('pick-vendor-mimo'));

    const editor2 = await screen.findByTestId('model-config-editor-step');
    expect(within(editor2).getByText('mimo-2')).toBeInTheDocument();
    fireEvent.change(within(editor2).getByLabelText('配置名称'), {
      target: { value: '小米 MiMo 按量' },
    });
    fireEvent.change(within(editor2).getByLabelText(/API Key/), {
      target: { value: 'sk-payg-9988' },
    });
    // Pre-save fetch & test work on newly allocated `mimo-2`
    fireEvent.click(within(editor2).getByRole('button', { name: /拉取可用模型/ }));
    await within(editor2).findByTestId('editor-fetched-models');
    fireEvent.click(within(editor2).getByRole('button', { name: /测试连通/ }));
    await waitFor(() => {
      expect(within(editor2).getByTestId('editor-test-result').textContent).toContain('连通正常');
    });
    fireEvent.click(within(editor2).getByTestId('save-model-config-btn'));

    const listAfterMulti = await screen.findByTestId('configured-models-list');
    expect(within(listAfterMulti).getByTestId('configured-card-mimo')).toBeInTheDocument();
    expect(within(listAfterMulti).getByTestId('configured-card-mimo-2')).toBeInTheDocument();

    // Switch to "任务槽位" tab -> verify Vision slot only shows configured models & syncs MiMo v2.6
    const slotsTab = screen.getByRole('tab', { name: /任务槽位/ });
    fireEvent.mouseDown(slotsTab);
    fireEvent.click(slotsTab);

    const visionProvider = (await screen.findByLabelText(
      '视觉兜底槽位 (Vision) 厂商'
    )) as HTMLSelectElement;
    expect(visionProvider.value).toBe('');
    fireEvent.change(visionProvider, { target: { value: 'mimo-2' } });

    const visionModel = screen.getByLabelText('视觉兜底槽位 (Vision) 模型') as HTMLSelectElement;
    const opts = Array.from(visionModel.options).map((o) => o.value);
    expect(opts).toContain('mimo-v2.6-pro');
    expect(opts).not.toContain('gpt-4o');
    expect(opts).not.toContain('mimo-v2-flash');
  });

  it('deletes a configured model after confirmation, clears credential, and resets bound slots', async () => {
    useAppStore.getState().openModelSettings('models');
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ModelSettingsModal />
      </QueryClientProvider>
    );

    const dsCard = await screen.findByTestId('configured-card-deepseek');
    fireEvent.click(within(dsCard).getByRole('button', { name: /删除.*DeepSeek/ }));
    expect(within(dsCard).getByText('确认删除并清除凭据？')).toBeInTheDocument();
    fireEvent.click(within(dsCard).getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(screen.queryByTestId('configured-card-deepseek')).not.toBeInTheDocument();
    });

    // Switching to slots tab confirms chat/reasoning slots were reset cleanly
    const slotsTab = screen.getByRole('tab', { name: /任务槽位/ });
    fireEvent.mouseDown(slotsTab);
    fireEvent.click(slotsTab);

    const chatProvider = (await screen.findByLabelText(
      '主对话槽位 (Chat) 厂商'
    )) as HTMLSelectElement;
    expect(chatProvider.value).toBe('');
    const providerIds = Array.from(chatProvider.options).map((o) => o.value);
    expect(providerIds).not.toContain('deepseek');
    expect(providerIds).toContain('openai');
  });

  it('shows grouped domestic & international vendors with authentic product brand logos and endpoint switcher', async () => {
    useAppStore.getState().openModelSettings('models');
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ModelSettingsModal />
      </QueryClientProvider>
    );

    const listView = await screen.findByTestId('configured-models-list');
    // Configured cards display official vendor product logos
    expect(within(listView).getByTestId('vendor-brand-logo-deepseek')).toBeInTheDocument();
    expect(within(listView).getByTestId('vendor-brand-logo-openai')).toBeInTheDocument();

    fireEvent.click(within(listView).getByTestId('new-model-config-btn'));
    const picker = await screen.findByTestId('provider-picker-step');

    // Verify all major domestic vendors + Gemini + OpenAI + Custom are present with authentic SVG logos
    const expectedVendors = [
      'deepseek',
      'qwen',
      'doubao',
      'zhipu',
      'kimi',
      'minimax',
      'mimo',
      'hunyuan',
      'qianfan',
      'spark',
      'siliconflow',
      'openai',
      'gemini',
    ] as const;

    for (const key of expectedVendors) {
      const card = within(picker).getByTestId(`pick-vendor-${key}`);
      const logo = within(card).getByTestId(`vendor-brand-logo-${key}`);
      const img = logo.querySelector('img');
      expect(img).not.toBeNull();
      expect(img?.getAttribute('src')).toBe(`/vendor-icons/${key}.svg`);
    }

    // Select Alibaba Qwen and verify dual endpoint preset switcher works
    fireEvent.click(within(picker).getByTestId('pick-vendor-qwen'));
    const qwenEditor = await screen.findByTestId('model-config-editor-step');
    const qwenUrl = within(qwenEditor).getByLabelText('Base URL') as HTMLInputElement;
    expect(qwenUrl.value).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1');
    fireEvent.click(within(qwenEditor).getByRole('button', { name: '国际站 (新加坡)' }));
    expect(qwenUrl.value).toBe('https://dashscope-intl.aliyuncs.com/compatible-mode/v1');

    // Go back and pick Google Gemini -> fetch models & verify Gemini OpenAI-compatible URL
    fireEvent.click(within(qwenEditor).getByRole('button', { name: /上一步/ }));
    const pickerAgain = await screen.findByTestId('provider-picker-step');
    fireEvent.click(within(pickerAgain).getByTestId('pick-vendor-gemini'));
    const geminiEditor = await screen.findByTestId('model-config-editor-step');
    const geminiUrl = within(geminiEditor).getByLabelText('Base URL') as HTMLInputElement;
    expect(geminiUrl.value).toBe('https://generativelanguage.googleapis.com/v1beta/openai');

    fireEvent.change(within(geminiEditor).getByLabelText(/API Key/), {
      target: { value: 'AIzaSy-test-key-1234' },
    });
    fireEvent.click(within(geminiEditor).getByRole('button', { name: /拉取可用模型/ }));
    const fetchedBox = await within(geminiEditor).findByTestId('editor-fetched-models');
    expect(within(fetchedBox).getByText('gemini-2.5-pro')).toBeInTheDocument();
    expect(within(fetchedBox).getByText('gemini-2.5-flash')).toBeInTheDocument();
  });
});
