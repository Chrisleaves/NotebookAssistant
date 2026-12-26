import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FlipHorizontal2,
  Loader2,
  RotateCcw,
  Square,
  XCircle,
} from 'lucide-react';
import {
  getStudioArtifact,
  listStudioArtifacts,
  promoteArtifactToNote,
} from '@/api/endpoints/studio';
import type { CardItem, CardsSchema, QuizQuestionType } from '@/api/types';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import {
  canFetchArtifactDetail,
  resolveArtifactId,
  StudioCitationChip,
} from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { StudioKindIcon } from '@/components/StudioKindIcon';
import { MathText } from '@/components/MathText';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

interface CardsWallProps {
  notebookId: string;
  tabId: string;
  artifactId?: string;
  relPath: string;
}

function normalizeTextAnswer(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。；：、！？,.!?;:（）()]/g, '');
}

function extractOptionKey(opt: string, fallbackIndex: number): string {
  const m = opt.trim().match(/^([A-Fa-f])[.、．:：\s]/);
  if (m) return m[1].toUpperCase();
  return String.fromCharCode(65 + fallbackIndex);
}

function inferQuizType(item: CardItem): QuizQuestionType {
  if (item.question_type) return item.question_type;
  if (item.options && item.options.length > 0) {
    return (item.correct_answers?.length ?? 0) > 1 ? 'multiple_choice' : 'single_choice';
  }
  return 'fill_blank';
}

function hasAnswer(val: string[] | string | undefined): boolean {
  if (Array.isArray(val)) return val.length > 0;
  return typeof val === 'string' && val.trim().length > 0;
}

function gradeQuizItem(item: CardItem, userAnswer: string[] | string | undefined): boolean {
  const qType = inferQuizType(item);
  const expected = (item.correct_answers || []).filter(Boolean);
  if (expected.length === 0) return false;

  if (qType === 'single_choice') {
    const picked = Array.isArray(userAnswer) ? userAnswer[0] : userAnswer;
    if (!picked) return false;
    return expected.map((e) => e.trim().toUpperCase()).includes(picked.trim().toUpperCase());
  }

  if (qType === 'multiple_choice') {
    const pickedArr = Array.isArray(userAnswer) ? userAnswer : userAnswer ? [userAnswer] : [];
    const pickedSet = new Set(pickedArr.map((p) => p.trim().toUpperCase()));
    const expectedSet = new Set(expected.map((e) => e.trim().toUpperCase()));
    if (pickedSet.size !== expectedSet.size) return false;
    for (const key of expectedSet) {
      if (!pickedSet.has(key)) return false;
    }
    return true;
  }

  // fill_blank
  const typed = typeof userAnswer === 'string' ? userAnswer : '';
  const normTyped = normalizeTextAnswer(typed);
  if (!normTyped) return false;
  return expected.some((ans) => normalizeTextAnswer(ans) === normTyped);
}

