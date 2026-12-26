import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  ChevronDown,
  Send,
  Settings2,
  Square,
} from 'lucide-react';
import type { NotebookTreeResponse } from '@/api/types';
import type { ChatModelChoice } from '@/stores/useChatStore';
import { inferVendorKey } from '@/components/ModelSettingsModal/providerTemplates';
import { VendorBrandLogo } from '@/components/ModelSettingsModal/VendorBrandLogo';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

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
  isStreaming: boolean;
  modelGroups?: ChatModelOptionGroup[];
  activeModel?: ChatModelChoice | null;
  onSelectModel?: (choice: ChatModelChoice) => void;
  onOpenModelSettings?: () => void;
  onOpenUsage?: () => void;
  onSyncEmbeddings: () => void;
  onSend: (query: string, options?: ChatSendOptions) => Promise<boolean>;
  onAbort: () => void;
}

export const ChatComposer = React.memo(function ChatComposer({
  isStreaming,
  modelGroups = [],
  activeModel = null,
  onSelectModel = () => {},
  onOpenModelSettings = () => {},
  onOpenUsage,
  onSend,
  onAbort,
}: ChatComposerProps) {
  const { t } = useI18n();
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
    <div className="shrink-0 border-t border-border bg-elevated/95 p-3">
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
          placeholder={t('ask.inputPlaceholder')}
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
                {activeModel?.model || t('ask.selectModel')}
              </span>
              <ChevronDown
                className={cn(
                  'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  menuOpen && 'rotate-180 text-foreground'
                )}
                aria-hidden="true"
              />
            </button>

            <div
              role="listbox"
              aria-label={t('ask.switchModel')}
              aria-hidden={!menuOpen}
              data-testid="chat-model-switcher-menu"
              data-state={menuOpen ? 'open' : 'closed'}
              className={cn(
                'absolute bottom-full left-0 z-40 mb-1.5 w-[min(16rem,calc(100vw-2rem))] max-w-full origin-bottom-left overflow-hidden rounded-xl border border-border bg-elevated/98 shadow-popover backdrop-blur-md transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                menuOpen
                  ? 'opacity-100 translate-y-0 scale-100 pointer-events-auto'
                  : 'opacity-0 translate-y-2 scale-[0.96] pointer-events-none'
              )}
            >
              <div className="max-h-64 overflow-y-auto p-1.5 space-y-2">
                {modelGroups.length === 0 ? (
                  <div className="px-2.5 py-3 text-center text-[0.8rem] text-muted-foreground">
                    {t('ask.noModels')}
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
                          <VendorBrandLogo vendorKey={vKey} size="sm" className="h-4 w-4 rounded" />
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
                              tabIndex={menuOpen ? 0 : -1}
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
                  tabIndex={menuOpen ? 0 : -1}
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenModelSettings();
                  }}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[0.78rem] font-medium text-secondary-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                >
                  <Settings2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  {t('ask.manageAiSettings')}
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenUsage && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="composer-usage-btn"
                onClick={onOpenUsage}
                aria-label={t('nav.usage')}
                title={t('nav.usage')}
                className="h-8 gap-1 px-2 text-[0.8rem] font-medium text-secondary-foreground hover:bg-muted/80 hover:text-foreground"
              >
                <BarChart3 className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                <span>{t('nav.usage')}</span>
              </Button>
            )}

            {isStreaming ? (
              <Button size="sm" variant="destructive" onClick={onAbort}>
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                {t('ask.stop')}
              </Button>
            ) : (
              <Button
                size="sm"
                data-testid="ask-send-btn"
                disabled={!draft.trim()}
                onClick={() => void submitDraft()}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {t('ask.send')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
