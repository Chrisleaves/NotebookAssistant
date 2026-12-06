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

    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(w);
    };
    update();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return { ref, width };
}
