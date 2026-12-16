import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Database,
  Loader2,
  Send,
  Settings2,
  Square,
} from 'lucide-react';
import type { NotebookTreeResponse } from '@/api/types';
import type { ChatModelChoice } from '@/stores/useChatStore';
import { inferVendorKey } from '@/components/ModelSettingsModal/providerTemplates';
import { VendorBrandLogo } from '@/components/ModelSettingsModal/VendorBrandLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/controls';
import { cn, formatTokenCount } from '@/lib/utils';

export interface ChatSendOptions {
  onAccepted?: () => void;
}

export interface ChatModelOptionGroup {
  providerId: string;
  providerName: string;
  baseUrl: string;
  models: string[];
}

interface ChatComposerProps {
  selectedCount: number;
  totalTokens: number;
  recommendedMode: 'zero_loss' | 'tree_hybrid';
  embeddingStatus?: NotebookTreeResponse['embedding_status'];
  syncingEmbeddings: boolean;
  strictVerify: boolean;
  isStreaming: boolean;
  modelGroups?: ChatModelOptionGroup[];
  activeModel?: ChatModelChoice | null;
  onSelectModel?: (choice: ChatModelChoice) => void;
  onOpenModelSettings?: () => void;
  onStrictVerifyChange: (checked: boolean) => void;
  onSyncEmbeddings: () => void;
  onSend: (query: string, options?: ChatSendOptions) => Promise<boolean>;
  onAbort: () => void;
}

