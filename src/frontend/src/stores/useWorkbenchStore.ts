import { create } from 'zustand';
import type { CitationObject, StudioArtifactType, StudioCitation, TreeZone } from '@/api/types';
import type { StudioVisualKind } from '@/components/StudioKindIcon';
import { useStudioStore } from '@/stores/useStudioStore';
import { getExtension } from '@/lib/utils';

export interface WorkbenchTab {
  id: string; // matches documentId, studio draftId, or '__graph__'
  documentId: string;
  title: string;
  zone: TreeZone;
  fileExt: string;
  relPath: string;
  kind?: 'document' | 'studio' | 'graph';
  dirty?: boolean;
  studioType?: StudioArtifactType;
  studioVisualKind?: StudioVisualKind;
  artifactId?: string;
}

export interface TargetCitation extends CitationObject {
  _nonce: number;
}

export interface VisionConfirmStateTarget {
  documentId: string;
  documentName: string;
  scannedPages: number[];
  source?: 'sse' | 'manual';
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
  visionConfirmTarget: VisionConfirmStateTarget | null;
  seenVisionEventKeys: Record<string, boolean>;

  setLeftWidth: (w: number) => void;
  setRightWidth: (w: number) => void;
  setLeftCollapsed: (collapsed: boolean) => void;
  setRightCollapsed: (collapsed: boolean) => void;
  toggleLeftCollapsed: () => void;
  toggleRightCollapsed: () => void;
  setRightTab: (tab: 'ask' | 'studio') => void;
  openDocumentTab: (tab: Omit<WorkbenchTab, 'id'>) => void;
  openGraphTab: () => void;
  replaceTabIdentity: (oldId: string, patch: Partial<WorkbenchTab>) => void;
  renameTabsByPathPrefix: (oldRelPath: string, newRelPath: string) => void;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  setTabDirty: (documentId: string, dirty: boolean) => void;
  toggleSplitView: (tabId?: string) => void;
  jumpToCitation: (citation: CitationObject | StudioCitation) => void;
  clearTargetCitation: () => void;
  openVisionConfirm: (target: VisionConfirmStateTarget) => void;
  closeVisionConfirm: () => void;
  resetForNotebook: () => void;
}

