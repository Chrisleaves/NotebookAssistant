import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FileTypeBadgeIcon, resolveFileBadgeKind } from '@/components/FileTypeBadgeIcon';
import { AppSettingsModal } from '@/components/AppSettingsModal/AppSettingsModal';
import { OfficePreviewer } from '@/views/Workbench/CenterCanvasPane/OfficePreviewer';
import * as treeApi from '@/api/endpoints/tree';
import { mockAdapter } from '@/api/mockAdapter';
import { resetBackendConfigCache } from '@/api/tauriBridge';
import { useAppStore } from '@/stores/useAppStore';

vi.mock('@/views/Workbench/CenterCanvasPane/PdfCitationViewer', () => ({
  PdfCitationViewer: ({
    engineBadge,
    toolbarExtra,
  }: {
    engineBadge?: string | null;
    toolbarExtra?: React.ReactNode;
  }) => (
    <div data-testid="pptx-native-slide-viewer">
      {engineBadge ? <span data-testid="pptx-render-engine-badge">{engineBadge}</span> : null}
      {toolbarExtra}
    </div>
  ),
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe('3D Vector FileTypeBadgeIcon, 3-Tier Font Scale & Bundled Engine Badge', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', '1');
    resetBackendConfigCache();
    mockAdapter.resetSettings();
    window.localStorage.removeItem('na_font_scale');
    delete document.documentElement.dataset.fontScale;
    act(() => {
      useAppStore.getState().setFontScale('comfortable');
      useAppStore.getState().setAppSettingsOpen(false);
    });
  });

  afterEach(() => {
    act(() => {
      useAppStore.getState().setFontScale('comfortable');
      useAppStore.getState().setAppSettingsOpen(false);
    });
    mockAdapter.resetSettings();
    window.localStorage.removeItem('na_font_scale');
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetBackendConfigCache();
  });

  it('renders high-fidelity vector 3D file badges with unique SVG gradient IDs for all file types', () => {
    expect(resolveFileBadgeKind({ ext: '.pdf' })).toBe('pdf');
    expect(resolveFileBadgeKind({ ext: '.docx' })).toBe('docx');
    expect(resolveFileBadgeKind({ ext: '.pptx' })).toBe('pptx');
    expect(resolveFileBadgeKind({ ext: '.md' })).toBe('md');
    expect(resolveFileBadgeKind({ ext: '.xlsx' })).toBe('xlsx');
    expect(resolveFileBadgeKind({ zone: 'studio', studioType: 'deck' })).toBe('deck');

    const { container } = render(
      <div>
        <FileTypeBadgeIcon ext=".docx" />
        <FileTypeBadgeIcon ext=".pdf" />
        <FileTypeBadgeIcon ext=".pptx" />
        <FileTypeBadgeIcon ext=".md" />
        <FileTypeBadgeIcon ext=".xlsx" />
      </div>
    );

    const svgs = container.querySelectorAll('svg[data-testid^="file-badge-icon-"]');
    expect(svgs).toHaveLength(5);
    expect(Array.from(svgs).map((el) => el.getAttribute('data-testid'))).toEqual([
      'file-badge-icon-docx',
      'file-badge-icon-pdf',
      'file-badge-icon-pptx',
      'file-badge-icon-md',
      'file-badge-icon-xlsx',
    ]);

    // Verify gradient IDs are globally collision-free across sibling icons
    const gradientIds = Array.from(container.querySelectorAll('linearGradient, radialGradient')).map(
      (g) => g.getAttribute('id')
    );
    expect(gradientIds.length).toBeGreaterThanOrEqual(10);
    expect(new Set(gradientIds).size).toBe(gradientIds.length);

    expect(container.textContent).toContain('DOCX');
    expect(container.textContent).toContain('PDF');
    expect(container.textContent).toContain('PPTX');
    expect(container.textContent).toContain('MD');
    expect(container.textContent).toContain('XLSX');
  });

  it('switches 3-tier font scale live in AppSettingsModal and persists on save', async () => {
    act(() => {
      useAppStore.getState().openAppSettings('general');
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AppSettingsModal />
      </QueryClientProvider>
    );

    const modal = await screen.findByTestId('app-settings-modal');
    const group = await within(modal).findByTestId('app-font-scale-group');
    const stdBtn = within(group).getByTestId('font-scale-standard');
    const comfBtn = within(group).getByTestId('font-scale-comfortable');
    const largeBtn = within(group).getByTestId('font-scale-large');

    // Default tier is comfortable
    expect(comfBtn).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.dataset.fontScale).toBe('comfortable');

    // Switch to large -> immediately updates DOM & localStorage
    fireEvent.click(largeBtn);
    expect(largeBtn).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.dataset.fontScale).toBe('large');
    expect(window.localStorage.getItem('na_font_scale')).toBe('large');

    // Save persists to mock backend settings
    fireEvent.click(within(modal).getByRole('button', { name: '保存应用设置' }));
    await waitFor(async () => {
      const saved = await mockAdapter.getSettings();
      expect(saved.font_scale).toBe('large');
    });

    // Switch to standard
    act(() => {
      useAppStore.getState().openAppSettings('general');
    });
    fireEvent.click(stdBtn);
    expect(document.documentElement.dataset.fontScale).toBe('standard');
  });

  it('labels bundled LibreOffice PPTX rendering as 内置引擎原版渲染 in OfficePreviewer', async () => {
    vi.spyOn(treeApi, 'fetchSourcePreview').mockResolvedValue({
      document_id: 'doc_bundled_pptx',
      name: '第1章_物联网概述.pptx',
      file_ext: '.pptx',
      raw_url: '/api/v1/notebooks/nb_1/sources/doc_bundled_pptx/raw',
      abs_path: 'E:/local_workspace/notebooks/nb_1/sources/第1章_物联网概述.pptx',
      rendered_pdf_url: '/api/v1/notebooks/nb_1/sources/doc_bundled_pptx/rendered-pdf',
      render_engine: 'libreoffice',
      page_count: 27,
      scanned_pages: [],
      toc_nodes: [],
      units: [
        {
          unit_id: 'u_sl1',
          anchor_code: 'S1-SL1',
          unit_type: 'slide',
          page_no: 1,
          heading_path: '物联网概述',
          bbox: null,
          content: '内置引擎高保真渲染验证。',
        },
      ],
      media_images: [],
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <OfficePreviewer notebookId="nb_1" documentId="doc_bundled_pptx" fileExt=".pptx" />
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('pptx-native-slide-viewer')).toBeInTheDocument();
    expect(screen.getByTestId('pptx-render-engine-badge')).toHaveTextContent('内置引擎原版渲染');
  });
});
