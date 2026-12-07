import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FolderPlus,
  Network,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  createFolder,
  createNote,
  deleteTreeNode,
  importSourcesNative,
  reindexSource,
  renameTreeNode,
  updateSourceScope,
  uploadSourcesBrowser,
} from '@/api/endpoints/tree';
import { pickFiles } from '@/api/tauriBridge';
import { ApiError, type NotebookTreeResponse, type TreeFileNode, type TreeNode } from '@/api/types';
import { useScopeStore } from '@/stores/useScopeStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { TreeNodeRow } from '@/views/Workbench/LeftTreePane/TreeNodeRow';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { pushToast } from '@/components/ui/toast';
import { cn, formatTokenCount } from '@/lib/utils';

interface ProjectTreeProps {
  notebookId: string;
  tree: NotebookTreeResponse | undefined;
  isLoading: boolean;
  onRefresh: () => void;
}

function collectSourceFiles(nodes: TreeNode[]): TreeFileNode[] {
  const out: TreeFileNode[] = [];
  for (const n of nodes) {
    if (n.node_type === 'file') out.push(n);
    else out.push(...collectSourceFiles(n.children));
  }
  return out;
}

export function ProjectTree({ notebookId, tree, isLoading, onRefresh }: ProjectTreeProps) {
  const queryClient = useQueryClient();
  const { syncFromTree, setScope, selectedSourceIds, totalTokens } = useScopeStore();
  const { activeTabId, openDocumentTab, openGraphTab, closeTab, openVisionConfirm } =
    useWorkbenchStore();

  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({
    'sources/specs': true,
    'sources/papers': true,
  });
  const [zoneOpen, setZoneOpen] = useState({ sources: true, notes: true, studio: true });
  const [dragOver, setDragOver] = useState(false);

  // Dialog states
  const [promptModal, setPromptModal] = useState<
    | { kind: 'note'; parentDir: string }
    | { kind: 'folder'; parentDir: string }
    | { kind: 'rename'; node: TreeNode }
    | null
  >(null);
  const [promptValue, setPromptValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<TreeNode | null>(null);

  const allSourceFiles = useMemo(
    () => (tree ? collectSourceFiles(tree.zones.sources) : []),
    [tree]
  );

  // Sync scope store whenever tree updates
  useEffect(() => {
    if (!tree) return;
    const selected = collectSourceFiles(tree.zones.sources)
      .filter((f) => f.selected_in_scope)
      .map((f) => f.id);
    syncFromTree(selected, tree.scope_summary);
  }, [tree, syncFromTree]);

  const invalidateTree = () => {
    void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
    void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
  };

  const scopeMutation = useMutation({
    mutationFn: (ids: string[]) => updateSourceScope(notebookId, ids),
    onSuccess: (res) => {
      setScope(res.selected_source_ids, res.total_tokens, res.recommended_mode);
      invalidateTree();
    },
    onError: (err: Error) => pushToast('更新来源作用域失败', 'error', err.message),
  });

  const handleToggleScope = (file: TreeFileNode, checked: boolean) => {
    const next = checked
      ? Array.from(new Set([...selectedSourceIds, file.id]))
      : selectedSourceIds.filter((id) => id !== file.id);
    scopeMutation.mutate(next);
  };

  const handleToggleAllSources = () => {
    const allIds = allSourceFiles.map((f) => f.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => selectedSourceIds.includes(id));
    scopeMutation.mutate(allSelected ? [] : allIds);
  };

  const handleImportClick = async (targetDir = 'sources') => {
    const result = await pickFiles({
      multiple: true,
      extensions: ['.pdf', '.docx', '.pptx', '.md'],
    });
    if (result.mode === 'cancelled') return;

    try {
      const res =
        result.mode === 'native'
          ? await importSourcesNative(notebookId, {
              file_paths: result.paths,
              target_dir: targetDir,
              copy_into_notebook: true,
            })
          : await uploadSourcesBrowser(notebookId, result.files, targetDir);

      invalidateTree();
      if (res.imported.length > 0) {
        pushToast(`成功导入 ${res.imported.length} 份来源文档`, 'success');
      }
      if (res.skipped.length > 0) {
        const formatSkipped = (s: (typeof res.skipped)[number]) => {
          const label = s.filename || s.name || s.rel_path || s.file_path || s.path || '未知文件';
          const reason = s.reason === 'duplicate' ? '内容重复已跳过' : s.reason;
          return `${label}: ${reason}`;
        };
        pushToast(
          `跳过 ${res.skipped.length} 份文件`,
          'warning',
          res.skipped.map(formatSkipped).join('；')
        );
      }
    } catch (err) {
      pushToast('导入来源失败', 'error', (err as Error).message);
    }
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    try {
      const res = await uploadSourcesBrowser(notebookId, files, 'sources');
      invalidateTree();
      if (res.imported.length > 0) {
        pushToast(`拖拽导入 ${res.imported.length} 份文档并已纳入作用域`, 'success');
      }
      if (res.skipped.length > 0) {
        pushToast(
          `已跳过 ${res.skipped.length} 份重复或不支持的文件`,
          'warning',
          res.skipped
            .map((s) => {
              const label = s.filename || s.name || s.rel_path || s.file_path || s.path || '文件';
              return `${label}: ${s.reason === 'duplicate' ? '内容重复' : s.reason}`;
            })
            .join('；')
        );
      }
    } catch (err) {
      pushToast('拖拽导入失败', 'error', (err as Error).message);
    }
  };

  const reindexMutation = useMutation({
    mutationFn: ({
      documentId,
      enableVision,
      visionPages,
    }: {
      documentId: string;
      enableVision: boolean;
      visionPages?: number[];
    }) => reindexSource(notebookId, documentId, { enable_vision: enableVision, vision_pages: visionPages }),
    onSuccess: (_data, vars) => {
      invalidateTree();
      void queryClient.invalidateQueries({ queryKey: ['preview', notebookId, vars.documentId] });
      pushToast(
        vars.enableVision ? '视觉兜底识别完成并已缓存' : '文档已重新解析索引',
        'success'
      );
    },
    onError: (err, vars) => {
      if (err instanceof ApiError && err.code === 'VISION_CONFIRMATION_REQUIRED') {
        const pages = Array.isArray(err.details?.scanned_pages)
          ? (err.details?.scanned_pages as number[])
          : [];
        const file = allSourceFiles.find((f) => f.id === vars.documentId);
        openVisionConfirm({
          documentId: vars.documentId,
          documentName: file?.name || vars.documentId,
          scannedPages: pages.length > 0 ? pages : file?.scanned_pages || [],
          source: 'manual',
        });
        return;
      }
      pushToast('重新解析失败', 'error', (err as Error).message);
    },
  });

  const handleOpenFile = (file: TreeFileNode) => {
    const studioType =
      file.zone === 'studio'
        ? inferStudioTypeFromPath(file.rel_path, file.file_ext) ?? undefined
        : undefined;
    openDocumentTab({
      documentId: file.id,
      title: file.name,
      zone: file.zone,
      fileExt: file.file_ext,
      relPath: file.rel_path,
      studioType,
    });
  };

  const handlePromptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = promptValue.trim();
    if (!promptModal || !raw) return;

    try {
      if (promptModal.kind === 'note') {
        const cleanName = raw.endsWith('.md') ? raw : `${raw}.md`;
        const relPath = `${promptModal.parentDir.replace(/\/$/, '')}/${cleanName}`;
        const title = cleanName.replace(/\.md$/i, '');
        const created = await createNote(notebookId, {
          rel_path: relPath,
          content: `# ${title}\n\n`,
        });
        invalidateTree();
        openDocumentTab({
          documentId: created.document_id,
          title: cleanName,
          zone: 'notes',
          fileExt: '.md',
          relPath: created.rel_path,
        });
        pushToast(`已创建笔记 ${cleanName}`, 'success');
      } else if (promptModal.kind === 'folder') {
        const relPath = `${promptModal.parentDir.replace(/\/$/, '')}/${raw}`;
        await createFolder(notebookId, relPath);
        setExpandedDirs((prev) => ({ ...prev, [promptModal.parentDir]: true, [relPath]: true }));
        invalidateTree();
        pushToast(`已创建文件夹 ${raw}`, 'success');
      } else if (promptModal.kind === 'rename') {
        const parent = promptModal.node.rel_path.split('/').slice(0, -1).join('/');
        const newRelPath = parent ? `${parent}/${raw}` : raw;
        await renameTreeNode(notebookId, promptModal.node.rel_path, newRelPath);
        invalidateTree();
        pushToast(`已重命名为 ${raw}`, 'success');
      }
      setPromptModal(null);
      setPromptValue('');
    } catch (err) {
      pushToast('操作失败', 'error', (err as Error).message);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteTreeNode(notebookId, deleteTarget.rel_path, false);
      if (deleteTarget.node_type === 'file') {
        closeTab(deleteTarget.id);
      }
      invalidateTree();
      pushToast(`已将「${deleteTarget.name}」移入回收站`, 'info');
      setDeleteTarget(null);
    } catch (err) {
      pushToast('删除失败', 'error', (err as Error).message);
    }
  };

  const renderNodes = (nodes: TreeNode[], depth = 0) =>
    nodes.map((node) => {
      const isExpanded = Boolean(expandedDirs[node.rel_path]);
      return (
        <div key={node.id}>
          <TreeNodeRow
            node={node}
            depth={depth}
            expanded={isExpanded}
            activeDocumentId={activeTabId}
            onToggleExpand={(rel) =>
              setExpandedDirs((prev) => ({ ...prev, [rel]: !prev[rel] }))
            }
            onOpenFile={handleOpenFile}
            onToggleScope={handleToggleScope}
            onRequestVision={(file) =>
              openVisionConfirm({
                documentId: file.id,
                documentName: file.name,
                scannedPages: file.scanned_pages,
                source: 'manual',
              })
            }
            onReindex={(file) =>
              reindexMutation.mutate({ documentId: file.id, enableVision: false })
            }
            onCreateNoteInDir={(dir) => {
              setPromptValue('');
              setPromptModal({ kind: 'note', parentDir: dir });
            }}
            onCreateFolderInDir={(dir) => {
              setPromptValue('');
              setPromptModal({ kind: 'folder', parentDir: dir });
            }}
            onRename={(n) => {
              setPromptValue(n.name);
              setPromptModal({ kind: 'rename', node: n });
            }}
            onDelete={(n) => setDeleteTarget(n)}
          />
          {node.node_type === 'folder' && isExpanded && node.children.length > 0 && (
            <div role="group">{renderNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });

  const allSourcesChecked =
    allSourceFiles.length > 0 && allSourceFiles.every((f) => selectedSourceIds.includes(f.id));

  return (
    <aside
      aria-label="工程项目树与来源作用域"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void handleDropFiles(e)}
      className={cn(
        'flex h-full flex-col bg-sidebar select-none transition-colors',
        dragOver && 'ring-2 ring-inset ring-accent bg-accent-soft/30'
      )}
    >
      {/* Top Action Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          工程目录树
        </span>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void handleImportClick('sources')}
            aria-label="导入原始来源文件"
            title="导入 PDF / Word / PPT / MD 来源"
          >
            <Upload className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              setPromptValue('');
              setPromptModal({ kind: 'note', parentDir: 'notes' });
            }}
            aria-label="新建 Markdown 笔记"
            title="新建 Markdown 笔记"
          >
            <FilePlus2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              setPromptValue('');
              setPromptModal({ kind: 'folder', parentDir: 'sources' });
            }}
            aria-label="新建目录"
            title="在 sources/ 下新建文件夹"
          >
            <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={openGraphTab}
            data-testid="tree-graph-btn"
            aria-label="打开关系图谱"
            title="打开双链关系图谱 (Graph View)"
            className={cn(activeTabId === '__graph__' && 'bg-accent-soft text-accent')}
          >
            <Network className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onRefresh}
            aria-label="刷新目录树"
            title="刷新目录树"
          >
            <RefreshCw className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Tree Scroll Area */}
      <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-3" role="tree">
        {isLoading && !tree ? (
          <div className="space-y-1.5 px-2">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-6 animate-pulse rounded bg-muted" />
            ))}
          </div>
        ) : (
          <>
            {/* Zone 1: Sources */}
            <section>
              <div className="flex items-center justify-between px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setZoneOpen((z) => ({ ...z, sources: !z.sources }))}
                  className="flex items-center gap-1 text-[11px] font-semibold text-secondary-foreground hover:text-foreground cursor-pointer"
                >
                  {zoneOpen.sources ? (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>Sources 原始来源</span>
                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                    ({selectedSourceIds.length}/{allSourceFiles.length})
                  </span>
                </button>
                {allSourceFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleAllSources}
                    className="text-[10.5px] font-medium text-accent hover:underline cursor-pointer"
                  >
                    {allSourcesChecked ? '全不选' : '全选'}
                  </button>
                )}
              </div>
              {zoneOpen.sources && (
                <div className="mt-0.5 space-y-0.5">
                  {tree && tree.zones.sources.length > 0 ? (
                    renderNodes(tree.zones.sources)
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleImportClick('sources')}
                      className="mx-1.5 mt-1 flex w-[calc(100%-12px)] flex-col items-center justify-center rounded-md border border-dashed border-border-strong px-3 py-4 text-center text-[11px] text-muted-foreground hover:border-accent hover:text-foreground transition-colors cursor-pointer"
                    >
                      <Upload className="mb-1 h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      点击或拖拽导入 PDF / DOCX / PPTX
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Zone 2: Notes */}
            <section>
              <div className="flex items-center justify-between px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setZoneOpen((z) => ({ ...z, notes: !z.notes }))}
                  className="flex items-center gap-1 text-[11px] font-semibold text-secondary-foreground hover:text-foreground cursor-pointer"
                >
                  {zoneOpen.notes ? (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>Notes 双链笔记</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPromptValue('');
                    setPromptModal({ kind: 'note', parentDir: 'notes' });
                  }}
                  className="text-[10.5px] font-medium text-accent hover:underline cursor-pointer"
                >
                  + 新建
                </button>
              </div>
              {zoneOpen.notes && (
                <div className="mt-0.5 space-y-0.5">
                  {tree && tree.zones.notes.length > 0 ? (
                    renderNodes(tree.zones.notes)
                  ) : (
                    <p className="px-4 py-2 text-[11px] text-muted-foreground">暂无 Markdown 笔记</p>
                  )}
                </div>
              )}
            </section>

            {/* Zone 3: Studio */}
            <section>
              <div className="flex items-center justify-between px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setZoneOpen((z) => ({ ...z, studio: !z.studio }))}
                  className="flex items-center gap-1 text-[11px] font-semibold text-secondary-foreground hover:text-foreground cursor-pointer"
                >
                  {zoneOpen.studio ? (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  )}
                  <Sparkles className="h-3 w-3 text-warning" aria-hidden="true" />
                  <span>Studio 产物</span>
                </button>
              </div>
              {zoneOpen.studio && (
                <div className="mt-0.5 space-y-0.5">
                  {tree && tree.zones.studio.length > 0 ? (
                    renderNodes(tree.zones.studio)
                  ) : (
                    <p className="px-4 py-2 text-[11px] text-muted-foreground">暂无 Studio 产物</p>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Bottom Drag Hint & Scope Summary Strip */}
      <div className="shrink-0 border-t border-border bg-elevated/60 px-3 py-2 text-[11px] text-secondary-foreground">
        <div className="flex items-center justify-between tabular-nums">
          <span>已勾选作用域：{selectedSourceIds.length} 份</span>
          <span className="font-mono text-muted-foreground">{formatTokenCount(totalTokens)} tok</span>
        </div>
        <button
          type="button"
          onClick={() => void handleImportClick('sources')}
          className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded border border-border bg-elevated py-1 text-[11px] font-medium text-foreground hover:bg-muted transition-colors cursor-pointer"
        >
          <Upload className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
          导入 / 拖拽文档到 Sources
        </button>
      </div>

      {/* Create Note / Folder / Rename Modal */}
      <Dialog open={Boolean(promptModal)} onOpenChange={(v) => !v && setPromptModal(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {promptModal?.kind === 'note'
                ? '新建 Markdown 笔记'
                : promptModal?.kind === 'folder'
                  ? '新建子文件夹'
                  : '重命名节点'}
            </DialogTitle>
            <DialogDescription>
              {promptModal?.kind === 'rename'
                ? `原路径：${promptModal.node.rel_path}`
                : `目标目录：${promptModal?.parentDir}/`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handlePromptSubmit(e)} className="space-y-3">
            <Input
              autoFocus
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder={
                promptModal?.kind === 'note'
                  ? '例如：架构对比记录.md'
                  : promptModal?.kind === 'folder'
                    ? '例如：papers'
                    : '输入新名称'
              }
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setPromptModal(null)}>
                取消
              </Button>
              <Button type="submit">确认</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Safe Delete Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>移入回收站</DialogTitle>
            <DialogDescription>
              确认将 <code>{deleteTarget?.rel_path}</code> 移入系统回收站？可在回收站中恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="destructive" onClick={() => void handleConfirmDelete()}>
              确认移入回收站
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
