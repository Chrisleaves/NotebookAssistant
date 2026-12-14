import React, { useRef, useState } from 'react';
import { Database, Loader2, Send, Square } from 'lucide-react';
import type { NotebookTreeResponse } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/controls';
import { formatTokenCount } from '@/lib/utils';

export interface ChatSendOptions {
  onAccepted?: () => void;
}

interface ChatComposerProps {
  selectedCount: number;
  totalTokens: number;
  recommendedMode: 'zero_loss' | 'tree_hybrid';
  embeddingStatus?: NotebookTreeResponse['embedding_status'];
  syncingEmbeddings: boolean;
  strictVerify: boolean;
  isStreaming: boolean;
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
  onStrictVerifyChange,
  onSyncEmbeddings,
  onSend,
  onAbort,
}: ChatComposerProps) {
  const [draft, setDraft] = useState('');
  const isComposingRef = useRef(false);
  const submittingRef = useRef(false);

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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas/85 px-3 py-2 text-[0.82rem]">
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

        <label className="inline-flex items-center gap-2 whitespace-nowrap text-[12.5px] font-medium text-secondary-foreground cursor-pointer">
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
              ? '请先在左栏勾选至少一份来源文档（可直接提问测试严格拒答）...'
              : '基于已勾选来源提问... (Enter 发送 / Shift+Enter 换行)'
          }
          className="w-full resize-none bg-transparent px-3.5 py-2.5 text-[14.5px] leading-relaxed text-foreground placeholder:text-muted-foreground outline-none"
        />

        <div className="flex items-center justify-between border-t border-border/70 px-2.5 py-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => void onSend('明天北京的天气预报和股市收盘价是多少？')}
              className="rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer disabled:opacity-50"
              title="一键发送文档外问题验证严格防幻觉拒答"
            >
              测试拒答
            </button>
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
