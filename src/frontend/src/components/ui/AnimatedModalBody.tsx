import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

interface AnimatedModalBodyProps {
  /** Key identifying the active tab / wizard step; triggers smooth cross-fade + height morph */
  contentKey: string;
  /** Maximum viewport height ratio (e.g. 0.62 for 62vh, 0.66 for 66vh) */
  maxHeightVh?: number;
  className?: string;
  innerClassName?: string;
  children: React.ReactNode;
}

/**
 * Smoothly morphs modal body height (stretching taller / contracting shorter)
 * when switching tabs or wizard steps via ResizeObserver, resets scroll position on tab switch,
 * re-clamps on window vertical resize, and pairs with a gentle opacity + vertical slide entrance.
 */
export function AnimatedModalBody({
  contentKey,
  maxHeightVh = 0.64,
  className,
  innerClassName,
  children,
}: AnimatedModalBodyProps) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const lastHeightRef = useRef<number | null>(null);
  const morphTimerRef = useRef<number | null>(null);
  const [heightPx, setHeightPx] = useState<number | null>(null);
  const [animateHeight, setAnimateHeight] = useState(false);
  const [isMorphing, setIsMorphing] = useState(false);

  const measure = () => {
    const el = innerRef.current;
    if (!el) return;
    const raw = el.scrollHeight;
    if (raw <= 0) return;
    const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 900;
    const maxPx = Math.round(vh * maxHeightVh);
    const clamped = Math.min(raw, maxPx);

    if (lastHeightRef.current !== null && Math.abs(lastHeightRef.current - clamped) > 2) {
      setIsMorphing(true);
      if (morphTimerRef.current !== null) {
        window.clearTimeout(morphTimerRef.current);
      }
      morphTimerRef.current = window.setTimeout(() => {
        setIsMorphing(false);
        morphTimerRef.current = null;
      }, 330);
    }
    lastHeightRef.current = clamped;
    setHeightPx(clamped);
  };

  useLayoutEffect(() => {
    // Always reset scrollTop to top when switching modal tabs or wizard steps
    if (outerRef.current) {
      outerRef.current.scrollTop = 0;
    }
    measure();
    if (!animateHeight) {
      const raf =
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => setAnimateHeight(true))
          : window.setTimeout(() => setAnimateHeight(true), 16);
      return () => {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(raf);
        } else {
          window.clearTimeout(raf);
        }
      };
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey]);

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    measure();

    const handleWindowResize = () => measure();
    window.addEventListener('resize', handleWindowResize);

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            measure();
          })
        : null;
    observer?.observe(el);

    return () => {
      window.removeEventListener('resize', handleWindowResize);
      observer?.disconnect();
      if (morphTimerRef.current !== null) {
        window.clearTimeout(morphTimerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxHeightVh]);

  return (
    <div
      ref={outerRef}
      data-testid="animated-modal-body"
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && e.propertyName === 'height') {
          setIsMorphing(false);
        }
      }}
      className={cn(
        'overflow-x-hidden',
        isMorphing ? 'overflow-y-hidden' : 'overflow-y-auto',
        className
      )}
      style={{
        height: heightPx !== null ? `${heightPx}px` : undefined,
        maxHeight: `${Math.round(maxHeightVh * 100)}vh`,
        transition: animateHeight
          ? 'height 290ms cubic-bezier(0.22, 1, 0.36, 1)'
          : undefined,
        willChange: animateHeight ? 'height' : undefined,
      }}
    >
      <div ref={innerRef} className={innerClassName}>
        <div key={contentKey} className="modal-tab-fade-enter">
          {children}
        </div>
      </div>
    </div>
  );
}
