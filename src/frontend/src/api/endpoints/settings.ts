import { apiRequest } from '@/api/client';
import { getBackendConfig } from '@/api/tauriBridge';
import { getMockAdapter } from '@/api/loadMockAdapter';
import type {
  HealthData,
  ProviderFetchModelsRequest,
  ProviderFetchModelsResponse,
  ProviderSecretResponse,
  ProviderTestRequest,
  ProviderTestResponse,
  SettingsData,
  SettingsUpdatePayload,
  UsageSummary,
} from '@/api/types';

export async function fetchHealth(): Promise<HealthData> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).getHealth();
  return apiRequest<HealthData>('/api/v1/health', { skipAuth: true });
}

export async function fetchSettings(): Promise<SettingsData> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).getSettings();
  return apiRequest<SettingsData>('/api/v1/settings');
}

export async function updateSettings(payload: SettingsUpdatePayload): Promise<SettingsData> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).updateSettings(payload);
  return apiRequest<SettingsData>('/api/v1/settings', { method: 'PUT', body: payload });
}

export async function saveProviderSecret(
  providerId: string,
  apiKey: string
): Promise<ProviderSecretResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).setProviderSecret(providerId, apiKey);
  return apiRequest<ProviderSecretResponse>(
    `/api/v1/providers/${encodeURIComponent(providerId)}/secret`,
    {
      method: 'PUT',
      body: { api_key: apiKey },
    }
  );
}

export async function deleteProviderSecret(providerId: string): Promise<ProviderSecretResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).deleteProviderSecret(providerId);
  return apiRequest<ProviderSecretResponse>(
    `/api/v1/providers/${encodeURIComponent(providerId)}/secret`,
    {
      method: 'DELETE',
    }
  );
}

export async function fetchProviderModels(
  providerId: string,
  payload: ProviderFetchModelsRequest = {}
): Promise<ProviderFetchModelsResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).fetchProviderModels(providerId, payload);
  return apiRequest<ProviderFetchModelsResponse>(
    `/api/v1/providers/${encodeURIComponent(providerId)}/models/fetch`,
    {
      method: 'POST',
      body: {
        api_key_override: payload.api_key_override ?? null,
        base_url_override: payload.base_url_override ?? null,
        persist: payload.persist ?? false,
      },
    }
  );
}

export async function testProviderConnection(
  providerId: string,
  payload: ProviderTestRequest
): Promise<ProviderTestResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).testProvider(providerId, payload);
  return apiRequest<ProviderTestResponse>(
    `/api/v1/providers/${encodeURIComponent(providerId)}/test`,
    {
      method: 'POST',
      body: payload,
    }
  );
}

export async function fetchUsageSummary(params?: {
  notebookId?: string;
  days?: number;
}): Promise<UsageSummary> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).getUsageSummary(params);
  const query = new URLSearchParams();
  if (params?.notebookId) query.set('notebook_id', params.notebookId);
  if (params?.days) query.set('days', String(params.days));
  const qs = query.toString();
  return apiRequest<UsageSummary>(`/api/v1/usage/summary${qs ? `?${qs}` : ''}`);
}
