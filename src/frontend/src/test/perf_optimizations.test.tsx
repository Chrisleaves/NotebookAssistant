import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getMockAdapter } from '@/api/loadMockAdapter';
import { mockAdapter } from '@/api/mockAdapter';
import * as chatApi from '@/api/endpoints/chat';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import type { SettingsData, TreeFileNode } from '@/api/types';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { MarkdownEditor } from '@/views/Workbench/CenterCanvasPane/MarkdownEditor';
import { AskTab } from '@/views/Workbench/RightAgentPane/AskTab';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function makeConfiguredSettings(): SettingsData {
  return {
    workspace_root: './local_workspace',
    theme: 'light',
    grounding_defaults: {
      zero_loss_token_limit: 48000,
      strict_verify_default: false,
      vision_confirm_page_threshold: 5,
      vision_render_dpi: 150,
    },
    model_slots: {
      chat: { provider_id: 'deepseek', model: 'deepseek-chat' },
      reasoning: { provider_id: 'deepseek', model: 'deepseek-reasoner' },
      vision: null,
      embedding: null,
    },
    providers: [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        protocol: 'openai_compatible',
        base_url: 'https://api.deepseek.com/v1',
        models: ['deepseek-chat', 'deepseek-reasoner'],
        has_api_key: true,
        masked_key: 'sk-****1234',
        builtin: true,
      },
    ],
  };
}

