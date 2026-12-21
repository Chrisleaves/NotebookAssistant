import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import {
  BookmarkPlus,
  Download,
  ExternalLink,
  FileText,
  FlipHorizontal2,
  GitBranch,
  Layers,
  LayoutGrid,
  Loader2,
  Presentation,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  deleteStudioArtifact,
  exportDeckPptx,
  exportReport,
  generateReportOutline,
  listStudioArtifacts,
  promoteArtifactToNote,
  streamCardsGenerate,
  streamDeckGenerate,
} from '@/api/endpoints/studio';
import { openWithDefaultApp } from '@/api/tauriBridge';
import type {
  CardsMode,
  DeckThemePreset,
  NotebookTreeResponse,
  StudioArtifactSummary,
  StudioArtifactType,
  TreeFileNode,
  TreeNode,
} from '@/api/types';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { DECK_THEMES } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/deckThemes';
import { PptxTemplateSelector } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/PptxTemplateSelector';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { pushToast } from '@/components/ui/toast';
import { ensureModelConfigured, triggerApiKeyAlertIfMatched } from '@/lib/modelGuard';
import { cn, formatRelativeTime, getExtension } from '@/lib/utils';

interface StudioTabProps {
  notebookId: string;
}

type LauncherKind = 'report' | 'deck' | 'concept' | 'flashcard' | 'mindmap';
type DirectCardsLauncherKind = 'concept' | 'flashcard' | 'mindmap';

const STUDIO_GENERATORS: Array<{
  id: LauncherKind;
  title: string;
  desc: string;
  cta: string;
  icon: typeof FileText;
  color: string;
}> = [
  {
    id: 'report',
    title: '深度研读报告',
    desc: '两阶段大纲审阅与编辑 → 流式溯源撰写 → 导出 .docx / .pdf / 转存 Notes',
    cta: '新建报告',
    icon: FileText,
    color: 'text-accent',
  },
  {
    id: 'deck',
    title: '演示文稿 PPT',
    desc: '逐页流式 16:9 幻灯片实时微调与单页重写 → 导出原生 .pptx',
    cta: '生成 PPT',
    icon: Presentation,
    color: 'text-warning',
  },
  {
    id: 'concept',
    title: '概念知识卡',
    desc: '提炼核心定义、关键指标与原文出处页码，支持标签检索与一键转存笔记',
    cta: '生成概念卡',
    icon: LayoutGrid,
    color: 'text-grounding-zeroloss',
  },
  {
    id: 'flashcard',
    title: '问答翻转闪卡',
    desc: '正面提问与背面溯源解析 3D 翻转自测，记录掌握进度助力高效复习',
    cta: '生成闪卡',
    icon: FlipHorizontal2,
    color: 'text-accent',
  },
  {
    id: 'mindmap',
    title: '层级思维导图',
    desc: '自动构建可缩放折叠的知识脉络树，节点绑定来源页码支持一键回跳',
    cta: '生成导图',
    icon: GitBranch,
    color: 'text-grounding-hybrid',
  },
];

const CARDS_MODAL_META: Record<
  DirectCardsLauncherKind,
  {
    title: string;
    desc: string;
    icon: typeof LayoutGrid;
    color: string;
    placeholder: string;
    defaultSuffix: string;
    countLabel: string;
    submitLabel: string;
  }
> = {
  concept: {
    title: '生成概念知识卡',
    desc: '从已勾选来源中提炼结构化核心概念与关键事实，每张卡片均绑定原文页码出处。',
    icon: LayoutGrid,
    color: 'text-grounding-zeroloss',
    placeholder: '例如：核心概念复习卡（留空自动命名）',
    defaultSuffix: '概念知识卡',
    countLabel: '目标数量',
    submitLabel: '开始生成概念卡',
  },
  flashcard: {
    title: '生成问答翻转闪卡',
    desc: '围绕已勾选来源生成正面自测提问与背面溯源解析，支持 3D 翻转与掌握进度追踪。',
    icon: FlipHorizontal2,
    color: 'text-accent',
    placeholder: '例如：核心考点问答闪卡（留空自动命名）',
    defaultSuffix: '问答翻转闪卡',
    countLabel: '目标数量',
    submitLabel: '开始生成闪卡',
  },
  mindmap: {
    title: '生成层级思维导图',
    desc: '梳理已勾选来源的层级知识脉络，支持画布缩放折叠、节点溯源跳转与转存笔记。',
    icon: GitBranch,
    color: 'text-grounding-hybrid',
    placeholder: '例如：核心架构知识导图（留空自动命名）',
    defaultSuffix: '层级思维导图',
    countLabel: '核心分支数',
    submitLabel: '开始生成思维导图',
  },
};

