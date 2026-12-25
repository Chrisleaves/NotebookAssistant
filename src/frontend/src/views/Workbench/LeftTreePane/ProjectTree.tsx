import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import {
  BookCopy,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FolderPlus,
  Network,
  NotebookPen,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  createFolder,
  createNote,
  deleteTreeNode,
  exportNoteToPdf,
  importSourcesNative,
  reindexSource,
  renameTreeNode,
  resolveNodePath,
  updateSourceScope,
  uploadSourcesBrowser,
} from '@/api/endpoints/tree';
import {
  isTauriRuntime,
  openInExplorer,
  partitionSupportedSourcePaths,
  pickFiles,
} from '@/api/tauriBridge';
import type { NotebookTreeResponse, TreeFileNode, TreeNode } from '@/api/types';
import { useScopeStore } from '@/stores/useScopeStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { TreeNodeRow } from '@/views/Workbench/LeftTreePane/TreeNodeRow';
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
import { useI18n } from '@/i18n';

interface ProjectTreeProps {
  notebookId: string;
  tree: NotebookTreeResponse | undefined;
  isLoading: boolean;
  onRefresh: () => void;
  nativeDragOver?: boolean;
  nativeImporting?: boolean;
}

function collectSourceFiles(nodes: TreeNode[]): TreeFileNode[] {
  const out: TreeFileNode[] = [];
  for (const n of nodes) {
    if (n.node_type === 'file') out.push(n);
    else out.push(...collectSourceFiles(n.children));
  }
  return out;
}

function collectAllTreeNodes(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of nodes) {
    out.push(n);
    if (n.node_type === 'folder') {
      out.push(...collectAllTreeNodes(n.children));
    }
  }
  return out;
}

