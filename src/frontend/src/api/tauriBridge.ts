import type { BackendConnectionConfig } from '@/api/types';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export type FilePickResult =
  | { mode: 'native'; paths: string[] }
  | { mode: 'browser'; files: File[] }
  | { mode: 'cancelled' };

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI_INTERNALS__ !== 'undefined';
}

async function invokeTauri<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

let cachedConfig: BackendConnectionConfig | null = null;
let inflightConfigPromise: Promise<BackendConnectionConfig> | null = null;

/**
 * 唯一后端连接参数入口（1:1 遵循 Design/01-API-CONTRACT.md §1.1）
 * - VITE_USE_MOCK=1 -> 本地内存 Mock Adapter
 * - Tauri 生产/桌面壳 -> 调用 IPC `get_backend_connection`
 * - Vite 纯浏览器开发联调 -> 读取 VITE_API_BASE_URL / VITE_API_TOKEN
 */
export async function getBackendConfig(): Promise<BackendConnectionConfig> {
  if (cachedConfig) return cachedConfig;
  if (inflightConfigPromise) return inflightConfigPromise;

  const useMock = import.meta.env.VITE_USE_MOCK === '1';
  if (useMock) {
    cachedConfig = {
      base_url: import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:18765',
      token: import.meta.env.VITE_API_TOKEN || 'dev-local-token',
      dev_mode: true,
      use_mock: true,
    };
    return cachedConfig;
  }

  inflightConfigPromise = (async () => {
    if (isTauriRuntime()) {
      try {
        const ipc = await invokeTauri<{ base_url: string; token: string; dev_mode: boolean }>(
          'get_backend_connection'
        );
        cachedConfig = {
          ...ipc,
          use_mock: false,
        };
        return cachedConfig;
      } catch {
        // Fallback to dev env vars if running Tauri dev without sidecar command wired yet
      }
    }

    cachedConfig = {
      base_url: import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:18765',
      token: import.meta.env.VITE_API_TOKEN || 'dev-local-token',
      dev_mode: Boolean(import.meta.env.DEV),
      use_mock: false,
    };
    return cachedConfig;
  })().finally(() => {
    inflightConfigPromise = null;
  });

  return inflightConfigPromise;
}

export function resetBackendConfigCache(): void {
  cachedConfig = null;
  inflightConfigPromise = null;
}

/**
 * 原生文件选择（Tauri 走 IPC `pick_files`；纯浏览器优雅降级为 `<input type="file">` 供 `/sources/upload`）
 */
export async function pickFiles(options: {
  multiple: boolean;
  extensions: string[];
}): Promise<FilePickResult> {
  if (isTauriRuntime()) {
    const paths = await invokeTauri<string[]>('pick_files', options);
    if (!paths || paths.length === 0) return { mode: 'cancelled' };
    return { mode: 'native', paths };
  }

  return new Promise<FilePickResult>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = options.multiple;
    if (options.extensions.length > 0) {
      input.accept = options.extensions.map((ext) => (ext.startsWith('.') ? ext : `.${ext}`)).join(',');
    }

    let settled = false;
    const finish = (result: FilePickResult) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(result);
    };

    input.addEventListener('change', () => {
      const fileList = input.files ? Array.from(input.files) : [];
      if (fileList.length === 0) {
        finish({ mode: 'cancelled' });
      } else {
        finish({ mode: 'browser', files: fileList });
      }
    });

    input.addEventListener('cancel', () => finish({ mode: 'cancelled' }));
    input.style.display = 'none';
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * 选择本地文件夹（Tauri 走 `pick_directory`；纯浏览器降级返回 null，界面允许手动输入相对/本地路径）
 */
export async function pickDirectory(defaultPath?: string): Promise<string | null> {
  if (isTauriRuntime()) {
    return invokeTauri<string | null>('pick_directory', { default_path: defaultPath });
  }
  return null;
}

export async function openInExplorer(absPath: string): Promise<boolean> {
  if (isTauriRuntime()) {
    await invokeTauri<void>('open_in_explorer', { abs_path: absPath });
    return true;
  }
  return false;
}

export async function openWithDefaultApp(absPath: string): Promise<boolean> {
  if (isTauriRuntime()) {
    await invokeTauri<void>('open_with_default_app', { abs_path: absPath });
    return true;
  }
  return false;
}

