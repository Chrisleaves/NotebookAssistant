import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getNotebook } from '@/api/endpoints/notebooks';
import { fetchNoteDetail, fetchNotebookTree, fetchSourcePreview } from '@/api/endpoints/tree';
import type { TreeFileNode, TreeNode } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { InkMountainBackdrop, InkWashEmblem } from '@/components/InkMotifs';

function flattenFiles(nodes: TreeNode[]): TreeFileNode[] {
  const out: TreeFileNode[] = [];
  for (const n of nodes) {
    if (n.node_type === 'file') out.push(n);
    else out.push(...flattenFiles(n.children));
  }
  return out;
}

type VisualPhase = 'initial' | 'expanded' | 'revealing';

interface NotebookTransitionOverlayProps {
  preloadWorkbench?: () => Promise<unknown>;
}

/**
 * Strict Two-Stage Sequential Notebook Transition:
 *   Stage 1 (`expanding`): HomeHub stays calm and untouched (Workbench NOT mounted yet).
 *     The card surface expands via GPU transform to cover 100% of the viewport as a completely
 *     opaque Xuan-Paper / Songyan-Ink curtain (zero translucency, zero render conflict).
 *   Stage 2 (`mounting`): Only AFTER the opaque curtain covers 100% of the screen,
 *     commit `activeNotebookId` behind the curtain so Workbench mounts & hydrates silently.
 *   Stage 3 (`revealing`): Once prefetched & settled (with a hard timeout cap), fade the
 *     opaque ink curtain away smoothly to reveal the fully ready Workbench.
 */
