import { create } from 'zustand';
import type { GroundingMode, ScopeSummary } from '@/api/types';

interface ScopeState {
  selectedSourceIds: string[];
  totalTokens: number;
  recommendedMode: GroundingMode;
  syncFromTree: (selectedSourceIds: string[], summary: ScopeSummary) => void;
  setScope: (
    selectedSourceIds: string[],
    totalTokens: number,
    recommendedMode: GroundingMode
  ) => void;
  reset: () => void;
}

export const useScopeStore = create<ScopeState>((set) => ({
  selectedSourceIds: [],
  totalTokens: 0,
  recommendedMode: 'zero_loss',

  syncFromTree: (selectedSourceIds, summary) =>
    set({
      selectedSourceIds,
      totalTokens: summary.total_tokens,
      recommendedMode: summary.recommended_mode,
    }),

  setScope: (selectedSourceIds, totalTokens, recommendedMode) =>
    set({
      selectedSourceIds,
      totalTokens,
      recommendedMode,
    }),

  reset: () =>
    set({
      selectedSourceIds: [],
      totalTokens: 0,
      recommendedMode: 'zero_loss',
    }),
}));
