import { useEffect, useState, type MouseEvent } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import {
  isTauriRuntime,
  minimizeWindow,
  startWindowDragging,
  subscribeWindowMaximized,
  toggleMaximizeWindow,
} from '@/api/tauriBridge';
import { useAppStore } from '@/stores/useAppStore';
import { cn } from '@/lib/utils';

const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, [role="button"], [role="combobox"], [role="listbox"], [role="menuitem"], [data-no-drag="true"]';

/**
 * Shared titlebar mouse handler for integrated frameless headers:
 * - Single primary click on blank titlebar area initiates native Tauri window drag
 * - Double click on blank titlebar area toggles maximize / restore
 * - Never intercepts clicks inside buttons, inputs, or menus
 */
export function handleTitlebarMouseDown(e: MouseEvent<HTMLElement>): void {
  if (!isTauriRuntime()) return;
  if (e.button !== 0) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest(INTERACTIVE_SELECTOR)) return;

  if (e.detail === 2) {
    void toggleMaximizeWindow();
  } else if (e.detail === 1) {
    void startWindowDragging();
  }
}

export function useWindowMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    void subscribeWindowMaximized((next) => {
      if (active) setMaximized(next);
    }).then((fn) => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  return maximized;
}

interface WindowControlsProps {
  /** Optional override for unit tests or previewing desktop chrome outside Tauri */
  forceVisible?: boolean;
  className?: string;
}

/**
 * Refined rounded icon-button window controls (Minimize / Maximize-Restore / Close)
 * integrated into the single-bar desktop titlebar. Automatically hidden in browser mode.
 */
export function WindowControls({ forceVisible = false, className }: WindowControlsProps) {
  const devPreviewChrome =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('desktopChrome') === '1';
  const visible = forceVisible || isTauriRuntime() || devPreviewChrome;
  const maximized = useWindowMaximized();

  if (!visible) return null;

  return (
    <div
      data-testid="window-controls"
      data-no-drag="true"
      className={cn('flex shrink-0 items-center gap-1', className)}
    >
      <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

      <button
        type="button"
        aria-label="最小化窗口"
        title="最小化"
        data-testid="window-minimize-btn"
        onClick={() => void minimizeWindow()}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
      >
        <Minus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
      </button>

      <button
        type="button"
        aria-label={maximized ? '还原窗口' : '最大化窗口'}
        title={maximized ? '还原' : '最大化'}
        data-testid="window-maximize-btn"
        onClick={() => void toggleMaximizeWindow()}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
      >
        {maximized ? (
          <Copy className="h-3.5 w-3.5 -scale-x-100" strokeWidth={1.7} aria-hidden="true" />
        ) : (
          <Square className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />
        )}
      </button>

      <button
        type="button"
        aria-label="关闭窗口"
        title="关闭"
        data-testid="window-close-btn"
        onClick={() => void useAppStore.getState().requestAppClose()}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary-foreground transition-colors hover:bg-destructive hover:text-white cursor-pointer"
      >
        <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </div>
  );
}
