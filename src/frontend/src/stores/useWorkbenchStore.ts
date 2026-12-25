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

function createInitialGroups(): EditorGroup[] {
  return [{ id: 'group-0', tabs: [], activeTabId: null }];
}

function syncDerived(groups: EditorGroup[], focusedGroupId: string) {
  const safeGroups = groups.length > 0 ? groups : createInitialGroups();
  const validFocused = safeGroups.some((g) => g.id === focusedGroupId)
    ? focusedGroupId
    : safeGroups[0].id;
  const flatTabs = safeGroups.flatMap((g) => g.tabs);
  const primaryActive = safeGroups[0]?.activeTabId ?? null;
  const secondaryActive = safeGroups.length > 1 ? (safeGroups[1]?.activeTabId ?? null) : null;
  return {
    editorGroups: safeGroups,
    focusedGroupId: validFocused,
    tabs: flatTabs,
    activeTabId: primaryActive,
    secondaryTabId: secondaryActive,
  };
}

interface WorkbenchState {
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  rightTab: 'ask' | 'studio';
  /** VSCode-style independent editor groups (1 in single mode, 2 in split mode) */
  editorGroups: EditorGroup[];
  focusedGroupId: string;
  splitRatio: number;
  /** Mirrored flat views for backwards compatibility */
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
  setFocusedGroup: (groupId: string) => void;
  setSplitRatio: (ratio: number) => void;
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
  splitTabToRight: (tabId: string, fromGroupId: string) => void;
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
  // Support tests that call useWorkbenchStore.setState({ tabs: [...] }) directly
  if (
    state.tabs.length > 0 &&
    state.editorGroups.every((g) => g.tabs.length === 0)
  ) {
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
  leftWidth: 276,
  rightWidth: 408,
  leftCollapsed: false,
  rightCollapsed: false,
  rightTab: 'ask',
  editorGroups: createInitialGroups(),
  focusedGroupId: 'group-0',
  splitRatio: 0.5,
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
  setFocusedGroup: (focusedGroupId) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      if (!groups.some((g) => g.id === focusedGroupId)) return s;
      return { focusedGroupId };
    }),
  setSplitRatio: (ratio) =>
    set({ splitRatio: Math.min(0.75, Math.max(0.25, Number(ratio.toFixed(4)))) }),

  openDocumentTab: (doc, targetGroupId) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      const isIncomingDraft = doc.documentId.startsWith('draft_');
      const displayTitle = formatTabDisplayTitle(doc.title, doc.zone, doc.fileExt);

      // Find if already open in ANY group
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
        return syncDerived(nextGroups, nextGroups[foundGroupIdx].id);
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
      return syncDerived(nextGroups, destGroupId);
    }),

  openGraphTab: () =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      for (const g of groups) {
        const hit = g.tabs.find((t) => t.kind === 'graph' || t.id === '__graph__');
        if (hit) {
          const nextGroups = groups.map((grp) =>
            grp.id === g.id ? { ...grp, activeTabId: hit.id } : grp
          );
          return syncDerived(nextGroups, g.id);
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
      return syncDerived(nextGroups, destId);
    }),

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
      return syncDerived(nextGroups, s.focusedGroupId);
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

      // Collapse empty pane automatically when in split mode
      const nonEmpty = updated.filter((g) => g.tabs.length > 0);
      const finalGroups =
        nonEmpty.length === 0
          ? createInitialGroups()
          : nonEmpty.length === 1
            ? [{ ...nonEmpty[0], id: 'group-0' }]
            : nonEmpty;

      return syncDerived(finalGroups, s.focusedGroupId);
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
      return syncDerived(nextGroups, targetGroup.id);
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
      return syncDerived(nextGroups, s.focusedGroupId);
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
      return syncDerived(nextGroups, groupId);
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

      const nonEmpty = updated.filter((g) => g.tabs.length > 0);
      const finalGroups =
        nonEmpty.length === 1 ? [{ ...nonEmpty[0], id: 'group-0' }] : nonEmpty;
      const nextFocus =
        finalGroups.length === 1 ? 'group-0' : toGroupId;
      return syncDerived(finalGroups, nextFocus);
    }),

  splitTabToRight: (tabId, fromGroupId) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      const src = groups.find((g) => g.id === fromGroupId);
      if (!src || src.tabs.length < 2) return s;
      const idx = src.tabs.findIndex((t) => t.id === tabId);
      if (idx < 0) return s;
      const movingTab = src.tabs[idx];

      if (groups.length >= 2) {
        const other = groups.find((g) => g.id !== fromGroupId);
        if (!other) return s;
        // Delegate to move logic inline
        const nextSrcTabs = src.tabs.filter((t) => t.id !== tabId);
        const nextSrcActive =
          src.activeTabId === tabId
            ? (nextSrcTabs[Math.max(0, idx - 1)] || nextSrcTabs[0] || null)?.id ?? null
            : src.activeTabId;
        const nextGroups = groups.map((g) => {
          if (g.id === fromGroupId) return { ...g, tabs: nextSrcTabs, activeTabId: nextSrcActive };
          if (g.id === other.id) {
            return {
              ...g,
              tabs: [...g.tabs.filter((t) => t.id !== tabId), movingTab],
              activeTabId: movingTab.id,
            };
          }
          return g;
        });
        return syncDerived(nextGroups, other.id);
      }

      const nextLeftTabs = src.tabs.filter((t) => t.id !== tabId);
      const nextLeftActive =
        src.activeTabId === tabId
          ? (nextLeftTabs[Math.max(0, idx - 1)] || nextLeftTabs[0] || null)?.id ?? null
          : src.activeTabId;
      const nextGroups: EditorGroup[] = [
        { id: 'group-0', tabs: nextLeftTabs, activeTabId: nextLeftActive },
        { id: 'group-1', tabs: [movingTab], activeTabId: movingTab.id },
      ];
      return syncDerived(nextGroups, 'group-1');
    }),

  toggleSplitView: (tabId) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      // Merge back into single group when already split and no explicit target tab
      if (groups.length > 1 && !tabId) {
        const mergedTabs = groups.flatMap((g) => g.tabs);
        const primaryActive = groups[0].activeTabId ?? mergedTabs[0]?.id ?? null;
        return syncDerived(
          [{ id: 'group-0', tabs: mergedTabs, activeTabId: primaryActive }],
          'group-0'
        );
      }

      if (groups.length > 1 && tabId) {
        // If target tab is already active in group-1, merge back; else activate it in group-1
        const rightGroup = groups[1];
        if (rightGroup.activeTabId === tabId) {
          const mergedTabs = groups.flatMap((g) => g.tabs);
          return syncDerived(
            [{ id: 'group-0', tabs: mergedTabs, activeTabId: groups[0].activeTabId }],
            'group-0'
          );
        }
        const inLeft = groups[0].tabs.find((t) => t.id === tabId);
        if (inLeft && groups[0].tabs.length > 1) {
          const nextLeftTabs = groups[0].tabs.filter((t) => t.id !== tabId);
          const nextLeftActive =
            groups[0].activeTabId === tabId
              ? nextLeftTabs[0]?.id ?? null
              : groups[0].activeTabId;
          return syncDerived(
            [
              { id: 'group-0', tabs: nextLeftTabs, activeTabId: nextLeftActive },
              {
                id: 'group-1',
                tabs: [...rightGroup.tabs, inLeft],
                activeTabId: inLeft.id,
              },
            ],
            'group-1'
          );
        }
        return s;
      }

      // Single group -> split into 2 independent VSCode-style groups, keeping group-0's active tab mounted
      const single = groups[0];
      if (!single || single.tabs.length < 2) return s;
      const splitCandidate =
        (tabId ? single.tabs.find((t) => t.id === tabId) : null) ??
        single.tabs.find((t) => t.id !== single.activeTabId);
      if (!splitCandidate) return s;

      const remainingLeft = single.tabs.filter((t) => t.id !== splitCandidate.id);
      const nextLeftActive =
        single.activeTabId === splitCandidate.id
          ? remainingLeft[0]?.id ?? null
          : single.activeTabId;

      return syncDerived(
        [
          { id: 'group-0', tabs: remainingLeft, activeTabId: nextLeftActive },
          { id: 'group-1', tabs: [splitCandidate], activeTabId: splitCandidate.id },
        ],
        'group-1'
      );
    }),

  jumpToCitation: (rawCitation) =>
    set((s) => {
      const groups = getNormalizedGroups(s);
      const citation = toFullCitation(rawCitation);

      // Check if source doc is already open in any group
      for (const g of groups) {
        const hit = g.tabs.find((t) => t.documentId === citation.document_id);
        if (hit) {
          const nextGroups = groups.map((grp) =>
            grp.id === g.id ? { ...grp, activeTabId: hit.id } : grp
          );
          return {
            ...syncDerived(nextGroups, g.id),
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
        ...syncDerived(nextGroups, destId),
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
      editorGroups: createInitialGroups(),
      focusedGroupId: 'group-0',
      splitRatio: 0.5,
      tabs: [],
      activeTabId: null,
      secondaryTabId: null,
      targetCitation: null,
      visionConfirmTarget: null,
      seenVisionEventKeys: {},
      rightTab: 'ask',
    }),
}));
