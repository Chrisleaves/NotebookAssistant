import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SseParser } from '@/api/sse';
import { apiRequest } from '@/api/client';
import {
  getBackendConfig,
  isTauriRuntime,
  openInExplorer,
  resetBackendConfigCache,
  watchNotebookDir,
} from '@/api/tauriBridge';
import { generateSamplePdfBytes } from '@/api/samplePdf';
import { ApiError } from '@/api/types';
import { useChatStore } from '@/stores/useChatStore';

describe('SseParser', () => {
  it('parses chunked SSE frames across arbitrary boundaries and CRLF newlines', () => {
    const parser = new SseParser();
    const part1 = 'event: meta\r\ndata: {"message_id":"m1","grounding_mode":"zero_loss"}\r\n\r\nevent: tok';
    const part2 = 'en\ndata: {"delta":"SLA >= 99.95% [1]"}\n\nevent: done\ndata: {"message_id":"m1"}\n\n';

    const frames1 = parser.feed(part1);
    expect(frames1).toHaveLength(1);
    expect(frames1[0].event).toBe('meta');
    expect(JSON.parse(frames1[0].data)).toEqual({
      message_id: 'm1',
      grounding_mode: 'zero_loss',
    });

    const frames2 = parser.feed(part2);
    expect(frames2).toHaveLength(2);
    expect(frames2[0].event).toBe('token');
    expect(JSON.parse(frames2[0].data).delta).toContain('[1]');
    expect(frames2[1].event).toBe('done');
  });
});

describe('apiRequest envelope & auth handling', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetBackendConfigCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('injects Authorization Bearer token and unwraps ok:true data', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        data: { items: [] },
        meta: { request_id: 'req_1', timestamp: '2026-12-06T00:00:00Z' },
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const data = await apiRequest<{ items: unknown[] }>('/api/v1/notebooks');
    expect(data).toEqual({ items: [] });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers['Authorization']).toMatch(/^Bearer /);
  });

  it('throws structured ApiError when server returns ok:false envelope', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({
        ok: false,
        error: {
          code: 'PROVIDER_RATE_LIMITED',
          message: 'DeepSeek API 触发限流',
          details: { provider_id: 'deepseek', retry_after_sec: 8 },
          retryable: true,
        },
        meta: { request_id: 'req_429', timestamp: '2026-12-06T00:00:00Z' },
      }),
    }) as unknown as typeof fetch;

    await expect(apiRequest('/api/v1/settings')).rejects.toMatchObject({
      name: 'ApiError',
      status: 429,
      code: 'PROVIDER_RATE_LIMITED',
      retryable: true,
      requestId: 'req_429',
    } satisfies Partial<ApiError>);
  });
});

describe('tauriBridge browser degradation', () => {
  it('detects non-Tauri runtime and degrades gracefully without throwing', async () => {
    expect(isTauriRuntime()).toBe(false);
    const cfg = await getBackendConfig();
    expect(cfg.base_url).toContain('127.0.0.1');
    expect(await openInExplorer('./local_workspace')).toBe(false);
    const dispose = await watchNotebookDir('nb_test', './local_workspace');
    expect(typeof dispose).toBe('function');
    dispose();
  });
});

describe('samplePdf generator', () => {
  it('generates a valid PDF 1.4 binary with EOF trailer', () => {
    const bytes = generateSamplePdfBytes('architecture');
    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('2.3 High-Availability Metrics');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });
});

describe('useChatStore stream error recovery', () => {
  it('clears streaming state and empty draft on error, but preserves partial streamed content', () => {
    const store = useChatStore.getState();
    store.resetForNotebook();

    // Error before any token arrives -> clears empty draft & stops streaming
    store.beginStream(new AbortController());
    store.setStreamError({
      code: 'PROVIDER_NOT_CONFIGURED',
      message: '未配置密钥',
      retryable: false,
    });
    expect(useChatStore.getState().isStreaming).toBe(false);
    expect(useChatStore.getState().streamingDraft).toBeNull();
    expect(useChatStore.getState().streamError?.code).toBe('PROVIDER_NOT_CONFIGURED');

    // Error mid-stream after partial content -> stops streaming while preserving partial text
    store.beginStream(new AbortController());
    store.applySseEvent({ event: 'token', data: { delta: '已输出的部分正文' } });
    store.setStreamError({
      code: 'PROVIDER_RATE_LIMITED',
      message: '限流中断',
      retryable: true,
    });
    expect(useChatStore.getState().isStreaming).toBe(false);
    expect(useChatStore.getState().streamingDraft?.content).toBe('已输出的部分正文');
    store.resetForNotebook();
  });
});
