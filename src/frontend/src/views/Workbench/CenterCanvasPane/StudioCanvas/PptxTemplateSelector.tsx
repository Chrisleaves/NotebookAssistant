import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, LayoutTemplate, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import {
  deletePptxTemplate,
  importPptxTemplate,
  listPptxTemplates,
  uploadPptxTemplate,
} from '@/api/endpoints/studio';
import { pickFiles } from '@/api/tauriBridge';
import type { PptxTemplateItem } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

interface PptxTemplateSelectorProps {
  notebookId: string;
  selectedTemplateId: string | null;
  onSelectTemplateId: (templateId: string | null) => void;
  disabled?: boolean;
  variant?: 'toolbar' | 'panel';
}

export function PptxTemplateSelector({
  notebookId,
  selectedTemplateId,
  onSelectTemplateId,
  disabled = false,
  variant = 'toolbar',
}: PptxTemplateSelectorProps) {
  const queryClient = useQueryClient();
  const [importing, setImporting] = useState(false);

  const templatesQuery = useQuery({
    queryKey: ['studio-templates', notebookId],
    queryFn: () => listPptxTemplates(notebookId),
  });

  const templates = templatesQuery.data?.items ?? [];
  const selectedTemplate: PptxTemplateItem | undefined = selectedTemplateId
    ? templates.find((t) => t.id === selectedTemplateId)
    : undefined;

  const deleteMutation = useMutation({
    mutationFn: (templateId: string) => deletePptxTemplate(notebookId, templateId, false),
    onSuccess: (_res, deletedId) => {
      if (selectedTemplateId === deletedId) {
        onSelectTemplateId(null);
      }
      void queryClient.invalidateQueries({ queryKey: ['studio-templates', notebookId] });
      pushToast('已将自定义 PPTX 母版移入回收站', 'info');
    },
    onError: (err: Error) => pushToast('删除母版失败', 'error', err.message),
  });

  const handleImportTemplate = async () => {
    const picked = await pickFiles({
      multiple: false,
      extensions: ['.pptx'],
    });
    if (picked.mode === 'cancelled') return;

    setImporting(true);
    try {
      const saved =
        picked.mode === 'native'
          ? await importPptxTemplate(notebookId, picked.paths[0])
          : await uploadPptxTemplate(notebookId, picked.files[0]);
      await queryClient.invalidateQueries({ queryKey: ['studio-templates', notebookId] });
      onSelectTemplateId(saved.id);
      pushToast(
        `已导入自定义母版「${saved.name}」`,
        'success',
        `${saved.aspect_ratio} · ${saved.layout_count} 套版式，导出将保留母版背景与装饰元素`
      );
    } catch (err) {
      pushToast('导入 .pptx 母版失败', 'error', (err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  if (variant === 'panel') {
    return (
      <div
        data-testid="pptx-template-panel"
        className="space-y-2 rounded-lg border border-border bg-canvas/70 p-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-secondary-foreground">
            <LayoutTemplate className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
            <span>自定义 .pptx 企业/学术母版（可选）</span>
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={disabled || importing}
            onClick={() => void handleImportTemplate()}
            data-testid="import-pptx-template-btn"
          >
            {importing ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <FileUp className="h-3 w-3" aria-hidden="true" />
            )}
            导入 .pptx 母版
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="选择自定义 PPTX 母版"
            data-testid="pptx-template-select"
            disabled={disabled}
            value={selectedTemplate ? selectedTemplate.id : ''}
            onChange={(e) => onSelectTemplateId(e.target.value || null)}
            className="h-8 min-w-0 flex-1 rounded-md border border-border bg-elevated px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">默认内置主题（随上方配色导出）</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name} ({tpl.aspect_ratio} · {tpl.layout_count} 版式)
              </option>
            ))}
          </select>

          {selectedTemplate && (
            <>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                title="恢复默认内置主题"
                aria-label="恢复默认内置主题"
                onClick={() => onSelectTemplateId(null)}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                title={`删除母版 ${selectedTemplate.name}`}
                aria-label={`删除母版 ${selectedTemplate.name}`}
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(selectedTemplate.id)}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
              </Button>
            </>
          )}
        </div>

        {selectedTemplate ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <Badge variant="accent" className="py-0 text-[9.5px]">
              套用母版
            </Badge>
            <span className="truncate font-mono">{selectedTemplate.rel_path}</span>
            <span>· 保留母版背景/页眉页脚与 Logo</span>
          </div>
        ) : (
          <p className="text-[10.5px] text-muted-foreground">
            导入学校或企业 `.pptx` 母版后，导出将自动保留母版背景与版式装饰（仅存放在当前本 `studio/templates/`）。
          </p>
        )}
      </div>
    );
  }

  // Compact toolbar layout (used inside DeckSlideEditor header)
  return (
    <div
      data-testid="pptx-template-toolbar"
      title={
        selectedTemplate
          ? `当前套用母版：${selectedTemplate.name}（${selectedTemplate.aspect_ratio} · ${selectedTemplate.layout_count} 版式）`
          : '导出 .pptx 时套用自定义企业/学术母版（可选）'
      }
      className={cn(
        'inline-flex h-7 flex-nowrap items-center gap-1 rounded-md border px-1.5 transition-colors',
        selectedTemplate
          ? 'border-accent/45 bg-accent-soft/50'
          : 'border-border bg-canvas'
      )}
    >
      <LayoutTemplate
        className={cn(
          'h-3 w-3 shrink-0',
          selectedTemplate ? 'text-accent' : 'text-muted-foreground'
        )}
        aria-hidden="true"
      />
      <select
        aria-label="导出母版选择"
        data-testid="pptx-template-select"
        disabled={disabled}
        value={selectedTemplate ? selectedTemplate.id : ''}
        onChange={(e) => onSelectTemplateId(e.target.value || null)}
        className="h-6 max-w-[146px] min-w-0 truncate whitespace-nowrap bg-transparent pr-1 text-[11px] font-medium leading-none text-foreground outline-none cursor-pointer"
      >
        <option value="">内置主题母版</option>
        {templates.map((tpl) => (
          <option key={tpl.id} value={tpl.id}>
            母版：{tpl.name}
          </option>
        ))}
      </select>

      <button
        type="button"
        disabled={disabled || importing}
        onClick={() => void handleImportTemplate()}
        data-testid="import-pptx-template-btn"
        title="导入自定义 .pptx 企业/学术母版"
        aria-label="导入自定义 .pptx 母版"
        className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-accent hover:bg-accent-soft transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
      >
        {importing ? (
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        ) : (
          <FileUp className="h-3 w-3" aria-hidden="true" />
        )}
        导入母版
      </button>

      {selectedTemplate && (
        <>
          <button
            type="button"
            onClick={() => onSelectTemplateId(null)}
            title="恢复默认内置主题"
            aria-label="恢复默认内置主题"
            className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={deleteMutation.isPending}
            onClick={() => deleteMutation.mutate(selectedTemplate.id)}
            title={`删除母版 ${selectedTemplate.name}`}
            aria-label={`删除母版 ${selectedTemplate.name}`}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive-bg hover:text-destructive cursor-pointer"
          >
            <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}
