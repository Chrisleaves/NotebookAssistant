import { ApiError, type ApiEnvelope } from '@/api/types';
import { getBackendConfig } from '@/api/tauriBridge';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
  skipAuth?: boolean;
}

/**
 * 统一 HTTP 客户端：
 * - 自动注入 Authorization: Bearer <token>（除 GET /api/v1/health）
 * - 统一解包 Design/01-API-CONTRACT.md 的 { ok, data, error, meta } 信封
 * - 将非 ok 或网络异常标准化为 ApiError
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const config = await getBackendConfig();
  const url = `${config.base_url.replace(/\/$/, '')}${path}`;
  const { method = 'GET', body, formData, signal, skipAuth = false } = options;

  const headers: Record<string, string> = {};
  if (!skipAuth) {
    headers['Authorization'] = `Bearer ${config.token}`;
  }
  if (body !== undefined && !formData) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError({
      status: 0,
      code: 'PROVIDER_UPSTREAM_ERROR',
      message: '无法连接本地引擎服务（请确认后端 Uvicorn 已在 127.0.0.1:18765 启动，或开启 VITE_USE_MOCK=1）',
      retryable: true,
    });
  }

  let payload: ApiEnvelope<T> | null = null;
  try {
    payload = (await response.json()) as ApiEnvelope<T>;
  } catch {
    throw new ApiError({
      status: response.status,
      code: 'INTERNAL_ERROR',
      message: `服务端返回了非 JSON 响应 (HTTP ${response.status})`,
      retryable: response.status >= 500,
    });
  }

  if (!response.ok || !payload.ok) {
    const errInfo = !payload.ok ? payload.error : undefined;
    throw new ApiError({
      status: response.status,
      code: errInfo?.code || (response.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL_ERROR'),
      message: errInfo?.message || `请求失败 (HTTP ${response.status})`,
      details: errInfo?.details,
      retryable: errInfo?.retryable ?? (response.status === 429 || response.status >= 500),
      requestId: payload.meta?.request_id,
    });
  }

  return payload.data;
}

export async function buildAuthorizedUrl(rawPath: string): Promise<{ url: string; token: string }> {
  const config = await getBackendConfig();
  if (
    rawPath.startsWith('blob:') ||
    rawPath.startsWith('data:') ||
    rawPath.startsWith('http://') ||
    rawPath.startsWith('https://')
  ) {
    return { url: rawPath, token: config.token };
  }
  const base = config.base_url.replace(/\/$/, '');
  const normalized = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  return { url: `${base}${normalized}`, token: config.token };
}
