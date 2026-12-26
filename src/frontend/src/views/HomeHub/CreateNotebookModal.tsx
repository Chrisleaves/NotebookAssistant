import { useEffect, useRef, useState } from 'react';
import { Check, ImagePlus, Loader2 } from 'lucide-react';
import type { CreateNotebookRequest, NotebookSummary, UpdateNotebookRequest } from '@/api/types';
import {
  compressCoverImageFile,
  DEFAULT_NOTEBOOK_ACCENT,
  DEFAULT_NOTEBOOK_COVER,
  getNotebookIcon,
  isPresetNotebookCover,
  NOTEBOOK_COVERS,
  NOTEBOOK_ICONS,
  resolveNotebookCover,
} from '@/views/HomeHub/notebookIcons';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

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
  const { t } = useI18n();
  const isEdit = Boolean(editingNotebook);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('book-open');
  const [coverImage, setCoverImage] = useState<string>(DEFAULT_NOTEBOOK_COVER);
  const [tagsText, setTagsText] = useState('');
  const [processingCover, setProcessingCover] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingNotebook) {
      setTitle(editingNotebook.title);
      setDescription(editingNotebook.description);
      setIcon(editingNotebook.icon);
      setCoverImage(resolveNotebookCover(editingNotebook.cover_image, editingNotebook.id));
      setTagsText(editingNotebook.tags.join(', '));
    } else {
      setTitle('');
      setDescription('');
      setIcon('book-open');
      setCoverImage(DEFAULT_NOTEBOOK_COVER);
      setTagsText('');
    }
  }, [open, editingNotebook]);

  const isCustomCover = Boolean(coverImage) && !isPresetNotebookCover(coverImage);
  const SelectedIcon = getNotebookIcon(icon);

  const handleCustomCoverChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessingCover(true);
    try {
      const dataUrl = await compressCoverImageFile(file);
      setCoverImage(dataUrl);
      pushToast('已应用自定义封皮图片', 'success');
    } catch (err) {
      pushToast('加载封皮图片失败', 'error', (err as Error).message);
    } finally {
      setProcessingCover(false);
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
        accent_color: editingNotebook.accent_color || DEFAULT_NOTEBOOK_ACCENT,
        cover_image: coverImage,
        tags,
      });
    } else {
      onCreate({
        title: title.trim(),
        description: description.trim(),
        icon,
        accent_color: DEFAULT_NOTEBOOK_ACCENT,
        cover_image: coverImage,
        tags,
        mount_path: null,
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="create-notebook-modal">
        <DialogHeader>
          <DialogTitle>{isEdit ? t('nbModal.editTitle') : t('nbModal.createTitle')}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Live Soft-Veil Cover Preview Strip */}
          <div
            data-testid="cover-live-preview"
            className="relative overflow-hidden rounded-xl border border-border bg-elevated px-4 py-3.5 shadow-subtle"
          >
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-0 bg-cover bg-center transition-all duration-300',
                isCustomCover ? 'opacity-65 dark:opacity-38' : 'opacity-85 dark:opacity-45'
              )}
              style={{ backgroundImage: `url("${coverImage}")` }}
            />
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-0 bg-gradient-to-b',
                isCustomCover
                  ? 'from-white/52 via-white/64 to-white/88 dark:from-[#161a1f]/58 dark:via-[#161a1f]/74 dark:to-[#161a1f]/92'
                  : 'from-white/40 via-white/56 to-white/86 dark:from-[#161a1f]/52 dark:via-[#161a1f]/68 dark:to-[#161a1f]/90'
              )}
            />
            <div className="relative z-10 flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-white/85 text-accent shadow-subtle backdrop-blur-sm dark:bg-elevated/85">
                <SelectedIcon className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[1.02rem] font-bold text-foreground drop-shadow-[0_1px_3px_rgba(255,255,255,0.85)] dark:drop-shadow-[0_1px_3px_rgba(0,0,0,0.45)]">
                  {title.trim() || t('nbModal.untitled')}
                </div>
                <div className="mt-0.5 text-[11.5px] font-medium text-foreground/75 drop-shadow-[0_1px_2px_rgba(255,255,255,0.85)] dark:text-secondary-foreground dark:drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]">
                  {t('nbModal.coverPreviewSub')}
                </div>
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="create-notebook-title"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t('nbModal.nameLabel')} <span className="text-destructive">*</span>
            </label>
            <Input
              id="create-notebook-title"
              autoFocus
              placeholder={t('nbModal.namePlaceholder')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <label
              htmlFor="create-notebook-desc"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t('nbModal.descLabel')}
            </label>
            <Textarea
              id="create-notebook-desc"
              rows={2}
              placeholder={t('nbModal.descPlaceholder')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">
              {t('nbModal.iconLabel')}
            </label>
            <div className="flex flex-wrap gap-2">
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
                      'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer',
                      active
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-canvas text-secondary-foreground hover:bg-muted'
                    )}
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scenic Cover Selector (5 Default Landscapes + Custom Upload) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-foreground">{t('nbModal.coverLabel')}</label>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              data-testid="cover-custom-file-input"
              onChange={(e) => void handleCustomCoverChange(e)}
              className="hidden"
            />
            <div className="grid grid-cols-3 gap-2" data-testid="notebook-cover-picker">
              {NOTEBOOK_COVERS.map((preset) => {
                const active = coverImage === preset.url;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`cover-preset-${preset.id}`}
                    aria-pressed={active}
                    aria-label={`选择封皮 ${preset.name}`}
                    onClick={() => setCoverImage(preset.url)}
                    className={cn(
                      'group relative h-14 overflow-hidden rounded-xl border text-left transition-all cursor-pointer',
                      active
                        ? 'border-accent ring-2 ring-accent/25 shadow-subtle'
                        : 'border-border hover:border-border-strong'
                    )}
                  >
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-cover bg-center transition-transform duration-300 group-hover:scale-105"
                      style={{ backgroundImage: `url("${preset.url}")` }}
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-white/88 via-white/32 to-transparent dark:from-[#161a1f]/88 dark:via-[#161a1f]/32"
                    />
                    <span className="absolute bottom-1 left-2 text-[11px] font-semibold text-foreground drop-shadow-[0_1px_2px_rgba(255,255,255,0.8)] dark:drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]">
                      {preset.id === 'china-guilin'
                        ? t('nbModal.coverMistySea')
                        : preset.id === 'usa-yosemite'
                          ? t('nbModal.coverSnowyPines')
                          : preset.id === 'japan-fuji'
                            ? t('nbModal.coverBambooStream')
                            : preset.id === 'switzerland-alps'
                              ? t('nbModal.coverCloudLake')
                              : t('nbModal.coverDawnMeadow')}
                    </span>
                    {active && (
                      <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-subtle">
                        <Check className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden="true" />
                      </span>
                    )}
                  </button>
                );
              })}

              {/* 6th Slot: Custom Cover Upload */}
              <button
                type="button"
                data-testid="cover-custom-upload-btn"
                aria-pressed={isCustomCover}
                disabled={processingCover}
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  'group relative flex h-14 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-xl border border-dashed text-center transition-all cursor-pointer',
                  isCustomCover
                    ? 'border-solid border-accent ring-2 ring-accent/25 shadow-subtle'
                    : 'border-border-strong bg-canvas/70 text-secondary-foreground hover:border-accent/60 hover:bg-accent-soft/35 hover:text-accent'
                )}
              >
                {isCustomCover ? (
                  <>
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-cover bg-center opacity-70"
                      style={{ backgroundImage: `url("${coverImage}")` }}
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-white/55 dark:bg-[#162027]/60"
                    />
                    <span className="relative z-10 inline-flex items-center gap-1 rounded-full bg-elevated/90 px-2 py-0.5 text-[11px] font-medium text-foreground shadow-subtle">
                      <ImagePlus className="h-3 w-3 text-accent" aria-hidden="true" />
                      {t('nbModal.changeCover')}
                    </span>
                    <span className="absolute right-1.5 top-1.5 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-subtle">
                      <Check className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden="true" />
                    </span>
                  </>
                ) : processingCover ? (
                  <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                ) : (
                  <>
                    <ImagePlus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                    <span className="text-[11px] font-medium">{t('nbModal.uploadCover')}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="create-notebook-tags"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t('nbModal.tagsLabel')}
            </label>
            <Input
              id="create-notebook-tags"
              placeholder={t('nbModal.tagsPlaceholder')}
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={submitting || processingCover}>
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {isEdit ? t('nbModal.saveSubmit') : t('nbModal.createSubmit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
