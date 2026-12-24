import type { QueryClient } from '@tanstack/react-query';
import { fetchSettings } from '@/api/endpoints/settings';
import { ApiError, type SettingsData } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';

export type GuardedModelSlot = 'chat' | 'reasoning';

export function isModelKeyErrorCode(code?: string | null): boolean {
  return code === 'PROVIDER_NOT_CONFIGURED' || code === 'PROVIDER_AUTH_FAILED';
}

export function triggerApiKeyAlertIfMatched(errOrEvent: unknown): boolean {
  if (errOrEvent instanceof ApiError && isModelKeyErrorCode(errOrEvent.code)) {
    const targetTab = errOrEvent.message.includes('槽位') ? 'slots' : 'models';
    useAppStore.getState().showApiKeyAlert({
      code: errOrEvent.code,
      description: errOrEvent.message,
      targetTab,
    });
    return true;
  }

  if (errOrEvent && typeof errOrEvent === 'object') {
    const rec = errOrEvent as { code?: unknown; message?: unknown };
    if (typeof rec.code === 'string' && isModelKeyErrorCode(rec.code)) {
      const msg = typeof rec.message === 'string' ? rec.message : undefined;
      const targetTab = msg?.includes('槽位') ? 'slots' : 'models';
      useAppStore.getState().showApiKeyAlert({
        code: rec.code,
        description: msg,
        targetTab,
      });
      return true;
    }
  }

  return false;
}

export interface ModelOverrideChoice {
  provider_id: string;
  model: string;
}

function isProviderUsable(provider: SettingsData['providers'][number]): boolean {
  return Boolean(provider.has_api_key || !provider.builtin);
}

export function evaluateSettingsModelReadiness(
  settings: SettingsData,
  slot: GuardedModelSlot = 'chat',
  overrideChoice?: ModelOverrideChoice | null
): { ready: true } | { ready: false; description: string; targetTab: 'models' | 'slots' } {
  const providers = settings.providers ?? [];
  const configuredProviders = providers.filter(isProviderUsable);
  if (configuredProviders.length === 0) {
    return {
      ready: false,
      description:
        '检测到您尚未配置任何模型 API Key。请点击下方按钮前往「AI设置」，填入 API Key（如 DeepSeek、小米 MiMo 或 OpenAI）并保存即可使用。',
      targetTab: 'models',
    };
  }

  // If the user explicitly selected a configured model in the live model switcher, validate that target
  if (overrideChoice?.provider_id && overrideChoice?.model) {
    const ovProvider = providers.find((p) => p.id === overrideChoice.provider_id);
    if (ovProvider && isProviderUsable(ovProvider)) {
      return { ready: true };
    }
  }

  const primaryCfg = settings.model_slots?.[slot];
  const fallbackCfg = slot === 'reasoning' ? settings.model_slots?.chat : settings.model_slots?.reasoning;
  const activeSlot = primaryCfg?.provider_id && primaryCfg?.model ? primaryCfg : fallbackCfg;

  if (!activeSlot || !activeSlot.provider_id || !activeSlot.model) {
    return {
      ready: false,
      description:
        '您已配置模型密钥，但尚未在「任务槽位」中指定主对话默认模型。请先绑定一个可用模型后再继续。',
      targetTab: 'slots',
    };
  }

  const provider = providers.find((p) => p.id === activeSlot.provider_id);
  if (!provider || !isProviderUsable(provider)) {
    return {
      ready: false,
      description: `当前默认槽位绑定的厂商「${provider?.name || activeSlot.provider_id}」尚未配置 API Key，请先填入密钥或切换至已配置密钥的模型。`,
      targetTab: 'models',
    };
  }

  return { ready: true };
}

/**
 * Unified preflight guard before Ask / Studio AI requests.
 * Avoids appending fake user bubbles or opening broken draft tabs when API Key is missing.
 */
export async function ensureModelConfigured(
  queryClient: QueryClient,
  slot: GuardedModelSlot = 'chat',
  overrideChoice?: ModelOverrideChoice | null
): Promise<boolean> {
  let settings = queryClient.getQueryData<SettingsData>(['settings']);
  if (!settings) {
    try {
      settings = await queryClient.fetchQuery({
        queryKey: ['settings'],
        queryFn: fetchSettings,
        staleTime: 10_000,
      });
    } catch {
      // If settings fetch itself fails (e.g. offline), let downstream request surface the real error
      return true;
    }
  }

  if (!settings) {
    return true;
  }

  const check = evaluateSettingsModelReadiness(settings, slot, overrideChoice);
  if (!check.ready) {
    useAppStore.getState().showApiKeyAlert({
      code: 'PROVIDER_NOT_CONFIGURED',
      title: '尚未配置大模型 API Key',
      description: check.description,
      targetTab: check.targetTab,
    });
    return false;
  }
  return true;
}
