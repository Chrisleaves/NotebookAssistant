import { create } from 'zustand';
import type {
  CardItem,
  CardsMode,
  CardsSchema,
  CitationObject,
  CriticReport,
  DeckSchema,
  DeckSlide,
  DeckThemePreset,
  MindmapNode,
  MindmapSchema,
  ReportOutlineSection,
  StudioArtifactType,
} from '@/api/types';

export interface ReportDraftState {
  tabId: string;
  phase: 'outline' | 'streaming' | 'ready' | 'error';
  outlineId: string;
  title: string;
  instruction: string;
  sourceIds: string[];
  strictVerify: boolean;
  sections: ReportOutlineSection[];
  streamedContent: string;
  headingCount: number;
  headingTail: string;
  citations: CitationObject[];
  criticReport: CriticReport | null;
  stageDetail: string;
  progress: number;
  artifactId?: string;
  relPath?: string;
  error?: string;
}

export interface DeckStreamState {
  tabId: string;
  status: 'streaming' | 'ready' | 'error';
  deck: DeckSchema;
  expectedSlides: number;
  stageDetail: string;
  artifactId?: string;
  relPath?: string;
  error?: string;
}

export interface CardsStreamState {
  tabId: string;
  status: 'streaming' | 'ready' | 'error';
  cards: CardsSchema;
  expectedCount: number;
  stageDetail: string;
  artifactId?: string;
  relPath?: string;
  error?: string;
}

export interface MindmapStreamState {
  tabId: string;
  status: 'streaming' | 'ready' | 'error';
  mindmap: MindmapSchema;
  expectedCount: number;
  receivedBranches: number;
  stageDetail: string;
  artifactId?: string;
  relPath?: string;
  error?: string;
}

export interface MindmapViewState {
  collapsedMap: Record<string, boolean>;
  zoom: number;
  pan: { x: number; y: number };
  selectedNodeId: string | null;
}

export interface ActiveStudioJob {
  tabId: string;
  type: StudioArtifactType;
  typeLabel?: string;
  title: string;
  stageDetail: string;
  current: number;
  total: number;
  abortController: AbortController;
}

function insertMindmapNode(
  root: MindmapNode,
  node: MindmapNode,
  parentId?: string | null
): MindmapNode {
  if (node.id === root.id) {
    return node;
  }
  if (!parentId || parentId === root.id) {
    const exists = root.children.some((c) => c.id === node.id);
    return {
      ...root,
      children: exists
        ? root.children.map((c) => (c.id === node.id ? node : c))
        : [...root.children, node],
    };
  }
  let matched = false;
  const walk = (curr: MindmapNode): MindmapNode => {
    if (curr.id === parentId) {
      matched = true;
      const exists = curr.children.some((c) => c.id === node.id);
      return {
        ...curr,
        children: exists
          ? curr.children.map((c) => (c.id === node.id ? node : c))
          : [...curr.children, node],
      };
    }
    return {
      ...curr,
      children: curr.children.map(walk),
    };
  };
  const next = walk(root);
  if (!matched) {
    return { ...next, children: [...next.children, node] };
  }
  return next;
}

interface StudioState {
  activeJob: ActiveStudioJob | null;
  unseenArtifactIds: string[];
  preferredPptxTemplateId: string | null;
  reportDrafts: Record<string, ReportDraftState>;
  deckStreams: Record<string, DeckStreamState>;
  cardsStreams: Record<string, CardsStreamState>;
  mindmapStreams: Record<string, MindmapStreamState>;
  mindmapViewStates: Record<string, MindmapViewState>;

  setPreferredPptxTemplateId: (templateId: string | null) => void;
  saveMindmapViewState: (key: string, viewState: MindmapViewState) => void;
  markArtifactUnseen: (artifactId: string) => void;
  markArtifactSeen: (artifactId: string) => void;
  startBackgroundJob: (job: ActiveStudioJob) => void;
  updateActiveJob: (
    tabId: string,
    patch: Partial<Pick<ActiveStudioJob, 'stageDetail' | 'current' | 'total' | 'title'>>
  ) => void;
  clearActiveJob: (tabId?: string) => void;

