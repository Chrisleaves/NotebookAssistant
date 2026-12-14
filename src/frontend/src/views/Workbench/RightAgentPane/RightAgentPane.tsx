import { memo } from 'react';
import { MessageSquareText, Sparkles } from 'lucide-react';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AskTab } from '@/views/Workbench/RightAgentPane/AskTab';
import { StudioTab } from '@/views/Workbench/RightAgentPane/StudioTab';

interface RightAgentPaneProps {
  notebookId: string;
}

export const RightAgentPane = memo(function RightAgentPane({ notebookId }: RightAgentPaneProps) {
  const rightTab = useWorkbenchStore((s) => s.rightTab);
  const setRightTab = useWorkbenchStore.getState().setRightTab;

  return (
    <aside
      aria-label="低幻觉 Ask 研读与 Studio 产物面板"
      className="flex h-full flex-col bg-sidebar"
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
              Ask 溯源研读
            </TabsTrigger>
            <TabsTrigger value="studio" className="flex-1">
              <Sparkles className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
              Studio 产物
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
        <TabsContent value="studio" className="min-h-0 flex-1 overflow-hidden">
          <StudioTab notebookId={notebookId} />
        </TabsContent>
      </Tabs>
    </aside>
  );
});
