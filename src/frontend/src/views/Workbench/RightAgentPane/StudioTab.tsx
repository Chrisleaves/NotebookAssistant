import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import {
  BookmarkPlus,
  ChevronDown,
  ExternalLink,
  ListFilter,
  Loader2,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  deleteStudioArtifact,
  listStudioArtifacts,
  promoteArtifactToNote,
  streamCardsGenerate,
} from '@/api/endpoints/studio';
import { fetchNotebookTree } from '@/api/endpoints/tree';
import type {
  CardsMode,
  QuizQuestionType,
  StudioArtifactSummary,
  TreeFileNode,
  TreeNode,
} from '@/api/types';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import {
  formatStudioTabTitle,
  getStudioTypeDisplayLabel,
} from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import {
  resolveStudioVisualKind,
  StudioKindIcon,
  type StudioVisualKind,
} from '@/components/StudioKindIcon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/controls';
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
import { useI18n, type TranslationKey } from '@/i18n';

interface StudioTabProps {
  notebookId: string;
}

type DirectCardsLauncherKind = 'concept' | 'quiz' | 'mindmap';
type ArtifactFilterKind = 'all' | DirectCardsLauncherKind;

const STUDIO_GENERATORS: Array<{
  id: DirectCardsLauncherKind;
  titleKey: TranslationKey;
  descKey: TranslationKey;
  ctaKey: TranslationKey;
}> = [
  {
    id: 'concept',
    titleKey: 'studio.cardsTitle',
    descKey: 'studio.cardsDesc',
    ctaKey: 'studio.cardsBtn',
  },
  {
    id: 'quiz',
    titleKey: 'studio.quizTitle',
    descKey: 'studio.quizDesc',
    ctaKey: 'studio.quizBtn',
  },
  {
    id: 'mindmap',
    titleKey: 'studio.mindmapTitle',
    descKey: 'studio.mindmapDesc',
    ctaKey: 'studio.mindmapBtn',
  },
];

const CARDS_MODAL_META: Record<
  DirectCardsLauncherKind,
  {
    titlePlaceholder: string;
    focusPlaceholder: string;
    countLabel: string;
    typeLabel: string;
  }
> = {
  concept: {
    titlePlaceholder: '请输入概念卡标题',
    focusPlaceholder: '输入希望重点提炼的概念或方向（选填）',
    countLabel: '卡片数量',
    typeLabel: '概念知识卡',
  },
  quiz: {
    titlePlaceholder: '请输入问答自测标题',
    focusPlaceholder: '输入希望侧重考查的知识点或难度方向（选填）',
    countLabel: '题目数量',
    typeLabel: '问答自测',
  },
  mindmap: {
    titlePlaceholder: '请输入思维导图标题',
    focusPlaceholder: '输入希望重点展开的脉络或模块方向（选填）',
    countLabel: '分支数量',
    typeLabel: '层级思维导图',
  },
};

const QUIZ_TYPE_OPTIONS: Array<{ id: QuizQuestionType; labelKey: TranslationKey }> = [
  { id: 'single_choice', labelKey: 'studio.quizSingle' },
  { id: 'multiple_choice', labelKey: 'studio.quizMultiple' },
  { id: 'fill_blank', labelKey: 'studio.quizFill' },
];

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