export function NotebookTransitionOverlay({ preloadWorkbench }: NotebookTransitionOverlayProps) {
  const queryClient = useQueryClient();
  const transition = useAppStore((s) => s.notebookTransition);
  const setTransitionHostMounted = useAppStore((s) => s.setTransitionHostMounted);
  const commitNotebookTransitionMount = useAppStore((s) => s.commitNotebookTransitionMount);
  const setNotebookTransitionStage = useAppStore((s) => s.setNotebookTransitionStage);
  const finishNotebookTransition = useAppStore((s) => s.finishNotebookTransition);

  const [visualPhase, setVisualPhase] = useState<VisualPhase>('initial');
  const [statusLabel, setStatusLabel] = useState('正在铺展书案…');

  useEffect(() => {
    setTransitionHostMounted(true);
    return () => setTransitionHostMounted(false);
  }, [setTransitionHostMounted]);

  // Stable key per transition launch so stage transitions ('expanding' -> 'mounting' -> 'revealing')
  // never restart or cancel the active choreography.
  const transitionKey = transition ? `${transition.notebookId}:${transition.startedAt}` : null;

  useEffect(() => {
    if (!transitionKey) return;
    const snapshot = useAppStore.getState().notebookTransition;
    if (!snapshot) return;

    let cancelled = false;
    const timers: number[] = [];
    const rafs: number[] = [];

    const scheduleTimer = (fn: () => void, ms: number) => {
      const id = window.setTimeout(fn, ms);
      timers.push(id);
      return id;
    };

    const scheduleRaf = (fn: () => void) => {
      const id = window.requestAnimationFrame(fn);
      rafs.push(id);
      return id;
    };

    const waitMs = (ms: number) =>
      new Promise<void>((resolve) => {
        scheduleTimer(resolve, ms);
      });

    const waitTwoFrames = () =>
      new Promise<void>((resolve) => {
        scheduleRaf(() => {
          scheduleRaf(() => resolve());
        });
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

    setStatusLabel('正在铺展书案…');
    if (reducedMotion) {
      setVisualPhase('expanded');
    } else {
      setVisualPhase('initial');
      // Kick off GPU expansion / curtain fade-in after initial frame commits
      scheduleRaf(() => {
        scheduleRaf(() => {
          if (!cancelled) setVisualPhase('expanded');
        });
      });
    }

    // Warm up JS bundle + lightweight JSON queries in parallel (zero DOM mounting during Stage 1)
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
        setStatusLabel('正在载入目录与首篇资料…');

        const sources = flattenFiles(tree.zones.sources);
        const notes = flattenFiles(tree.zones.notes);
        // Prefer fast-loading PDF or Markdown note for initial prefetch so cold Office renders never stall entry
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
                  queryFn: () => fetchSourcePreview(snapshot.notebookId, firstDoc.id),
                  gcTime: 120_000,
                });

        await Promise.race([docPrefetch, waitMs(900)]);
      } catch {
        // Non-blocking: Workbench gracefully handles its own query errors
      }
    })();

    // Execute strict sequential pipeline: Stage 1 (expanding) -> Stage 2 (mounting) -> Stage 3 (revealing)
    void (async () => {
      // Stage 1: Wait until the opaque surface has 100% covered the full screen
      await waitMs(expandMs);
      if (cancelled) return;

      // Stage 2: Now commit activeNotebookId BEHIND the 100% opaque curtain so Workbench mounts silently
      commitNotebookTransitionMount(snapshot.notebookId);

      // Wait for Workbench initial commit + prefetched data (bounded by hard safety timeout)
      await Promise.race([
        Promise.all([waitMs(minMountDwellMs), prefetchTask]),
        waitMs(maxMountWaitMs),
      ]);
      if (cancelled) return;

      // Ensure mounted Workbench has painted at least one stable frame behind the opaque veil
      await waitTwoFrames();
      if (cancelled) return;

      // Stage 3: Smoothly fade out the opaque ink curtain to reveal the ready Workbench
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
    transitionKey,
    queryClient,
    preloadWorkbench,
    commitNotebookTransitionMount,
    setNotebookTransitionStage,
    finishNotebookTransition,
  ]);

  if (!transition) return null;

  const vw = typeof window !== 'undefined' ? Math.max(1, window.innerWidth) : 1280;
  const vh = typeof window !== 'undefined' ? Math.max(1, window.innerHeight) : 800;
  const rect = transition.originRect;
  const hasOrigin = Boolean(rect && rect.width >= 20 && rect.height >= 20);

  // Layer 1: Solid opaque Xuan-Paper / Songyan-Ink expanding curtain (NEVER translucent during Stage 1/2)
  let surfaceTransform = 'translate3d(0, 0, 0) scale(1, 1)';
  let surfaceRadius = '0px';
  let surfaceOpacity = 1;

  if (visualPhase === 'initial') {
    if (hasOrigin && rect) {
      const dx = rect.left + rect.width / 2 - vw / 2;
      const dy = rect.top + rect.height / 2 - vh / 2;
      const sx = Math.min(1, Math.max(0.14, rect.width / vw));
      const sy = Math.min(1, Math.max(0.14, rect.height / vh));
      surfaceTransform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      surfaceRadius = '22px';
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

  const contentVisible = visualPhase === 'expanded';
  const isRevealing = visualPhase === 'revealing' || transition.stage === 'revealing';

  return (
    <div
      data-testid="notebook-transition-overlay"
      data-stage={transition.stage}
      data-visual-phase={visualPhase}
      aria-live="polite"
      aria-label={`正在打开笔记本 ${transition.title}`}
      className={
        isRevealing
          ? 'pointer-events-none fixed inset-0 z-50 overflow-hidden'
          : 'pointer-events-auto fixed inset-0 z-50 overflow-hidden'
      }
    >
      {/* Layer 1: 100% Opaque Expanding Ink-Paper Curtain (Pure GPU composited transform, no squashed typography) */}
      <div
        data-testid="notebook-transition-curtain"
        className="absolute inset-0 bg-canvas ink-paper-backdrop"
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
        {/* Top Accent Ink Hairline */}
        <div
          className="absolute inset-x-0 top-0 h-1"
          style={{ backgroundColor: transition.accentColor || '#285973' }}
        />

        {/* Distant Ink Mountains anchored at bottom */}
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
          <InkWashEmblem accentColor={transition.accentColor} sealChar="卷" />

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
              style={{ backgroundColor: transition.accentColor || '#285973' }}
            />
            <span>{statusLabel}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
