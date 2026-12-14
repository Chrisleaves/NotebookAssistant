type ObserverEntry = {
  observer: IntersectionObserver;
  callbacks: WeakMap<Element, () => void>;
  count: number;
};

const observerPool = new Map<string, ObserverEntry>();

/**
 * Shares a single IntersectionObserver instance per rootMargin across all lazy
 * image / thumbnail cards so documents with dozens of slides only allocate one observer.
 */
export function observeOnceInView(
  el: Element,
  onVisible: () => void,
  rootMargin = '200px 0px'
): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    onVisible();
    return () => {};
  }

  let poolEntry = observerPool.get(rootMargin);
  if (!poolEntry) {
    const callbacks = new WeakMap<Element, () => void>();
    const observer = new IntersectionObserver(
      (entries) => {
        const entryRecord = observerPool.get(rootMargin);
        for (const item of entries) {
          if (!item.isIntersecting) continue;
          const cb = callbacks.get(item.target);
          if (cb) {
            callbacks.delete(item.target);
            observer.unobserve(item.target);
            if (entryRecord) {
              entryRecord.count = Math.max(0, entryRecord.count - 1);
            }
            cb();
          }
        }
        if (entryRecord && entryRecord.count === 0) {
          observer.disconnect();
          observerPool.delete(rootMargin);
        }
      },
      { rootMargin, threshold: 0.01 }
    );
    poolEntry = { observer, callbacks, count: 0 };
    observerPool.set(rootMargin, poolEntry);
  }

  if (!poolEntry.callbacks.has(el)) {
    poolEntry.count += 1;
  }
  poolEntry.callbacks.set(el, onVisible);
  poolEntry.observer.observe(el);

  return () => {
    const entryRecord = observerPool.get(rootMargin);
    if (!entryRecord) return;
    if (entryRecord.callbacks.delete(el)) {
      entryRecord.count = Math.max(0, entryRecord.count - 1);
      entryRecord.observer.unobserve(el);
      if (entryRecord.count === 0) {
        entryRecord.observer.disconnect();
        observerPool.delete(rootMargin);
      }
    }
  };
}