  // Report two-stage lifecycle
  initReportOutline: (params: {
    tabId: string;
    outlineId: string;
    title: string;
    instruction: string;
    sourceIds: string[];
    strictVerify: boolean;
    sections: ReportOutlineSection[];
  }) => void;
  updateReportOutline: (
    tabId: string,
    patch: Partial<Pick<ReportDraftState, 'title' | 'sections' | 'strictVerify'>>
  ) => void;
  startReportStream: (tabId: string, controller: AbortController) => void;
  appendReportToken: (tabId: string, delta: string) => void;
  setReportStage: (tabId: string, detail: string, progress?: number) => void;
  setReportCitations: (tabId: string, citations: CitationObject[]) => void;
  setReportCritic: (tabId: string, critic: CriticReport) => void;
  finishReportStream: (tabId: string, artifactId: string, relPath: string) => void;
  failReportStream: (tabId: string, message: string) => void;
  returnReportToOutline: (tabId: string) => void;
  removeReportDraft: (tabId: string) => void;

  // Deck stream lifecycle
  startDeckStream: (params: {
    tabId: string;
    title: string;
    audience: string;
    themePreset: DeckThemePreset;
    sourceIds: string[];
    expectedSlides: number;
    controller: AbortController;
  }) => void;
  setDeckStage: (tabId: string, detail: string) => void;
  appendDeckSlide: (tabId: string, slide: DeckSlide) => void;
  finishDeckStream: (tabId: string, artifactId: string, relPath: string, fullDeck?: DeckSchema) => void;
  failDeckStream: (tabId: string, message: string) => void;
  removeDeckStream: (tabId: string) => void;

  // Cards stream lifecycle
  startCardsStream: (params: {
    tabId: string;
    title: string;
    mode: Exclude<CardsMode, 'mindmap'>;
    sourceIds: string[];
    expectedCount: number;
    controller: AbortController;
  }) => void;
  setCardsStage: (tabId: string, detail: string) => void;
  appendCardItem: (tabId: string, item: CardItem) => void;
  finishCardsStream: (tabId: string, artifactId: string, relPath: string) => void;
  failCardsStream: (tabId: string, message: string) => void;
  removeCardsStream: (tabId: string) => void;

  // Mindmap stream lifecycle
  startMindmapStream: (params: {
    tabId: string;
    title: string;
    sourceIds: string[];
    expectedCount: number;
    controller: AbortController;
  }) => void;
  setMindmapStage: (tabId: string, detail: string) => void;
  appendMindmapBranch: (
    tabId: string,
    payload: { node: MindmapNode; parentId?: string | null; root?: MindmapNode }
  ) => void;
  finishMindmapStream: (tabId: string, artifactId: string, relPath: string) => void;
  failMindmapStream: (tabId: string, message: string) => void;
  removeMindmapStream: (tabId: string) => void;

  abortActiveJob: () => void;
  resetForNotebook: () => void;
}