export function toFullCitation(citation: CitationObject | StudioCitation): CitationObject {
  const inferredExt =
    citation.file_ext || getExtension(citation.document_name) || '.pdf';
  return {
    index: citation.index,
    anchor_code: citation.anchor_code || `P.${citation.page_no}`,
    unit_id: citation.unit_id || '',
    document_id: citation.document_id,
    document_name: citation.document_name,
    file_ext: inferredExt,
    page_no: citation.page_no || 1,
    heading_path: citation.heading_path || '',
    bbox: citation.bbox ?? null,
    excerpt: citation.excerpt || '',
  };
}

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  leftWidth: 288,
  rightWidth: 416,
  leftCollapsed: false,
  rightCollapsed: false,
  rightTab: 'ask',
  tabs: [],
  activeTabId: null,
  secondaryTabId: null,
  targetCitation: null,
  visionConfirmTarget: null,
  seenVisionEventKeys: {},

  setLeftWidth: (w) => set({ leftWidth: Math.min(420, Math.max(210, Math.round(w))) }),
  setRightWidth: (w) => set({ rightWidth: Math.min(580, Math.max(320, Math.round(w))) }),
  setLeftCollapsed: (leftCollapsed) => set({ leftCollapsed }),
  setRightCollapsed: (rightCollapsed) => set({ rightCollapsed }),
  toggleLeftCollapsed: () => set((s) => ({ leftCollapsed: !s.leftCollapsed })),
  toggleRightCollapsed: () => set((s) => ({ rightCollapsed: !s.rightCollapsed })),
  setRightTab: (rightTab) => set({ rightTab }),

  openDocumentTab: (doc) =>
    set((s) => {
      const isIncomingDraft = doc.documentId.startsWith('draft_');
      const existing = s.tabs.find((t) => {
        if (t.documentId === doc.documentId) return true;
        if (doc.artifactId && t.artifactId === doc.artifactId) return true;
        const isExistingDraft = t.documentId.startsWith('draft_');
        if (!isIncomingDraft && !isExistingDraft && doc.relPath && t.relPath === doc.relPath && t.zone === doc.zone) {
          return true;
        }
        return false;
      });
      if (existing) {
        return {
          tabs: s.tabs.map((t) =>
            t.id === existing.id
              ? {
                  ...t,
                  title: doc.title || t.title,
                  relPath: doc.relPath || t.relPath,
                  fileExt: doc.fileExt || t.fileExt,
                  studioType: doc.studioType ?? t.studioType,
                  studioVisualKind: doc.studioVisualKind ?? t.studioVisualKind,
                  artifactId: doc.artifactId ?? t.artifactId,
                }
              : t
          ),
          activeTabId: existing.id,
        };
      }
      const next: WorkbenchTab = { ...doc, id: doc.documentId };
      return {
        tabs: [...s.tabs, next],
        activeTabId: next.id,
      };
    }),

  openGraphTab: () =>
    set((s) => {
      const existing = s.tabs.find((t) => t.kind === 'graph' || t.id === '__graph__');
      if (existing) {
        return { activeTabId: existing.id };
      }
      const next: WorkbenchTab = {
        id: '__graph__',
        documentId: '__graph__',
        title: '关系图谱',
        zone: 'notes',
        fileExt: '.graph',
        relPath: '__graph__',
        kind: 'graph',
      };
      return {
        tabs: [...s.tabs, next],
        activeTabId: next.id,
      };
    }),

  replaceTabIdentity: (oldId, patch) =>
    set((s) => {
      const target = s.tabs.find((t) => t.id === oldId || t.documentId === oldId);
      if (!target) return s;
      const nextId = patch.id ?? patch.documentId ?? target.id;
      const nextDocId = patch.documentId ?? nextId;
      // Avoid duplicate tabs if target artifact was already opened
      const duplicate = nextId !== target.id ? s.tabs.find((t) => t.id === nextId) : undefined;
      if (duplicate) {
        const filtered = s.tabs.filter((t) => t.id !== target.id);
        return {
          tabs: filtered.map((t) => (t.id === duplicate.id ? { ...t, ...patch, id: nextId, documentId: nextDocId } : t)),
          activeTabId: s.activeTabId === target.id ? nextId : s.activeTabId,
          secondaryTabId: s.secondaryTabId === target.id ? nextId : s.secondaryTabId,
        };
      }
      return {
        tabs: s.tabs.map((t) =>
          t.id === target.id
            ? {
                ...t,
                ...patch,
                id: nextId,
                documentId: nextDocId,
              }
            : t
        ),
        activeTabId: s.activeTabId === target.id ? nextId : s.activeTabId,
        secondaryTabId: s.secondaryTabId === target.id ? nextId : s.secondaryTabId,
      };
    }),

  renameTabsByPathPrefix: (oldRelPath, newRelPath) =>
    set((s) => {
      const oldPrefix = `${oldRelPath}/`;
      return {
        tabs: s.tabs.map((t) => {
          if (!t.relPath) return t;
          if (t.relPath === oldRelPath || t.relPath.startsWith(oldPrefix)) {
            const updatedRel =
              t.relPath === oldRelPath
                ? newRelPath
                : newRelPath + t.relPath.slice(oldRelPath.length);
            const nextName = updatedRel.split('/').pop() || t.title;
            return {
              ...t,
              relPath: updatedRel,
              title: t.zone === 'studio' ? t.title : nextName,
              fileExt: getExtension(nextName) || t.fileExt,
            };
          }
          return t;
        }),
      };
    }),

  closeTab: (tabId) => {
    const closing = get().tabs.find((t) => t.id === tabId);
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
    });
    // Evict completed non-streaming Studio drafts from RAM once their tab is closed
    if (closing?.zone === 'studio') {
      const studio = useStudioStore.getState();
      const keysToEvict = new Set<string>([tabId]);
      if (closing.artifactId) keysToEvict.add(closing.artifactId);
      for (const key of keysToEvict) {
        if (studio.activeJob?.tabId === key) continue;
        const rep = studio.reportDrafts[key];
        if (rep && rep.phase !== 'streaming') studio.removeReportDraft(key);
        const deck = studio.deckStreams[key];
        if (deck && deck.status !== 'streaming') studio.removeDeckStream(key);
        const cards = studio.cardsStreams[key];
        if (cards && cards.status !== 'streaming') studio.removeCardsStream(key);
        const mm = studio.mindmapStreams[key];
        if (mm && mm.status !== 'streaming') studio.removeMindmapStream(key);
      }
    }
  },

  setActiveTab: (tabId) => set({ activeTabId: tabId }),

  setTabDirty: (documentId, dirty) =>
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.documentId === documentId || t.id === documentId ? { ...t, dirty } : t
      ),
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

  jumpToCitation: (rawCitation) =>
    set((s) => {
      const citation = toFullCitation(rawCitation);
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

  openVisionConfirm: (target) =>
    set((s) => {
      const key = `${target.documentId}:${target.scannedPages.join(',')}`;
      if (target.source === 'sse' && s.seenVisionEventKeys[key]) {
        return s;
      }
      return {
        visionConfirmTarget: target,
        seenVisionEventKeys:
          target.source === 'sse'
            ? { ...s.seenVisionEventKeys, [key]: true }
            : s.seenVisionEventKeys,
      };
    }),

  closeVisionConfirm: () => set({ visionConfirmTarget: null }),

  resetForNotebook: () =>
    set({
      tabs: [],
      activeTabId: null,
      secondaryTabId: null,
      targetCitation: null,
      visionConfirmTarget: null,
      seenVisionEventKeys: {},
      rightTab: 'ask',
    }),
}));
