/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_API_TOKEN?: string;
  readonly VITE_USE_MOCK?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  /** 由 index.html 内联开屏控制器注入；应用就绪后调用 ready() 触发退场 */
  __NA_SPLASH__?: { ready: () => void };
}
