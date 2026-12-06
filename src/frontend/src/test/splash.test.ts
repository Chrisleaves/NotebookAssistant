import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// vitest 以 src/frontend 为工作目录运行；使用相对路径，不硬编码盘符
const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf-8');

function extractController(): string {
  const m = /<script id="na-splash-ctl">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('splash controller script not found in index.html');
  return m[1];
}

function mountSplashDom() {
  document.documentElement.setAttribute('data-splash', 'active');
  document.body.innerHTML = '<div id="na-splash"></div><div id="root"></div>';
}

describe('index.html splash markup', () => {
  it('embeds glyph outlines, handwriting masks and shimmer without leftover placeholders', () => {
    expect(html).not.toContain('{{');
    expect(html).toContain('id="nsGlyphN"');
    expect(html).toContain('id="nsGlyphA"');
    expect(html).toContain('id="nsMaskN"');
    expect(html).toContain('id="nsMaskA"');
    expect(html).toContain('class="ns-shine"');
    expect(html).toContain('NotebookAssistant');
  });

  it('completes all drawing strokes within 1.3s and isolates A crossbar before stroke 3', () => {
    const strokeMatches = [...html.matchAll(/--d:\s*([\d.]+)s;\s*--t:\s*([\d.]+)s/g)];
    expect(strokeMatches.length).toBe(6);
    for (const [, d, t] of strokeMatches) {
      expect(Number(d) + Number(t)).toBeLessThanOrEqual(1.3);
    }
    expect(html).toContain('id="nsMaskACrossbarCutout"');
  });

  it('uses no hardcoded absolute filesystem paths', () => {
    expect(html).not.toMatch(/[A-Za-z]:\\/);
  });
});

describe('splash controller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mountSplashDom();
    delete (window as { __NA_SPLASH__?: unknown }).__NA_SPLASH__;
    window.history.replaceState({}, '', '/');
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.removeAttribute('data-splash');
  });

  it('keeps splash for the minimum duration even when the app is ready instantly, then exits and removes itself', () => {
    new Function(extractController())();
    window.__NA_SPLASH__!.ready();

    vi.advanceTimersByTime(1400);
    expect(document.getElementById('na-splash')?.classList.contains('ns-exit')).toBe(false);
    expect(document.documentElement.getAttribute('data-splash')).toBe('active');

    vi.advanceTimersByTime(600);
    expect(document.getElementById('na-splash')?.classList.contains('ns-exit')).toBe(true);
    expect(document.documentElement.getAttribute('data-splash')).toBe('done');

    vi.advanceTimersByTime(1300);
    expect(document.getElementById('na-splash')).toBeNull();
    expect(document.documentElement.hasAttribute('data-splash')).toBe(false);
  });

  it('keeps looping while the app is still loading and shows a slow-load hint', () => {
    new Function(extractController())();
    vi.advanceTimersByTime(7000);
    const el = document.getElementById('na-splash')!;
    expect(el.classList.contains('ns-exit')).toBe(false);
    expect(el.classList.contains('ns-slow')).toBe(true);

    window.__NA_SPLASH__!.ready();
    expect(el.classList.contains('ns-exit')).toBe(true);
  });

  it('lets the user skip by click once the app is ready', () => {
    new Function(extractController())();
    window.__NA_SPLASH__!.ready();
    document.getElementById('na-splash')!.click();
    expect(document.getElementById('na-splash')?.classList.contains('ns-exit')).toBe(true);
  });

  it('falls back to exit after the hard timeout even if the app never signals ready', () => {
    new Function(extractController())();
    vi.advanceTimersByTime(15100);
    expect(document.getElementById('na-splash')?.classList.contains('ns-exit')).toBe(true);
  });

  it('is skipped entirely when na_splash=off', () => {
    window.localStorage.setItem('na_splash', 'off');
    new Function(extractController())();
    expect(document.getElementById('na-splash')).toBeNull();
    expect(document.documentElement.hasAttribute('data-splash')).toBe(false);
  });
});