function extractCardsModeFromMeta(art: StudioArtifactSummary): string | null {
  const raw = art.meta?.mode;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

interface ModalSourcePickerProps {
  sources: TreeFileNode[];
  selectedIds: string[];
  open: boolean;
  onToggleOpen: () => void;
  onChangeSelected: (next: string[]) => void;
}

function ModalSourcePicker({
  sources,
  selectedIds,
  open,
  onToggleOpen,
  onChangeSelected,
}: ModalSourcePickerProps) {
  const { t } = useI18n();
  const allSelected =
    sources.length > 0 && sources.every((src) => selectedIds.includes(src.id));

  const toggleOne = (id: string) => {
    if (selectedIds.includes(id)) {
      onChangeSelected(selectedIds.filter((sid) => sid !== id));
    } else {
      onChangeSelected([...selectedIds, id]);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-medium text-foreground">
          {t('studio.modalSourceLabel')}
        </span>
        <div className="flex items-center gap-1.5">
          {sources.length > 0 && (
            <button
              type="button"
              data-testid="studio-source-select-all-btn"
              onClick={() => onChangeSelected(allSelected ? [] : sources.map((src) => src.id))}
              className="rounded-lg border border-border bg-canvas px-2 py-1 text-[12px] font-medium text-secondary-foreground hover:border-accent/40 hover:text-accent transition-colors cursor-pointer"
            >
              {allSelected ? t('studio.sourcePickerClear') : t('studio.sourcePickerAll')}
            </button>
          )}
          <button
            type="button"
            data-testid="studio-source-picker-toggle"
            aria-expanded={open}
            onClick={onToggleOpen}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer',
              selectedIds.length > 0
                ? 'border-accent/40 bg-accent-soft/60 text-accent hover:bg-accent-soft'
                : 'border-warning-border bg-warning-bg text-warning hover:opacity-90'
            )}
          >
            <ListFilter className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {t('studio.modalPickSources', { selected: selectedIds.length, total: sources.length })}
            </span>
            <ChevronDown
              className={cn(
                'h-3.5 w-3.5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                open && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Smooth animated CSS Grid expand / collapse */}
      <div
        data-testid="studio-source-picker-drawer"
        data-state={open ? 'open' : 'closed'}
        aria-hidden={!open}
        className={cn(
          'grid transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
          open
            ? 'grid-rows-[1fr] opacity-100 translate-y-0'
            : 'grid-rows-[0fr] opacity-0 -translate-y-1 pointer-events-none'
        )}
      >
        <div className="overflow-hidden">
          <div
            data-testid="studio-source-picker-list"
            className="rounded-xl border border-border bg-canvas/80 p-2.5 space-y-2"
          >
            {sources.length === 0 ? (
              <p className="py-2 text-center text-[12px] text-muted-foreground">
                {t('studio.sourcePickerEmpty')}
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-border/70 pb-1.5 text-[12px]">
                  <span className="text-muted-foreground">{t('studio.sourcePickerHint')}</span>
                  <button
                    type="button"
                    tabIndex={open ? 0 : -1}
                    onClick={() =>
                      onChangeSelected(allSelected ? [] : sources.map((src) => src.id))
                    }
                    className="font-medium text-accent hover:underline cursor-pointer"
                  >
                    {allSelected ? t('studio.sourcePickerClear') : t('studio.sourcePickerAll')}
                  </button>
                </div>
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {sources.map((src) => {
                    const checked = selectedIds.includes(src.id);
                    return (
                      <label
                        key={src.id}
                        className={cn(
                          'flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] transition-colors cursor-pointer',
                          checked
                            ? 'bg-accent-soft/55 text-foreground'
                            : 'hover:bg-muted/70 text-secondary-foreground'
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          tabIndex={open ? 0 : -1}
                          onCheckedChange={() => toggleOne(src.id)}
                          aria-label={`选择来源 ${src.name}`}
                        />
                        <FileTypeBadgeIcon
                          ext={src.file_ext}
                          name={src.name}
                          className="h-4 w-4 shrink-0"
                        />
                        <span className="min-w-0 flex-1 truncate">{src.name}</span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function StudioTab({ notebookId }: StudioTabProps) {
  const { t, language } = useI18n();
  const queryClient = useQueryClient();
  const selectedSourceIds = useScopeStore((s) => s.selectedSourceIds);
  const { openDocumentTab, closeTab } = useWorkbenchStore.getState();
  const { activeJob, unseenArtifactIds } = useStudioStore(
    useShallow((s) => ({
      activeJob: s.activeJob,
      unseenArtifactIds: s.unseenArtifactIds,
    }))
  );
  const {
    markArtifactUnseen,
    markArtifactSeen,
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

  const [filterType, setFilterType] = useState<ArtifactFilterKind>('all');
  const [openModal, setOpenModal] = useState<DirectCardsLauncherKind | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudioArtifactSummary | null>(null);
  const [submittingLaunch, setSubmittingLaunch] = useState(false);
  const submittingLaunchRef = useRef(false);

  // Per-modal source selection state
  const [modalSourceIds, setModalSourceIds] = useState<string[]>([]);
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);

  // Concept / Quiz / Mindmap launcher form (title required, count starts blank on every open)
  const [cardsTitle, setCardsTitle] = useState('');
  const [cardsTitleError, setCardsTitleError] = useState<string | null>(null);
  const [cardsFocus, setCardsFocus] = useState('');
  const [cardsCountText, setCardsCountText] = useState('');
  const [cardsCountError, setCardsCountError] = useState<string | null>(null);
  const [quizQuestionTypes, setQuizQuestionTypes] = useState<QuizQuestionType[]>([
    'single_choice',
    'multiple_choice',
    'fill_blank',
  ]);

  const treeQuery = useQuery({
    queryKey: ['tree', notebookId],
    queryFn: () => fetchNotebookTree(notebookId),
    staleTime: 10_000,
  });

  const allSources = useMemo(
    () => (treeQuery.data ? flattenTreeFiles(treeQuery.data.zones.sources) : []),
    [treeQuery.data]
  );

  const artifactsQuery = useQuery({
    queryKey: ['studio-artifacts', notebookId],
    queryFn: () => listStudioArtifacts(notebookId),
  });

  const invalidateAfterStudioChange = (includeUsage = false) => {
    void queryClient.invalidateQueries({ queryKey: ['studio-artifacts', notebookId] });
    void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
    void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
    if (includeUsage) {
      void queryClient.invalidateQueries({ queryKey: ['usage'] });
    }
  };

  const handleStartCardsOrMindmap = async (mode: DirectCardsLauncherKind) => {
    if (submittingLaunchRef.current) return;
    const cleanTitle = cardsTitle.trim();
    if (!cleanTitle) {
      setCardsTitleError('请输入标题');
      return;
    }
    setCardsTitleError(null);

    if (modalSourceIds.length === 0) {
      pushToast('请先选择至少一份参考来源', 'warning');
      setSourcePickerOpen(true);
      return;
    }
    if (activeJob) {
      pushToast('当前已有正在执行的 Studio 生成任务', 'warning');
      return;
    }
    const meta = CARDS_MODAL_META[mode];
    let countVal: number | undefined;
    if (mode !== 'mindmap') {
      const { value: parsedCount, error } = parseValidatedRange(
        cardsCountText,
        1,
        20,
        meta.countLabel
      );
      if (error || parsedCount === null) {
        setCardsCountError(error);
        return;
      }
      countVal = parsedCount;
    }
    setCardsCountError(null);
    if (mode === 'quiz' && quizQuestionTypes.length === 0) {
      pushToast('请至少选择一种出题题型', 'warning');
      return;
    }

    submittingLaunchRef.current = true;
    setSubmittingLaunch(true);
    let modelReady = false;
    try {
      modelReady = await ensureModelConfigured(queryClient, 'chat');
    } finally {
      submittingLaunchRef.current = false;
      setSubmittingLaunch(false);
    }
    if (!modelReady) {
      setOpenModal(null);
      return;
    }
    if (useStudioStore.getState().activeJob) return;

    const chosenSources = [...modalSourceIds];
    const focusText = cardsFocus.trim();
    const displayLabel = formatStudioTabTitle(
      cleanTitle,
      mode === 'mindmap' ? 'mindmap' : 'cards',
      mode
    );
    const controller = new AbortController();

    if (mode === 'mindmap') {
      const tabId = `bg_mindmap_${Date.now()}`;
      startMindmapStream({
        tabId,
        title: cleanTitle,
        sourceIds: chosenSources,
        expectedCount: 6,
        controller,
      });
      setOpenModal(null);

      try {
        await streamCardsGenerate(
          notebookId,
          {
            mode: 'mindmap',
            title: cleanTitle,
            focus: focusText,
            source_ids: chosenSources,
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
              if (
                !triggerApiKeyAlertIfMatched({ code: evt.data.code, message: evt.data.message })
              ) {
                pushToast('层级思维导图生成失败', 'error', evt.data.message);
              }
            } else if (evt.event === 'done') {
              finishMindmapStream(tabId, evt.data.artifact_id, evt.data.rel_path);
              markArtifactUnseen(evt.data.artifact_id);
              invalidateAfterStudioChange(true);
              pushToast(
                `「${displayLabel}」已生成完毕`,
                'success',
                '请在 Studio 产物列表中点击查看'
              );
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
            pushToast('层级思维导图生成失败', 'error', msg);
          }
        }
      }
      return;
    }

    // Concept Card / Quiz
    const targetMode: CardsMode = mode;
    const resolvedCount = countVal ?? 6;
    const tabId = `bg_cards_${Date.now()}`;
    startCardsStream({
      tabId,
      title: cleanTitle,
      mode: targetMode,
      sourceIds: chosenSources,
      expectedCount: resolvedCount,
      controller,
    });
    setOpenModal(null);

    try {
      await streamCardsGenerate(
        notebookId,
        {
          mode: targetMode,
          title: cleanTitle,
          focus: focusText,
          count: resolvedCount,
          question_types: targetMode === 'quiz' ? [...quizQuestionTypes] : undefined,
          source_ids: chosenSources,
        },
        (evt) => {
          if (evt.event === 'status') {
            setCardsStage(tabId, evt.data.detail);
          } else if (evt.event === 'item_ready' && evt.data.kind === 'card') {
            appendCardItem(tabId, evt.data.item);
          } else if (evt.event === 'error') {
            failCardsStream(tabId, evt.data.message);
            if (!triggerApiKeyAlertIfMatched({ code: evt.data.code, message: evt.data.message })) {
              pushToast(`${meta.typeLabel}生成失败`, 'error', evt.data.message);
            }
          } else if (evt.event === 'done') {
            finishCardsStream(tabId, evt.data.artifact_id, evt.data.rel_path);
            markArtifactUnseen(evt.data.artifact_id);
            invalidateAfterStudioChange(true);
            pushToast(
              `「${displayLabel}」已生成完毕`,
              'success',
              '请在 Studio 产物列表中点击查看'
            );
          }
        },
        controller.signal
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        failCardsStream(tabId, `已手动中止${meta.typeLabel}生成`);
        pushToast(`已中止${meta.typeLabel}生成`, 'info');
      } else {
        const msg = (err as Error).message || `${meta.typeLabel}生成失败`;
        failCardsStream(tabId, msg);
        if (!triggerApiKeyAlertIfMatched(err)) {
          pushToast(`${meta.typeLabel}生成失败`, 'error', msg);
        }
      }
    }
  };

  const promoteMutation = useMutation({
    mutationFn: (artifactId: string) => promoteArtifactToNote(notebookId, artifactId),
    onSuccess: (res) => {
      invalidateAfterStudioChange();
      const noteTitle = (res.rel_path.split('/').pop() || 'Studio笔记.md').replace(/\.md$/i, '');
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || 'Studio笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已将 Studio 产物转为笔记', 'success', noteTitle);
    },
    onError: (err: Error) => pushToast('转存笔记失败', 'error', err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (artifactId: string) => deleteStudioArtifact(notebookId, artifactId),
    onSuccess: (_res, artifactId) => {
      closeTab(artifactId);
      markArtifactSeen(artifactId);
      setDeleteTarget(null);
      invalidateAfterStudioChange();
      pushToast('已删除 Studio 产物', 'info');
    },
    onError: (err: Error) => pushToast('删除产物失败', 'error', err.message),
  });

  const handleOpenArtifact = (artifact: StudioArtifactSummary) => {
    markArtifactSeen(artifact.id);
    const cardsMode = extractCardsModeFromMeta(artifact);
    const visualKind = resolveStudioVisualKind(artifact.artifact_type, cardsMode);
    const friendlyTitle = formatStudioTabTitle(
      artifact.title || artifact.rel_path.split('/').pop() || '',
      artifact.artifact_type,
      cardsMode
    );
    openDocumentTab({
      documentId: artifact.id,
      artifactId: artifact.id,
      title: friendlyTitle,
      zone: 'studio',
      fileExt: getExtension(artifact.rel_path) || '.json',
      relPath: artifact.rel_path,
      studioType: artifact.artifact_type,
      studioVisualKind: visualKind,
    });
  };

  const handleLauncherClick = (kind: DirectCardsLauncherKind) => {
    if (activeJob) {
      pushToast('当前已有 Studio 生成任务在后台运行', 'info', '请等待完成或先停止当前任务');
      return;
    }
    // Reset every field cleanly: title blank (required), count blank (no default 6)
    setCardsTitle('');
    setCardsTitleError(null);
    setCardsFocus('');
    setCardsCountText('');
    setCardsCountError(null);
    setQuizQuestionTypes(['single_choice', 'multiple_choice', 'fill_blank']);

    // Default all sources UNCHECKED so the user explicitly picks (or clicks Select All)
    setModalSourceIds([]);
    setSourcePickerOpen(false);
    setOpenModal(kind);
  };

  // Focus Studio artifacts exclusively on study tools (Concept Cards, Quiz, Mindmap)
  const studyArtifacts = useMemo(() => {
    const raw = artifactsQuery.data?.items ?? [];
    return raw.filter((a) => a.artifact_type === 'cards' || a.artifact_type === 'mindmap');
  }, [artifactsQuery.data?.items]);

  const artifacts =
    filterType === 'all'
      ? studyArtifacts
      : studyArtifacts.filter(
          (a) => resolveStudioVisualKind(a.artifact_type, extractCardsModeFromMeta(a)) === filterType
        );

  const activeJobVisualKind: StudioVisualKind = activeJob
    ? activeJob.type === 'cards' && activeJob.typeLabel === '问答自测'
      ? 'quiz'
      : resolveStudioVisualKind(activeJob.type)
    : 'concept';

  const canSubmitDirectModal = Boolean(
    openModal &&
      cardsTitle.trim().length > 0 &&
      modalSourceIds.length > 0 &&
      (openModal === 'mindmap' || cardsCountText.trim().length > 0) &&
      !cardsCountError &&
      !cardsTitleError
  );

  return (
    <div className="flex h-full flex-col overflow-y-auto p-3.5 pr-4 space-y-5">
      {/* Background Generation Luminous Aurora Border Card */}
      {activeJob && (
        <div data-testid="studio-active-progress" className="studio-aurora-card shrink-0">
          <div className="studio-aurora-card-inner p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <StudioKindIcon kind={activeJobVisualKind} size="sm" />
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-foreground">
                    {activeJob.title}
                  </div>
                  <div className="text-[11.5px] font-medium text-accent">
                    {activeJob.typeLabel || getStudioTypeDisplayLabel(activeJob.type)} ·{' '}
                    {t('studio.runningBg')}
                  </div>
                </div>
              </div>
              <Button size="xs" variant="destructive" onClick={abortActiveJob}>
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                {t('ask.stop')}
              </Button>
            </div>
            <p className="truncate text-[12px] text-secondary-foreground">{activeJob.stageDetail}</p>
          </div>
        </div>
      )}

      {/* Study Studio Generators (Concept Cards, AI Quiz, Mindmap) */}
      <section className="shrink-0 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-semibold tracking-wider text-secondary-foreground">
            {t('studio.generateSection')}
          </span>
          <Badge variant={selectedSourceIds.length > 0 ? 'zeroloss' : 'neutral'}>
            {t('studio.selectedSources', { count: selectedSourceIds.length })}
          </Badge>
        </div>

        <div className="space-y-2.5">
          {STUDIO_GENERATORS.map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`studio-launch-${item.id}`}
              onClick={() => handleLauncherClick(item.id)}
              className="group flex w-full items-start gap-3 rounded-xl border border-border bg-elevated p-3.5 text-left shadow-subtle transition-all hover:border-accent/55 hover:bg-accent-soft/35 cursor-pointer"
            >
              <StudioKindIcon
                kind={item.id}
                size="md"
                className="mt-0.5 transition-transform duration-200 group-hover:scale-[1.04]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[14px] font-semibold leading-snug text-foreground">
                    {t(item.titleKey)}
                  </span>
                  <Badge variant="accent" className="shrink-0 whitespace-nowrap">
                    {t(item.ctaKey)}
                  </Badge>
                </div>
                <p className="mt-1 text-[12.5px] leading-relaxed text-secondary-foreground">
                  {t(item.descKey)}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Existing Studio Artifacts List */}
      <section className="shrink-0 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-semibold tracking-wider text-secondary-foreground">
            {t('studio.artifactsSection')} ({studyArtifacts.length})
          </span>
        </div>

        {/* Type Filter Strip (Study Tools Only) */}
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: t('studio.filterAll') },
              { id: 'concept', label: t('studio.filterCards') },
              { id: 'quiz', label: t('studio.filterQuiz') },
              { id: 'mindmap', label: t('studio.filterMindmap') },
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
            {t('studio.emptyArtifacts')}
          </div>
        ) : (
          <div className="space-y-2.5">
            {artifacts.map((art) => {
              const cardsMode = extractCardsModeFromMeta(art);
              const visualKind = resolveStudioVisualKind(art.artifact_type, cardsMode);
              const isUnseen = unseenArtifactIds.includes(art.id);
              const typeBadgeLabel =
                visualKind === 'concept'
                  ? t('studio.filterCards')
                  : visualKind === 'quiz'
                    ? t('studio.filterQuiz')
                    : t('studio.filterMindmap');
              return (
                <div
                  key={art.id}
                  data-testid={`studio-artifact-${art.id}`}
                  data-unseen={isUnseen ? 'true' : undefined}
                  className={cn(
                    'rounded-xl border p-3.5 space-y-2.5 shadow-subtle transition-all',
                    isUnseen
                      ? 'border-accent/55 bg-accent-soft/30 ring-1 ring-accent/20'
                      : 'border-border bg-elevated hover:border-border-strong'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenArtifact(art)}
                      className="min-w-0 flex-1 text-left cursor-pointer group"
                    >
                      <div className="flex items-center gap-2.5">
                        <StudioKindIcon kind={visualKind} size="sm" />
                        <span className="truncate text-[14px] font-semibold text-foreground group-hover:text-accent">
                          {art.title}
                        </span>
                        {isUnseen && (
                          <span
                            data-testid={`studio-artifact-unseen-${art.id}`}
                            title={t('studio.artifactsSection')}
                            className="relative inline-flex h-2 w-2 shrink-0"
                          >
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-75" />
                            <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
                          </span>
                        )}
                      </div>
                    </button>
                    <Badge variant={isUnseen ? 'accent' : 'neutral'} className="shrink-0">
                      {typeBadgeLabel}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-[12px] text-muted-foreground">
                    <span className="shrink-0">{formatRelativeTime(art.updated_at, language)}</span>
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      <Button size="xs" variant="ghost" onClick={() => handleOpenArtifact(art)}>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('common.open')}
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={promoteMutation.isPending}
                        onClick={() => promoteMutation.mutate(art.id)}
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('studio.promoteNote')}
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

      {/* Dedicated Concept / Quiz / Mindmap Configuration Modal */}
      {(() => {
        const directMode = openModal;
        const modalMeta = directMode ? CARDS_MODAL_META[directMode] : null;
        const localizedModalTitle =
          directMode === 'concept'
            ? t('studio.modalConceptTitle')
            : directMode === 'quiz'
              ? t('studio.modalQuizTitle')
              : directMode === 'mindmap'
                ? t('studio.modalMindmapTitle')
                : '';
        const localizedCountLabel =
          directMode === 'concept'
            ? t('studio.modalCardCount')
            : directMode === 'quiz'
              ? t('studio.modalQuizCount')
              : directMode === 'mindmap'
                ? t('studio.modalNodeCount')
                : '';
        const localizedSubmitLabel =
          directMode === 'concept'
            ? t('studio.modalConceptSubmit')
            : directMode === 'quiz'
              ? t('studio.modalQuizSubmit')
              : directMode === 'mindmap'
                ? t('studio.modalMindmapSubmit')
                : t('common.confirm');
        return (
          <Dialog open={Boolean(directMode)} onOpenChange={(v) => !v && setOpenModal(null)}>
            <DialogContent className="max-w-md" data-testid="studio-direct-cards-modal">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2.5">
                  {directMode && <StudioKindIcon kind={directMode} size="sm" />}
                  {localizedModalTitle}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  配置 Studio 学习产物参数并选择参考来源
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3.5 text-[13.5px]">
                <div className={cn('grid gap-2.5', directMode === 'mindmap' ? 'grid-cols-1' : 'grid-cols-3')}>
                  <div className={directMode === 'mindmap' ? 'col-span-1' : 'col-span-2'}>
                    <label
                      htmlFor="studio-cards-title"
                      className="mb-1.5 block font-medium text-foreground"
                    >
                      {t('studio.modalTitleLabel')}{' '}
                      <span className="text-destructive" aria-hidden="true">
                        *
                      </span>
                    </label>
                    <Input
                      id="studio-cards-title"
                      required
                      value={cardsTitle}
                      onChange={(e) => {
                        setCardsTitle(e.target.value);
                        if (cardsTitleError && e.target.value.trim()) {
                          setCardsTitleError(null);
                        }
                      }}
                      onBlur={() => {
                        if (!cardsTitle.trim()) {
                          setCardsTitleError('请输入标题');
                        }
                      }}
                      placeholder={modalMeta?.titlePlaceholder}
                      aria-invalid={Boolean(cardsTitleError)}
                      className={cn(
                        cardsTitleError && 'border-destructive focus-visible:ring-destructive'
                      )}
                    />
                  </div>
                  {directMode !== 'mindmap' && (
                    <div>
                      <label
                        htmlFor="studio-cards-count"
                        className="mb-1.5 block font-medium text-foreground"
                      >
                        {localizedCountLabel}{' '}
                        <span className="text-destructive" aria-hidden="true">
                          *
                        </span>
                      </label>
                      <Input
                        id="studio-cards-count"
                        type="text"
                        inputMode="numeric"
                        required
                        value={cardsCountText}
                        onChange={(e) => {
                          const next = e.target.value;
                          if (/^\d*$/.test(next)) {
                            setCardsCountText(next);
                            setCardsCountError(null);
                          }
                        }}
                        onBlur={() => {
                          if (!directMode) return;
                          const { error } = parseValidatedRange(
                            cardsCountText,
                            1,
                            20,
                            localizedCountLabel
                          );
                          setCardsCountError(error);
                        }}
                        placeholder="1–20"
                        aria-invalid={Boolean(cardsCountError)}
                        className={cn(
                          'font-mono tabular-nums',
                          cardsCountError && 'border-destructive focus-visible:ring-destructive'
                        )}
                      />
                    </div>
                  )}
                </div>
                {cardsTitleError && (
                  <p role="alert" className="text-[12px] text-destructive">
                    {cardsTitleError}
                  </p>
                )}
                {cardsCountError && (
                  <p role="alert" className="text-[12px] text-destructive">
                    {cardsCountError}
                  </p>
                )}

                {directMode === 'quiz' && (
                  <div>
                    <label className="mb-1.5 block font-medium text-foreground">
                      {t('studio.modalQuizTypes')}
                    </label>
                    <div data-testid="quiz-type-selector" className="grid grid-cols-3 gap-2">
                      {QUIZ_TYPE_OPTIONS.map((opt) => {
                        const checked = quizQuestionTypes.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`quiz-type-toggle-${opt.id}`}
                            aria-pressed={checked}
                            onClick={() => {
                              if (checked && quizQuestionTypes.length <= 1) {
                                pushToast(t('studio.modalQuizTypes'), 'warning');
                                return;
                              }
                              setQuizQuestionTypes((prev) =>
                                prev.includes(opt.id)
                                  ? prev.filter((item) => item !== opt.id)
                                  : [...prev, opt.id]
                              );
                            }}
                            className={cn(
                              'flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer',
                              checked
                                ? 'border-accent bg-accent-soft/80 text-accent shadow-subtle'
                                : 'border-border bg-canvas text-secondary-foreground hover:bg-muted'
                            )}
                          >
                            {t(opt.labelKey)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="studio-cards-focus"
                    className="mb-1.5 block font-medium text-foreground"
                  >
                    {t('studio.modalFocusLabel')}
                  </label>
                  <textarea
                    id="studio-cards-focus"
                    rows={2}
                    value={cardsFocus}
                    onChange={(e) => setCardsFocus(e.target.value)}
                    placeholder={modalMeta?.focusPlaceholder}
                    className="w-full resize-none rounded-lg border border-border bg-canvas px-3 py-2 text-[13.5px] leading-relaxed text-foreground placeholder:text-muted-foreground outline-none focus:border-accent focus:ring-1 focus:ring-accent"
                  />
                </div>

                <ModalSourcePicker
                  sources={allSources}
                  selectedIds={modalSourceIds}
                  open={sourcePickerOpen}
                  onToggleOpen={() => setSourcePickerOpen((v) => !v)}
                  onChangeSelected={setModalSourceIds}
                />
              </div>
              <DialogFooter>
                <Button variant="ghost" disabled={submittingLaunch} onClick={() => setOpenModal(null)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  data-testid="studio-modal-submit-btn"
                  disabled={submittingLaunch || !canSubmitDirectModal}
                  onClick={() => directMode && void handleStartCardsOrMindmap(directMode)}
                >
                  {submittingLaunch && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  )}
                  {localizedSubmitLabel}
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
            <DialogTitle>{t('studio.modalDeleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('studio.modalDeleteDesc', { title: deleteTarget?.title ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              {deleteMutation.isPending && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              {t('aiSettings.confirmDeleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
