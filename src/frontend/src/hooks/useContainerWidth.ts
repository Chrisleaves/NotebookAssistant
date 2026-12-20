import { useEffect, useMemo, useState } from 'react';

export type ContainerWidthRef<T extends HTMLElement> = ((node: T | null) => void) & {
  current: T | null;
};

/**
 * Tracks the rendered pixel width of a center-pane canvas container so Studio
 * views adapt to actual center-pane space instead of global window breakpoints.
 * Returns a hybrid callback ref (callable + `.current`) so containers mounted
 * after an async loading state still attach their ResizeObserver reliably while
 * preserving direct `.current` DOM reads.
 */
export function useContainerWidth<T extends HTMLElement = HTMLDivElement>(fallback = 800) {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState<number>(fallback);

  const ref = useMemo<ContainerWidthRef<T>>(() => {
    const fn = ((node: T | null) => {
      fn.current = node;
      setEl((prev) => (prev === node ? prev : node));
    }) as ContainerWidthRef<T>;
    fn.current = null;
    return fn;
  }, []);

  useEffect(() => {
    if (!el) return;

    let rafId: number | null = null;
    const commitWidth = (raw: number) => {
      const next = Math.round(raw);
      if (next > 0) {
        setWidth((prev) => (prev === next ? prev : next));
      }
    };

    commitWidth(el.getBoundingClientRect().width);

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      let latestWidth = 0;
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          latestWidth = entry.contentRect.width;
        }
      }
      if (latestWidth <= 0) return;
      if (typeof requestAnimationFrame !== 'function') {
        commitWidth(latestWidth);
        return;
      }
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        commitWidth(latestWidth);
      });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [el]);

  return { ref, width };
}