export const useStudioStore = create<StudioState>((set, get) => ({
  activeJob: null,
  unseenArtifactIds: [],
  preferredPptxTemplateId: null,
  reportDrafts: {},
  deckStreams: {},
  cardsStreams: {},
  mindmapStreams: {},
  mindmapViewStates: {},

  setPreferredPptxTemplateId: (preferredPptxTemplateId) => set({ preferredPptxTemplateId }),
  saveMindmapViewState: (key, viewState) =>
    set((s) => ({
      mindmapViewStates: {
        ...s.mindmapViewStates,
        [key]: viewState,
      },
    })),

  markArtifactUnseen: (artifactId) =>
    set((s) =>
      artifactId && !s.unseenArtifactIds.includes(artifactId)
        ? { unseenArtifactIds: [...s.unseenArtifactIds, artifactId] }
        : s
    ),

  markArtifactSeen: (artifactId) =>
    set((s) =>
      s.unseenArtifactIds.includes(artifactId)
        ? { unseenArtifactIds: s.unseenArtifactIds.filter((id) => id !== artifactId) }
        : s
    ),

  startBackgroundJob: (job) => set({ activeJob: job }),

  updateActiveJob: (tabId, patch) =>
    set((s) =>
      s.activeJob?.tabId === tabId
        ? { activeJob: { ...s.activeJob, ...patch } }
        : s
    ),

  clearActiveJob: (tabId) =>
    set((s) =>
      !tabId || s.activeJob?.tabId === tabId ? { activeJob: null } : s
    ),

  initReportOutline: ({
    tabId,
    outlineId,
    title,
    instruction,
    sourceIds,
    strictVerify,
    sections,
  }) =>
    set((s) => ({
      reportDrafts: {
        ...s.reportDrafts,
        [tabId]: {
          tabId,
          phase: 'outline',
          outlineId,
          title,
          instruction,
          sourceIds,
          strictVerify,
          sections,
          streamedContent: '',
          headingCount: 0,
          headingTail: '\n',
          citations: [],
          criticReport: null,
          stageDetail: '大纲已生成，请审阅并调整章节结构后开始撰写',
          progress: 0,
        },
      },
    })),

  updateReportOutline: (tabId, patch) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      if (!prev) return s;
      return {
        reportDrafts: {
          ...s.reportDrafts,
          [tabId]: { ...prev, ...patch },
        },
      };
    }),

  startReportStream: (tabId, controller) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      if (!prev) return s;
      return {
        activeJob: {
          tabId,
          type: 'report',
          title: prev.title,
          stageDetail: '正在按审阅大纲逐节注入溯源证据...',
          current: 0,
          total: Math.max(1, prev.sections.length),
          abortController: controller,
        },
        reportDrafts: {
          ...s.reportDrafts,
          [tabId]: {
            ...prev,
            phase: 'streaming',
            streamedContent: '',
            headingCount: 0,
            headingTail: '\n',
            citations: [],
            criticReport: null,
            error: undefined,
            stageDetail: '正在按审阅大纲逐节注入溯源证据...',
            progress: 0.08,
          },
        },
      };
    }),

  appendReportToken: (tabId, delta) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      if (!prev || !delta) return s;
      const tail = prev.headingTail ?? (prev.streamedContent ? `\n${prev.streamedContent}`.slice(-3) : '\n');
      const windowStr = tail + delta;
      const re = /\n##(?=\s)/g;
      let addedHeadings = 0;
      while (re.exec(windowStr) !== null) {
        addedHeadings += 1;
      }
      const nextContent = prev.streamedContent + delta;
      const headingMatches = (prev.headingCount ?? 0) + addedHeadings;
      const nextTail = windowStr.slice(-3);
      const total = Math.max(1, prev.sections.length);
      const progress = Math.min(0.92, Math.max(prev.progress, headingMatches / (total + 1)));
      return {
        activeJob:
          s.activeJob?.tabId === tabId
            ? { ...s.activeJob, current: Math.min(total, headingMatches) }
            : s.activeJob,
        reportDrafts: {
          ...s.reportDrafts,
          [tabId]: {
            ...prev,
            streamedContent: nextContent,
            headingCount: headingMatches,
            headingTail: nextTail,
            progress,
          },
        },
      };
    }),

  setReportStage: (tabId, detail, progress) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      if (!prev) return s;
      return {
        activeJob:
          s.activeJob?.tabId === tabId ? { ...s.activeJob, stageDetail: detail } : s.activeJob,
        reportDrafts: {
          ...s.reportDrafts,
          [tabId]: {
            ...prev,
            stageDetail: detail,
            progress: progress ?? prev.progress,
          },
        },
      };
    }),

  setReportCitations: (tabId, citations) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      if (!prev) return s;
      return {
        reportDrafts: {
          ...s.reportDrafts,
          [tabId]: { ...prev, citations },
        },
      };
    }),

  setReportCritic: (tabId, critic) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      if (!prev) return s;
      return {
        reportDrafts: {
          ...s.reportDrafts,
          [tabId]: { ...prev, criticReport: critic },
        },
      };
    }),

  finishReportStream: (tabId, artifactId, relPath) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      const nextDrafts = { ...s.reportDrafts };
      if (prev) {
        delete nextDrafts[tabId];
        // Background jobs have no open tab; viewers hydrate from React Query so drop draft from RAM immediately
        if (!tabId.startsWith('bg_')) {
          nextDrafts[artifactId] = {
            ...prev,
            tabId: artifactId,
            phase: 'ready',
            progress: 1,
            stageDetail: '深度报告已生成并落盘',
            artifactId,
            relPath,
          };
        }
      }
      return {
        activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
        reportDrafts: nextDrafts,
      };
    }),

  failReportStream: (tabId, message) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      if (!prev) {
        return { activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob };
      }
      if (tabId.startsWith('bg_')) {
        const nextDrafts = { ...s.reportDrafts };
        delete nextDrafts[tabId];
        return {
          activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
          reportDrafts: nextDrafts,
        };
      }
      return {
        activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
        reportDrafts: {
          ...s.reportDrafts,
          [tabId]: {
            ...prev,
            phase: prev.streamedContent ? 'error' : 'outline',
            error: message,
            stageDetail: message,
          },
        },
      };
    }),

  returnReportToOutline: (tabId) =>
    set((s) => {
      const prev = s.reportDrafts[tabId];
      if (!prev) return s;
      return {
        reportDrafts: {
          ...s.reportDrafts,
          [tabId]: {
            ...prev,
            phase: 'outline',
            error: undefined,
            stageDetail: '已返回大纲阶段，可调整章节后重新撰写',
          },
        },
      };
    }),

  removeReportDraft: (tabId) =>
    set((s) => {
      const next = { ...s.reportDrafts };
      delete next[tabId];
      return { reportDrafts: next };
    }),

  startDeckStream: ({
    tabId,
    title,
    audience,
    themePreset,
    sourceIds,
    expectedSlides,
    controller,
  }) =>
    set((s) => ({
      activeJob: {
        tabId,
        type: 'deck',
        typeLabel: '演示文稿 PPT',
        title,
        stageDetail: `正在规划 ${expectedSlides} 页演示文稿结构...`,
        current: 0,
        total: Math.max(1, expectedSlides),
        abortController: controller,
      },
      deckStreams: {
        ...s.deckStreams,
        [tabId]: {
          tabId,
          status: 'streaming',
          expectedSlides,
          stageDetail: `正在规划 ${expectedSlides} 页结构化幻灯片...`,
          deck: {
            schema_version: 1,
            title,
            subtitle: audience ? `面向 ${audience}` : '',
            theme_preset: themePreset,
            aspect_ratio: '16:9',
            source_ids: sourceIds,
            slides: [],
          },
        },
      },
    })),

  setDeckStage: (tabId, detail) =>
    set((s) => {
      const prev = s.deckStreams[tabId];
      if (!prev) return s;
      return {
        activeJob:
          s.activeJob?.tabId === tabId ? { ...s.activeJob, stageDetail: detail } : s.activeJob,
        deckStreams: {
          ...s.deckStreams,
          [tabId]: { ...prev, stageDetail: detail },
        },
      };
    }),

  appendDeckSlide: (tabId, slide) =>
    set((s) => {
      const prev = s.deckStreams[tabId];
      if (!prev) return s;
      const existsIdx = prev.deck.slides.findIndex((sl) => sl.slide_index === slide.slide_index);
      const nextSlides =
        existsIdx >= 0
          ? prev.deck.slides.map((sl, idx) => (idx === existsIdx ? slide : sl))
          : [...prev.deck.slides, slide].sort((a, b) => a.slide_index - b.slide_index);
      const detail = `已就绪第 ${nextSlides.length}/${Math.max(prev.expectedSlides, nextSlides.length)} 页：${slide.title}`;
      return {
        activeJob:
          s.activeJob?.tabId === tabId
            ? {
                ...s.activeJob,
                current: nextSlides.length,
                total: Math.max(s.activeJob.total, nextSlides.length),
                stageDetail: detail,
              }
            : s.activeJob,
        deckStreams: {
          ...s.deckStreams,
          [tabId]: {
            ...prev,
            stageDetail: detail,
            deck: {
              ...prev.deck,
              slides: nextSlides,
            },
          },
        },
      };
    }),

  finishDeckStream: (tabId, artifactId, relPath, fullDeck) =>
    set((s) => {
      const prev = s.deckStreams[tabId];
      const nextStreams = { ...s.deckStreams };
      if (prev) {
        delete nextStreams[tabId];
        if (!tabId.startsWith('bg_')) {
          nextStreams[artifactId] = {
            ...prev,
            tabId: artifactId,
            status: 'ready',
            stageDetail: '演示文稿已生成并保存，可点击任意页微调或导出 .pptx',
            artifactId,
            relPath,
            deck: fullDeck ?? prev.deck,
          };
        }
      }
      return {
        activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
        deckStreams: nextStreams,
      };
    }),

  failDeckStream: (tabId, message) =>
    set((s) => {
      const prev = s.deckStreams[tabId];
      if (tabId.startsWith('bg_')) {
        const nextStreams = { ...s.deckStreams };
        delete nextStreams[tabId];
        return {
          activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
          deckStreams: nextStreams,
        };
      }
      return {
        activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
        deckStreams: prev
          ? {
              ...s.deckStreams,
              [tabId]: { ...prev, status: 'error', error: message, stageDetail: message },
            }
          : s.deckStreams,
      };
    }),

  removeDeckStream: (tabId) =>
    set((s) => {
      const next = { ...s.deckStreams };
      delete next[tabId];
      return { deckStreams: next };
    }),

  startCardsStream: ({ tabId, title, mode, sourceIds, expectedCount, controller }) =>
    set((s) => ({
      activeJob: {
        tabId,
        type: 'cards',
        typeLabel: mode === 'quiz' ? '问答自测' : '概念知识卡',
        title,
        stageDetail: `正在生成 ${expectedCount} ${mode === 'quiz' ? '道问答自测题' : '张概念知识卡'}...`,
        current: 0,
        total: Math.max(1, expectedCount),
        abortController: controller,
      },
      cardsStreams: {
        ...s.cardsStreams,
        [tabId]: {
          tabId,
          status: 'streaming',
          expectedCount,
          stageDetail: `正在提炼 ${expectedCount} 项知识卡片...`,
          cards: {
            schema_version: 1,
            mode,
            title,
            source_ids: sourceIds,
            items: [],
          },
        },
      },
    })),

  setCardsStage: (tabId, detail) =>
    set((s) => {
      const prev = s.cardsStreams[tabId];
      if (!prev) return s;
      return {
        activeJob:
          s.activeJob?.tabId === tabId ? { ...s.activeJob, stageDetail: detail } : s.activeJob,
        cardsStreams: {
          ...s.cardsStreams,
          [tabId]: { ...prev, stageDetail: detail },
        },
      };
    }),

  appendCardItem: (tabId, item) =>
    set((s) => {
      const prev = s.cardsStreams[tabId];
      if (!prev) return s;
      const exists = prev.cards.items.some((c) => c.id === item.id);
      const nextItems = exists
        ? prev.cards.items.map((c) => (c.id === item.id ? item : c))
        : [...prev.cards.items, item];
      const detail = `已生成 ${nextItems.length}/${Math.max(prev.expectedCount, nextItems.length)} 张：${item.title}`;
      return {
        activeJob:
          s.activeJob?.tabId === tabId
            ? {
                ...s.activeJob,
                current: nextItems.length,
                total: Math.max(s.activeJob.total, nextItems.length),
                stageDetail: detail,
              }
            : s.activeJob,
        cardsStreams: {
          ...s.cardsStreams,
          [tabId]: {
            ...prev,
            stageDetail: detail,
            cards: {
              ...prev.cards,
              items: nextItems,
            },
          },
        },
      };
    }),

  finishCardsStream: (tabId, artifactId, relPath) =>
    set((s) => {
      const prev = s.cardsStreams[tabId];
      const nextStreams = { ...s.cardsStreams };
      if (prev) {
        delete nextStreams[tabId];
        if (!tabId.startsWith('bg_')) {
          nextStreams[artifactId] = {
            ...prev,
            tabId: artifactId,
            status: 'ready',
            stageDetail: '知识卡片已生成并落盘',
            artifactId,
            relPath,
          };
        }
      }
      return {
        activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
        cardsStreams: nextStreams,
      };
    }),

  failCardsStream: (tabId, message) =>
    set((s) => {
      const prev = s.cardsStreams[tabId];
      if (tabId.startsWith('bg_')) {
        const nextStreams = { ...s.cardsStreams };
        delete nextStreams[tabId];
        return {
          activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
          cardsStreams: nextStreams,
        };
      }
      return {
        activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
        cardsStreams: prev
          ? {
              ...s.cardsStreams,
              [tabId]: { ...prev, status: 'error', error: message, stageDetail: message },
            }
          : s.cardsStreams,
      };
    }),

  removeCardsStream: (tabId) =>
    set((s) => {
      const next = { ...s.cardsStreams };
      delete next[tabId];
      return { cardsStreams: next };
    }),

  startMindmapStream: ({ tabId, title, sourceIds, expectedCount, controller }) =>
    set((s) => ({
      activeJob: {
        tabId,
        type: 'mindmap',
        typeLabel: '层级思维导图',
        title,
        stageDetail: '正在梳理文档层级结构并生成思维导图分支...',
        current: 0,
        total: Math.max(1, expectedCount),
        abortController: controller,
      },
      mindmapStreams: {
        ...s.mindmapStreams,
        [tabId]: {
          tabId,
          status: 'streaming',
          expectedCount,
          receivedBranches: 0,
          stageDetail: '正在构建知识图谱主干分支...',
          mindmap: {
            schema_version: 1,
            mode: 'mindmap',
            title,
            source_ids: sourceIds,
            root: {
              id: 'mm_root',
              label: title,
              citations: [],
              children: [],
            },
          },
        },
      },
    })),

  setMindmapStage: (tabId, detail) =>
    set((s) => {
      const prev = s.mindmapStreams[tabId];
      if (!prev) return s;
      return {
        activeJob:
          s.activeJob?.tabId === tabId ? { ...s.activeJob, stageDetail: detail } : s.activeJob,
        mindmapStreams: {
          ...s.mindmapStreams,
          [tabId]: { ...prev, stageDetail: detail },
        },
      };
    }),

  appendMindmapBranch: (tabId, { node, parentId, root }) =>
    set((s) => {
      const prev = s.mindmapStreams[tabId];
      if (!prev) return s;
      const nextRoot = root ?? insertMindmapNode(prev.mindmap.root, node, parentId);
      const received = prev.receivedBranches + 1;
      const detail = `已扩展分支 (${received})：${node.label}`;
      return {
        activeJob:
          s.activeJob?.tabId === tabId
            ? {
                ...s.activeJob,
                current: received,
                total: Math.max(s.activeJob.total, received),
                stageDetail: detail,
              }
            : s.activeJob,
        mindmapStreams: {
          ...s.mindmapStreams,
          [tabId]: {
            ...prev,
            receivedBranches: received,
            stageDetail: detail,
            mindmap: {
              ...prev.mindmap,
              root: nextRoot,
            },
          },
        },
      };
    }),

  finishMindmapStream: (tabId, artifactId, relPath) =>
    set((s) => {
      const prev = s.mindmapStreams[tabId];
      const nextStreams = { ...s.mindmapStreams };
      if (prev) {
        delete nextStreams[tabId];
        if (!tabId.startsWith('bg_')) {
          nextStreams[artifactId] = {
            ...prev,
            tabId: artifactId,
            status: 'ready',
            stageDetail: '思维导图已生成并落盘',
            artifactId,
            relPath,
          };
        }
      }
      return {
        activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
        mindmapStreams: nextStreams,
      };
    }),

  failMindmapStream: (tabId, message) =>
    set((s) => {
      const prev = s.mindmapStreams[tabId];
      if (tabId.startsWith('bg_')) {
        const nextStreams = { ...s.mindmapStreams };
        delete nextStreams[tabId];
        return {
          activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
          mindmapStreams: nextStreams,
        };
      }
      return {
        activeJob: s.activeJob?.tabId === tabId ? null : s.activeJob,
        mindmapStreams: prev
          ? {
              ...s.mindmapStreams,
              [tabId]: { ...prev, status: 'error', error: message, stageDetail: message },
            }
          : s.mindmapStreams,
      };
    }),

  removeMindmapStream: (tabId) =>
    set((s) => {
      const next = { ...s.mindmapStreams };
      delete next[tabId];
      return { mindmapStreams: next };
    }),

  abortActiveJob: () => {
    const job = get().activeJob;
    job?.abortController.abort();
    set((s) => {
      if (!job || !job.tabId.startsWith('bg_')) {
        return { activeJob: null };
      }
      const nextReport = { ...s.reportDrafts };
      const nextDeck = { ...s.deckStreams };
      const nextCards = { ...s.cardsStreams };
      const nextMindmap = { ...s.mindmapStreams };
      delete nextReport[job.tabId];
      delete nextDeck[job.tabId];
      delete nextCards[job.tabId];
      delete nextMindmap[job.tabId];
      return {
        activeJob: null,
        reportDrafts: nextReport,
        deckStreams: nextDeck,
        cardsStreams: nextCards,
        mindmapStreams: nextMindmap,
      };
    });
  },

  resetForNotebook: () => {
    const job = get().activeJob;
    job?.abortController.abort();
    set({
      activeJob: null,
      unseenArtifactIds: [],
      preferredPptxTemplateId: null,
      reportDrafts: {},
      deckStreams: {},
      cardsStreams: {},
      mindmapStreams: {},
      mindmapViewStates: {},
    });
  },
}));
