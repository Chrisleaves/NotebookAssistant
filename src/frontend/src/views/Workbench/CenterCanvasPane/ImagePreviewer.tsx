import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { fetchNoteAssetObjectUrl, resolveNodePath } from '@/api/endpoints/tree';
import { openInExplorer } from '@/api/tauriBridge';
import { Button } from '@/components/ui/button';
import { pushToast } from '@/components/ui/toast';

interface ImagePreviewerProps {
  notebookId: string;
  relPath: string;
  title: string;
}

export function ImagePreviewer({ notebookId, relPath, title }: ImagePreviewerProps) {
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [fitMode, setFitMode] = useState<boolean>(true);
  const [rotation, setRotation] = useState<number>(0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setImgUrl(null);
    setNaturalSize(null);
    setZoom(1);
    setFitMode(true);
    setRotation(0);
    setPan({ x: 0, y: 0 });

    void fetchNoteAssetObjectUrl(notebookId, relPath)
      .then((url) => {
        if (!active) return;
        if (!url) {
          setError('无法读取该图片文件');
        } else {
          setImgUrl(url);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError((err as Error).message || '加载图片失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [notebookId, relPath]);

  const handleZoomBy = (delta: number) => {
    setFitMode(false);
    setZoom((z) => Math.min(5, Math.max(0.15, Number((z + delta).toFixed(2)))));
  };

  const handleResetFit = () => {
    setFitMode(true);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleRevealInExplorer = async () => {
    try {
      const info = await resolveNodePath(notebookId, relPath);
      const opened = await openInExplorer(info.abs_path).catch(() => false);
      if (!opened) {
        pushToast('图片文件路径', 'info', info.abs_path);
      }
    } catch (err) {
      pushToast('打开所在文件夹失败', 'error', (err as Error).message);
    }
  };

  const displayName = title || relPath.split('/').pop() || '图片预览';

  return (
    <div
      data-testid="image-previewer"
      className="flex h-full min-w-0 flex-col bg-elevated select-none"
    >
      {/* Top Toolbar */}
      <div className="flex min-h-[40px] flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-elevated px-3.5 py-1">
        <div className="flex items-center gap-2 min-w-0">
          <ImageIcon className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.7} aria-hidden="true" />
          <span
            data-testid="image-previewer-title"
            className="truncate text-[0.9rem] font-semibold text-foreground"
          >
            {displayName}
          </span>
          {naturalSize && (
            <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">
              {naturalSize.w} × {naturalSize.h}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 shrink-0">
          <Button
            size="xs"
            variant={fitMode ? 'secondary' : 'ghost'}
            onClick={handleResetFit}
            title="适应窗口"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            自适应
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="缩小图片"
            title="缩小"
            onClick={() => handleZoomBy(-0.2)}
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <span className="min-w-[44px] text-center font-mono text-[12px] text-secondary-foreground tabular-nums">
            {fitMode ? '适应' : `${Math.round(zoom * 100)}%`}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="放大图片"
            title="放大"
            onClick={() => handleZoomBy(0.2)}
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="旋转 90 度"
            title="向右旋转 90°"
            onClick={() => setRotation((r) => (r + 90) % 360)}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="在文件夹中显示"
            title="在文件夹中显示"
            onClick={() => void handleRevealInExplorer()}
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Interactive Image Stage */}
      <div
        onWheel={(e) => {
          e.preventDefault();
          const step = e.deltaY < 0 ? 0.15 : -0.15;
          handleZoomBy(step);
        }}
        onPointerDown={(e) => {
          if (fitMode || e.button !== 0) return;
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: pan.x,
            origY: pan.y,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          setPan({
            x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
            y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
          });
        }}
        onPointerUp={(e) => {
          if (dragRef.current) {
            dragRef.current = null;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
          }
        }}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-sidebar/55 p-6"
      >
        {loading ? (
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            正在加载图片...
          </div>
        ) : error || !imgUrl ? (
          <div className="flex flex-col items-center gap-2.5 text-center">
            <AlertTriangle className="h-6 w-6 text-warning" aria-hidden="true" />
            <div className="text-[14px] font-medium text-foreground">图片预览失败</div>
            <p className="max-w-xs text-[12.5px] text-muted-foreground">{error || '文件不存在'}</p>
          </div>
        ) : (
          <img
            src={imgUrl}
            alt={displayName}
            draggable={false}
            data-testid="image-previewer-img"
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth > 0) {
                setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
              }
            }}
            onDoubleClick={() => {
              if (fitMode) {
                setFitMode(false);
                setZoom(1.5);
              } else {
                handleResetFit();
              }
            }}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${fitMode ? 1 : zoom}) rotate(${rotation}deg)`,
              transition: dragRef.current ? 'none' : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className={
              fitMode
                ? 'max-h-full max-w-full rounded-xl border border-border/80 bg-elevated object-contain shadow-card cursor-zoom-in'
                : 'max-h-none max-w-none rounded-xl border border-border/80 bg-elevated shadow-card cursor-grab active:cursor-grabbing'
            }
          />
        )}
      </div>
    </div>
  );
}
