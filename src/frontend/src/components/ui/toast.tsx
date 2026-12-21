import { create } from 'zustand';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
}

interface ToastState {
  items: ToastItem[];
  push: (toast: Omit<ToastItem, 'id'>) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (toast) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ items: [...s.items.slice(-3), { ...toast, id }] }));
    window.setTimeout(() => {
      set((s) => ({ items: s.items.filter((t) => t.id !== id) }));
    }, 4200);
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));

export function pushToast(title: string, tone: ToastTone = 'info', description?: string) {
  useToastStore.getState().push({ title, tone, description });
}

export function Toaster() {
  const { items, dismiss } = useToastStore();
  if (items.length === 0) return null;

  return (
    <div
      data-testid="global-toaster"
      aria-live="polite"
      className="fixed top-14 right-4 z-[70] flex w-80 flex-col gap-2 pointer-events-none"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role="status"
          className={cn(
            'pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-elevated p-3 shadow-popover',
            item.tone === 'error' && 'border-destructive/40',
            item.tone === 'warning' && 'border-warning-border',
            item.tone === 'success' && 'border-grounding-zeroloss-border',
            item.tone === 'info' && 'border-border'
          )}
        >
          {item.tone === 'success' && (
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-grounding-zeroloss"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
          {item.tone === 'error' && (
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
          {item.tone === 'warning' && (
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-warning"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
          {item.tone === 'info' && (
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-accent"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-foreground">{item.title}</p>
            {item.description && (
              <p className="mt-0.5 text-[12px] text-secondary-foreground break-words">
                {item.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismiss(item.id)}
            aria-label="关闭通知"
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
