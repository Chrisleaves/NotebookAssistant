/**
 * 开屏动画就绪信号。
 * 开屏本身内联于 index.html（首帧即播放，不依赖 JS 包加载），
 * 应用完成握手、数据预取与关键代码块预加载后调用本函数，由开屏控制器决定何时优雅退场。
 */
export function signalAppReady(): void {
  if (typeof window !== 'undefined') {
    window.__NA_SPLASH__?.ready();
  }
}
