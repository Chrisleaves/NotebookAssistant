import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getNotebook, listNotebooks } from '@/api/endpoints/notebooks';
import { fetchNoteDetail, fetchNotebookTree, fetchSourcePreview } from '@/api/endpoints/tree';
import type { TreeFileNode, TreeNode } from '@/api/types';
import {
  useAppStore,
  type NotebookOriginRect,
  type NotebookTransitionState,
} from '@/stores/useAppStore';
import { InkMountainBackdrop, InkWashEmblem } from '@/components/InkMotifs';
import { useI18n } from '@/i18n';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';

function flattenFiles(nodes: TreeNode[]): TreeFileNode[] {
  const out: TreeFileNode[] = [];
  for (const n of nodes) {
    if (n.node_type === 'file') out.push(n);
    else out.push(...flattenFiles(n.children));
  }
  return out;
}

function measureHomeCardRect(notebookId: string): NotebookOriginRect | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const el = document.querySelector(`[data-testid="notebook-card-${notebookId}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 20 || r.height < 20) return null;
  const vw = Math.max(1, window.innerWidth || 1280);
  const vh = Math.max(1, window.innerHeight || 800);
  const isVisible = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
  if (!isVisible) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

function computeCardTransform(rect: NotebookOriginRect, vw: number, vh: number) {
  const dx = rect.left + rect.width / 2 - vw / 2;
  const dy = rect.top + rect.height / 2 - vh / 2;
  const sx = Math.min(1, Math.max(0.12, rect.width / vw));
  const sy = Math.min(1, Math.max(0.12, rect.height / vh));
  // Compensate non-uniform scale so visual corner radius matches rounded-2xl (16px) seamlessly
  const rx = Math.min(96, Math.max(16, Math.round(16 / sx)));
  const ry = Math.min(96, Math.max(16, Math.round(16 / sy)));
  return {
    transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
    borderRadius: `${rx}px / ${ry}px`,
  };
}

// ============================================================================
// 1. Direct Live-Workbench Exit Wrapper (ZERO intermediate loading curtain!)
//    When returning to HomeHub, HomeHub mounts silently behind the live
//    Workbench, we measure the exact target NotebookCard rect, and the real
//    Workbench layer shrinks straight back into that card in one smooth Apple motion.
// ============================================================================

interface WorkbenchExitStageProps {
  notebookId: string;
  children: ReactNode;
}

export function WorkbenchExitStage({ notebookId, children }: WorkbenchExitStageProps) {
  const queryClient = useQueryClient();
  const transition = useAppStore((s) => s.notebookTransition);
  const setNotebookTransitionTargetRect = useAppStore((s) => s.setNotebookTransitionTargetRect);
  const setNotebookTransitionStage = useAppStore((s) => s.setNotebookTransitionStage);
  const completeExitToHome = useAppStore((s) => s.completeExitToHome);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);

  const isExitingThis = Boolean(
    transition && transition.direction === 'exit' && transition.notebookId === notebookId
  );
  const exitKey = isExitingThis && transition ? `${transition.notebookId}:${transition.startedAt}` : null;

  const [exitPhase, setExitPhase] = useState<'idle' | 'preparing' | 'shrinking'>('idle');

  useEffect(() => {
    if (!exitKey) {
      setExitPhase('idle');
      return;
    }

    const snapshot = useAppStore.getState().notebookTransition;
    if (!snapshot || snapshot.direction !== 'exit') return;

    let cancelled = false;
    const timers: number[] = [];
    const rafs: number[] = [];
    let stageAnim: Animation | null = null;
    let scrimAnim: Animation | null = null;

    const waitMs = (ms: number) =>
      new Promise<void>((resolve) => {
        const id = window.setTimeout(resolve, ms);
        timers.push(id);
      });

    const waitFrames = (count: number) =>
      new Promise<void>((resolve) => {
        let left = count;
        const step = () => {
          if (cancelled) return;
          left -= 1;
          if (left <= 0) {
            resolve();
          } else {
            const id = window.requestAnimationFrame(step);
            rafs.push(id);
          }
        };
        const id = window.requestAnimationFrame(step);
        rafs.push(id);
      });

    const reducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    // Avoid redundant network fetch / React re-render of HomeHub mid-flight if cache is already warm
    if (!queryClient.getQueryData(['notebooks', { archived: false }])) {
      void queryClient
        .prefetchQuery({
          queryKey: ['notebooks', { archived: false }],
          queryFn: () => listNotebooks({ archived: false }),
        })
        .catch(() => undefined);
    }

    setExitPhase('preparing');

    void (async () => {
      // Wait 3 frames so HomeHub initial paint + Workbench GPU texture promotion settle BEFORE Frame 0 of flight
      await waitFrames(3);
      if (cancelled) return;

      let measured = measureHomeCardRect(snapshot.notebookId);
      if (!measured && !reducedMotion) {
        await waitMs(40);
        if (cancelled) return;
        measured = measureHomeCardRect(snapshot.notebookId);
      }

      setNotebookTransitionTargetRect(measured);
      setNotebookTransitionStage('shrinking');
      setExitPhase('shrinking');

      const vw = typeof window !== 'undefined' ? Math.max(1, window.innerWidth) : 1280;
      const vh = typeof window !== 'undefined' ? Math.max(1, window.innerHeight) : 800;

      const durationMs = reducedMotion ? 80 : measured ? 280 : 230;
      const endTransform =
        measured && measured.width >= 20 && measured.height >= 20
          ? computeCardTransform(measured, vw, vh).transform
          : 'translate3d(0, 0, 0) scale(0.92, 0.92)';

      // Wait 1 frame for static border-radius/shadow paint (ZERO border-radius or box-shadow animation!)
      await waitFrames(1);
      if (cancelled) return;

      const stageEl = stageRef.current;
      const scrimEl = scrimRef.current;

      // Pure GPU compositor-thread WAAPI animation: ONLY transform + opacity (0 CPU repaint per frame!)
      if (stageEl && typeof stageEl.animate === 'function') {
        const keyframes: Keyframe[] = reducedMotion
          ? [
              { transform: 'translate3d(0, 0, 0) scale(1, 1)', opacity: 1 },
              { transform: 'translate3d(0, 0, 0) scale(0.985, 0.985)', opacity: 0 },
            ]
          : [
              { transform: 'translate3d(0, 0, 0) scale(1, 1)', opacity: 1, offset: 0 },
              {
                // Keep Workbench clearly readable during the initial sweep, then dissolve into the card
                opacity: 0.92,
                offset: 0.56,
              },
              { transform: endTransform, opacity: 0, offset: 1 },
            ];

        stageAnim = stageEl.animate(keyframes, {
          duration: durationMs,
          easing: 'cubic-bezier(0.2, 0.9, 0.28, 1)',
          fill: 'forwards',
        });

        if (scrimEl && typeof scrimEl.animate === 'function') {
          scrimAnim = scrimEl.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: Math.max(60, durationMs - 20),
            easing: 'cubic-bezier(0.2, 0.9, 0.28, 1)',
            fill: 'forwards',
          });
        }

        await Promise.race([
          stageAnim.finished.catch(() => undefined),
          waitMs(durationMs + 120),
        ]);
      } else {
        // Fallback for headless test environments (jsdom) without Web Animations API
        await waitMs(durationMs);
      }

      if (cancelled) return;

      // Reset Workbench/Chat/Studio stores ONLY after the live Workbench has already faded to opacity 0
      try {
        snapshot.onCommitExit?.();
      } catch {
        // Never block returning to HomeHub
      }
      completeExitToHome(snapshot.notebookId);
    })();

    return () => {
      cancelled = true;
      stageAnim?.cancel();
      scrimAnim?.cancel();
      for (const id of timers) window.clearTimeout(id);
      for (const id of rafs) window.cancelAnimationFrame(id);
    };
  }, [
    exitKey,
    queryClient,
    setNotebookTransitionTargetRect,
    setNotebookTransitionStage,
    completeExitToHome,
  ]);

  const isShrinking = isExitingThis && exitPhase === 'shrinking';

  // Keep layout positioning invariant (`absolute inset-0`) between idle and exit to prevent Frame-0 layer rebuild!
  // During exit, paint static rounded corners + shadow ONCE before WAAPI drives pure GPU transform + opacity.
  let stageStyle: React.CSSProperties | undefined;
  if (isExitingThis) {
    stageStyle = {
      willChange: 'transform, opacity',
      contain: 'strict',
      backfaceVisibility: 'hidden',
      borderRadius: isShrinking ? '22px' : '0px',
      boxShadow: isShrinking ? '0 20px 44px -12px rgba(15, 23, 42, 0.24)' : 'none',
    };
  }

  return (
    <>
      {/* Subtle Apple spatial depth scrim between HomeHub (z-0) and shrinking Workbench (z-30) */}
      {isExitingThis && (
        <div
          ref={scrimRef}
          aria-hidden="true"
          data-testid="workbench-exit-scrim"
          className="pointer-events-none absolute inset-0 z-20 bg-black/[0.12] dark:bg-black/35"
          style={{ willChange: 'opacity', opacity: 1 }}
        />
      )}

      <div
        ref={stageRef}
        data-testid="workbench-exit-stage"
        data-exit-phase={isExitingThis ? exitPhase : 'idle'}
        className={
          isExitingThis
            ? 'workbench-exiting pointer-events-none select-none absolute inset-0 z-30 h-full w-full overflow-hidden bg-canvas'
            : 'absolute inset-0 z-10 h-full w-full bg-canvas'
        }
        style={stageStyle}
      >
        {children}
      </div>
    </>
  );
}

// ============================================================================
// 2. Enter Flow ("展卷入案") — Card expands to opaque Xuan-Paper / Songyan-Ink
//    curtain -> mounts & prefetches Workbench silently -> smooth fade reveal.
// ============================================================================

type EnterVisualPhase = 'initial' | 'expanded' | 'revealing';

interface EnterTransitionSessionProps {
  transition: NotebookTransitionState;
  preloadWorkbench?: () => Promise<unknown>;
}

function EnterTransitionSession({
  transition,
  preloadWorkbench,
}: EnterTransitionSessionProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const commitNotebookTransitionMount = useAppStore((s) => s.commitNotebookTransitionMount);
  const setNotebookTransitionStage = useAppStore((s) => s.setNotebookTransitionStage);
  const finishNotebookTransition = useAppStore((s) => s.finishNotebookTransition);

  const [visualPhase, setVisualPhase] = useState<EnterVisualPhase>('initial');
  const [statusPhase, setStatusPhase] = useState<'preparing' | 'loadingTree'>('preparing');
  const statusLabel =
    statusPhase === 'loadingTree'
      ? t('transition.loadingTree')
      : t('transition.preparingWorkbench');

  useEffect(() => {
    const snapshot = useAppStore.getState().notebookTransition;
    if (!snapshot || snapshot.direction !== 'enter') return;

    let cancelled = false;
    const timers: number[] = [];
    const rafs: number[] = [];

    const waitMs = (ms: number) =>
      new Promise<void>((resolve) => {
        const id = window.setTimeout(resolve, ms);
        timers.push(id);
      });

    const waitTwoFrames = () =>
      new Promise<void>((resolve) => {
        const id1 = window.requestAnimationFrame(() => {
          const id2 = window.requestAnimationFrame(() => resolve());
          rafs.push(id2);
        });
        rafs.push(id1);
      });

    const reducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const hasOrigin = Boolean(
      snapshot.originRect && snapshot.originRect.width >= 20 && snapshot.originRect.height >= 20
    );

    const expandMs = reducedMotion ? 32 : hasOrigin ? 340 : 200;
    const minMountDwellMs = reducedMotion ? 60 : 180;
    const maxMountWaitMs = 1900;
    const revealMs = reducedMotion ? 90 : 240;

    if (reducedMotion) {
      setVisualPhase('expanded');
    } else {
      const id1 = window.requestAnimationFrame(() => {
        const id2 = window.requestAnimationFrame(() => {
          if (!cancelled) setVisualPhase('expanded');
        });
        rafs.push(id2);
      });
      rafs.push(id1);
    }

    const prefetchTask = (async () => {
      try {
        const [, , tree] = await Promise.all([
          preloadWorkbench ? preloadWorkbench().catch(() => undefined) : Promise.resolve(),
          queryClient.prefetchQuery({
            queryKey: ['notebook', snapshot.notebookId],
            queryFn: () => getNotebook(snapshot.notebookId),
          }),
          queryClient.fetchQuery({
            queryKey: ['tree', snapshot.notebookId],
            queryFn: () => fetchNotebookTree(snapshot.notebookId),
            staleTime: 10_000,
          }),
        ]);

        if (cancelled || !tree) return;
        setStatusPhase('loadingTree');

        const sources = flattenFiles(tree.zones.sources);
        const notes = flattenFiles(tree.zones.notes);
        const firstDoc =
          sources.find((f) => f.file_ext === '.pdf') || notes[0] || sources[0];
        if (!firstDoc) return;

        const docPrefetch =
          firstDoc.zone === 'notes' || firstDoc.file_ext === '.md'
            ? queryClient.prefetchQuery({
                queryKey: ['note', snapshot.notebookId, firstDoc.id],
                queryFn: () => fetchNoteDetail(snapshot.notebookId, firstDoc.id),
              })
            : firstDoc.file_ext === '.pptx'
              ? Promise.resolve()
              : queryClient.prefetchQuery({
                  queryKey: ['preview', snapshot.notebookId, firstDoc.id],
                  queryFn: () =>
                    fetchSourcePreview(
                      snapshot.notebookId,
                      firstDoc.id,
                      firstDoc.file_ext === '.pdf' ? { unitsMode: 'page_summary' } : undefined
                    ),
                  gcTime: 30_000,
                });

        await Promise.race([docPrefetch, waitMs(900)]);
      } catch {
        // Non-blocking: Workbench gracefully handles its own query errors
      }
    })();

    void (async () => {
      await waitMs(expandMs);
      if (cancelled) return;

      // Reset prior notebook UI stores only once the opaque curtain covers 100% of viewport
      const prevActiveNb = useAppStore.getState().activeNotebookId;
      if (prevActiveNb && prevActiveNb !== snapshot.notebookId) {
        useWorkbenchStore.getState().resetForNotebook();
        useChatStore.getState().resetForNotebook();
        useStudioStore.getState().resetForNotebook();
        useScopeStore.getState().reset();
      }
      commitNotebookTransitionMount(snapshot.notebookId);

      await Promise.race([
        Promise.all([waitMs(minMountDwellMs), prefetchTask]),
        waitMs(maxMountWaitMs),
      ]);
      if (cancelled) return;

      await waitTwoFrames();
      if (cancelled) return;

      setNotebookTransitionStage('revealing');
      setVisualPhase('revealing');

      await waitMs(revealMs);
      if (cancelled) return;
      finishNotebookTransition();
    })();

    return () => {
      cancelled = true;
      for (const id of timers) window.clearTimeout(id);
      for (const id of rafs) window.cancelAnimationFrame(id);
    };
  }, [
    queryClient,
    preloadWorkbench,
    commitNotebookTransitionMount,
    setNotebookTransitionStage,
    finishNotebookTransition,
  ]);

  const vw = typeof window !== 'undefined' ? Math.max(1, window.innerWidth) : 1280;
  const vh = typeof window !== 'undefined' ? Math.max(1, window.innerHeight) : 800;
  const rect = transition.originRect;
  const hasOrigin = Boolean(rect && rect.width >= 20 && rect.height >= 20);
  const isRevealing = visualPhase === 'revealing' || transition.stage === 'revealing';
  const contentVisible = visualPhase === 'expanded';

  let surfaceTransform = 'translate3d(0, 0, 0) scale(1, 1)';
  let surfaceRadius = '0px';
  let surfaceOpacity = 1;

  if (visualPhase === 'initial') {
    if (hasOrigin && rect) {
      const cardPose = computeCardTransform(rect, vw, vh);
      surfaceTransform = cardPose.transform;
      surfaceRadius = cardPose.borderRadius;
      surfaceOpacity = 1;
    } else {
      surfaceTransform = 'translate3d(0, 0, 0) scale(1, 1)';
      surfaceRadius = '0px';
      surfaceOpacity = 0;
    }
  } else if (visualPhase === 'revealing') {
    surfaceTransform = 'translate3d(0, 0, 0) scale(1.012, 1.012)';
    surfaceRadius = '0px';
    surfaceOpacity = 0;
  }

  return (
    <div
      data-testid="notebook-transition-overlay"
      data-direction="enter"
      data-stage={transition.stage}
      data-visual-phase={visualPhase}
      aria-live="polite"
      aria-label={`${t('transition.opening')} ${transition.title}`}
      className={
        isRevealing
          ? 'pointer-events-none fixed inset-0 z-50 overflow-hidden'
          : 'pointer-events-auto fixed inset-0 z-50 overflow-hidden'
      }
    >
      {/* Layer 1: 100% Opaque Expanding Ink-Paper Curtain */}
      <div
        data-testid="notebook-transition-curtain"
        className="absolute inset-0 overflow-hidden bg-canvas ink-paper-backdrop"
        style={{
          transform: surfaceTransform,
          borderRadius: surfaceRadius,
          opacity: surfaceOpacity,
          willChange: 'transform, opacity, border-radius',
          transition: isRevealing
            ? 'opacity 240ms cubic-bezier(0.22, 1, 0.36, 1), transform 240ms cubic-bezier(0.22, 1, 0.36, 1)'
            : hasOrigin
              ? 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 320ms cubic-bezier(0.22, 1, 0.36, 1)'
              : 'opacity 180ms cubic-bezier(0.22, 1, 0.36, 1)',
          boxShadow: visualPhase === 'initial' && hasOrigin ? 'var(--shadow-modal)' : 'none',
        }}
      >
        <div
          className="absolute inset-x-0 top-0 h-1"
          style={{ backgroundColor: transition.accentColor || '#3B7DDD' }}
        />
        <InkMountainBackdrop className="absolute inset-x-0 bottom-0 h-56 w-full opacity-75" />
      </div>

      {/* Layer 2: Unscaled Centered Editorial Ink Emblem & Status */}
      <div className="relative z-10 flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <div
          className="flex max-w-md flex-col items-center"
          style={{
            opacity: contentVisible ? 1 : 0,
            transform: contentVisible ? 'translate3d(0, 0, 0)' : 'translate3d(0, 10px, 0)',
            transition: isRevealing
              ? 'opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1)'
              : 'opacity 220ms ease 110ms, transform 260ms cubic-bezier(0.22, 1, 0.36, 1) 110ms',
          }}
        >
          <InkWashEmblem accentColor={transition.accentColor} />

          <h2 className="mt-5 text-[22px] font-semibold tracking-wide text-foreground">
            {transition.title}
          </h2>

          {transition.description && (
            <p className="mt-2 line-clamp-2 text-[14px] leading-relaxed text-secondary-foreground">
              {transition.description}
            </p>
          )}

          <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-border bg-elevated px-4 py-1.5 text-[13px] text-secondary-foreground shadow-subtle">
            <span
              className="h-2 w-2 rounded-full animate-pulse"
              style={{ backgroundColor: transition.accentColor || '#3B7DDD' }}
            />
            <span>{statusLabel}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

interface NotebookTransitionOverlayProps {
  preloadWorkbench?: () => Promise<unknown>;
}

/**
 * Host mounted at app root:
 * - Coordinates the Enter (`expanding -> mounting -> revealing`) loading curtain.
 * - Registers `transitionHostMounted` so Exit triggers direct live-Workbench shrinking via `WorkbenchExitStage`
 *   (with ZERO intermediate loading curtain).
 * - Clears the subtle landed-card highlight smoothly after exit settles.
 */
export function NotebookTransitionOverlay({ preloadWorkbench }: NotebookTransitionOverlayProps) {
  const transition = useAppStore((s) => s.notebookTransition);
  const recentlyReturnedNotebookId = useAppStore((s) => s.recentlyReturnedNotebookId);
  const setTransitionHostMounted = useAppStore((s) => s.setTransitionHostMounted);
  const clearRecentlyReturnedNotebook = useAppStore((s) => s.clearRecentlyReturnedNotebook);

  useEffect(() => {
    setTransitionHostMounted(true);
    return () => setTransitionHostMounted(false);
  }, [setTransitionHostMounted]);

  useEffect(() => {
    if (!recentlyReturnedNotebookId) return;
    const timer = window.setTimeout(() => {
      clearRecentlyReturnedNotebook();
    }, 460);
    return () => window.clearTimeout(timer);
  }, [recentlyReturnedNotebookId, clearRecentlyReturnedNotebook]);

  if (!transition || transition.direction !== 'enter') return null;

  const sessionKey = `${transition.notebookId}:${transition.startedAt}`;
  return (
    <EnterTransitionSession
      key={sessionKey}
      transition={transition}
      preloadWorkbench={preloadWorkbench}
    />
  );
}