export const ChatComposer = React.memo(function ChatComposer({
  selectedCount,
  totalTokens,
  recommendedMode,
  embeddingStatus,
  syncingEmbeddings,
  strictVerify,
  isStreaming,
  modelGroups = [],
  activeModel = null,
  onSelectModel = () => {},
  onOpenModelSettings = () => {},
  onStrictVerifyChange,
  onSyncEmbeddings,
  onSend,
  onAbort,
}: ChatComposerProps) {
  const [draft, setDraft] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const isComposingRef = useRef(false);
  const submittingRef = useRef(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const activeGroup = activeModel
    ? modelGroups.find((g) => g.providerId === activeModel.provider_id) ?? null
    : null;
  const activeVendorKey = activeModel
    ? inferVendorKey({
        id: activeModel.provider_id,
        base_url: activeGroup?.baseUrl ?? '',
      })
    : null;

  const submitDraft = async () => {
    const trimmed = draft.trim();
    if (!trimmed || isStreaming || submittingRef.current) return;
    submittingRef.current = true;
    let cleared = false;
    const clearOnce = () => {
      if (!cleared) {
        cleared = true;
        setDraft('');
      }
    };
    try {
      const accepted = await onSend(trimmed, { onAccepted: clearOnce });
      if (accepted) {
        clearOnce();
      }
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div className="shrink-0 border-t border-border bg-elevated/95 p-3 space-y-2.5">
      {/* Transparent Grounding Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas/85 px-3 py-2 text-[0.8rem]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="whitespace-nowrap text-secondary-foreground tabular-nums">
            已勾选 <strong className="text-foreground">{selectedCount}</strong> 份来源 · 约{' '}
            <strong className="font-mono text-foreground">{formatTokenCount(totalTokens)}</strong> tokens
          </span>
          <Badge
            variant={recommendedMode === 'zero_loss' ? 'zeroloss' : 'hybrid'}
            className="whitespace-nowrap"
          >
            {recommendedMode === 'zero_loss'
              ? '全量原文直注'
              : embeddingStatus?.enabled
                ? '目录树 + 向量 RRF'
                : '目录树 + 全文检索'}
          </Badge>
          {embeddingStatus?.enabled && (
            <button
              type="button"
              data-testid="ask-embedding-sync-chip"
              disabled={syncingEmbeddings}
              onClick={onSyncEmbeddings}
              title={`已启用云端语义向量 (${embeddingStatus.model_id})：${embeddingStatus.embedded_units}/${embeddingStatus.total_units} 单元，点击补建当前本向量索引`}
              className="inline-flex items-center gap-1 rounded-md border border-grounding-zeroloss-border bg-grounding-zeroloss-bg px-2 py-0.5 text-[12px] font-medium text-grounding-zeroloss hover:opacity-85 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {syncingEmbeddings ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Database className="h-3 w-3" aria-hidden="true" />
              )}
              <span>混合语义 {Math.round(embeddingStatus.coverage * 100)}%</span>
            </button>
          )}
        </div>

        <label className="inline-flex items-center gap-2 whitespace-nowrap text-[12px] font-medium text-secondary-foreground cursor-pointer">
          <Switch
            checked={strictVerify}
            onCheckedChange={onStrictVerifyChange}
            aria-label="严苛核查模式"
          />
          严苛核查
        </label>
      </div>

      {/* Isolated Input Box (Zero Parent Re-renders while Typing) */}
      <div className="relative rounded-xl border border-border bg-canvas shadow-subtle transition-colors focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
        <textarea
          rows={3}
          aria-label="提问输入框"
          data-testid="ask-composer-textarea"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              // Guard Chinese / CJK IME candidate confirmation Enter
              if (
                isComposingRef.current ||
                e.nativeEvent.isComposing ||
                (e as unknown as { keyCode?: number }).keyCode === 229
              ) {
                return;
              }
              e.preventDefault();
              void submitDraft();
            }
          }}
          placeholder={
            selectedCount === 0
              ? '请先在左栏勾选至少一份来源文档...'
              : '基于已勾选来源提问... (Enter 发送 / Shift+Enter 换行)'
          }
          className="w-full resize-none bg-transparent px-3.5 py-2.5 text-[0.9rem] leading-relaxed text-foreground placeholder:text-muted-foreground outline-none"
        />

        <div className="flex items-center justify-between gap-2 border-t border-border/70 px-2.5 py-2">
          {/* Live Model Switcher */}
          <div ref={menuContainerRef} className="relative min-w-0 flex-1">
            <button
              type="button"
              data-testid="chat-model-switcher"
              disabled={isStreaming}
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
              title={
                activeModel
                  ? `当前对话模型：${activeGroup?.providerName || activeModel.provider_id} / ${activeModel.model}`
                  : '点击切换或配置对话模型'
              }
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-transparent px-2 py-1 text-[0.8rem] font-medium text-secondary-foreground hover:border-border hover:bg-muted/80 hover:text-foreground transition-colors cursor-pointer disabled:opacity-50"
            >
              {activeVendorKey ? (
                <VendorBrandLogo vendorKey={activeVendorKey} size="sm" className="h-5 w-5 rounded" />
              ) : (
                <Settings2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              <span className="truncate font-mono text-[0.78rem]">
                {activeModel?.model || '选择模型'}
              </span>
              <ChevronDown
                className={cn(
                  'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
                  menuOpen && 'rotate-180'
                )}
                aria-hidden="true"
              />
            </button>

            {menuOpen && (
              <div
                role="listbox"
                aria-label="切换对话模型"
                data-testid="chat-model-switcher-menu"
                className="absolute bottom-full left-0 z-40 mb-1.5 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-elevated shadow-floating"
              >
                <div className="max-h-64 overflow-y-auto p-1.5 space-y-2">
                  {modelGroups.length === 0 ? (
                    <div className="px-2.5 py-3 text-center text-[0.8rem] text-muted-foreground">
                      暂未配置可用云端模型
                    </div>
                  ) : (
                    modelGroups.map((group) => {
                      const vKey = inferVendorKey({
                        id: group.providerId,
                        base_url: group.baseUrl,
                      });
                      return (
                        <div key={group.providerId} className="space-y-0.5">
                          <div className="flex items-center gap-1.5 px-2 py-1 text-[11.5px] font-semibold text-muted-foreground">
                            <VendorBrandLogo vendorKey={vKey} size="sm" className="h-4.5 w-4.5 rounded" />
                            <span className="truncate">{group.providerName}</span>
                          </div>
                          {group.models.map((modelId) => {
                            const selected =
                              activeModel?.provider_id === group.providerId &&
                              activeModel?.model === modelId;
                            return (
                              <button
                                key={`${group.providerId}/${modelId}`}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                data-testid={`model-option-${group.providerId}-${modelId}`}
                                onClick={() => {
                                  onSelectModel({
                                    provider_id: group.providerId,
                                    model: modelId,
                                  });
                                  setMenuOpen(false);
                                }}
                                className={cn(
                                  'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[0.8rem] transition-colors cursor-pointer',
                                  selected
                                    ? 'bg-accent-soft text-accent font-medium'
                                    : 'text-foreground hover:bg-muted/80'
                                )}
                              >
                                <span className="truncate font-mono">{modelId}</span>
                                {selected && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="border-t border-border/80 bg-sidebar/60 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenModelSettings();
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[0.78rem] font-medium text-secondary-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                  >
                    <Settings2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    管理大模型设置...
                  </button>
                </div>
              </div>
            )}
          </div>

          {isStreaming ? (
            <Button size="sm" variant="destructive" onClick={onAbort}>
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              停止生成
            </Button>
          ) : (
            <Button
              size="sm"
              data-testid="ask-send-btn"
              disabled={!draft.trim()}
              onClick={() => void submitDraft()}
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              发送
            </Button>
          )}
        </div>
      </div>
    </div>
  );
});
