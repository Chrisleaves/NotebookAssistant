import { memo } from 'react';
import { MessageSquareText, Sparkles } from 'lucide-react';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AskTab } from '@/views/Workbench/RightAgentPane/AskTab';
import { StudioTab } from '@/views/Workbench/RightAgentPane/StudioTab';
import { useI18n } from '@/i18n';

interface RightAgentPaneProps {
  notebookId: string;
}

export const RightAgentPane = memo(function RightAgentPane({ notebookId }: RightAgentPaneProps) {
  const { t } = useI18n();
  const rightTab = useWorkbenchStore((s) => s.rightTab);
  const setRightTab = useWorkbenchStore.getState().setRightTab;
  const hasUnseenStudio = useStudioStore((s) => s.unseenArtifactIds.length > 0);
  const isStudioRunning = useStudioStore((s) => Boolean(s.activeJob));

  return (
    <aside
      aria-label="低幻觉 Ask 研读与 Studio 产物面板"
      className="na-island flex h-full flex-col overflow-hidden"
    >
      <Tabs
        value={rightTab}
        onValueChange={(v) => setRightTab(v as 'ask' | 'studio')}
        className="flex h-full flex-col"
      >
        <div className="flex h-[var(--tabbar-height)] shrink-0 items-center justify-between border-b border-border px-2.5">
          <TabsList className="w-full">
            <TabsTrigger value="ask" className="flex-1">
              <MessageSquareText className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
              {t('pane.askTab')}
            </TabsTrigger>
            <TabsTrigger value="studio" className="relative flex-1">
              <Sparkles className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
              {t('pane.studioTab')}
              {hasUnseenStudio ? (
                <span
                  data-testid="studio-tab-unseen-dot"
                  title="有新生成的 Studio 产物"
                  className="relative ml-1 inline-flex h-2 w-2 shrink-0"
                >
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-accent shadow-[0_0_8px_hsl(var(--accent-primary))]" />
                </span>
              ) : isStudioRunning ? (
                <span
                  data-testid="studio-tab-running-dot"
                  title="Studio 正在后台生成中"
                  className="ml-1 inline-flex h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent/80"
                />
              ) : null}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent
          value="ask"
          forceMount
          className="min-h-0 flex-1 overflow-hidden data-[state=inactive]:hidden"
        >
          <AskTab notebookId={notebookId} />
        </TabsContent>
        <TabsContent
          value="studio"
          forceMount
          className="min-h-0 flex-1 overflow-hidden data-[state=inactive]:hidden"
        >
          <StudioTab notebookId={notebookId} />
        </TabsContent>
      </Tabs>
    </aside>
  );
});