export async function watchNotebookDir(
  notebookId: string,
  rootPath: string,
  onChange?: (payload: { notebook_id: string; paths: string[] }) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }

  const watchId = await invokeTauri<number>('watch_notebook_dir', {
    notebook_id: notebookId,
    root_path: rootPath,
  });

  let unlisten: (() => void) | undefined;
  if (onChange) {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      unlisten = await listen<{ notebook_id: string; paths: string[] }>('fs-changed', (evt) => {
        if (evt.payload.notebook_id === notebookId) {
          onChange(evt.payload);
        }
      });
    } catch (err) {
      if (watchId) {
        void invokeTauri<void>('unwatch_notebook_dir', {
          notebook_id: notebookId,
          watch_id: watchId,
        }).catch(() => {});
      }
      throw err;
    }
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    unlisten?.();
    void invokeTauri<void>('unwatch_notebook_dir', {
      notebook_id: notebookId,
      watch_id: watchId || undefined,
    }).catch(() => {});
  };
}

export const SUPPORTED_SOURCE_EXTENSIONS = ['.pdf', '.docx', '.pptx', '.md'] as const;

export interface PartitionedDropPaths {
  supported: string[];
  unsupported: string[];
}

export function partitionSupportedSourcePaths(paths: string[]): PartitionedDropPaths {
  const supported: string[] = [];
  const unsupported: string[] = [];
  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const dotIdx = trimmed.lastIndexOf('.');
    const ext = dotIdx >= 0 ? trimmed.slice(dotIdx).toLowerCase() : '';
    if ((SUPPORTED_SOURCE_EXTENSIONS as readonly string[]).includes(ext)) {
      supported.push(trimmed);
    } else {
      unsupported.push(trimmed);
    }
  }
  return { supported, unsupported };
}

export type NativeDragDropEvent =
  | { type: 'enter'; paths: string[]; position: { x: number; y: number } }
  | { type: 'over'; position: { x: number; y: number } }
  | { type: 'drop'; paths: string[]; position: { x: number; y: number } }
  | { type: 'leave' };

/**
 * 监听 Tauri 2.0 WebView 原生文件拖拽事件（enter / over / drop / leave）。
 * 自动将物理像素坐标按 devicePixelRatio 换算为 CSS 逻辑坐标；纯浏览器环境下优雅降级为 no-op。
 */
export async function listenNativeFileDrop(
  handler: (event: NativeDragDropEvent) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }

  try {
    const { getCurrentWebview } = await import('@tauri-apps/api/webview');
    const webview = getCurrentWebview();
    const unlisten = await webview.onDragDropEvent((evt) => {
      const payload = evt.payload;
      const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
      if (payload.type === 'enter') {
        handler({
          type: 'enter',
          paths: payload.paths ?? [],
          position: {
            x: (payload.position?.x ?? 0) / dpr,
            y: (payload.position?.y ?? 0) / dpr,
          },
        });
      } else if (payload.type === 'over') {
        handler({
          type: 'over',
          position: {
            x: (payload.position?.x ?? 0) / dpr,
            y: (payload.position?.y ?? 0) / dpr,
          },
        });
      } else if (payload.type === 'drop') {
        handler({
          type: 'drop',
          paths: payload.paths ?? [],
          position: {
            x: (payload.position?.x ?? 0) / dpr,
            y: (payload.position?.y ?? 0) / dpr,
          },
        });
      } else {
        handler({ type: 'leave' });
      }
    });
    return unlisten;
  } catch {
    return () => {};
  }
}

// ============================================================================
// Tauri 2.0 Custom Integrated Frameless Titlebar Window Controls
// ============================================================================

export async function startWindowDragging(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().startDragging();
  } catch {
    // Ignore outside Tauri runtime
  }
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().minimize();
  } catch {
    // Ignore outside Tauri runtime
  }
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return await win.isMaximized();
  } catch {
    return false;
  }
}

export async function closeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().close();
  } catch {
    // Ignore outside Tauri runtime
  }
}

export async function hideToTray(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    await invokeTauri<void>('hide_to_tray');
    return true;
  } catch {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().hide();
      return true;
    } catch {
      return false;
    }
  }
}

export async function exitApp(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invokeTauri<void>('exit_app');
  } catch {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().close();
    } catch {
      // Ignore outside Tauri runtime
    }
  }
}

export async function listenCloseRequested(handler: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  try {
    const { listen } = await import('@tauri-apps/api/event');
    return await listen('na-close-requested', () => {
      handler();
    });
  } catch {
    return () => {};
  }
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return await getCurrentWindow().isMaximized();
  } catch {
    return false;
  }
}

export async function subscribeWindowMaximized(
  onChange: (maximized: boolean) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    onChange(await win.isMaximized());
    const unlisten = await win.onResized(async () => {
      try {
        onChange(await win.isMaximized());
      } catch {
        // Ignore resize race on window close
      }
    });
    return unlisten;
  } catch {
    return () => {};
  }
}
