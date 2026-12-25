import { create } from 'zustand';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
  closing?: boolean;
}

export const TOAST_AUTO_DISMISS_MS = 4200;
export const TOAST_EXIT_DURATION_MS = 220;

const autoDismissTimers = new Map<string, number>();
const exitRemovalTimers = new Map<string, number>();

function clearToastTimers(id: string) {
  const autoTimer = autoDismissTimers.get(id);
  if (autoTimer !== undefined) {
    window.clearTimeout(autoTimer);
    autoDismissTimers.delete(id);
  }
  const exitTimer = exitRemovalTimers.get(id);
  if (exitTimer !== undefined) {
    window.clearTimeout(exitTimer);
    exitRemovalTimers.delete(id);
  }
}

interface ToastState {
  items: ToastItem[];
  push: (toast: Omit<ToastItem, 'id' | 'closing'>) => void;
  dismiss: (id: string) => void;
  pauseDismiss: (id: string) => void;
  resumeDismiss: (id: string) => void;
  clearAll: () => void;
}

export const useToastStore = create<ToastState>((set, get) => ({
  items: [],
  push: (toast) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => {
      const kept = s.items.slice(-3);
      for (const dropped of s.items.slice(0, Math.max(0, s.items.length - 3))) {
        clearToastTimers(dropped.id);
      }
      return { items: [...kept, { ...toast, id, closing: false }] };
    });

    const timer = window.setTimeout(() => {
      autoDismissTimers.delete(id);
      get().dismiss(id);
    }, TOAST_AUTO_DISMISS_MS);
    autoDismissTimers.set(id, timer);
  },
  dismiss: (id) => {
    const target = get().items.find((t) => t.id === id);
    if (!target || target.closing) return;

    const autoTimer = autoDismissTimers.get(id);
    if (autoTimer !== undefined) {
      window.clearTimeout(autoTimer);
      autoDismissTimers.delete(id);
    }

    set((s) => ({
      items: s.items.map((t) => (t.id === id ? { ...t, closing: true } : t)),
    }));

    const removeTimer = window.setTimeout(() => {
      exitRemovalTimers.delete(id);
      set((s) => ({ items: s.items.filter((t) => t.id !== id) }));
    }, TOAST_EXIT_DURATION_MS);
    exitRemovalTimers.set(id, removeTimer);
  },
  pauseDismiss: (id) => {
    const autoTimer = autoDismissTimers.get(id);
    if (autoTimer !== undefined) {
      window.clearTimeout(autoTimer);
      autoDismissTimers.delete(id);
    }
  },
  resumeDismiss: (id) => {
    const target = get().items.find((t) => t.id === id);
    if (!target || target.closing || autoDismissTimers.has(id)) return;
    const timer = window.setTimeout(() => {
      autoDismissTimers.delete(id);
      get().dismiss(id);
    }, 1800);
    autoDismissTimers.set(id, timer);
  },
  clearAll: () => {
    for (const id of [...autoDismissTimers.keys(), ...exitRemovalTimers.keys()]) {
      clearToastTimers(id);
    }
    set({ items: [] });
  },
}));

export function pushToast(title: string, tone: ToastTone = 'info', description?: string) {
  useToastStore.getState().push({ title, tone, description });
}

export function Toaster() {
  const { items, dismiss, pauseDismiss, resumeDismiss } = useToastStore();
  if (items.length === 0) return null;

  return (
    <div
      data-testid="global-toaster"
      aria-live="polite"
      className="fixed top-14 right-4 z-[70] flex w-[356px] max-w-[calc(100vw-2rem)] flex-col gap-2.5 pointer-events-none"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role="status"
          data-testid={`toast-item-${item.tone}`}
          data-state={item.closing ? 'closing' : 'open'}
          onMouseEnter={() => pauseDismiss(item.id)}
          onMouseLeave={() => resumeDismiss(item.id)}
          className={cn(
            'pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-elevated px-3.5 py-3 shadow-modal transition-colors',
            item.closing ? 'toast-item-exit pointer-events-none' : 'toast-item-enter',
            item.tone === 'error' && 'border-destructive/40',
            item.tone === 'warning' && 'border-warning-border',
            item.tone === 'success' && 'border-grounding-zeroloss-border',
            item.tone === 'info' && 'border-border'
          )}
        >
          {item.tone === 'success' && (
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-grounding-zeroloss-bg text-grounding-zeroloss">
              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
            </span>
          )}
          {item.tone === 'error' && (
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-destructive-bg text-destructive">
              <AlertCircle className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
            </span>
          )}
          {item.tone === 'warning' && (
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-warning-bg text-warning">
              <AlertCircle className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
            </span>
          )}
          {item.tone === 'info' && (
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
              <Info className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
            </span>
          )}
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-[13px] font-medium leading-snug text-foreground break-words">
              {item.title}
            </p>
            {item.description && (
              <p className="mt-1 text-[12px] leading-relaxed text-secondary-foreground break-words">
                {item.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismiss(item.id)}
            aria-label="关闭通知"
            className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.65} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
