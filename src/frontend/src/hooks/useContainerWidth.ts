import { useEffect, useRef, useState } from 'react';

/**
 * Tracks the rendered pixel width of a center-pane canvas container so Studio
 * views adapt to actual center-pane space instead of global window breakpoints.
 */
export function useContainerWidth<T extends HTMLElement = HTMLDivElement>(fallback = 800) {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState<number>(fallback);

  useEffect(() => {
    const el = ref.current;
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
  }, []);

  return { ref, width };
}