describe('Performance & Optimization Regression Guard', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    mockAdapter.resetSettings();
    act(() => {
      useChatStore.getState().resetForNotebook();
      useStudioStore.getState().resetForNotebook();
      useScopeStore.getState().setScope(['doc_arch_pdf'], 9600, 'zero_loss');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('batches Ask streaming token/reasoning deltas via appendStreamDeltas and flushes synchronously before done', async () => {
    const qc = makeQueryClient();
    qc.setQueryData(['settings'], makeConfiguredSettings());

    // Verify direct atomic delta append + synchronous applySseEvent compatibility
    const ac = new AbortController();
    act(() => {
      useChatStore.getState().beginStream(ac);
      useChatStore.getState().appendStreamDeltas('Alpha ', 'Think1 ');
      useChatStore.getState().appendStreamDeltas('Beta', 'Think2');
    });
    expect(useChatStore.getState().streamingDraft?.content).toBe('Alpha Beta');
    expect(useChatStore.getState().streamingDraft?.reasoning_content).toBe('Think1 Think2');
    act(() => {
      useChatStore.getState().endStream();
    });

    const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
    let nextRafId = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      const idx = rafQueue.findIndex((item) => item.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    });

    const observedDraftDuringDone: string[] = [];
    const spyStream = vi.spyOn(chatApi, 'streamChatMessage').mockImplementation(
      async (_nbId, _sid, _payload, onEvent) => {
        onEvent({ event: 'token', data: { delta: 'Chunk1-' } });
        onEvent({ event: 'token', data: { delta: 'Chunk2-' } });
        onEvent({ event: 'token', data: { delta: 'Chunk3' } });
        // Before rAF fires, deltas must remain buffered rather than spamming store updates
        expect(useChatStore.getState().streamingDraft?.content).toBe('');
        // Non-delta event must flush buffered tokens synchronously beforehand
        onEvent({
          event: 'citations',
          data: { items: [] },
        });
        observedDraftDuringDone.push(useChatStore.getState().streamingDraft?.content ?? '');
        onEvent({
          event: 'done',
          data: {
            message_id: 'msg_perf_1',
            usage: {
              prompt_tokens: 8,
              completion_tokens: 4,
              estimated_cost_usd: 0.0001,
            },
          },
        });
      }
    );

    render(
      <QueryClientProvider client={qc}>
        <AskTab notebookId="nb_01JF0A11" />
      </QueryClientProvider>
    );

    const textarea = await screen.findByPlaceholderText(/基于已勾选来源提问/);
    fireEvent.change(textarea, { target: { value: '请验证流式合帧渲染' } });
    fireEvent.click(screen.getByRole('button', { name: /发送/ }));

    await waitFor(() => {
      expect(spyStream).toHaveBeenCalledTimes(1);
    });
    expect(observedDraftDuringDone).toEqual(['Chunk1-Chunk2-Chunk3']);
    expect(rafQueue.length).toBe(0);
  });

  it('tracks incremental headingCount accurately across split report stream chunks', () => {
    const tabId = 'draft_report_perf';
    act(() => {
      useStudioStore.getState().initReportOutline({
        tabId,
        outlineId: 'out_1',
        title: 'Perf Report',
        instruction: '',
        sourceIds: ['doc_1'],
        strictVerify: false,
        sections: [
          { id: 's1', heading: '一', brief: '', mapped_source_ids: [] },
          { id: 's2', heading: '二', brief: '', mapped_source_ids: [] },
          { id: 's3', heading: '三', brief: '', mapped_source_ids: [] },
          { id: 's4', heading: '四', brief: '', mapped_source_ids: [] },
        ],
      });
      useStudioStore.getState().startReportStream(tabId, new AbortController());
    });

    const chunks = [
      '#',
      '# 摘要\n',
      '正文内容 foo # 非标题\n#',
      '# 第二章 标题\n',
      '##\n',
      '## 第三章',
      ' 详细分析\n结束',
    ];

    for (const chunk of chunks) {
      act(() => {
        useStudioStore.getState().appendReportToken(tabId, chunk);
      });
      const draft = useStudioStore.getState().reportDrafts[tabId];
      const regexCount = draft.streamedContent.match(/^##\s+/gm)?.length ?? 0;
      expect(draft.headingCount).toBe(regexCount);
    }

    const finalDraft = useStudioStore.getState().reportDrafts[tabId];
    expect(finalDraft.headingCount).toBe(4);
  });

  it('preserves MarkdownEditor CodeMirror DOM instance across tree note refreshes and edit <-> split toggles', async () => {
    const qc = makeQueryClient();
    const initialNotes: TreeFileNode[] = [
      {
        id: 'note_overview',
        name: 'overview.md',
        rel_path: 'notes/overview.md',
        node_type: 'file',
        zone: 'notes',
        file_ext: '.md',
        size_bytes: 120,
        page_count: 1,
        token_count: 40,
        index_status: 'ready',
        scanned_pages: [],
        error_message: null,
        selected_in_scope: false,
        updated_at: '2026-01-01T00:00:00Z',
      },
    ];

    const { container, rerender } = render(
      <QueryClientProvider client={qc}>
        <MarkdownEditor
          notebookId="nb_01JF0A11"
          documentId="note_overview"
          availableNotes={initialNotes}
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(container.querySelector('.cm-editor')).not.toBeNull();
    });
    const initialEditorEl = container.querySelector('.cm-editor');

    // Re-render with an added note in tree props (previously destroyed & rebuilt CM6)
    rerender(
      <QueryClientProvider client={qc}>
        <MarkdownEditor
          notebookId="nb_01JF0A11"
          documentId="note_overview"
          availableNotes={[
            ...initialNotes,
            {
              ...initialNotes[0],
              id: 'note_extra',
              name: 'extra.md',
              rel_path: 'notes/extra.md',
            },
          ]}
        />
      </QueryClientProvider>
    );
    expect(container.querySelector('.cm-editor')).toBe(initialEditorEl);

    // Switch split -> edit and back to split; EditorView instance must stay alive
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    expect(container.querySelector('.cm-editor')).toBe(initialEditorEl);

    fireEvent.click(screen.getByRole('button', { name: '分屏' }));
    expect(container.querySelector('.cm-editor')).toBe(initialEditorEl);
  });

  it('dynamically resolves mockAdapter and keeps Tailwind opacity classes valid across fixed files', async () => {
    const loaded = await getMockAdapter();
    expect(loaded).toBe(mockAdapter);

    const targets = [
      '../components/ModelSettingsModal/providerTemplates.ts',
      '../views/Workbench/CenterCanvasPane/OfficePreviewer.tsx',
      '../views/Workbench/LeftTreePane/ProjectTree.tsx',
      '../views/Workbench/LeftTreePane/TreeNodeRow.tsx',
      '../views/Workbench/Workbench.tsx',
    ];
    const invalidOpacityRe = /(bg|border|text|from|to|via)-[a-z0-9-]+[/](12|82|88|92)\b/;
    for (const rel of targets) {
      const text = readFileSync(resolve(__dirname, rel), 'utf8');
      expect(text).not.toMatch(invalidOpacityRe);
    }
  });
});
