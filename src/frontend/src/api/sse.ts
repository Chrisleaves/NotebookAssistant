import { ApiError } from '@/api/types';

export interface ParsedSseFrame {
  event: string;
  data: string;
}

const MAX_SSE_BUFFER_CHARS = 8 * 1024 * 1024;

/**
 * 标准 SSE 流分帧解析器（支持任意 chunk 边界切分、CRLF/LF 换行与多行 data）
 */
export class SseParser {
  private buffer = '';
  private trailingCR = false;

  feed(chunk: string): ParsedSseFrame[] {
    if (!chunk) return [];
    let piece = chunk;
    if (this.trailingCR) {
      this.trailingCR = false;
      piece = piece.startsWith('\n') ? piece : `\n${piece}`;
    }
    if (piece.endsWith('\r')) {
      this.trailingCR = true;
      piece = piece.slice(0, -1);
    }
    const normalized = piece.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    this.buffer += normalized;
    if (this.buffer.length > MAX_SSE_BUFFER_CHARS) {
      this.buffer = '';
      throw new ApiError({
        status: 500,
        code: 'INTERNAL_ERROR',
        message: '事件流单帧超过安全大小上限，已自动中止保护内存',
        retryable: true,
      });
    }
    const frames: ParsedSseFrame[] = [];

    let delimiterIdx = this.buffer.indexOf('\n\n');
    while (delimiterIdx !== -1) {
      const rawBlock = this.buffer.slice(0, delimiterIdx);
      this.buffer = this.buffer.slice(delimiterIdx + 2);
      const parsed = this.parseBlock(rawBlock);
      if (parsed) frames.push(parsed);
      delimiterIdx = this.buffer.indexOf('\n\n');
    }

    return frames;
  }

  flush(): ParsedSseFrame[] {
    this.trailingCR = false;
    if (!this.buffer.trim()) {
      this.buffer = '';
      return [];
    }
    const parsed = this.parseBlock(this.buffer);
    this.buffer = '';
    return parsed ? [parsed] : [];
  }

  private parseBlock(block: string): ParsedSseFrame | null {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      const colonIdx = line.indexOf(':');
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
      if (value.startsWith(' ')) value = value.slice(1);

      if (field === 'event') {
        eventName = value;
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (dataLines.length === 0) return null;
    return { event: eventName, data: dataLines.join('\n') };
  }
}

export interface StreamSseOptions {
  url: string;
  method?: 'POST' | 'GET';
  token: string;
  body?: unknown;
  signal?: AbortSignal;
  onEvent: (frame: { event: string; data: unknown }) => void;
}

/**
 * 基于 fetch + ReadableStream + AbortController 的标准 SSE 客户端
 * 支持自定义 Authorization: Bearer 头与随时中断生成
 */
export async function streamSse(options: StreamSseOptions): Promise<void> {
  const { url, method = 'POST', token, body, signal, onEvent } = options;
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    Authorization: `Bearer ${token}`,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });

  if (!response.ok) {
    let errorCode = 'INTERNAL_ERROR';
    let message = `HTTP ${response.status} 请求失败`;
    let retryable = response.status >= 500 || response.status === 429;
    let details: Record<string, unknown> | undefined;
    let requestId: string | undefined;
    try {
      const json = await response.json();
      if (json?.error) {
        errorCode = json.error.code || errorCode;
        message = json.error.message || message;
        retryable = Boolean(json.error.retryable);
        details = json.error.details;
      }
      requestId = json?.meta?.request_id;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError({
      status: response.status,
      code: errorCode,
      message,
      details,
      retryable,
      requestId,
    });
  }

  if (!response.body) {
    throw new ApiError({
      status: 500,
      code: 'INTERNAL_ERROR',
      message: '服务端未返回可读事件流',
      retryable: true,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = new SseParser();

  const emitFrames = (frames: ParsedSseFrame[]) => {
    for (const frame of frames) {
      let parsedData: unknown = frame.data;
      try {
        parsedData = JSON.parse(frame.data);
      } catch {
        // Keep plain string if not JSON
      }
      onEvent({ event: frame.event, data: parsedData });
    }
  };

  let completed = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      emitFrames(parser.feed(chunk));
    }
    const trailing = decoder.decode();
    if (trailing) {
      emitFrames(parser.feed(trailing));
    }
    emitFrames(parser.flush());
    completed = true;
  } finally {
    if (!completed) {
      try {
        await reader.cancel();
      } catch {
        // Ignore stream cancellation error during abort/teardown
      }
    }
    reader.releaseLock();
  }
}