export function CardsWall({ notebookId, tabId, artifactId, relPath }: CardsWallProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const openDocumentTab = useWorkbenchStore.getState().openDocumentTab;
  const streamState = useStudioStore(
    (s) => s.cardsStreams[tabId] || (artifactId ? s.cardsStreams[artifactId] : undefined)
  );
  const abortActiveJob = useStudioStore.getState().abortActiveJob;

  const isStreaming = streamState?.status === 'streaming';
  const candidateId = streamState?.artifactId || artifactId || tabId;
  const needsArtifactLookup =
    !isStreaming &&
    Boolean(candidateId) &&
    !candidateId.startsWith('art_') &&
    !candidateId.startsWith('draft_');

  const artifactsListQuery = useQuery({
    queryKey: ['studio-artifacts', notebookId],
    queryFn: () => listStudioArtifacts(notebookId),
    enabled: needsArtifactLookup,
    staleTime: 30_000,
  });

  const resolvedId = resolveArtifactId(
    artifactsListQuery.data?.items,
    candidateId,
    streamState?.relPath || relPath
  );

  const detailQuery = useQuery({
    queryKey: ['studio-artifact', notebookId, resolvedId],
    queryFn: () => getStudioArtifact(notebookId, resolvedId),
    enabled: !isStreaming && canFetchArtifactDetail(resolvedId, artifactsListQuery.isFetched),
  });

  const cardsData: CardsSchema | null = useMemo(() => {
    if (isStreaming && streamState?.cards) return streamState.cards;
    if (detailQuery.data?.content && typeof detailQuery.data.content === 'object') {
      return detailQuery.data.content as CardsSchema;
    }
    return streamState?.cards ?? null;
  }, [isStreaming, streamState?.cards, detailQuery.data?.content]);

  const allItems = cardsData?.items ?? [];

  // Determine whether this artifact is an Interactive AI Quiz (non-card, graded) or Concept Flashcards (centered single 3D card)
  const isQuizMode = useMemo(() => {
    if (cardsData?.mode === 'quiz') return true;
    return allItems.some((item) => Boolean(item.question_type));
  }, [cardsData?.mode, allItems]);

  // --- Single Centered Flashcard State (Concept Mode) ---
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [liftArc, setLiftArc] = useState<'none' | 'a' | 'b'>('none');

  // --- Single-Question Interactive Quiz State (Quiz Mode: Single / Multi / Fill-Blank) ---
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string | string[]>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);

  // Reset local state when switching artifact
  useEffect(() => {
    setCardIdx(0);
    setFlipped(false);
    setLiftArc('none');
    setQuizIdx(0);
    setQuizAnswers({});
    setQuizSubmitted(false);
  }, [resolvedId]);

  const safeIdx = Math.min(cardIdx, Math.max(0, allItems.length - 1));
  const currentCard: CardItem | undefined = allItems[safeIdx];

  const safeQuizIdx = Math.min(quizIdx, Math.max(0, allItems.length - 1));
  const currentQuestion: CardItem | undefined = allItems[safeQuizIdx];

  const handleFlipCard = () => {
    setFlipped((prev) => !prev);
    setLiftArc((prev) => (prev === 'a' ? 'b' : 'a'));
  };

  const handleGoToCard = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= allItems.length || nextIdx === safeIdx) return;
    setCardIdx(nextIdx);
    setFlipped(false);
    setLiftArc('none');
  };

  const handleGoToQuestion = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= allItems.length || nextIdx === safeQuizIdx) return;
    setQuizIdx(nextIdx);
  };

  // Keyboard shortcuts: Left/Right navigates cards or questions; Space flips in concept mode
  useEffect(() => {
    if (allItems.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(target.tagName) ||
          Boolean(target.closest('[role="dialog"], [contenteditable="true"]')))
      ) {
        return;
      }
      if (isQuizMode) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setQuizIdx((i) => Math.min(allItems.length - 1, i + 1));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setQuizIdx((i) => Math.max(0, i - 1));
        }
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((prev) => !prev);
        setLiftArc((prev) => (prev === 'a' ? 'b' : 'a'));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setCardIdx((i) => {
          const next = Math.min(allItems.length - 1, i + 1);
          if (next !== i) {
            setFlipped(false);
            setLiftArc('none');
          }
          return next;
        });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setCardIdx((i) => {
          const next = Math.max(0, i - 1);
          if (next !== i) {
            setFlipped(false);
            setLiftArc('none');
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isQuizMode, allItems.length]);

  const activeArtifactId =
    streamState?.artifactId ||
    detailQuery.data?.id ||
    (resolvedId.startsWith('draft_') ? undefined : resolvedId);

  const promoteMutation = useMutation({
    mutationFn: () => {
      if (!activeArtifactId) throw new Error('产物尚未完成落盘');
      return promoteArtifactToNote(notebookId, activeArtifactId);
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || 'Studio笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已将产物沉淀为 Obsidian 笔记', 'success', res.rel_path);
    },
    onError: (err: Error) => pushToast('转存笔记失败', 'error', err.message),
  });

  // Quiz computed stats
  const quizAnsweredCount = useMemo(() => {
    if (!isQuizMode) return 0;
    return allItems.filter((item) => hasAnswer(quizAnswers[item.id])).length;
  }, [isQuizMode, allItems, quizAnswers]);

  const quizScore = useMemo(() => {
    if (!isQuizMode || !quizSubmitted) return { correct: 0, total: allItems.length, pct: 0 };
    const correct = allItems.filter((item) => gradeQuizItem(item, quizAnswers[item.id])).length;
    const total = allItems.length;
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    return { correct, total, pct };
  }, [isQuizMode, quizSubmitted, allItems, quizAnswers]);

  const handleToggleSingleChoice = (itemId: string, optionKey: string) => {
    if (quizSubmitted) return;
    setQuizAnswers((prev) => ({ ...prev, [itemId]: optionKey }));
  };

  const handleToggleMultiChoice = (itemId: string, optionKey: string) => {
    if (quizSubmitted) return;
    setQuizAnswers((prev) => {
      const curr = Array.isArray(prev[itemId]) ? (prev[itemId] as string[]) : [];
      const next = curr.includes(optionKey)
        ? curr.filter((k) => k !== optionKey)
        : [...curr, optionKey];
      return { ...prev, [itemId]: next };
    });
  };

  const handleFillBlankChange = (itemId: string, val: string) => {
    if (quizSubmitted) return;
    setQuizAnswers((prev) => ({ ...prev, [itemId]: val }));
  };

  const handleSubmitQuiz = () => {
    if (allItems.length === 0) return;
    setQuizSubmitted(true);
    const correct = allItems.filter((item) => gradeQuizItem(item, quizAnswers[item.id])).length;
    const pct = Math.round((correct / allItems.length) * 100);
    pushToast(
      `测验批改完成：答对 ${correct} / ${allItems.length} 题（${pct}%）`,
      pct >= 60 ? 'success' : 'info'
    );
  };

  const handleRetryQuiz = () => {
    setQuizAnswers({});
    setQuizSubmitted(false);
    setQuizIdx(0);
  };

  if (!cardsData && detailQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        正在加载 Studio 产物...
      </div>
    );
  }

  if (!cardsData && detailQuery.isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertCircle className="h-6 w-6 text-warning" aria-hidden="true" />
        <div className="text-[14px] font-medium text-foreground">{t('common.loadFailed')}</div>
        <p className="max-w-sm text-[12.5px] text-muted-foreground">
          {(detailQuery.error as Error | null)?.message || '无法加载知识卡片/问答内容'}
        </p>
        <Button size="sm" variant="outline" onClick={() => void detailQuery.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-canvas">
      {/* Top Toolbar */}
      <div className="flex min-h-10 flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <StudioKindIcon kind={isQuizMode ? 'quiz' : 'concept'} size="xs" />
          <span className="truncate text-[13.5px] font-semibold text-foreground">
            {cardsData?.title || (isQuizMode ? '问答自测' : '概念知识卡')}
          </span>
          <Badge variant="neutral" className="font-mono tabular-nums">
            {isQuizMode
              ? t('studio.quizCountUnit', { count: allItems.length })
              : t('studio.cardCountUnit', { count: allItems.length })}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          {isQuizMode && allItems.length > 0 && (
            <span className="text-[12.5px] text-secondary-foreground tabular-nums">
              {quizSubmitted
                ? `正确率 ${quizScore.pct}%（${quizScore.correct}/${quizScore.total}）`
                : `已作答 ${quizAnsweredCount} / ${allItems.length}`}
            </span>
          )}
          {isStreaming ? (
            <Button size="xs" variant="destructive" onClick={abortActiveJob}>
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              停止生成
            </Button>
          ) : (
            <Button
              size="xs"
              variant="secondary"
              disabled={!activeArtifactId || promoteMutation.isPending}
              onClick={() => promoteMutation.mutate()}
            >
              {promoteMutation.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
              )}
              {t('studio.promoteNotes')}
            </Button>
          )}
        </div>
      </div>

      {/* Error / Aborted Banner */}
      {streamState?.status === 'error' && streamState.error && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-destructive/30 bg-destructive-bg/70 px-4 py-1.5 text-xs text-destructive"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate font-medium">{streamState.error}</span>
        </div>
      )}

      {/* Main View */}
      {allItems.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          {isStreaming ? '正在生成内容...' : '暂无内容'}
        </div>
      ) : isQuizMode && currentQuestion ? (
        /* ================================================================
           Mode A: Single-Question Navigable AI Quiz (No Flip, Left/Right Arrows, Large Explanation)
           ================================================================ */
        (() => {
          const item = currentQuestion;
          const qType = inferQuizType(item);
          const userVal = quizAnswers[item.id];
          const isCorrect = quizSubmitted ? gradeQuizItem(item, userVal) : null;
          const expectedSet = new Set(
            (item.correct_answers || []).map((a) => a.trim().toUpperCase())
          );

          return (
            <div
              data-testid="quiz-sheet-view"
              className="flex flex-1 flex-col items-center overflow-y-auto px-5 py-6"
            >
              <div className="my-auto w-full max-w-[740px] space-y-5">
                {/* Score Summary Card after Submission */}
                {quizSubmitted && (
                  <div
                    data-testid="quiz-score-summary"
                    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-accent/35 bg-accent-soft/55 px-5 py-3.5 shadow-subtle"
                  >
                    <div className="flex items-baseline gap-3">
                      <span className="text-[13px] font-medium text-accent">
                        {t('studio.quizScoreTitle')}
                      </span>
                      <span className="text-[1.6rem] font-bold tracking-tight text-foreground tabular-nums">
                        {quizScore.pct}%
                      </span>
                      <span className="text-[13.5px] text-secondary-foreground tabular-nums">
                        {t('studio.quizScoreSummary', {
                          correct: quizScore.correct,
                          total: quizScore.total,
                        })}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="quiz-retry-btn"
                      onClick={handleRetryQuiz}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('studio.quizRetry')}
                    </Button>
                  </div>
                )}

                {/* Single Focused Question Panel (No Flip) */}
                <section
                  key={item.id}
                  data-testid={`quiz-question-${item.id}`}
                  className={cn(
                    'flashcard-swap-enter rounded-2xl border bg-elevated p-6 shadow-card space-y-5 transition-colors',
                    quizSubmitted
                      ? isCorrect
                        ? 'border-grounding-zeroloss/45'
                        : 'border-destructive/45'
                      : 'border-border'
                  )}
                >
                  {/* Question Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex h-6 shrink-0 whitespace-nowrap items-center justify-center rounded-lg bg-accent-soft px-2 font-mono text-[12.5px] font-bold text-accent tabular-nums">
                        {t('studio.quizQuestionNo', { index: safeQuizIdx + 1 })}
                      </span>
                      <Badge variant="neutral" className="shrink-0 whitespace-nowrap">
                        {qType === 'single_choice'
                          ? t('studio.quizSingle')
                          : qType === 'multiple_choice'
                            ? t('studio.quizMultiple')
                            : t('studio.quizFill')}
                      </Badge>
                      {item.title && item.title !== item.front && (
                        <span className="text-[13px] font-medium text-muted-foreground">
                          {item.title}
                        </span>
                      )}
                    </div>

                    {quizSubmitted && (
                      <span
                        data-testid={`quiz-result-${item.id}`}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-[12.5px] font-semibold',
                          isCorrect
                            ? 'bg-grounding-zeroloss-bg text-grounding-zeroloss'
                            : 'bg-destructive-bg text-destructive'
                        )}
                      >
                        {isCorrect ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('studio.quizCorrect')}
                          </>
                        ) : (
                          <>
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('studio.quizWrong')}
                          </>
                        )}
                      </span>
                    )}
                  </div>

                  {/* Question Stem */}
                  <p className="text-[1.12rem] font-semibold leading-relaxed text-foreground">
                    <MathText text={item.front} />
                  </p>

                  {/* Answer Controls */}
                  {qType === 'fill_blank' ? (
                    <div className="space-y-2.5">
                      <Input
                        data-testid={`quiz-fill-input-${item.id}`}
                        disabled={quizSubmitted}
                        value={typeof userVal === 'string' ? userVal : ''}
                        onChange={(e) => handleFillBlankChange(item.id, e.target.value)}
                        placeholder={t('studio.quizFillPlaceholder')}
                        className={cn(
                          'max-w-lg text-[15px]',
                          quizSubmitted &&
                            (isCorrect
                              ? 'border-grounding-zeroloss bg-grounding-zeroloss-bg/30'
                              : 'border-destructive bg-destructive-bg/30')
                        )}
                      />
                      {quizSubmitted && !isCorrect && (item.correct_answers?.length ?? 0) > 0 && (
                        <div className="text-[14.5px] font-medium text-grounding-zeroloss">
                          参考答案：{(item.correct_answers || []).join(' / ')}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {(item.options || []).map((opt, oi) => {
                        const optKey = extractOptionKey(opt, oi);
                        const selected =
                          qType === 'single_choice'
                            ? userVal === optKey
                            : Array.isArray(userVal) && userVal.includes(optKey);
                        const isRightOpt = expectedSet.has(optKey);

                        return (
                          <button
                            key={`${item.id}-${optKey}`}
                            type="button"
                            disabled={quizSubmitted}
                            data-testid={`quiz-option-${item.id}-${optKey}`}
                            aria-pressed={selected}
                            onClick={() =>
                              qType === 'single_choice'
                                ? handleToggleSingleChoice(item.id, optKey)
                                : handleToggleMultiChoice(item.id, optKey)
                            }
                            className={cn(
                              'flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-[15px] leading-relaxed transition-all cursor-pointer disabled:cursor-default',
                              !quizSubmitted &&
                                (selected
                                  ? 'border-accent bg-accent-soft/75 text-foreground shadow-subtle'
                                  : 'border-border bg-canvas/60 text-foreground hover:border-border-strong hover:bg-muted/50'),
                              quizSubmitted &&
                                isRightOpt &&
                                'border-grounding-zeroloss/60 bg-grounding-zeroloss-bg/55 text-foreground',
                              quizSubmitted &&
                                selected &&
                                !isRightOpt &&
                                'border-destructive/60 bg-destructive-bg/55 text-foreground',
                              quizSubmitted &&
                                !selected &&
                                !isRightOpt &&
                                'border-border/70 bg-canvas/40 text-muted-foreground opacity-75'
                            )}
                          >
                            <span
                              className={cn(
                                'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border font-mono text-[12px] font-bold transition-colors',
                                qType === 'single_choice' ? 'rounded-full' : 'rounded-md',
                                !quizSubmitted && selected
                                  ? 'border-accent bg-accent text-accent-foreground'
                                  : quizSubmitted && isRightOpt
                                    ? 'border-grounding-zeroloss bg-grounding-zeroloss text-white'
                                    : quizSubmitted && selected && !isRightOpt
                                      ? 'border-destructive bg-destructive text-white'
                                      : 'border-border-strong bg-elevated text-secondary-foreground'
                              )}
                            >
                              {optKey}
                            </span>
                            <span className="min-w-0 flex-1">
                              <MathText text={opt.replace(/^[A-Fa-f][.、．:：\s]+/, '')} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Enlarged Grounded Explanation (revealed after submission) */}
                  {quizSubmitted && (
                    <div
                      data-testid="quiz-explanation-box"
                      className="rounded-xl border border-border/80 bg-canvas/80 p-4 space-y-3"
                    >
                      <div className="text-[14px] font-semibold text-accent">
                        {t('studio.quizExplanation')}
                      </div>
                      <p className="text-[1rem] leading-[1.85] text-foreground">
                        <MathText text={item.back} />
                      </p>
                      {item.citations.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {item.citations.map((c, ci) => (
                            <StudioCitationChip key={`${item.id}-qc-${ci}`} citation={c} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Bottom Centered Left/Right Navigation + Enlarged Progress & Quick-Jump Dots */}
                <div className="flex flex-col items-center space-y-4 pt-1">
                  <div className="flex w-full max-w-[540px] items-center gap-4">
                    <button
                      type="button"
                      data-testid="quiz-prev-btn"
                      aria-label="上一题"
                      disabled={safeQuizIdx <= 0}
                      onClick={() => handleGoToQuestion(safeQuizIdx - 1)}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-elevated text-foreground shadow-subtle transition-all hover:border-accent/55 hover:bg-accent-soft/50 hover:text-accent disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <ChevronLeft className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                    </button>

                    <div className="flex flex-1 flex-col items-center gap-2">
                      <div
                        role="progressbar"
                        aria-valuemin={1}
                        aria-valuemax={allItems.length}
                        aria-valuenow={safeQuizIdx + 1}
                        aria-label="问答自测进度"
                        className="h-2.5 w-full overflow-hidden rounded-full bg-border/80 shadow-inner"
                      >
                        <div
                          className="h-full rounded-full bg-accent transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                          style={{
                            width: `${Math.round(((safeQuizIdx + 1) / Math.max(1, allItems.length)) * 100)}%`,
                          }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        {allItems.map((qItem, qi) => {
                          const answered = hasAnswer(quizAnswers[qItem.id]);
                          const right = quizSubmitted ? gradeQuizItem(qItem, quizAnswers[qItem.id]) : null;
                          const isCurrent = qi === safeQuizIdx;
                          return (
                            <button
                              key={qItem.id}
                              type="button"
                              aria-label={`跳转到第 ${qi + 1} 题`}
                              onClick={() => handleGoToQuestion(qi)}
                              className={cn(
                                'flex h-6 min-w-6 items-center justify-center rounded-full border px-1.5 font-mono text-[11.5px] font-semibold transition-all cursor-pointer tabular-nums',
                                isCurrent && 'ring-2 ring-accent/35',
                                quizSubmitted
                                  ? right
                                    ? 'border-grounding-zeroloss bg-grounding-zeroloss-bg text-grounding-zeroloss'
                                    : 'border-destructive bg-destructive-bg text-destructive'
                                  : isCurrent
                                    ? 'border-accent bg-accent text-accent-foreground'
                                    : answered
                                      ? 'border-accent/50 bg-accent-soft text-accent'
                                      : 'border-border bg-elevated text-muted-foreground hover:border-border-strong'
                              )}
                            >
                              {qi + 1}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      data-testid="quiz-next-btn"
                      aria-label="下一题"
                      disabled={safeQuizIdx >= allItems.length - 1}
                      onClick={() => handleGoToQuestion(safeQuizIdx + 1)}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-elevated text-foreground shadow-subtle transition-all hover:border-accent/55 hover:bg-accent-soft/50 hover:text-accent disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <ChevronRight className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                    </button>
                  </div>

                  {!quizSubmitted && (
                    <Button
                      size="md"
                      data-testid="quiz-submit-btn"
                      onClick={handleSubmitQuiz}
                      className="px-8 shadow-subtle"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      {t('studio.quizSubmit')}（{quizAnsweredCount} / {allItems.length}）
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })()
      ) : (
        /* ================================================================
           Mode B: Centered Single Concept Flashcard (Zero Tags, Silky Decoupled Lift + Flip)
           ================================================================ */
        currentCard && (
          <div
            data-testid="concept-flashcard-stage"
            className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8"
          >
            <div className="flex w-full max-w-[620px] flex-col items-center space-y-8">
              {/* Single Centered Card with Decoupled Outer Lift Arc + Inner Continuous GPU Flip */}
              <div
                key={currentCard.id}
                className="flashcard-scene flashcard-swap-enter w-full h-[360px] sm:h-[380px]"
              >
                <div
                  className={cn(
                    'flashcard-lift h-full w-full',
                    liftArc === 'a' && 'lift-arc-a',
                    liftArc === 'b' && 'lift-arc-b'
                  )}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    aria-pressed={flipped}
                    aria-label={`概念知识卡 ${currentCard.title}，点击翻转`}
                    data-testid="concept-single-card"
                    onClick={handleFlipCard}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleFlipCard();
                      }
                    }}
                    className={cn(
                      'flashcard-inner relative h-full w-full cursor-pointer',
                      flipped && 'is-flipped'
                    )}
                  >
                    {/* Front Face (Clean Concept Term, Zero Tags) */}
                    <div className="flashcard-face flex flex-col justify-between rounded-2xl border border-border bg-elevated p-7 sm:p-8 shadow-popover">
                      <div className="flex items-center justify-between">
                        <span className="rounded-full bg-accent-soft px-3 py-1 text-[12px] font-semibold text-accent">
                          {t('studio.cardFrontLabel')}
                        </span>
                        <span className="font-mono text-[12.5px] text-muted-foreground tabular-nums">
                          {safeIdx + 1} / {allItems.length}
                        </span>
                      </div>

                      <div className="my-auto flex flex-col items-center justify-center px-3 text-center space-y-3">
                        <h2 className="text-[1.45rem] sm:text-[1.6rem] font-bold leading-snug tracking-tight text-foreground">
                          <MathText text={currentCard.title} />
                        </h2>
                        {currentCard.front && currentCard.front !== currentCard.title && (
                          <p className="max-w-lg text-[0.98rem] leading-relaxed text-secondary-foreground">
                            <MathText text={currentCard.front} />
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-center">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-accent/90">
                          <FlipHorizontal2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {t('studio.cardFlipHint')}
                        </span>
                      </div>
                    </div>

                    {/* Back Face (Definition & Grounded Citations, Zero Tags) */}
                    <div className="flashcard-face flashcard-back flex flex-col justify-between rounded-2xl border border-accent/45 bg-elevated p-7 sm:p-8 shadow-popover">
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-grounding-zeroloss-bg px-3 py-1 text-[12px] font-semibold text-grounding-zeroloss">
                          {t('studio.quizExplanation')}
                        </span>
                        <span className="truncate text-[13px] font-medium text-muted-foreground">
                          {currentCard.title}
                        </span>
                      </div>

                      <div className="my-4 min-h-0 flex-1 overflow-y-auto pr-1 text-[1.04rem] leading-[1.85] text-foreground">
                        <MathText text={currentCard.back} />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/75 pt-3.5">
                        <div
                          className="flex flex-wrap gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {currentCard.citations.map((c, ci) => (
                            <StudioCitationChip key={`${currentCard.id}-c-${ci}`} citation={c} />
                          ))}
                        </div>
                        <span className="text-[12px] text-muted-foreground">
                          {t('studio.cardFlipBackHint')}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Centered Enlarged Progress Bar + Left/Right Navigation Arrows */}
              <div
                data-testid="concept-card-controls"
                className="flex w-full max-w-[520px] items-center gap-4"
              >
                <button
                  type="button"
                  data-testid="flashcard-prev-btn"
                  aria-label="上一张闪卡"
                  disabled={safeIdx <= 0}
                  onClick={() => handleGoToCard(safeIdx - 1)}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-elevated text-foreground shadow-subtle transition-all hover:border-accent/55 hover:bg-accent-soft/50 hover:text-accent disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                </button>

                <div className="flex flex-1 flex-col items-center gap-2">
                  <div
                    role="progressbar"
                    aria-valuemin={1}
                    aria-valuemax={allItems.length}
                    aria-valuenow={safeIdx + 1}
                    aria-label="闪卡学习进度"
                    className="h-3 w-full overflow-hidden rounded-full bg-border/80 shadow-inner"
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                      style={{
                        width: `${Math.round(((safeIdx + 1) / Math.max(1, allItems.length)) * 100)}%`,
                      }}
                    />
                  </div>
                  <span
                    data-testid="flashcard-progress-label"
                    className="font-mono text-[13.5px] font-semibold text-secondary-foreground tabular-nums"
                  >
                    {safeIdx + 1} / {allItems.length}
                  </span>
                </div>

                <button
                  type="button"
                  data-testid="flashcard-next-btn"
                  aria-label="下一张闪卡"
                  disabled={safeIdx >= allItems.length - 1}
                  onClick={() => handleGoToCard(safeIdx + 1)}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-elevated text-foreground shadow-subtle transition-all hover:border-accent/55 hover:bg-accent-soft/50 hover:text-accent disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronRight className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )
      )}
    </div>
  );
}
