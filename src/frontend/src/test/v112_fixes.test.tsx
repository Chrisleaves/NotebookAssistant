import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StudioTab } from '@/views/Workbench/RightAgentPane/StudioTab';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { resetBackendConfigCache } from '@/api/tauriBridge';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe('v1.1.2 Fixes: Studio Mindmap Submit Unlock & Default-Unchecked Sources with Select All', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    useScopeStore.getState().setScope(['doc_arch_pdf', 'doc_cost_docx'], 12000, 'zero_loss');
    useStudioStore.getState().resetForNotebook();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('defaults Studio sources to unchecked, provides Select All button, and enables Mindmap submit once title & >=1 source are filled', async () => {
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <StudioTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );

    // Wait for notebook tree query to load sources
    fireEvent.click(screen.getByTestId('studio-launch-mindmap'));
    const modal = await screen.findByTestId('studio-direct-cards-modal');

    // Sources MUST default to 0 selected (all unchecked), even when Ask scope has sources selected
    const toggleBtn = await within(modal).findByTestId('studio-source-picker-toggle');
    await waitFor(() => {
      expect(toggleBtn.textContent).toContain('0 /');
    });

    // Submit starts disabled before title + source
    const submitBtn = within(modal).getByTestId('studio-modal-submit-btn');
    expect(submitBtn).toBeDisabled();

    // Fill title only -> still disabled because 0 sources selected
    fireEvent.change(within(modal).getByLabelText(/标题/), {
      target: { value: '第一章内容' },
    });
    expect(submitBtn).toBeDisabled();

    // Click Select All button -> selects all sources AND immediately enables Mindmap submit (NO hidden count blocking!)
    const selectAllBtn = await within(modal).findByTestId('studio-source-select-all-btn');
    fireEvent.click(selectAllBtn);
    await waitFor(() => {
      expect(toggleBtn.textContent).not.toContain('0 /');
      expect(submitBtn).not.toBeDisabled();
    });

    // Clicking Select All again clears all sources -> disables submit again
    fireEvent.click(selectAllBtn);
    await waitFor(() => {
      expect(toggleBtn.textContent).toContain('0 /');
      expect(submitBtn).toBeDisabled();
    });
  });
});
