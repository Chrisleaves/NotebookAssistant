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

export interface EditorGroup {
  id: string;
  tabs: WorkbenchTab[];
  activeTabId: string | null;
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

export function formatTabDisplayTitle(
  rawTitle: string,
  zone: TreeZone,
  fileExt: string
): string {
  if (zone === 'notes' && fileExt.toLowerCase() === '.md') {
    return rawTitle.replace(/\.md$/i, '');
  }
  return rawTitle;
}

let groupSeq = 1;
function allocateGroupId(existing: EditorGroup[]): string {
  const used = new Set(existing.map((g) => g.id));
  while (used.has(`group-${groupSeq}`)) {
    groupSeq += 1;
  }
  const id = `group-${groupSeq}`;
  groupSeq += 1;
  return id;
}

function createInitialGroups(): EditorGroup[] {
  return [{ id: 'group-0', tabs: [], activeTabId: null }];
}

function normalizeWeights(count: number, current?: number[]): number[] {
  if (count <= 1) return [1];
  if (current && current.length === count) {
    const sum = current.reduce((a, b) => a + b, 0);
    if (sum > 0) return current.map((w) => w / sum);
  }
  return Array.from({ length: count }, () => 1 / count);
}

function syncDerived(groups: EditorGroup[], focusedGroupId: string, weights?: number[]) {
  const safeGroups = groups.length > 0 ? groups : createInitialGroups();
  const validFocused = safeGroups.some((g) => g.id === focusedGroupId)
    ? focusedGroupId
    : safeGroups[0].id;
  const flatTabs = safeGroups.flatMap((g) => g.tabs);
  const primaryActive = safeGroups[0]?.activeTabId ?? null;
  const secondaryActive = safeGroups.length > 1 ? (safeGroups[1]?.activeTabId ?? null) : null;
  const nextWeights = normalizeWeights(safeGroups.length, weights);
  return {
    editorGroups: safeGroups,
    groupWeights: nextWeights,
    splitRatio: nextWeights[0] ?? 0.5,
    focusedGroupId: validFocused,
    tabs: flatTabs,
    activeTabId: primaryActive,
    secondaryTabId: secondaryActive,
  };
}

const EMPTY_CANVAS_STORAGE_KEY = 'na_empty_canvas_notebooks_v1';

function readEmptyCanvasMap(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(EMPTY_CANVAS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function isNotebookEmptyCanvas(notebookId: string): boolean {
  if (!notebookId) return false;
  return Boolean(readEmptyCanvasMap()[notebookId]);
}

export function setNotebookEmptyCanvas(notebookId: string, empty: boolean): void {
  if (!notebookId) return;
  try {
    const map = readEmptyCanvasMap();
    if (empty) {
      map[notebookId] = true;
    } else {
      delete map[notebookId];
    }
    window.localStorage.setItem(EMPTY_CANVAS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors in restricted environments
  }
}

interface WorkbenchState {
  currentNotebookId: string | null;
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  rightTab: 'ask' | 'studio';
  /** VSCode-style independent editor groups (1, 2, 3, ... arbitrary N splits) */
  editorGroups: EditorGroup[];
  groupWeights: number[];
  focusedGroupId: string;
  splitRatio: number;
  /** Mirrored flat views for backwards compatibility */
  tabs: WorkbenchTab[];
  activeTabId: string | null;
  secondaryTabId: string | null;
  targetCitation: TargetCitation | null;
  visionConfirmTarget: VisionConfirmStateTarget | null;
  seenVisionEventKeys: Record<string, boolean>;

  setCurrentNotebookId: (notebookId: string | null) => void;
  setLeftWidth: (w: number) => void;
  setRightWidth: (w: number) => void;
  setLeftCollapsed: (collapsed: boolean) => void;
  setRightCollapsed: (collapsed: boolean) => void;
  toggleLeftCollapsed: () => void;
  toggleRightCollapsed: () => void;
  setRightTab: (tab: 'ask' | 'studio') => void;
  setFocusedGroup: (groupId: string) => void;
  setSplitRatio: (ratio: number) => void;
  resizeGroupPair: (leftIndex: number, leftWeight: number, rightWeight: number) => void;
  openDocumentTab: (tab: Omit<WorkbenchTab, 'id'>, targetGroupId?: string) => void;
  openGraphTab: () => void;
  replaceTabIdentity: (oldId: string, patch: Partial<WorkbenchTab>) => void;
  renameTabsByPathPrefix: (oldRelPath: string, newRelPath: string) => void;
  closeTab: (tabId: string, groupId?: string) => void;
  setActiveTab: (tabId: string, groupId?: string) => void;
  setTabDirty: (documentId: string, dirty: boolean) => void;
  reorderTabInGroup: (
    groupId: string,
    fromTabId: string,
    toTabId: string,
    insertAfter?: boolean
  ) => void;
  moveTabToGroup: (
    tabId: string,
    fromGroupId: string,
    toGroupId: string,
    targetTabId?: string,
    insertAfter?: boolean
  ) => void;
  /** Split a tab out of `groupId` into a new independent window immediately to its right (never closes splits) */
  splitGroup: (groupId: string, tabId?: string) => void;
  splitTabToRight: (tabId: string, fromGroupId: string) => void;
  /** Legacy helper preserved for backwards-compatible callers/tests */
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

function getNormalizedGroups(state: WorkbenchState): EditorGroup[] {
  if (state.tabs.length > 0 && state.editorGroups.every((g) => g.tabs.length === 0)) {
    return [
      {
        id: 'group-0',
        tabs: state.tabs,
        activeTabId: state.activeTabId ?? state.tabs[0]?.id ?? null,
      },
    ];
  }
  return state.editorGroups;
}

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  currentNotebookId: null,
  leftWidth: 282,
  rightWidth: 408,
  leftCollapsed: false,
  rightCollapsed: false,
  rightTab: 'ask',
  editorGroups: createInitialGroups(),
  groupWeights: [1],
  focusedGroupId: 'group-0',
  splitRatio: 0.5,
  tabs: [],
  activeTabId: null,
  secondaryTabId: null,
  targetCitation: null,
  visionConfirmTarget: null,
  seenVisionEventKeys: {},

  setCurrentNotebookId: (currentNotebookId) => set({ currentNotebookId }),
  setLeftWidth: (w) => set({ leftWidth: Math.min(420, Math.max(210, Math.round(w))) }),
  setRightWidth: (w) => set({ rightWidth: Math.min(580, Math.max(320, Math.round(w))) }),
  setLeftCollapsed: (leftCollapsed) => set({ leftCollapsed }),
  setRightCollapsed: (rightCollapsed) => set({ rightCollapsed }),
  toggleLeftCollapsed: () => set((s) => ({ leftCollapsed: !s.leftCollapsed })),
  toggleRightCollapsed: () => set((s) => ({ rightCollapsed: !s.rightCollapsed })),
  setRightTab: (rightTab) => set({ rightTab }),
  setFocusedGroup: (focusedGroupId) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      if (!groups.some((g) => g.id === focusedGroupId)) return s;
      return { focusedGroupId };
    }),
  setSplitRatio: (ratio) =>
    set((s) => {
      const clamped = Math.min(0.75, Math.max(0.25, Number(ratio.toFixed(4))));
      if (s.editorGroups.length === 2) {
        return { splitRatio: clamped, groupWeights: [clamped, 1 - clamped] };
      }
      return { splitRatio: clamped };
    }),
  resizeGroupPair: (leftIndex, leftWeight, _rightWeight) =>
    set((s) => {
      const weights = normalizeWeights(s.editorGroups.length, s.groupWeights);
      if (leftIndex < 0 || leftIndex >= weights.length - 1) return s;
      const pairSum = weights[leftIndex] + weights[leftIndex + 1];
      const minW = Math.min(0.16, pairSum * 0.3);
      const clampedLeft = Math.max(minW, Math.min(pairSum - minW, leftWeight));
      const clampedRight = Math.max(minW, pairSum - clampedLeft);
      const next = [...weights];
      next[leftIndex] = clampedLeft;
      next[leftIndex + 1] = clampedRight;
      return {
        groupWeights: normalizeWeights(next.length, next),
        splitRatio: next[0] ?? 0.5,
      };
    }),

  openDocumentTab: (doc, targetGroupId) => {
    const nbId = get().currentNotebookId;
    if (nbId) setNotebookEmptyCanvas(nbId, false);
    set((s) => {
      const groups = getNormalizedGroups(s);
      const isIncomingDraft = doc.documentId.startsWith('draft_');
      const displayTitle = formatTabDisplayTitle(doc.title, doc.zone, doc.fileExt);

      let foundGroupIdx = -1;
      let existingTab: WorkbenchTab | undefined;
      for (let i = 0; i < groups.length; i++) {
        const hit = groups[i].tabs.find((t) => {
          if (t.documentId === doc.documentId) return true;
          if (doc.artifactId && t.artifactId === doc.artifactId) return true;
          const isExistingDraft = t.documentId.startsWith('draft_');
          if (
            !isIncomingDraft &&
            !isExistingDraft &&
            doc.relPath &&
            t.relPath === doc.relPath &&
            t.zone === doc.zone
          ) {
            return true;
          }
          return false;
        });
        if (hit) {
          foundGroupIdx = i;
          existingTab = hit;
          break;
        }
      }

      if (existingTab && foundGroupIdx >= 0) {
        const hitId = existingTab.id;
        const nextGroups = groups.map((g, idx) =>
          idx === foundGroupIdx
            ? {
                ...g,
                activeTabId: hitId,
                tabs: g.tabs.map((t) =>
                  t.id === hitId
                    ? {
                        ...t,
                        title: displayTitle || t.title,
                        relPath: doc.relPath || t.relPath,
                        fileExt: doc.fileExt || t.fileExt,
                        studioType: doc.studioType ?? t.studioType,
                        studioVisualKind: doc.studioVisualKind ?? t.studioVisualKind,
                        artifactId: doc.artifactId ?? t.artifactId,
                      }
                    : t
                ),
              }
            : g
        );
        return syncDerived(nextGroups, nextGroups[foundGroupIdx].id, s.groupWeights);
      }

      const nextTab: WorkbenchTab = { ...doc, title: displayTitle, id: doc.documentId };
      const destGroupId =
        targetGroupId && groups.some((g) => g.id === targetGroupId)
          ? targetGroupId
          : groups.some((g) => g.id === s.focusedGroupId)
            ? s.focusedGroupId
            : groups[0].id;

      const nextGroups = groups.map((g) =>
        g.id === destGroupId
          ? { ...g, tabs: [...g.tabs, nextTab], activeTabId: nextTab.id }
          : g
      );
      return syncDerived(nextGroups, destGroupId, s.groupWeights);
    });
  },

  openGraphTab: () => {
    const nbId = get().currentNotebookId;
    if (nbId) setNotebookEmptyCanvas(nbId, false);
    set((s) => {
      const groups = getNormalizedGroups(s);
      for (const g of groups) {
        const hit = g.tabs.find((t) => t.kind === 'graph' || t.id === '__graph__');
        if (hit) {
          const nextGroups = groups.map((grp) =>
            grp.id === g.id ? { ...grp, activeTabId: hit.id } : grp
          );
          return syncDerived(nextGroups, g.id, s.groupWeights);
        }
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
      const destId = groups.some((g) => g.id === s.focusedGroupId)
        ? s.focusedGroupId
        : groups[0].id;
      const nextGroups = groups.map((g) =>
        g.id === destId ? { ...g, tabs: [...g.tabs, next], activeTabId: next.id } : g
      );
      return syncDerived(nextGroups, destId, s.groupWeights);
    });
  },

  replaceTabIdentity: (oldId, patch) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      let target: WorkbenchTab | undefined;
      for (const g of groups) {
        const hit = g.tabs.find((t) => t.id === oldId || t.documentId === oldId);
        if (hit) {
          target = hit;
          break;
        }
      }
      if (!target) return s;

      const nextId = patch.id ?? patch.documentId ?? target.id;
      const nextDocId = patch.documentId ?? nextId;
      const duplicateExists =
        nextId !== target.id && groups.some((g) => g.tabs.some((t) => t.id === nextId));

      const nextGroups = groups
        .map((g) => {
          if (duplicateExists) {
            const filtered = g.tabs.filter((t) => t.id !== target!.id);
            const updated = filtered.map((t) =>
              t.id === nextId ? { ...t, ...patch, id: nextId, documentId: nextDocId } : t
            );
            const nextActive =
              g.activeTabId === target!.id
                ? updated.some((t) => t.id === nextId)
                  ? nextId
                  : updated[0]?.id ?? null
                : g.activeTabId;
            return { ...g, tabs: updated, activeTabId: nextActive };
          }
          const updated = g.tabs.map((t) =>
            t.id === target!.id
              ? { ...t, ...patch, id: nextId, documentId: nextDocId }
              : t
          );
          const nextActive = g.activeTabId === target!.id ? nextId : g.activeTabId;
          return { ...g, tabs: updated, activeTabId: nextActive };
        })
        .filter((g, idx, arr) => arr.length === 1 || g.tabs.length > 0 || idx === 0);

      return syncDerived(nextGroups, s.focusedGroupId);
    }),

  renameTabsByPathPrefix: (oldRelPath, newRelPath) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      const oldPrefix = `${oldRelPath}/`;
      const nextGroups = groups.map((g) => ({
        ...g,
        tabs: g.tabs.map((t) => {
          if (!t.relPath) return t;
          if (t.relPath === oldRelPath || t.relPath.startsWith(oldPrefix)) {
            const updatedRel =
              t.relPath === oldRelPath
                ? newRelPath
                : newRelPath + t.relPath.slice(oldRelPath.length);
            const rawName = updatedRel.split('/').pop() || t.title;
            const nextExt = getExtension(rawName) || t.fileExt;
            const nextTitle =
              t.zone === 'studio' ? t.title : formatTabDisplayTitle(rawName, t.zone, nextExt);
            return {
              ...t,
              relPath: updatedRel,
              title: nextTitle,
              fileExt: nextExt,
            };
          }
          return t;
        }),
      }));
      return syncDerived(nextGroups, s.focusedGroupId, s.groupWeights);
    }),

  closeTab: (tabId, groupId) => {
    const groups = getNormalizedGroups(get());
    let closing: WorkbenchTab | undefined;
    for (const g of groups) {
      if (groupId && g.id !== groupId) continue;
      const hit = g.tabs.find((t) => t.id === tabId);
      if (hit) {
        closing = hit;
        break;
      }
    }

    set((s) => {
      const curGroups = getNormalizedGroups(s);
      const curWeights = normalizeWeights(curGroups.length, s.groupWeights);
      const updated = curGroups.map((g) => {
        if (groupId && g.id !== groupId) return g;
        const idx = g.tabs.findIndex((t) => t.id === tabId);
        if (idx < 0) return g;
        const nextTabs = g.tabs.filter((t) => t.id !== tabId);
        let nextActive = g.activeTabId;
        if (g.activeTabId === tabId) {
          const fallback = nextTabs[Math.max(0, idx - 1)] || nextTabs[0] || null;
          nextActive = fallback ? fallback.id : null;
        }
        return { ...g, tabs: nextTabs, activeTabId: nextActive };
      });

      // Only remove a split group once ALL tabs inside it are closed
      const surviving: EditorGroup[] = [];
      const survivingWeights: number[] = [];
      updated.forEach((g, idx) => {
        if (g.tabs.length > 0) {
          surviving.push(g);
          survivingWeights.push(curWeights[idx] ?? 1);
        }
      });

      if (surviving.length === 0) {
        if (s.currentNotebookId) {
          setNotebookEmptyCanvas(s.currentNotebookId, true);
        }
        return syncDerived(createInitialGroups(), 'group-0', [1]);
      }
      return syncDerived(surviving, s.focusedGroupId, survivingWeights);
    });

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

  setActiveTab: (tabId, groupId) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      const targetGroup =
        (groupId ? groups.find((g) => g.id === groupId) : null) ??
        groups.find((g) => g.tabs.some((t) => t.id === tabId));
      if (!targetGroup) return s;
      const nextGroups = groups.map((g) =>
        g.id === targetGroup.id ? { ...g, activeTabId: tabId } : g
      );
      return syncDerived(nextGroups, targetGroup.id, s.groupWeights);
    }),

  setTabDirty: (documentId, dirty) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      const nextGroups = groups.map((g) => ({
        ...g,
        tabs: g.tabs.map((t) =>
          t.documentId === documentId || t.id === documentId ? { ...t, dirty } : t
        ),
      }));
      return syncDerived(nextGroups, s.focusedGroupId, s.groupWeights);
    }),

  reorderTabInGroup: (groupId, fromTabId, toTabId, insertAfter = false) =>
    set((s) => {
      if (fromTabId === toTabId) return s;
      const groups = getNormalizedGroups(s);
      const nextGroups = groups.map((g) => {
        if (g.id !== groupId) return g;
        const fromIdx = g.tabs.findIndex((t) => t.id === fromTabId);
        const toIdx = g.tabs.findIndex((t) => t.id === toTabId);
        if (fromIdx < 0 || toIdx < 0) return g;
        const copy = [...g.tabs];
        const [moved] = copy.splice(fromIdx, 1);
        let insertIdx = copy.findIndex((t) => t.id === toTabId);
        if (insertIdx < 0) {
          copy.push(moved);
        } else {
          if (insertAfter) insertIdx += 1;
          copy.splice(insertIdx, 0, moved);
        }
        return { ...g, tabs: copy };
      });
      return syncDerived(nextGroups, groupId, s.groupWeights);
    }),

  moveTabToGroup: (tabId, fromGroupId, toGroupId, targetTabId, insertAfter = false) =>
    set((s) => {
      if (fromGroupId === toGroupId) {
        if (targetTabId && targetTabId !== tabId) {
          get().reorderTabInGroup(toGroupId, tabId, targetTabId, insertAfter);
        }
        return get();
      }
      const groups = getNormalizedGroups(s);
      const curWeights = normalizeWeights(groups.length, s.groupWeights);
      const srcGroup = groups.find((g) => g.id === fromGroupId);
      const dstGroup = groups.find((g) => g.id === toGroupId);
      if (!srcGroup || !dstGroup) return s;

      const srcIdx = srcGroup.tabs.findIndex((t) => t.id === tabId);
      if (srcIdx < 0) return s;
      const movingTab = srcGroup.tabs[srcIdx];

      const nextSrcTabs = srcGroup.tabs.filter((t) => t.id !== tabId);
      const nextSrcActive =
        srcGroup.activeTabId === tabId
          ? (nextSrcTabs[Math.max(0, srcIdx - 1)] || nextSrcTabs[0] || null)?.id ?? null
          : srcGroup.activeTabId;

      const nextDstTabs = dstGroup.tabs.filter((t) => t.id !== tabId);
      if (targetTabId) {
        let idx = nextDstTabs.findIndex((t) => t.id === targetTabId);
        if (idx >= 0) {
          if (insertAfter) idx += 1;
          nextDstTabs.splice(idx, 0, movingTab);
        } else {
          nextDstTabs.push(movingTab);
        }
      } else {
        nextDstTabs.push(movingTab);
      }

      const updated = groups.map((g) => {
        if (g.id === fromGroupId) return { ...g, tabs: nextSrcTabs, activeTabId: nextSrcActive };
        if (g.id === toGroupId) return { ...g, tabs: nextDstTabs, activeTabId: movingTab.id };
        return g;
      });

      const surviving: EditorGroup[] = [];
      const survivingWeights: number[] = [];
      updated.forEach((g, idx) => {
        if (g.tabs.length > 0) {
          surviving.push(g);
          survivingWeights.push(curWeights[idx] ?? 1);
        }
      });

      return syncDerived(surviving, toGroupId, survivingWeights);
    }),

  splitGroup: (groupId, tabId) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      const curWeights = normalizeWeights(groups.length, s.groupWeights);
      const srcIdx = groups.findIndex((g) => g.id === groupId);
      if (srcIdx < 0) return s;
      const src = groups[srcIdx];
      if (src.tabs.length < 2) return s;

      // Pick specified tab or nearest non-active tab so the group's primary active tab stays mounted
      const splitCandidate =
        (tabId ? src.tabs.find((t) => t.id === tabId) : null) ??
        src.tabs.find((t) => t.id !== src.activeTabId);
      if (!splitCandidate) return s;

      const remaining = src.tabs.filter((t) => t.id !== splitCandidate.id);
      const nextSrcActive =
        src.activeTabId === splitCandidate.id
          ? remaining[0]?.id ?? null
          : src.activeTabId;
      const newGroupId = allocateGroupId(groups);
      const newGroup: EditorGroup = {
        id: newGroupId,
        tabs: [splitCandidate],
        activeTabId: splitCandidate.id,
      };

      const nextGroups = [...groups];
      nextGroups[srcIdx] = { ...src, tabs: remaining, activeTabId: nextSrcActive };
      nextGroups.splice(srcIdx + 1, 0, newGroup);

      const srcW = curWeights[srcIdx] ?? 1 / groups.length;
      const nextWeights = [...curWeights];
      nextWeights[srcIdx] = srcW / 2;
      nextWeights.splice(srcIdx + 1, 0, srcW / 2);

      return syncDerived(nextGroups, newGroupId, nextWeights);
    }),

  splitTabToRight: (tabId, fromGroupId) => {
    get().splitGroup(fromGroupId, tabId);
  },

  toggleSplitView: (tabId) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      if (groups.length > 1 && !tabId) {
        const mergedTabs = groups.flatMap((g) => g.tabs);
        const primaryActive = groups[0].activeTabId ?? mergedTabs[0]?.id ?? null;
        return syncDerived(
          [{ id: groups[0].id, tabs: mergedTabs, activeTabId: primaryActive }],
          groups[0].id,
          [1]
        );
      }
      // Split first group with >= 2 tabs
      const splittable = groups.find((g) => g.tabs.length >= 2);
      if (!splittable) return s;
      const curWeights = normalizeWeights(groups.length, s.groupWeights);
      const srcIdx = groups.findIndex((g) => g.id === splittable.id);
      const splitCandidate =
        (tabId ? splittable.tabs.find((t) => t.id === tabId) : null) ??
        splittable.tabs.find((t) => t.id !== splittable.activeTabId);
      if (!splitCandidate) return s;

      const remaining = splittable.tabs.filter((t) => t.id !== splitCandidate.id);
      const nextSrcActive =
        splittable.activeTabId === splitCandidate.id
          ? remaining[0]?.id ?? null
          : splittable.activeTabId;
      const newGroupId = allocateGroupId(groups);
      const nextGroups = [...groups];
      nextGroups[srcIdx] = { ...splittable, tabs: remaining, activeTabId: nextSrcActive };
      nextGroups.splice(srcIdx + 1, 0, {
        id: newGroupId,
        tabs: [splitCandidate],
        activeTabId: splitCandidate.id,
      });

      const srcW = curWeights[srcIdx] ?? 1 / groups.length;
      const nextWeights = [...curWeights];
      nextWeights[srcIdx] = srcW / 2;
      nextWeights.splice(srcIdx + 1, 0, srcW / 2);
      return syncDerived(nextGroups, newGroupId, nextWeights);
    }),

  jumpToCitation: (rawCitation) => {
    const nbId = get().currentNotebookId;
    if (nbId) setNotebookEmptyCanvas(nbId, false);
    set((s) => {
      const groups = getNormalizedGroups(s);
      const citation = toFullCitation(rawCitation);

      for (const g of groups) {
        const hit = g.tabs.find((t) => t.documentId === citation.document_id);
        if (hit) {
          const nextGroups = groups.map((grp) =>
            grp.id === g.id ? { ...grp, activeTabId: hit.id } : grp
          );
          return {
            ...syncDerived(nextGroups, g.id, s.groupWeights),
            targetCitation: { ...citation, _nonce: Date.now() },
          };
        }
      }

      const newTab: WorkbenchTab = {
        id: citation.document_id,
        documentId: citation.document_id,
        title: citation.document_name,
        zone: 'sources' as TreeZone,
        fileExt: citation.file_ext,
        relPath: `sources/${citation.document_name}`,
      };
      const destId = groups.some((g) => g.id === s.focusedGroupId)
        ? s.focusedGroupId
        : groups[0].id;
      const nextGroups = groups.map((g) =>
        g.id === destId
          ? { ...g, tabs: [...g.tabs, newTab], activeTabId: newTab.id }
          : g
      );
      return {
        ...syncDerived(nextGroups, destId, s.groupWeights),
        targetCitation: { ...citation, _nonce: Date.now() },
      };
    });
  },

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

  resetForNotebook: () => {
    groupSeq = 1;
    set({
      editorGroups: createInitialGroups(),
      groupWeights: [1],
      focusedGroupId: 'group-0',
      splitRatio: 0.5,
      tabs: [],
      activeTabId: null,
      secondaryTabId: null,
      targetCitation: null,
      visionConfirmTarget: null,
      seenVisionEventKeys: {},
      rightTab: 'ask',
    });
  },
}));
