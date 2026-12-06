import { useEffect, useState } from 'react';
import { FolderOpen, Loader2 } from 'lucide-react';
import type { CreateNotebookRequest, NotebookSummary, UpdateNotebookRequest } from '@/api/types';
import { isTauriRuntime, pickDirectory } from '@/api/tauriBridge';
import { NOTEBOOK_ACCENTS, NOTEBOOK_ICONS } from '@/views/HomeHub/notebookIcons';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

interface CreateNotebookModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingNotebook?: NotebookSummary | null;
  submitting?: boolean;
  onCreate: (payload: CreateNotebookRequest) => void;
  onUpdate: (notebookId: string, payload: UpdateNotebookRequest) => void;
}

export function CreateNotebookModal({
  open,
  onOpenChange,
  editingNotebook,
  submitting = false,
  onCreate,
  onUpdate,
}: CreateNotebookModalProps) {
  const isEdit = Boolean(editingNotebook);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('book-open');
  const [accentColor, setAccentColor] = useState('#2563EB');
  const [tagsText, setTagsText] = useState('');
  const [storageMode, setStorageMode] = useState<'managed' | 'mounted'>('managed');
  const [mountPath, setMountPath] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editingNotebook) {
      setTitle(editingNotebook.title);
      setDescription(editingNotebook.description);
      setIcon(editingNotebook.icon);
      setAccentColor(editingNotebook.accent_color);
      setTagsText(editingNotebook.tags.join(', '));
      setStorageMode(editingNotebook.storage_mode);
      setMountPath(editingNotebook.storage_mode === 'mounted' ? editingNotebook.root_path : '');
    } else {
      setTitle('');
      setDescription('');
      setIcon('book-open');
      setAccentColor('#2563EB');
      setTagsText('');
      setStorageMode('managed');
      setMountPath('');
    }
  }, [open, editingNotebook]);

  const handlePickMountDir = async () => {
    const picked = await pickDirectory();
    if (picked) {
      setMountPath(picked);
    } else if (!isTauriRuntime()) {
      pushToast('纯浏览器模式下请手动输入挂载目录路径', 'info');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      pushToast('请输入笔记本标题', 'warning');
      return;
    }
    const tags = tagsText
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (isEdit && editingNotebook) {
      onUpdate(editingNotebook.id, {
        title: title.trim(),
        description: description.trim(),
        icon,
        accent_color: accentColor,
        tags,
      });
    } else {
      onCreate({
        title: title.trim(),
        description: description.trim(),
        icon,
        accent_color: accentColor,
        tags,
        mount_path: storageMode === 'mounted' ? mountPath.trim() || null : null,
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? '编辑 Notebook 信息' : '新建本地 Notebook'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? '修改标题不会破坏物理目录路径，所有文件保持原位。'
              : '每个 Notebook 拥有独立隔离的 sources / notes / studio 目录与 SQLite 索引库。'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-foreground">
              笔记本标题 <span className="text-destructive">*</span>
            </label>
            <Input
              autoFocus
              placeholder="例如：分布式存储架构调研"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-foreground">简介说明</label>
            <Textarea
              rows={2}
              placeholder="记录该笔记本的研究主题、核心资料范围或产出目标..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">图标</label>
              <div className="flex flex-wrap gap-1.5">
                {NOTEBOOK_ICONS.map((item) => {
                  const Icon = item.icon;
                  const active = icon === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setIcon(item.id)}
                      title={item.label}
                      aria-label={`选择图标 ${item.label}`}
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-md border transition-colors cursor-pointer',
                        active
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-border bg-canvas text-secondary-foreground hover:bg-muted'
                      )}
                    >
                      <Icon className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">封面色条</label>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {NOTEBOOK_ACCENTS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setAccentColor(c.hex)}
                    title={c.name}
                    aria-label={`选择主题色 ${c.name}`}
                    className={cn(
                      'h-6 w-6 rounded-full border-2 transition-transform cursor-pointer',
                      accentColor === c.hex
                        ? 'scale-110 border-foreground'
                        : 'border-transparent hover:scale-105'
                    )}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-foreground">
              分类标签（逗号或空格分隔）
            </label>
            <Input
              placeholder="架构, 论文, Q4"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
            />
          </div>

          {!isEdit && (
            <div className="rounded-md border border-border bg-canvas/60 p-3 space-y-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStorageMode('managed')}
                  className={cn(
                    'flex-1 rounded px-2.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer',
                    storageMode === 'managed'
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-border bg-elevated text-secondary-foreground'
                  )}
                >
                  新建托管目录（推荐）
                </button>
                <button
                  type="button"
                  onClick={() => setStorageMode('mounted')}
                  className={cn(
                    'flex-1 rounded px-2.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer',
                    storageMode === 'mounted'
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-border bg-elevated text-secondary-foreground'
                  )}
                >
                  挂载本地已有文件夹
                </button>
              </div>
              {storageMode === 'managed' ? (
                <p className="text-[11px] text-muted-foreground">
                  将在全局工作区 <code>notebooks/&lt;id&gt;/</code> 下自动初始化标准工程结构，兼容 Obsidian 直接打开。
                </p>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex gap-2">
                    <Input
                      placeholder="输入本地文件夹路径（或点击浏览）"
                      value={mountPath}
                      onChange={(e) => setMountPath(e.target.value)}
                      className="font-mono text-xs"
                    />
                    <Button type="button" variant="outline" onClick={handlePickMountDir}>
                      <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      选择
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    仅在所选目录创建 <code>.notebook/</code> 隐藏元数据区，不移动您原有的文件。
                  </p>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {isEdit ? '保存修改' : '创建并进入'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
