import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mockAdapter } from '@/api/mockAdapter';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import type { ChatSseEvent } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { MarkdownEditor } from '@/views/Workbench/CenterCanvasPane/MarkdownEditor';

describe('Mock Adapter & Grounding Citation Flow', () => {
  it('lists notebooks, updates scope tokens, streams grounded citations, and refuses out-of-scope queries', async () => {
    const { items } = await mockAdapter.listNotebooks({ archived: false });
    expect(items.length).toBeGreaterThanOrEqual(2);

    const nbId = 'nb_01JF0A11';
    const tree = await mockAdapter.getTree(nbId);
    expect(tree.scope_summary.selected_count).toBeGreaterThan(0);
    expect(tree.scope_summary.recommended_mode).toBe('zero_loss');

    // Narrow scope to only architecture PDF
    const updatedScope = await mockAdapter.updateScope(nbId, ['doc_arch_pdf']);
    expect(updatedScope.selected_source_ids).toEqual(['doc_arch_pdf']);
    expect(updatedScope.total_tokens).toBe(9600);

    const session = await mockAdapter.createSession(nbId, '单测会话');
    const events: ChatSseEvent[] = [];
    await mockAdapter.streamChat(
      nbId,
      session.id,
      {
        query: '总结高可用 SLA 指标',
        source_ids: ['doc_arch_pdf'],
        strict_verify: true,
      },
      (evt) => events.push(evt)
    );

    const citationEvt = events.find((e) => e.event === 'citations');
    expect(citationEvt?.event).toBe('citations');
    if (citationEvt?.event === 'citations') {
      expect(citationEvt.data.items.length).toBeGreaterThanOrEqual(1);
      expect(citationEvt.data.items[0].document_id).toBe('doc_arch_pdf');
      expect(citationEvt.data.items[0].bbox).toHaveLength(4);
    }

    const criticEvt = events.find((e) => e.event === 'critic');
    expect(criticEvt?.event).toBe('critic');

    // Out-of-scope query triggers strict refusal with 0 citations
    const refusalEvents: ChatSseEvent[] = [];
    await mockAdapter.streamChat(
      nbId,
      session.id,
      {
        query: '明天上海天气和比特币价格是多少？',
        source_ids: ['doc_arch_pdf'],
        strict_verify: false,
      },
      (evt) => refusalEvents.push(evt)
    );
    const refusalText = refusalEvents
      .filter((e): e is Extract<ChatSseEvent, { event: 'token' }> => e.event === 'token')
      .map((e) => e.data.delta)
      .join('');
    expect(refusalText).toContain('依据不足');
    const refusalCitations = refusalEvents.find((e) => e.event === 'citations');
    if (refusalCitations?.event === 'citations') {
      expect(refusalCitations.data.items).toHaveLength(0);
    }

    // Restore original 3 sources
    await mockAdapter.updateScope(nbId, ['doc_arch_pdf', 'doc_cost_docx', 'doc_review_pptx']);
  });

  it('opens document tab and sets targetCitation when jumpToCitation is called', () => {
    const store = useWorkbenchStore.getState();
    store.resetForNotebook();

    store.jumpToCitation({
      index: 1,
      anchor_code: 'S1-P3-B1',
      unit_id: 'u_arch_02',
      document_id: 'doc_arch_pdf',
      document_name: '架构方案.pdf',
      file_ext: '.pdf',
      page_no: 3,
      heading_path: '2.3 High-Availability',
      bbox: [0.084, 0.145, 0.916, 0.245],
      excerpt: 'SLA >= 99.95%',
    });

    const next = useWorkbenchStore.getState();
    expect(next.activeTabId).toBe('doc_arch_pdf');
    expect(next.tabs.some((t) => t.documentId === 'doc_arch_pdf')).toBe(true);
    expect(next.targetCitation?.page_no).toBe(3);
    expect(next.targetCitation?.bbox).toEqual([0.084, 0.145, 0.916, 0.245]);
  });

  it('mounts CodeMirror 6 immediately in default split mode without throwing', async () => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { container } = render(
        <QueryClientProvider client={qc}>
          <MarkdownEditor
            notebookId="nb_01JF0A11"
            documentId="note_overview"
            availableNotes={[]}
          />
        </QueryClientProvider>
      );

      await waitFor(() => {
        expect(container.querySelector('.cm-editor')).not.toBeNull();
      });
      // Toggle links panel open to verify outgoing links & backlinks render cleanly
      fireEvent.click(screen.getByTitle('切换双链与反向链接面板'));
      expect(container.textContent).toContain('出链 Outgoing Links');
      expect(container.textContent).toContain('反向链接 Backlinks');
    } finally {
      vi.unstubAllEnvs();
      resetBackendConfigCache();
    }
  });
});
