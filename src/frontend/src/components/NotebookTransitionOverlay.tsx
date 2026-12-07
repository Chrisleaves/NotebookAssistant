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

type TransitionPhase = 'from-card' | 'loading' | 'fading';

/**
 * Apple-style shared-element card expansion -> Chinese ink-wash loading veil
 * that masks initial Workbench hydration & prefetches notebook metadata, tree,
 * and first document preview in parallel.
 */
export function NotebookTransitionOverlay() {
  const queryClient = useQueryClient();
  const transition = useAppStore((s) => s.notebookTransition);
  const finishNotebookTransition = useAppStore((s) => s.finishNotebookTransition);

  const [phase, setPhase] = useState<TransitionPhase>('from-card');
  const [statusLabel, setStatusLabel] = useState('正在铺展书案…');

  useEffect(() => {
    if (!transition) return;

    let cancelled = false;
    const reducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    setPhase(reducedMotion ? 'loading' : 'from-card');
    setStatusLabel('正在铺展书案…');

    let raf1 = 0;
    let raf2 = 0;
    if (!reducedMotion) {
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          if (!cancelled) setPhase('loading');
        });
      });
    }

    const minDuration = reducedMotion ? 160 : 480;
    const maxDuration = 2200;
    const fadeDuration = reducedMotion ? 120 : 260;

    const minDelay = new Promise<void>((resolve) => {
      window.setTimeout(resolve, minDuration);
    });

    const prefetchTask = (async () => {
      try {
        const [, tree] = await Promise.all([
          queryClient.prefetchQuery({
            queryKey: ['notebook', transition.notebookId],
            queryFn: () => getNotebook(transition.notebookId),
          }),
          queryClient.fetchQuery({
            queryKey: ['tree', transition.notebookId],
            queryFn: () => fetchNotebookTree(transition.notebookId),
            staleTime: 10_000,
          }),
        ]);

        if (cancelled || !tree) return;
        setStatusLabel('正在载入目录与首篇资料…');

        const sources = flattenFiles(tree.zones.sources);
        const notes = flattenFiles(tree.zones.notes);
        const firstDoc =
          sources.find((f) => f.file_ext === '.pdf') || notes[0] || sources[0];
        if (!firstDoc) return;

        if (firstDoc.zone === 'notes' || firstDoc.file_ext === '.md') {
          await queryClient.prefetchQuery({
            queryKey: ['note', transition.notebookId, firstDoc.id],
            queryFn: () => fetchNoteDetail(transition.notebookId, firstDoc.id),
          });
        } else {
          await queryClient.prefetchQuery({
            queryKey: ['preview', transition.notebookId, firstDoc.id],
            queryFn: () => fetchSourcePreview(transition.notebookId, firstDoc.id),
            gcTime: 120_000,
          });
        }
      } catch {
        // Non-blocking: let Workbench render its own error/loading state cleanly
      }
    })();

    const hardTimeout = new Promise<void>((resolve) => {
      window.setTimeout(resolve, maxDuration);
    });

    let finishTimer: number | undefined;
    void Promise.race([Promise.all([minDelay, prefetchTask]), hardTimeout]).then(() => {
      if (cancelled) return;
      setPhase('fading');
      finishTimer = window.setTimeout(() => {
        if (!cancelled) finishNotebookTransition();
      }, fadeDuration);
    });

    return () => {
      cancelled = true;
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (finishTimer !== undefined) window.clearTimeout(finishTimer);
    };
  }, [transition, queryClient, finishNotebookTransition]);

  if (!transition) return null;

  const vw = typeof window !== 'undefined' ? Math.max(1, window.innerWidth) : 1280;
  const vh = typeof window !== 'undefined' ? Math.max(1, window.innerHeight) : 800;
  const rect = transition.originRect;
  const hasOrigin = Boolean(rect && rect.width >= 20 && rect.height >= 20);

  let transformStyle = 'translate3d(0, 0, 0) scale(1, 1)';
  let borderRadius = '0px';
  let opacity = 1;

  if (phase === 'from-card') {
    if (hasOrigin && rect) {
      const dx = rect.left + rect.width / 2 - vw / 2;
      const dy = rect.top + rect.height / 2 - vh / 2;
      const sx = Math.min(1, Math.max(0.14, rect.width / vw));
      const sy = Math.min(1, Math.max(0.14, rect.height / vh));
      transformStyle = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      borderRadius = '22px';
      opacity = 0.94;
    } else {
      transformStyle = 'translate3d(0, 12px, 0) scale(0.96, 0.96)';
      borderRadius = '18px';
      opacity = 0;
    }
  } else if (phase === 'fading') {
    transformStyle = 'translate3d(0, 0, 0) scale(1.012, 1.012)';
    borderRadius = '0px';
    opacity = 0;
  }

  return (
    <div
      data-testid="notebook-transition-overlay"
      data-phase={phase}
      aria-live="polite"
      aria-label={`正在打开笔记本 ${transition.title}`}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-canvas ink-paper-backdrop"
      style={{
        transform: transformStyle,
        borderRadius,
        opacity,
        willChange: 'transform, opacity, border-radius',
        transition:
          phase === 'fading'
            ? 'opacity 260ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1)'
            : 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease',
        boxShadow: phase === 'from-card' ? 'var(--shadow-modal)' : 'none',
      }}
    >
      {/* Top Accent Ink Hairline */}
      <div
        className="absolute inset-x-0 top-0 h-1"
        style={{ backgroundColor: transition.accentColor || '#285973' }}
      />

      {/* Distant Ink Mountains anchored at bottom */}
      <InkMountainBackdrop className="absolute inset-x-0 bottom-0 h-56 w-full opacity-75" />

      {/* Centered Editorial Ink Loading Card */}
      <div
        className="relative z-10 flex max-w-md flex-col items-center px-6 text-center"
        style={{
          opacity: phase === 'loading' ? 1 : phase === 'from-card' ? 0.55 : 0,
          transform: phase === 'loading' ? 'translateY(0)' : 'translateY(6px)',
          transition: 'opacity 260ms ease 60ms, transform 300ms cubic-bezier(0.22, 1, 0.36, 1)',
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

        <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-border bg-elevated/85 px-4 py-1.5 text-[13px] text-secondary-foreground shadow-subtle backdrop-blur-md">
          <span
            className="h-2 w-2 rounded-full animate-pulse"
            style={{ backgroundColor: transition.accentColor || '#285973' }}
          />
          <span>{statusLabel}</span>
        </div>
      </div>
    </div>
  );
}
