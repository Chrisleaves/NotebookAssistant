import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookmarkPlus,
  FileText,
  GitBranch,
  Layers,
  Presentation,
  Sparkles,
} from 'lucide-react';
import { listStudioArtifacts, promoteArtifactToNote } from '@/api/endpoints/studio';
import type { StudioArtifactSummary } from '@/api/types';
import { useScopeStore } from '@/stores/useScopeStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { pushToast } from '@/components/ui/toast';
import { formatRelativeTime, getExtension } from '@/lib/utils';

interface StudioTabProps {
  notebookId: string;
}

const STUDIO_GENERATORS = [
  {
    id: 'report',
    title: '深度研读报告',
    desc: '两阶段大纲审阅 → 流式生成带引用报告 → 导出 .docx',
    icon: FileText,
    color: 'text-blue-500',
  },
  {
    id: 'deck',
    title: '演示文稿 PPT',
    desc: '结构化 DeckSchema 实时预览微调 → 原生可编辑 .pptx',
    icon: Presentation,
    color: 'text-amber-500',
  },
  {
    id: 'cards',
    title: '知识卡片 / 思维导图',
    desc: '概念卡、复习闪卡与可缩放知识导图，一键转入 Notes',
    icon: GitBranch,
    color: 'text-emerald-500',
  },
];

export function StudioTab({ notebookId }: StudioTabProps) {
  const queryClient = useQueryClient();
  const { selectedSourceIds } = useScopeStore();
  const { openDocumentTab } = useWorkbenchStore();

  const artifactsQuery = useQuery({
    queryKey: ['studio-artifacts', notebookId],
    queryFn: () => listStudioArtifacts(notebookId),
  });

  const promoteMutation = useMutation({
    mutationFn: (artifactId: string) => promoteArtifactToNote(notebookId, artifactId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || 'Studio笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已将 Studio 产物转为 Obsidian 笔记', 'success', res.rel_path);
    },
    onError: (err: Error) => pushToast('转存笔记失败', 'error', err.message),
  });

  const handleOpenArtifact = (artifact: StudioArtifactSummary) => {
    openDocumentTab({
      documentId: artifact.id,
      title: artifact.rel_path.split('/').pop() || artifact.title,
      zone: 'studio',
      fileExt: getExtension(artifact.rel_path) || '.md',
      relPath: artifact.rel_path,
    });
  };

  const artifacts = artifactsQuery.data?.items ?? [];

  return (
    <div className="flex h-full flex-col overflow-y-auto p-3 space-y-4">
      {/* Phase 2 Studio Launchers */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Studio 产物引擎
          </span>
          <Badge variant="neutral">基于已选 {selectedSourceIds.length} 份来源</Badge>
        </div>

        <div className="space-y-2">
          {STUDIO_GENERATORS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  pushToast(
                    `${item.title} 生成管线将于 Phase 2 完整开放`,
                    'info',
                    'Phase 1 MVP 优先聚焦极低幻觉 Ask 溯源问答与原文定位闭环'
                  )
                }
                className="flex w-full items-start gap-2.5 rounded-lg border border-border bg-elevated p-3 text-left transition-colors hover:border-accent/40 hover:bg-accent-soft/30 cursor-pointer"
              >
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-canvas border border-border">
                  <Icon className={`h-4 w-4 ${item.color}`} strokeWidth={1.6} aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{item.title}</span>
                    <Badge variant="accent" className="text-[9.5px] py-0">
                      Phase 2
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {item.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Existing Artifacts List */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            已沉淀产物 ({artifacts.length})
          </span>
        </div>

        {artifacts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-elevated/50 py-8 text-center text-xs text-muted-foreground">
            <Sparkles className="mx-auto mb-1.5 h-5 w-5 opacity-60" strokeWidth={1.5} aria-hidden="true" />
            暂无 Studio 产物
          </div>
        ) : (
          <div className="space-y-2">
            {artifacts.map((art) => (
              <div
                key={art.id}
                className="rounded-lg border border-border bg-elevated p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenArtifact(art)}
                    className="min-w-0 flex-1 text-left cursor-pointer group"
                  >
                    <div className="flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                      <span className="truncate text-xs font-semibold text-foreground group-hover:text-accent">
                        {art.title}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">
                      {art.rel_path}
                    </div>
                  </button>
                  <Badge variant="neutral" className="text-[10px]">
                    {art.artifact_type}
                  </Badge>
                </div>

                <div className="flex items-center justify-between border-t border-border/70 pt-2 text-[10.5px] text-muted-foreground">
                  <span>{formatRelativeTime(art.updated_at)}</span>
                  <div className="flex items-center gap-1">
                    <Button size="xs" variant="ghost" onClick={() => handleOpenArtifact(art)}>
                      预览
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={promoteMutation.isPending}
                      onClick={() => promoteMutation.mutate(art.id)}
                    >
                      <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                      转为笔记
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