const ARTIFACT_TYPE_META: Record<
  StudioArtifactType,
  { label: string; icon: typeof FileText; color: string }
> = {
  report: { label: '报告', icon: FileText, color: 'text-accent' },
  deck: { label: 'PPT', icon: Presentation, color: 'text-warning' },
  cards: { label: '卡片', icon: Layers, color: 'text-grounding-zeroloss' },
  mindmap: { label: '导图', icon: GitBranch, color: 'text-grounding-hybrid' },
};

function flattenTreeFiles(nodes: TreeNode[]): TreeFileNode[] {
  const out: TreeFileNode[] = [];
  for (const n of nodes) {
    if (n.node_type === 'file') out.push(n);
    else out.push(...flattenTreeFiles(n.children));
  }
  return out;
}

function parseValidatedRange(
  raw: string,
  min: number,
  max: number,
  unitLabel: string
): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: null, error: `请输入 ${min}–${max} 之间的${unitLabel}` };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { value: null, error: `请输入整数（范围 ${min}–${max}）` };
  }
  const num = Number.parseInt(trimmed, 10);
  if (num < min || num > max) {
    return { value: null, error: `超出范围，请输入 ${min}–${max} 之间的${unitLabel}` };
  }
  return { value: num, error: null };
}

export function StudioTab({ notebookId }: StudioTabProps) {
  const queryClient = useQueryClient();
  const selectedSourceIds = useScopeStore((s) => s.selectedSourceIds);
  const { openDocumentTab, replaceTabIdentity, closeTab, setActiveTab } =
    useWorkbenchStore.getState();
  const { activeJob, preferredPptxTemplateId } = useStudioStore(
    useShallow((s) => ({
      activeJob: s.activeJob,
      preferredPptxTemplateId: s.preferredPptxTemplateId,
    }))
  );
  const {
    setPreferredPptxTemplateId,
    initReportOutline,
    startDeckStream,
    setDeckStage,
    appendDeckSlide,
    finishDeckStream,
    failDeckStream,
    startCardsStream,
    setCardsStage,
    appendCardItem,
    finishCardsStream,
    failCardsStream,
    startMindmapStream,
    setMindmapStage,
    appendMindmapBranch,
    finishMindmapStream,
    failMindmapStream,
    abortActiveJob,
  } = useStudioStore.getState();

  const [filterType, setFilterType] = useState<'all' | StudioArtifactType>('all');
  const [openModal, setOpenModal] = useState<LauncherKind | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudioArtifactSummary | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);

  // Report launcher form (empty defaults — placeholder hints only)
  const [reportTitle, setReportTitle] = useState('');
  const [reportInstruction, setReportInstruction] = useState('');
  const [reportStrictVerify, setReportStrictVerify] = useState(true);

  // Deck launcher form (empty defaults + free numeric text input for slide count)
  const [deckTitle, setDeckTitle] = useState('');
  const [deckAudience, setDeckAudience] = useState('');
  const [deckSlideCountText, setDeckSlideCountText] = useState('7');
  const [deckCountError, setDeckCountError] = useState<string | null>(null);
  const [deckTheme, setDeckTheme] = useState<DeckThemePreset>('clean-editorial');

  // Concept / Flashcard / Mindmap launcher form (empty defaults + free numeric text input)
  const [cardsTitle, setCardsTitle] = useState('');
  const [cardsCountText, setCardsCountText] = useState('6');
  const [cardsCountError, setCardsCountError] = useState<string | null>(null);

  const artifactsQuery = useQuery({
    queryKey: ['studio-artifacts', notebookId],
    queryFn: () => listStudioArtifacts(notebookId),
  });

  const deriveAutoTitle = (fallbackSuffix: string): string => {
    const cachedTree = queryClient.getQueryData<NotebookTreeResponse>(['tree', notebookId]);
    if (cachedTree) {
      const sourceFiles = flattenTreeFiles(cachedTree.zones.sources);
      const firstSelected = sourceFiles.find((f) => selectedSourceIds.includes(f.id));
      if (firstSelected) {
        const stem = firstSelected.name.replace(/\.[^.]+$/, '').trim();
        if (stem) return `${stem} · ${fallbackSuffix}`;
      }
    }
    return fallbackSuffix;
  };

  const invalidateAfterStudioChange = (includeUsage = false) => {
    void queryClient.invalidateQueries({ queryKey: ['studio-artifacts', notebookId] });
    void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
    void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
    if (includeUsage) {
      void queryClient.invalidateQueries({ queryKey: ['usage'] });
    }
  };

  // Stage 1 Report Outline mutation
  const outlineMutation = useMutation({
    mutationFn: (resolvedTitle: string) =>
      generateReportOutline(notebookId, {
        title: resolvedTitle,
        instruction: reportInstruction.trim(),
        source_ids: selectedSourceIds,
      }),
    onSuccess: (res) => {
      const tabId = `draft_report_${Date.now()}`;
      initReportOutline({
        tabId,
        outlineId: res.outline_id,
        title: res.title,
        instruction: reportInstruction.trim(),
        sourceIds: selectedSourceIds,
        strictVerify: reportStrictVerify,
        sections: res.sections,
      });
      openDocumentTab({
        documentId: tabId,
        title: `[大纲] ${res.title}`,
        zone: 'studio',
        fileExt: '.md',
        relPath: `studio/reports/${tabId}.draft.md`,
        studioType: 'report',
      });
      setOpenModal(null);
      pushToast('报告大纲已生成，请在中栏审阅调整后开始撰写', 'success');
    },
    onError: (err: Error) => {
      if (!triggerApiKeyAlertIfMatched(err)) {
        pushToast('生成报告大纲失败', 'error', err.message);
      }
    },
  });

  const handleStartReportOutline = async () => {
    if (selectedSourceIds.length === 0) {
      pushToast('请先在左栏勾选至少一份来源文档', 'warning');
      return;
    }
    const modelReady = await ensureModelConfigured(queryClient, 'chat');
    if (!modelReady) {
      setOpenModal(null);
      return;
    }
    const resolvedTitle = reportTitle.trim() || deriveAutoTitle('深度研读报告');
    outlineMutation.mutate(resolvedTitle);
  };

  // Start Deck Streaming
  const handleStartDeck = async () => {
    if (selectedSourceIds.length === 0) {
      pushToast('请先在左栏勾选至少一份来源文档', 'warning');
      return;
    }
    if (activeJob) {
      pushToast('当前已有正在执行的 Studio 生成任务', 'warning');
      return;
    }
    const { value: slideCount, error } = parseValidatedRange(deckSlideCountText, 3, 30, '目标页数');
    if (error || slideCount === null) {
      setDeckCountError(error);
      return;
    }
    setDeckCountError(null);

    // Preflight API Key check BEFORE opening any draft tab
    const modelReady = await ensureModelConfigured(queryClient, 'chat');
    if (!modelReady) {
      setOpenModal(null);
      return;
    }

    const cleanTitle = deckTitle.trim() || deriveAutoTitle('演示文稿');
    const tabId = `draft_deck_${Date.now()}`;
    const controller = new AbortController();

    startDeckStream({
      tabId,
      title: cleanTitle,
      audience: deckAudience.trim(),
      themePreset: deckTheme,
      sourceIds: selectedSourceIds,
      expectedSlides: slideCount,
      controller,
    });
    openDocumentTab({
      documentId: tabId,
      title: `${cleanTitle}.deck.json`,
      zone: 'studio',
      fileExt: '.json',
      relPath: `studio/decks/${tabId}.draft.deck.json`,
      studioType: 'deck',
    });
    setOpenModal(null);

    try {
      await streamDeckGenerate(
        notebookId,
        {
          title: cleanTitle,
          audience: deckAudience.trim(),
          slide_count: slideCount,
          theme_preset: deckTheme,
          source_ids: selectedSourceIds,
        },
        (evt) => {
          if (evt.event === 'status') {
            setDeckStage(tabId, evt.data.detail);
          } else if (evt.event === 'slide_ready') {
            appendDeckSlide(tabId, evt.data);
          } else if (evt.event === 'error') {
            failDeckStream(tabId, evt.data.message);
            if (!triggerApiKeyAlertIfMatched({ code: evt.data.code, message: evt.data.message })) {
              pushToast('PPT 生成失败', 'error', evt.data.message);
            }
          } else if (evt.event === 'done') {
            finishDeckStream(tabId, evt.data.artifact_id, evt.data.rel_path, evt.data.deck);
            replaceTabIdentity(tabId, {
              id: evt.data.artifact_id,
              documentId: evt.data.artifact_id,
              artifactId: evt.data.artifact_id,
              title: evt.data.rel_path.split('/').pop() || `${cleanTitle}.deck.json`,
              relPath: evt.data.rel_path,
              zone: 'studio',
              fileExt: '.json',
              studioType: 'deck',
            });
            invalidateAfterStudioChange(true);
            pushToast('PPT 演示文稿已生成，可直接微调或导出 .pptx', 'success');
          }
        },
        controller.signal
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        failDeckStream(tabId, '已手动中止 PPT 生成');
        pushToast('已中止 PPT 生成', 'info');
      } else {
        const msg = (err as Error).message || 'PPT 生成异常中断';
        failDeckStream(tabId, msg);
        if (!triggerApiKeyAlertIfMatched(err)) {
          pushToast('PPT 生成失败', 'error', msg);
        }
      }
    }
  };

  // Start Concept Cards, Flashcards, or Mindmap Streaming
  const handleStartCardsOrMindmap = async (mode: DirectCardsLauncherKind) => {
    if (selectedSourceIds.length === 0) {
      pushToast('请先在左栏勾选至少一份来源文档', 'warning');
      return;
    }
    if (activeJob) {
      pushToast('当前已有正在执行的 Studio 生成任务', 'warning');
      return;
    }
    const meta = CARDS_MODAL_META[mode];
    const { value: countVal, error } = parseValidatedRange(cardsCountText, 3, 20, meta.countLabel);
    if (error || countVal === null) {
      setCardsCountError(error);
      return;
    }
    setCardsCountError(null);

    // Preflight API Key check BEFORE opening any draft tab
    const modelReady = await ensureModelConfigured(queryClient, 'chat');
    if (!modelReady) {
      setOpenModal(null);
      return;
    }

    const cleanTitle = cardsTitle.trim() || deriveAutoTitle(meta.defaultSuffix);
    const controller = new AbortController();

    if (mode === 'mindmap') {
      const tabId = `draft_mindmap_${Date.now()}`;
      startMindmapStream({
        tabId,
        title: cleanTitle,
        sourceIds: selectedSourceIds,
        expectedCount: countVal,
        controller,
      });
      openDocumentTab({
        documentId: tabId,
        title: `${cleanTitle}.mindmap.json`,
        zone: 'studio',
        fileExt: '.json',
        relPath: `studio/cards/${tabId}.draft.mindmap.json`,
        studioType: 'mindmap',
      });
      setOpenModal(null);

      try {
        await streamCardsGenerate(
          notebookId,
          {
            mode: 'mindmap',
            title: cleanTitle,
            count: countVal,
            source_ids: selectedSourceIds,
          },
          (evt) => {
            if (evt.event === 'status') {
              setMindmapStage(tabId, evt.data.detail);
            } else if (evt.event === 'item_ready' && evt.data.kind === 'mindmap_node') {
              appendMindmapBranch(tabId, {
                node: evt.data.node,
                parentId: evt.data.parent_id,
                root: evt.data.root,
              });
            } else if (evt.event === 'error') {
              failMindmapStream(tabId, evt.data.message);
              if (!triggerApiKeyAlertIfMatched({ code: evt.data.code, message: evt.data.message })) {
                pushToast('思维导图生成失败', 'error', evt.data.message);
              }
            } else if (evt.event === 'done') {
              finishMindmapStream(tabId, evt.data.artifact_id, evt.data.rel_path);
              replaceTabIdentity(tabId, {
                id: evt.data.artifact_id,
                documentId: evt.data.artifact_id,
                artifactId: evt.data.artifact_id,
                title: evt.data.rel_path.split('/').pop() || `${cleanTitle}.mindmap.json`,
                relPath: evt.data.rel_path,
                zone: 'studio',
                fileExt: '.json',
                studioType: 'mindmap',
              });
              invalidateAfterStudioChange(true);
              pushToast('思维导图已生成并落盘', 'success');
            }
          },
          controller.signal
        );
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          failMindmapStream(tabId, '已手动中止思维导图生成');
          pushToast('已中止思维导图生成', 'info');
        } else {
          const msg = (err as Error).message || '思维导图生成失败';
          failMindmapStream(tabId, msg);
          if (!triggerApiKeyAlertIfMatched(err)) {
            pushToast('思维导图生成失败', 'error', msg);
          }
        }
      }
      return;
    }

    // Concept / Flashcard
    const targetMode: CardsMode = mode;
    const tabId = `draft_cards_${Date.now()}`;
    startCardsStream({
      tabId,
      title: cleanTitle,
      mode: targetMode,
      sourceIds: selectedSourceIds,
      expectedCount: countVal,
      controller,
    });
    openDocumentTab({
      documentId: tabId,
      title: `${cleanTitle}.cards.json`,
      zone: 'studio',
      fileExt: '.json',
      relPath: `studio/cards/${tabId}.draft.cards.json`,
      studioType: 'cards',
    });
    setOpenModal(null);

    try {
      await streamCardsGenerate(
        notebookId,
        {
          mode: targetMode,
          title: cleanTitle,
          count: countVal,
          source_ids: selectedSourceIds,
        },
        (evt) => {
          if (evt.event === 'status') {
            setCardsStage(tabId, evt.data.detail);
          } else if (evt.event === 'item_ready' && evt.data.kind === 'card') {
            appendCardItem(tabId, evt.data.item);
          } else if (evt.event === 'error') {
            failCardsStream(tabId, evt.data.message);
            if (!triggerApiKeyAlertIfMatched({ code: evt.data.code, message: evt.data.message })) {
              pushToast('知识卡片生成失败', 'error', evt.data.message);
            }
          } else if (evt.event === 'done') {
            finishCardsStream(tabId, evt.data.artifact_id, evt.data.rel_path);
            replaceTabIdentity(tabId, {
              id: evt.data.artifact_id,
              documentId: evt.data.artifact_id,
              artifactId: evt.data.artifact_id,
              title: evt.data.rel_path.split('/').pop() || `${cleanTitle}.cards.json`,
              relPath: evt.data.rel_path,
              zone: 'studio',
              fileExt: '.json',
              studioType: 'cards',
            });
            invalidateAfterStudioChange(true);
            pushToast('知识卡片已生成并落盘', 'success');
          }
        },
        controller.signal
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        failCardsStream(tabId, '已手动中止卡片生成');
        pushToast('已中止知识卡片生成', 'info');
      } else {
        const msg = (err as Error).message || '知识卡片生成失败';
        failCardsStream(tabId, msg);
        if (!triggerApiKeyAlertIfMatched(err)) {
          pushToast('知识卡片生成失败', 'error', msg);
        }
      }
    }
  };

  const promoteMutation = useMutation({
    mutationFn: (artifactId: string) => promoteArtifactToNote(notebookId, artifactId),
    onSuccess: (res) => {
      invalidateAfterStudioChange();
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || 'Studio笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已将 Studio 产物转为 Obsidian 笔记', 'success', res.rel_path);
    },
    onError: (err: Error) => pushToast('转存笔记失败', 'error', err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (artifactId: string) => deleteStudioArtifact(notebookId, artifactId),
    onSuccess: (_res, artifactId) => {
      closeTab(artifactId);
      setDeleteTarget(null);
      invalidateAfterStudioChange();
      pushToast('已删除 Studio 产物', 'info');
    },
    onError: (err: Error) => pushToast('删除产物失败', 'error', err.message),
  });

  const handleQuickExport = async (art: StudioArtifactSummary) => {
    setExportingId(art.id);
    try {
      const res =
        art.artifact_type === 'deck'
          ? await exportDeckPptx(notebookId, art.id, {
              template_id: preferredPptxTemplateId,
            })
          : await exportReport(notebookId, art.id, 'docx');
      invalidateAfterStudioChange();
      const opened = await openWithDefaultApp(res.abs_path).catch(() => false);
      const tplHint =
        art.artifact_type === 'deck' && 'template_name' in res && res.template_name
          ? `（母版：${res.template_name}）`
          : '';
      pushToast(
        art.artifact_type === 'deck' ? `已导出原生 .pptx${tplHint}` : '已导出 .docx 报告',
        'success',
        opened ? `已用默认软件打开 ${res.export_rel_path}` : `已保存至 ${res.export_rel_path}`
      );
    } catch (err) {
      pushToast('导出失败', 'error', (err as Error).message);
    } finally {
      setExportingId(null);
    }
  };

  const handleOpenArtifact = (artifact: StudioArtifactSummary) => {
    openDocumentTab({
      documentId: artifact.id,
      artifactId: artifact.id,
      title: artifact.rel_path.split('/').pop() || artifact.title,
      zone: 'studio',
      fileExt: getExtension(artifact.rel_path) || '.json',
      relPath: artifact.rel_path,
      studioType: artifact.artifact_type,
    });
  };

  const handleLauncherClick = (kind: LauncherKind) => {
    if (selectedSourceIds.length === 0) {
      pushToast('请先在左栏勾选至少一份来源文档', 'warning', 'Studio 产物严格基于已勾选来源生成');
      return;
    }
    if (activeJob) {
      pushToast('当前已有 Studio 生成任务在运行', 'info', '请等待完成或先中止当前任务');
      setActiveTab(activeJob.tabId);
      return;
    }
    setDeckCountError(null);
    setCardsCountError(null);
    setOpenModal(kind);
  };

  const allArtifacts = artifactsQuery.data?.items ?? [];
  const artifacts =
    filterType === 'all'
      ? allArtifacts
      : allArtifacts.filter((a) => a.artifact_type === filterType);

  return (
    <div className="flex h-full flex-col overflow-y-auto p-3.5 pr-4 space-y-5">
      {/* Live Streaming Progress Card */}
      {activeJob && (
        <div
          data-testid="studio-active-progress"
          className="rounded-xl border border-accent/40 bg-accent-soft/65 p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
              <span className="truncate text-[13.5px] font-semibold text-accent">
                正在生成：{activeJob.title}
              </span>
            </div>
            <Button size="xs" variant="destructive" onClick={abortActiveJob}>
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              停止
            </Button>
          </div>
          <p className="truncate text-[12.5px] text-secondary-foreground">{activeJob.stageDetail}</p>
          <div className="flex items-center gap-2.5">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(8, Math.round((activeJob.current / Math.max(1, activeJob.total)) * 100))
                  )}%`,
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => setActiveTab(activeJob.tabId)}
              className="shrink-0 text-[12px] font-medium text-accent hover:underline cursor-pointer"
            >
              查看画布
            </button>
          </div>
        </div>
      )}

      {/* Studio Launchers */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-semibold tracking-wider text-secondary-foreground">
            Studio 产物引擎
          </span>
          <Badge variant={selectedSourceIds.length > 0 ? 'zeroloss' : 'warning'}>
            已选 {selectedSourceIds.length} 份来源
          </Badge>
        </div>

        <div className="space-y-2.5">
          {STUDIO_GENERATORS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`studio-launch-${item.id}`}
                onClick={() => handleLauncherClick(item.id)}
                className="flex w-full items-start gap-3 rounded-xl border border-border bg-elevated p-3.5 text-left shadow-subtle transition-all hover:border-accent/55 hover:bg-accent-soft/35 cursor-pointer"
              >
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-canvas border border-border">
                  <Icon className={`h-[18px] w-[18px] ${item.color}`} strokeWidth={1.65} aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[14px] font-semibold leading-snug text-foreground">{item.title}</span>
                    <Badge variant="accent" className="shrink-0 whitespace-nowrap">{item.cta}</Badge>
                  </div>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-secondary-foreground">
                    {item.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Existing Artifacts List */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-semibold tracking-wider text-secondary-foreground">
            已沉淀产物 ({allArtifacts.length})
          </span>
        </div>

        {/* Type Filter Strip */}
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'report', label: '报告' },
              { id: 'deck', label: 'PPT' },
              { id: 'cards', label: '卡片' },
              { id: 'mindmap', label: '导图' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterType(f.id)}
              className={cn(
                'rounded-lg border px-2.5 py-1 text-[12.5px] transition-colors cursor-pointer',
                filterType === f.id
                  ? 'border-accent bg-accent-soft text-accent font-medium'
                  : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        {artifacts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-elevated/55 py-9 text-center text-[13.5px] text-muted-foreground">
            <Sparkles className="mx-auto mb-2 h-5 w-5 opacity-60" strokeWidth={1.5} aria-hidden="true" />
            暂无对应 Studio 产物
          </div>
        ) : (
          <div className="space-y-2.5">
            {artifacts.map((art) => {
              const meta = ARTIFACT_TYPE_META[art.artifact_type];
              const TypeIcon = meta.icon;
              const canExport = art.artifact_type === 'report' || art.artifact_type === 'deck';
              return (
                <div
                  key={art.id}
                  data-testid={`studio-artifact-${art.id}`}
                  className="rounded-xl border border-border bg-elevated p-3.5 space-y-2.5 shadow-subtle transition-colors hover:border-border-strong"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenArtifact(art)}
                      className="min-w-0 flex-1 text-left cursor-pointer group"
                    >
                      <div className="flex items-center gap-2">
                        <TypeIcon className={`h-4 w-4 shrink-0 ${meta.color}`} aria-hidden="true" />
                        <span className="truncate text-[14px] font-semibold text-foreground group-hover:text-accent">
                          {art.title}
                        </span>
                      </div>
                      <div className="mt-1 truncate font-mono text-[12px] text-muted-foreground">
                        {art.rel_path}
                      </div>
                    </button>
                    <Badge variant="neutral" className="shrink-0">
                      {meta.label}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-[12px] text-muted-foreground">
                    <span className="shrink-0">{formatRelativeTime(art.updated_at)}</span>
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      <Button size="xs" variant="ghost" onClick={() => handleOpenArtifact(art)}>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        打开
                      </Button>
                      {canExport && (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={exportingId === art.id}
                          onClick={() => void handleQuickExport(art)}
                          title={art.artifact_type === 'deck' ? '导出原生 .pptx' : '导出 .docx'}
                        >
                          {exportingId === art.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          导出
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={promoteMutation.isPending}
                        onClick={() => promoteMutation.mutate(art.id)}
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        转笔记
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`删除产物 ${art.title}`}
                        title="删除产物"
                        onClick={() => setDeleteTarget(art)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal 1: Deep Report Configuration */}
      <Dialog open={openModal === 'report'} onOpenChange={(v) => !v && setOpenModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-[18px] w-[18px] text-accent" aria-hidden="true" />
              新建深度研读报告（两阶段）
            </DialogTitle>
            <DialogDescription>
              基于当前勾选的 {selectedSourceIds.length} 份来源先生成结构化大纲，审阅修改后再逐节流式撰写带引用报告。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5 text-[13.5px]">
            <div>
              <label
                htmlFor="studio-report-title"
                className="mb-1.5 block font-medium text-foreground"
              >
                报告标题
              </label>
              <Input
                id="studio-report-title"
                value={reportTitle}
                onChange={(e) => setReportTitle(e.target.value)}
                placeholder="例如：系统架构综合评估报告（留空将自动按来源命名）"
              />
            </div>
            <div>
              <label
                htmlFor="studio-report-instruction"
                className="mb-1.5 block font-medium text-foreground"
              >
                分析侧重与写作指令（可选）
              </label>
              <textarea
                id="studio-report-instruction"
                rows={3}
                value={reportInstruction}
                onChange={(e) => setReportInstruction(e.target.value)}
                placeholder="例如：重点关注核心指标对比、成本效益与风险落地建议（可留空）"
                className="w-full resize-none rounded-lg border border-border bg-canvas px-3 py-2 text-[13.5px] leading-relaxed text-foreground placeholder:text-muted-foreground outline-none focus:border-accent focus:ring-1 focus:ring-accent"
              />
            </div>
            <label className="flex items-center justify-between rounded-xl border border-border bg-canvas/70 px-3.5 py-2.5 cursor-pointer">
              <div>
                <div className="font-medium text-foreground">开启严苛核查模式</div>
                <div className="text-[12px] text-muted-foreground">
                  撰写结束后自动审计全部断言与原文出处蕴含关系
                </div>
              </div>
              <Switch
                checked={reportStrictVerify}
                onCheckedChange={setReportStrictVerify}
                aria-label="开启报告严苛核查"
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpenModal(null)}>
              取消
            </Button>
            <Button
              disabled={outlineMutation.isPending}
              onClick={() => void handleStartReportOutline()}
            >
              {outlineMutation.isPending && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              生成阶段一大纲
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal 2: Presentation Deck PPT Configuration */}
      <Dialog open={openModal === 'deck'} onOpenChange={(v) => !v && setOpenModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Presentation className="h-[18px] w-[18px] text-warning" aria-hidden="true" />
              生成演示文稿 PPT
            </DialogTitle>
            <DialogDescription>
              基于当前勾选的 {selectedSourceIds.length} 份来源逐页推送 16:9 幻灯片，支持即时微调与原生 <code>.pptx</code> 导出。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5 text-[13.5px]">
            <div>
              <label htmlFor="studio-deck-title" className="mb-1.5 block font-medium text-foreground">
                演示文稿主题
              </label>
              <Input
                id="studio-deck-title"
                value={deckTitle}
                onChange={(e) => setDeckTitle(e.target.value)}
                placeholder="例如：季度技术评审汇报（留空将自动按来源命名）"
              />
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2">
                <label
                  htmlFor="studio-deck-audience"
                  className="mb-1.5 block font-medium text-foreground"
                >
                  目标受众（可选）
                </label>
                <Input
                  id="studio-deck-audience"
                  value={deckAudience}
                  onChange={(e) => setDeckAudience(e.target.value)}
                  placeholder="如技术管理层 / 评审专家（可留空）"
                />
              </div>
              <div>
                <label
                  htmlFor="studio-deck-slide-count"
                  className="mb-1.5 block font-medium text-foreground"
                >
                  目标页数
                </label>
                <Input
                  id="studio-deck-slide-count"
                  type="text"
                  inputMode="numeric"
                  value={deckSlideCountText}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (/^\d*$/.test(next)) {
                      setDeckSlideCountText(next);
                      setDeckCountError(null);
                    }
                  }}
                  onBlur={() => {
                    const { error } = parseValidatedRange(deckSlideCountText, 3, 30, '目标页数');
                    setDeckCountError(error);
                  }}
                  placeholder="3–30"
                  aria-invalid={Boolean(deckCountError)}
                  className={cn(
                    'font-mono tabular-nums',
                    deckCountError && 'border-destructive focus-visible:ring-destructive'
                  )}
                />
              </div>
            </div>
            {deckCountError ? (
              <p role="alert" className="text-[12px] text-destructive">
                {deckCountError}
              </p>
            ) : (
              <p className="text-[12px] text-muted-foreground">
                支持自由输入 3–30 页，受众与主题留空均可直接生成。
              </p>
            )}
            <div>
              <label className="mb-1.5 block font-medium text-foreground">
                版式主题配色（同步应用于导出 .pptx）
              </label>
              <div className="grid grid-cols-3 gap-2">
                {Object.values(DECK_THEMES).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDeckTheme(t.id)}
                    className={cn(
                      'flex flex-col items-start gap-1.5 rounded-xl border p-2.5 text-left transition-colors cursor-pointer',
                      deckTheme === t.id
                        ? 'border-accent bg-accent-soft/75 text-accent'
                        : 'border-border bg-canvas hover:bg-muted'
                    )}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-border-strong"
                        style={{ backgroundColor: t.swatch }}
                      />
                      <span className="font-mono text-[12px] opacity-75">16:9</span>
                    </div>
                    <span className="text-[13px] font-semibold">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <PptxTemplateSelector
              notebookId={notebookId}
              selectedTemplateId={preferredPptxTemplateId}
              onSelectTemplateId={setPreferredPptxTemplateId}
              variant="panel"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpenModal(null)}>
              取消
            </Button>
            <Button onClick={() => void handleStartDeck()}>开始流式生成 PPT</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal 3: Dedicated Concept / Flashcard / Mindmap Configuration */}
      {(() => {
        const directMode: DirectCardsLauncherKind | null =
          openModal === 'concept' || openModal === 'flashcard' || openModal === 'mindmap'
            ? openModal
            : null;
        const modalMeta = directMode ? CARDS_MODAL_META[directMode] : null;
        const ModalIcon = modalMeta?.icon ?? LayoutGrid;
        return (
          <Dialog open={Boolean(directMode)} onOpenChange={(v) => !v && setOpenModal(null)}>
            <DialogContent className="max-w-md" data-testid="studio-direct-cards-modal">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ModalIcon
                    className={cn('h-[18px] w-[18px]', modalMeta?.color)}
                    aria-hidden="true"
                  />
                  {modalMeta?.title}
                </DialogTitle>
                <DialogDescription>{modalMeta?.desc}</DialogDescription>
              </DialogHeader>
              <div className="space-y-3.5 text-[13.5px]">
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="col-span-2">
                    <label
                      htmlFor="studio-cards-title"
                      className="mb-1.5 block font-medium text-foreground"
                    >
                      标题
                    </label>
                    <Input
                      id="studio-cards-title"
                      value={cardsTitle}
                      onChange={(e) => setCardsTitle(e.target.value)}
                      placeholder={modalMeta?.placeholder}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="studio-cards-count"
                      className="mb-1.5 block font-medium text-foreground"
                    >
                      {modalMeta?.countLabel}
                    </label>
                    <Input
                      id="studio-cards-count"
                      type="text"
                      inputMode="numeric"
                      value={cardsCountText}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (/^\d*$/.test(next)) {
                          setCardsCountText(next);
                          setCardsCountError(null);
                        }
                      }}
                      onBlur={() => {
                        if (!modalMeta) return;
                        const { error } = parseValidatedRange(
                          cardsCountText,
                          3,
                          20,
                          modalMeta.countLabel
                        );
                        setCardsCountError(error);
                      }}
                      placeholder="3–20"
                      aria-invalid={Boolean(cardsCountError)}
                      className={cn(
                        'font-mono tabular-nums',
                        cardsCountError && 'border-destructive focus-visible:ring-destructive'
                      )}
                    />
                  </div>
                </div>
                {cardsCountError && (
                  <p role="alert" className="text-[12px] text-destructive">
                    {cardsCountError}
                  </p>
                )}
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setOpenModal(null)}>
                  取消
                </Button>
                <Button
                  onClick={() => directMode && void handleStartCardsOrMindmap(directMode)}
                >
                  {modalMeta?.submitLabel ?? '开始流式生成'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* Delete Confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>确认删除 Studio 产物</DialogTitle>
            <DialogDescription>
              将移除产物「{deleteTarget?.title}」（<code>{deleteTarget?.rel_path}</code>）及其关联元数据，是否继续？
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              {deleteMutation.isPending && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
