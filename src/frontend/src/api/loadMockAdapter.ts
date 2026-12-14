import type { mockAdapter as MockAdapterType } from '@/api/mockAdapter';

let cachedMockAdapter: typeof MockAdapterType | null = null;
let inflightPromise: Promise<typeof MockAdapterType> | null = null;

/**
 * Dynamically imports the mock adapter only when VITE_USE_MOCK=1 is enabled,
 * keeping production bundles free of the standalone mock data engine.
 */
export async function getMockAdapter(): Promise<typeof MockAdapterType> {
  if (cachedMockAdapter) return cachedMockAdapter;
  if (!inflightPromise) {
    inflightPromise = import('@/api/mockAdapter').then((m) => {
      cachedMockAdapter = m.mockAdapter;
      return m.mockAdapter;
    });
  }
  return inflightPromise;
}