export const ProjectTree = memo(function ProjectTree({
  notebookId,
  tree,
  isLoading,
  onRefresh,
  nativeDragOver = false,
  nativeImporting = false,
}: ProjectTreeProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { selectedSourceIds, totalTokens } = useScopeStore(
    useShallow((s) => ({
      selectedSourceIds: s.selectedSourceIds,
      totalTokens: s.totalTokens,
    }))
  );
  const { syncFromTree, setScope } = useScopeStore.getState();
  const activeTabId = useWorkbenchStore((s) => s.activeTabId);
  const { openDocumentTab, openGraphTab, closeTab, renameTabsByPathPrefix } =
    useWorkbenchStore.getState();

  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({
    'sources/specs': true,
    'sources/papers': true,
  });
  const [zoneOpen, setZoneOpen] = useState({ sources: true, notes: true });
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
  const [batchDeleteMode, setBatchDeleteMode] = useState(false);
  const [batchSelectedPaths, setBatchSelectedPaths] = useState<Set<string>>(() => new Set());
  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false);
  const [dialogSubmitting, setDialogSubmitting] = useState(false);
  const scopeSeqRef = useRef(0);

  const allSourceFiles = useMemo(
    () => (tree ? collectSourceFiles(tree.zones.sources) : []),
    [tree]
  );

  const allTreeNodesMap = useMemo(() => {
    const map = new Map<string, TreeNode>();
    if (!tree) return map;
    for (const node of [
      ...collectAllTreeNodes(tree.zones.sources),
      ...collectAllTreeNodes(tree.zones.notes),
    ]) {
      map.set(node.rel_path, node);
    }
    return map;
  }, [tree]);

  // Reset batch delete state when switching notebooks
  useEffect(() => {
    setBatchDeleteMode(false);
    setBatchSelectedPaths(new Set());
    setBatchDeleteConfirmOpen(false);
  }, [notebookId]);

  const batchSelectedNodes = useMemo(() => {
    const out: TreeNode[] = [];
    for (const relPath of batchSelectedPaths) {
      const node = allTreeNodesMap.get(relPath);
      if (node) out.push(node);
    }
    return out;
  }, [batchSelectedPaths, allTreeNodesMap]);

  // Sync scope store whenever tree updates
  useEffect(() => {
    if (!tree) return;
    const selected = collectSourceFiles(tree.zones.sources)
      .filter((f) => f.selected_in_scope)
      .map((f) => f.id);
    syncFromTree(selected, tree.scope_summary);
  }, [tree, syncFromTree]);

  const invalidateTree = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
    void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
  }, [queryClient, notebookId]);

  const applySelectedIdsToTreeCache = useCallback(
    (selectedIds: string[], summaryPatch?: { total_tokens: number; recommended_mode: 'zero_loss' | 'tree_hybrid' }) => {
      const selectedSet = new Set(selectedIds);
      queryClient.setQueryData<NotebookTreeResponse>(['tree', notebookId], (prev) => {
        if (!prev) return prev;
        const mapNodes = (nodes: TreeNode[]): TreeNode[] =>
          nodes.map((node) =>
            node.node_type === 'file'
              ? { ...node, selected_in_scope: selectedSet.has(node.id) }
              : { ...node, children: mapNodes(node.children) }
          );
        return {
          ...prev,
          zones: {
            ...prev.zones,
            sources: mapNodes(prev.zones.sources),
          },
          scope_summary: {
            ...prev.scope_summary,
            selected_count: selectedIds.length,
            ...(summaryPatch ?? {}),
          },
        };
      });
    },
    [queryClient, notebookId]
  );

  const scopeMutation = useMutation({
    mutationFn: ({ ids }: { ids: string[]; seq: number }) => updateSourceScope(notebookId, ids),
    onMutate: ({ ids }) => {
      const prevSelected = useScopeStore.getState().selectedSourceIds;
      const prevTokens = useScopeStore.getState().totalTokens;
      const prevMode = useScopeStore.getState().recommendedMode;
      const estTokens = allSourceFiles
        .filter((f) => ids.includes(f.id))
        .reduce((acc, f) => acc + (f.token_count || 0), 0);
      setScope(ids, estTokens, prevMode);
      applySelectedIdsToTreeCache(ids);
      return { prevSelected, prevTokens, prevMode };
    },
    onSuccess: (res, vars) => {
      if (vars.seq !== scopeSeqRef.current) return;
      setScope(res.selected_source_ids, res.total_tokens, res.recommended_mode);
      applySelectedIdsToTreeCache(res.selected_source_ids, {
        total_tokens: res.total_tokens,
        recommended_mode: res.recommended_mode,
      });
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
    },
    onError: (err: Error, vars, ctx) => {
      if (vars.seq === scopeSeqRef.current && ctx) {
        setScope(ctx.prevSelected, ctx.prevTokens, ctx.prevMode);
        applySelectedIdsToTreeCache(ctx.prevSelected, {
          total_tokens: ctx.prevTokens,
          recommended_mode: ctx.prevMode,
        });
      }
      pushToast('更新来源作用域失败', 'error', err.message);
    },
  });

  const handleToggleScope = useCallback(
    (file: TreeFileNode, checked: boolean) => {
      const currentSelected = useScopeStore.getState().selectedSourceIds;
      const next = checked
        ? Array.from(new Set([...currentSelected, file.id]))
        : currentSelected.filter((id) => id !== file.id);
      const seq = ++scopeSeqRef.current;
      scopeMutation.mutate({ ids: next, seq });
    },
    [scopeMutation]
  );

  const handleToggleAllSources = () => {
    const allIds = allSourceFiles.map((f) => f.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => selectedSourceIds.includes(id));
    const seq = ++scopeSeqRef.current;
    scopeMutation.mutate({ ids: allSelected ? [] : allIds, seq });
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
          const rawLabel = s.filename || s.name || s.rel_path || s.file_path || s.path || '未知文件';
          const label = rawLabel.split(/[\\/]/).pop() || rawLabel;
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

  // Pure browser HTML5 drag-drop fallback (in Tauri runtime, Workbench handles OS native onDragDropEvent)
  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (isTauriRuntime()) {
      return;
    }
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;

    const { supported, unsupported } = partitionSupportedSourcePaths(files.map((f) => f.name));
    if (unsupported.length > 0) {
      pushToast(
        `已跳过 ${unsupported.length} 份不支持格式的文件`,
        'warning',
        `仅支持 .pdf / .docx / .pptx / .md：${unsupported.join('、')}`
      );
    }
    const supportedSet = new Set(supported);
    const validFiles = files.filter((f) => supportedSet.has(f.name.trim()));
    if (validFiles.length === 0) return;

    try {
      const res = await uploadSourcesBrowser(notebookId, validFiles, 'sources');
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
              const rawLabel = s.filename || s.name || s.rel_path || s.file_path || s.path || '文件';
              const label = rawLabel.split(/[\\/]/).pop() || rawLabel;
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
    mutationFn: ({ documentId }: { documentId: string }) =>
      reindexSource(notebookId, documentId, { enable_vision: false, skip_vision_confirm: true }),
    onSuccess: (_data, vars) => {
      invalidateTree();
      void queryClient.invalidateQueries({ queryKey: ['preview', notebookId, vars.documentId] });
      pushToast('文档已重新解析索引', 'success');
    },
    onError: (err: Error) => {
      pushToast('重新解析失败', 'error', err.message);
    },
  });

  const handleOpenFile = useCallback(
    (file: TreeFileNode) => {
      openDocumentTab({
        documentId: file.id,
        title: file.name,
        zone: file.zone,
        fileExt: file.file_ext,
        relPath: file.rel_path,
      });
    },
    [openDocumentTab]
  );

  const handlePromptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = promptValue.trim();
    if (!promptModal || !raw || dialogSubmitting) return;

    setDialogSubmitting(true);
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
        renameTabsByPathPrefix(promptModal.node.rel_path, newRelPath);
        invalidateTree();
        void queryClient.invalidateQueries({ queryKey: ['note', notebookId] });
        void queryClient.invalidateQueries({ queryKey: ['preview', notebookId] });
        void queryClient.invalidateQueries({ queryKey: ['graph', notebookId] });
        pushToast(`已重命名为 ${raw}`, 'success');
      }
      setPromptModal(null);
      setPromptValue('');
    } catch (err) {
      pushToast('操作失败', 'error', (err as Error).message);
    } finally {
      setDialogSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || dialogSubmitting) return;
    setDialogSubmitting(true);
    try {
      const res = await deleteTreeNode(notebookId, deleteTarget.rel_path, false);
      const removedIds = Array.isArray(res?.removed_document_ids)
        ? res.removed_document_ids
        : [];
      for (const removedId of removedIds) {
        closeTab(removedId);
      }
      if (deleteTarget.node_type === 'file') {
        closeTab(deleteTarget.id);
      }
      invalidateTree();
      void queryClient.invalidateQueries({ queryKey: ['graph', notebookId] });
      pushToast(`已将「${deleteTarget.name}」移入回收站`, 'info');
      setDeleteTarget(null);
    } catch (err) {
      pushToast('删除失败', 'error', (err as Error).message);
    } finally {
      setDialogSubmitting(false);
    }
  };

  const handleToggleExpand = useCallback((rel: string) => {
    setExpandedDirs((prev) => ({ ...prev, [rel]: !prev[rel] }));
  }, []);

  const handleReindexRow = useCallback(
    (file: TreeFileNode) => reindexMutation.mutate({ documentId: file.id }),
    [reindexMutation]
  );

  const handleCreateNoteInDir = useCallback((dir: string) => {
    setPromptValue('');
    setPromptModal({ kind: 'note', parentDir: dir });
  }, []);

  const handleCreateFolderInDir = useCallback((dir: string) => {
    setPromptValue('');
    setPromptModal({ kind: 'folder', parentDir: dir });
  }, []);

  const handleRenameRow = useCallback((n: TreeNode) => {
    setPromptValue(n.name);
    setPromptModal({ kind: 'rename', node: n });
  }, []);

  const handleExportNotePdfRow = useCallback(
    async (file: TreeFileNode) => {
      try {
        const res = await exportNoteToPdf(notebookId, file.id);
        invalidateTree();
        pushToast(`已导出 PDF：${res.name}`, 'success', '已保存至 Notes 双链笔记，点击即可预览');
      } catch (err) {
        pushToast('导出 PDF 失败', 'error', (err as Error).message);
      }
    },
    [notebookId, invalidateTree]
  );

  const handleRevealInExplorerRow = useCallback(
    async (node: TreeNode) => {
      try {
        const info = await resolveNodePath(notebookId, node.rel_path);
        const opened = await openInExplorer(info.abs_path).catch(() => false);
        if (!opened) {
          pushToast('请在桌面端打开所在文件夹', 'info');
        }
      } catch (err) {
        pushToast('打开所在文件夹失败', 'error', (err as Error).message);
      }
    },
    [notebookId]
  );

  const handleDeleteRow = useCallback((n: TreeNode) => {
    setDeleteTarget(n);
  }, []);

  const handleToggleBatchDeleteMode = useCallback(() => {
    if (batchDeleteMode) {
      if (batchSelectedNodes.length > 0) {
        setBatchDeleteConfirmOpen(true);
        return;
      }
      setBatchDeleteMode(false);
      setBatchSelectedPaths(new Set());
      return;
    }
    setBatchDeleteMode(true);
    setBatchSelectedPaths(new Set());
  }, [batchDeleteMode, batchSelectedNodes.length]);

  const handleExitBatchDeleteMode = useCallback(() => {
    setBatchDeleteMode(false);
    setBatchSelectedPaths(new Set());
    setBatchDeleteConfirmOpen(false);
  }, []);

  const handleToggleBatchSelect = useCallback((node: TreeNode, checked: boolean) => {
    setBatchSelectedPaths((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(node.rel_path);
      } else {
        next.delete(node.rel_path);
      }
      return next;
    });
  }, []);

  const handleConfirmBatchDelete = async () => {
    if (batchSelectedNodes.length === 0 || dialogSubmitting) return;
    setDialogSubmitting(true);
    try {
      // Exclude nodes whose ancestor folder is already selected to avoid duplicate delete calls
      const selectedFolderPrefixes = batchSelectedNodes
        .filter((n) => n.node_type === 'folder')
        .map((n) => `${n.rel_path.replace(/\/+$/, '')}/`);
      const targets = batchSelectedNodes.filter(
        (n) => !selectedFolderPrefixes.some((prefix) => n.rel_path.startsWith(prefix))
      );

      let deletedCount = 0;
      const failedNames: string[] = [];
      for (const target of targets) {
        try {
          const res = await deleteTreeNode(notebookId, target.rel_path, false);
          const removedIds = Array.isArray(res?.removed_document_ids)
            ? res.removed_document_ids
            : [];
          for (const removedId of removedIds) {
            closeTab(removedId);
          }
          if (target.node_type === 'file') {
            closeTab(target.id);
          }
          deletedCount += 1;
        } catch {
          failedNames.push(target.name);
        }
      }

      invalidateTree();
      void queryClient.invalidateQueries({ queryKey: ['graph', notebookId] });

      if (deletedCount > 0 && failedNames.length === 0) {
        pushToast(`已将 ${deletedCount} 个项目移入回收站`, 'info');
      } else if (deletedCount > 0 && failedNames.length > 0) {
        pushToast(
          `已移入回收站 ${deletedCount} 项，${failedNames.length} 项失败`,
          'warning',
          failedNames.join('、')
        );
      } else {
        pushToast('批量删除失败', 'error', failedNames.join('、'));
      }
      handleExitBatchDeleteMode();
    } finally {
      setDialogSubmitting(false);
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
            onToggleExpand={handleToggleExpand}
            onOpenFile={handleOpenFile}
            onToggleScope={handleToggleScope}
            onReindex={handleReindexRow}
            onCreateNoteInDir={handleCreateNoteInDir}
            onCreateFolderInDir={handleCreateFolderInDir}
            onExportNotePdf={(f) => void handleExportNotePdfRow(f)}
            onRevealInExplorer={(n) => void handleRevealInExplorerRow(n)}
            onRename={handleRenameRow}
            onDelete={handleDeleteRow}
            batchDeleteMode={batchDeleteMode}
            batchChecked={batchSelectedPaths.has(node.rel_path)}
            onToggleBatchSelect={handleToggleBatchSelect}
          />
          {node.node_type === 'folder' && isExpanded && node.children.length > 0 && (
            <div role="group">{renderNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });

  const allSourcesChecked =
    allSourceFiles.length > 0 && allSourceFiles.every((f) => selectedSourceIds.includes(f.id));
  const showDropOverlay = dragOver || nativeDragOver;

  return (
    <aside
      aria-label="笔记目录与来源作用域"
      onDragOver={(e) => {
        if (isTauriRuntime()) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (isTauriRuntime()) return;
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragOver(false);
      }}
      onDrop={(e) => void handleDropFiles(e)}
      className={cn(
        'na-island relative flex h-full flex-col overflow-hidden select-none transition-colors',
        showDropOverlay && 'bg-accent-soft/25'
      )}
    >
      {/* Top Action Bar */}
      <div className="flex h-[var(--tabbar-height)] shrink-0 items-center justify-between gap-1 border-b border-border px-2">
        <span className="shrink-0 whitespace-nowrap text-[0.82rem] font-semibold tracking-wide text-secondary-foreground">
          {t('tree.title')}
        </span>
        <div className="flex shrink-0 items-center gap-0">
          <Button
            variant="ghost"
            size="icon-sm"
            data-testid="tree-batch-delete-toggle"
            className={cn(
              'h-[22px] w-[22px]',
              batchDeleteMode &&
                'bg-destructive/15 text-destructive hover:bg-destructive/20 hover:text-destructive'
            )}
            onClick={handleToggleBatchDeleteMode}
            aria-label={batchDeleteMode ? '退出或确认批量删除' : '批量删除'}
            title={batchDeleteMode ? '批量删除模式（勾选后点击删除）' : '批量删除'}
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-[22px] w-[22px]"
            onClick={() => void handleImportClick('sources')}
            aria-label="导入原始来源文件"
            title="导入 PDF / Word / PPT / MD 来源"
          >
            <Upload className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-[22px] w-[22px]"
            onClick={() => {
              setPromptValue('');
              setPromptModal({ kind: 'note', parentDir: 'notes' });
            }}
            aria-label="新建 Markdown 笔记"
            title="新建 Markdown 笔记"
          >
            <FilePlus2 className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-[22px] w-[22px]"
            onClick={() => {
              setPromptValue('');
              setPromptModal({ kind: 'folder', parentDir: 'sources' });
            }}
            aria-label="新建目录"
            title="新建文件夹"
          >
            <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={openGraphTab}
            data-testid="tree-graph-btn"
            aria-label="打开关系图谱"
            title="打开双链关系图谱 (Graph View)"
            className={cn(
              'h-[22px] w-[22px]',
              activeTabId === '__graph__' && 'bg-accent-soft text-accent'
            )}
          >
            <Network className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-[22px] w-[22px]"
            onClick={onRefresh}
            aria-label="刷新目录树"
            title="刷新目录树"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Batch Delete Action Strip */}
      {batchDeleteMode && (
        <div
          data-testid="tree-batch-delete-bar"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-destructive/20 bg-destructive/8 px-2.5 py-1.5 text-[12px]"
        >
          <span className="truncate font-medium text-destructive tabular-nums">
            已选 {batchSelectedNodes.length} 项
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[12px]"
              onClick={handleExitBatchDeleteMode}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              data-testid="tree-batch-delete-submit"
              disabled={batchSelectedNodes.length === 0}
              className="h-6 px-2 text-[12px]"
              onClick={() => setBatchDeleteConfirmOpen(true)}
            >
              删除 ({batchSelectedNodes.length})
            </Button>
          </div>
        </div>
      )}

      {/* Tree Scroll Area */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-4" role="tree">
        {isLoading && !tree ? (
          <div className="space-y-2 px-2">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-7 animate-pulse rounded-lg bg-muted" />
            ))}
          </div>
        ) : (
          <>
            {/* Zone 1: Sources */}
            <section>
              <div className="flex items-center justify-between gap-1 px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setZoneOpen((z) => ({ ...z, sources: !z.sources }))}
                  className="flex min-w-0 items-center gap-1.5 text-[0.86rem] font-semibold text-secondary-foreground hover:text-foreground cursor-pointer"
                >
                  {zoneOpen.sources ? (
                    <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <BookCopy
                    className="h-4 w-4 shrink-0 text-accent"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="truncate whitespace-nowrap">{t('tree.sources')}</span>
                  <span className="shrink-0 font-mono text-[0.8rem] text-muted-foreground tabular-nums">
                    ({selectedSourceIds.length}/{allSourceFiles.length})
                  </span>
                </button>
                {allSourceFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleAllSources}
                    className="shrink-0 whitespace-nowrap text-[0.82rem] font-medium text-accent hover:underline cursor-pointer"
                  >
                    {allSourcesChecked ? t('tree.clearAll') : t('tree.selectAll')}
                  </button>
                )}
              </div>
              {zoneOpen.sources && (
                <div className="mt-1 space-y-0.5">
                  {tree && tree.zones.sources.length > 0 ? (
                    renderNodes(tree.zones.sources)
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleImportClick('sources')}
                      className="mx-1 mt-1 flex w-[calc(100%-8px)] flex-col items-center justify-center rounded-xl border border-dashed border-border-strong bg-elevated/50 px-3 py-5 text-center text-[13px] text-secondary-foreground hover:border-accent hover:text-foreground transition-colors cursor-pointer"
                    >
                      <Upload className="mb-1.5 h-4 w-4 text-accent" strokeWidth={1.6} aria-hidden="true" />
                      点击或拖入 PDF / DOCX / PPTX / MD
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Zone 2: Notes */}
            <section>
              <div className="flex items-center justify-between gap-1 px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setZoneOpen((z) => ({ ...z, notes: !z.notes }))}
                  className="flex min-w-0 items-center gap-1.5 text-[0.86rem] font-semibold text-secondary-foreground hover:text-foreground cursor-pointer"
                >
                  {zoneOpen.notes ? (
                    <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <NotebookPen
                    className="h-4 w-4 shrink-0 text-grounding-zeroloss"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="truncate whitespace-nowrap">{t('tree.notes')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPromptValue('');
                    setPromptModal({ kind: 'note', parentDir: 'notes' });
                  }}
                  className="shrink-0 whitespace-nowrap text-[0.82rem] font-medium text-accent hover:underline cursor-pointer"
                >
                  {t('tree.newNote')}
                </button>
              </div>
              {zoneOpen.notes && (
                <div className="mt-1 space-y-0.5">
                  {tree && tree.zones.notes.length > 0 ? (
                    renderNodes(tree.zones.notes)
                  ) : (
                    <p className="px-4 py-2 text-[12.5px] text-muted-foreground">{t('tree.noNotes')}</p>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Bottom Drag Hint & Scope Summary Strip */}
      <div className="shrink-0 border-t border-border bg-elevated/70 px-3 py-2.5 text-[0.84rem] text-secondary-foreground">
        <div className="flex items-center justify-between gap-2 whitespace-nowrap tabular-nums">
          <span className="truncate">
            {t('tree.scopePrefix')}：{selectedSourceIds.length} {t('tree.scopeUnit')}
          </span>
          <span className="shrink-0 font-mono text-[0.8rem] text-muted-foreground">
            {formatTokenCount(totalTokens)} tok
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleImportClick('sources')}
          disabled={nativeImporting}
          className="mt-2 flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-[0.84rem] font-medium text-foreground shadow-subtle hover:bg-muted transition-colors cursor-pointer disabled:opacity-60"
        >
          <Upload className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.7} aria-hidden="true" />
          <span className="truncate">
            {nativeImporting ? t('common.loading') : t('tree.importBtn')}
          </span>
        </button>
      </div>

      {/* Ink-Wash Drag & Drop Overlay */}
      {showDropOverlay && (
        <div
          data-testid="tree-drop-overlay"
          className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-accent bg-elevated/90 px-4 text-center shadow-popover backdrop-blur-md animate-in fade-in duration-150"
        >
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
            <Upload className="h-6 w-6" strokeWidth={1.7} aria-hidden="true" />
          </div>
          <div className="text-[15px] font-semibold text-foreground">松手即刻导入 Sources</div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-secondary-foreground">
            支持 .pdf · .docx · .pptx · .md 文档，自动归入目录树并纳入作用域
          </p>
        </div>
      )}

      {/* Create Note / Folder / Rename Modal */}
      <Dialog open={Boolean(promptModal)} onOpenChange={(v) => !v && setPromptModal(null)}>
        <DialogContent className="max-w-sm" data-testid="tree-prompt-modal">
          <DialogHeader>
            <DialogTitle>
              {promptModal?.kind === 'note'
                ? '新建 Markdown 笔记'
                : promptModal?.kind === 'folder'
                  ? '新建子文件夹'
                  : '重命名节点'}
            </DialogTitle>
            {promptModal?.kind === 'rename' && (
              <DialogDescription>原名称：{promptModal.node.name}</DialogDescription>
            )}
            {promptModal?.kind === 'folder' && (
              <DialogDescription className="sr-only">输入新文件夹名称</DialogDescription>
            )}
            {promptModal?.kind === 'note' && (
              <DialogDescription className="sr-only">输入新笔记名称</DialogDescription>
            )}
          </DialogHeader>
          <form onSubmit={(e) => void handlePromptSubmit(e)} className="space-y-3">
            <Input
              autoFocus
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder={
                promptModal?.kind === 'note'
                  ? '请输入笔记名称'
                  : promptModal?.kind === 'folder'
                    ? '请输入文件夹名称'
                    : '输入新名称'
              }
            />
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={dialogSubmitting} onClick={() => setPromptModal(null)}>
                取消
              </Button>
              <Button type="submit" disabled={dialogSubmitting || !promptValue.trim()}>
                确认
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Batch Delete Confirmation Dialog */}
      <Dialog
        open={batchDeleteConfirmOpen}
        onOpenChange={(v) => !v && setBatchDeleteConfirmOpen(false)}
      >
        <DialogContent className="max-w-sm" data-testid="tree-batch-delete-dialog">
          <DialogHeader>
            <DialogTitle>批量移入回收站</DialogTitle>
            <DialogDescription>
              确认将选中的 {batchSelectedNodes.length} 个项目移入系统回收站？可在回收站中恢复。
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-36 overflow-y-auto rounded-lg border border-border bg-muted/40 px-3 py-2 text-[12.5px] text-secondary-foreground space-y-1">
            {batchSelectedNodes.slice(0, 8).map((n) => (
              <div key={n.rel_path} className="truncate">
                · {n.name}
              </div>
            ))}
            {batchSelectedNodes.length > 8 && (
              <div className="text-muted-foreground">
                … 等共 {batchSelectedNodes.length} 项
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={dialogSubmitting}
              onClick={() => setBatchDeleteConfirmOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              data-testid="tree-batch-delete-confirm-btn"
              disabled={dialogSubmitting}
              onClick={() => void handleConfirmBatchDelete()}
            >
              确认移入回收站
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Safe Delete Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>移入回收站</DialogTitle>
            <DialogDescription>
              确认将「
              {deleteTarget?.node_type === 'file' &&
              deleteTarget.zone === 'notes' &&
              deleteTarget.file_ext.toLowerCase() === '.md'
                ? deleteTarget.name.replace(/\.md$/i, '')
                : deleteTarget?.name}
              」移入系统回收站？可在回收站中恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={dialogSubmitting} onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="destructive" disabled={dialogSubmitting} onClick={() => void handleConfirmDelete()}>
              确认移入回收站
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
});
