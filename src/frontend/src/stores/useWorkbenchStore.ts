import { create } from 'zustand';
import type { CitationObject, TreeZone } from '@/api/types';

export interface WorkbenchTab {
  id: string; // matches documentId
  documentId: string;
  title: string;
  zone: TreeZone;
  fileExt: string;
  relPath: string;
  dirty?: boolean;
}

export interface TargetCitation extends CitationObject {
  _nonce: number;
}

interface WorkbenchState {
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  rightTab: 'ask' | 'studio';
  tabs: WorkbenchTab[];
  activeTabId: string | null;
  secondaryTabId: string | null;
  targetCitation: TargetCitation | null;

  setLeftWidth: (w: number) => void;
  setRightWidth: (w: number) => void;
  toggleLeftCollapsed: () => void;
  toggleRightCollapsed: () => void;
  setRightTab: (tab: 'ask' | 'studio') => void;
  openDocumentTab: (tab: Omit<WorkbenchTab, 'id'>) => void;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  setTabDirty: (documentId: string, dirty: boolean) => void;
  toggleSplitView: (tabId?: string) => void;
  jumpToCitation: (citation: CitationObject) => void;
  clearTargetCitation: () => void;
  resetForNotebook: () => void;
}

export const useWorkbenchStore = create<WorkbenchState>((set) => ({
  leftWidth: 268,
  rightWidth: 396,
  leftCollapsed: false,
  rightCollapsed: false,
  rightTab: 'ask',
  tabs: [],
  activeTabId: null,
  secondaryTabId: null,
  targetCitation: null,

  setLeftWidth: (w) => set({ leftWidth: Math.min(420, Math.max(210, Math.round(w))) }),
  setRightWidth: (w) => set({ rightWidth: Math.min(580, Math.max(320, Math.round(w))) }),
  toggleLeftCollapsed: () => set((s) => ({ leftCollapsed: !s.leftCollapsed })),
  toggleRightCollapsed: () => set((s) => ({ rightCollapsed: !s.rightCollapsed })),
  setRightTab: (rightTab) => set({ rightTab }),

  openDocumentTab: (doc) =>
    set((s) => {
      const existing = s.tabs.find((t) => t.documentId === doc.documentId);
      if (existing) {
        return { activeTabId: existing.id };
      }
      const next: WorkbenchTab = { ...doc, id: doc.documentId };
      return {
        tabs: [...s.tabs, next],
        activeTabId: next.id,
      };
    }),

  closeTab: (tabId) =>
    set((s) => {
      const idx = s.tabs.findIndex((t) => t.id === tabId);
      const nextTabs = s.tabs.filter((t) => t.id !== tabId);
      let nextActive = s.activeTabId;
      if (s.activeTabId === tabId) {
        const fallback = nextTabs[Math.max(0, idx - 1)] || nextTabs[0] || null;
        nextActive = fallback ? fallback.id : null;
      }
      const nextSecondary = s.secondaryTabId === tabId ? null : s.secondaryTabId;
      return {
        tabs: nextTabs,
        activeTabId: nextActive,
        secondaryTabId: nextSecondary,
      };
    }),

  setActiveTab: (tabId) => set({ activeTabId: tabId }),

  setTabDirty: (documentId, dirty) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.documentId === documentId ? { ...t, dirty } : t)),
    })),

  toggleSplitView: (tabId) =>
    set((s) => {
      if (s.secondaryTabId && !tabId) {
        return { secondaryTabId: null };
      }
      if (tabId) {
        return { secondaryTabId: s.secondaryTabId === tabId ? null : tabId };
      }
      const other = s.tabs.find((t) => t.id !== s.activeTabId);
      return { secondaryTabId: other ? other.id : null };
    }),

  jumpToCitation: (citation) =>
    set((s) => {
      const existing = s.tabs.find((t) => t.documentId === citation.document_id);
      const nextTabs = existing
        ? s.tabs
        : [
            ...s.tabs,
            {
              id: citation.document_id,
              documentId: citation.document_id,
              title: citation.document_name,
              zone: 'sources' as TreeZone,
              fileExt: citation.file_ext,
              relPath: `sources/${citation.document_name}`,
            },
          ];
      return {
        tabs: nextTabs,
        activeTabId: citation.document_id,
        targetCitation: { ...citation, _nonce: Date.now() },
      };
    }),

  clearTargetCitation: () => set({ targetCitation: null }),

  resetForNotebook: () =>
    set({
      tabs: [],
      activeTabId: null,
      secondaryTabId: null,
      targetCitation: null,
      rightTab: 'ask',
    }),
}));
