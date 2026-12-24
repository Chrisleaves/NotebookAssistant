import type { mockAdapter as MockAdapterType } from '@/api/mockAdapter';

let cachedMockAdapter: typeof MockAdapterType | null = null;
let inflightPromise: Promise<typeof MockAdapterType> | null = null;

/**
 * Dynamically imports the mock adapter ONLY when VITE_USE_MOCK=1 or running under Vitest,
 * enabling Rollup to eliminate the ~97 KB mock engine completely from production dist/ bundles.
 */
export async function getMockAdapter(): Promise<typeof MockAdapterType> {
  if (import.meta.env.MODE !== 'test' && import.meta.env.VITE_USE_MOCK !== '1') {
    throw new Error('Mock adapter is stripped from production builds.');
  }
  if (cachedMockAdapter) return cachedMockAdapter;
  if (!inflightPromise) {
    inflightPromise = import('@/api/mockAdapter').then((m) => {
      cachedMockAdapter = m.mockAdapter;
      return m.mockAdapter;
    });
  }
  return inflightPromise;
}
