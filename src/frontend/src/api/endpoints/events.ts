import { streamSse } from '@/api/sse';
import { getBackendConfig } from '@/api/tauriBridge';
import type { NotebookEventFrame } from '@/api/types';

/**
 * 订阅单本实时 SSE 事件流 (GET /api/v1/notebooks/{notebookId}/events)
 * 用于在后台异步解析完成 / 扫描页检测 / 失败 / 外部改动时即时同步前端工程树。
 */
export async function subscribeNotebookEvents(
  notebookId: string,
  onEvent: (frame: NotebookEventFrame) => void,
  signal?: AbortSignal
): Promise<void> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return;

  const url = `${cfg.base_url.replace(/\/$/, '')}/api/v1/notebooks/${encodeURIComponent(
    notebookId
  )}/events`;

  return streamSse({
    url,
    method: 'GET',
    token: cfg.token,
    signal,
    onEvent: (frame) => {
      onEvent({
        event: frame.event,
        data: frame.data,
      } as NotebookEventFrame);
    },
  });
}
