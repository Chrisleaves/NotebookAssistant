import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FolderOpen,
  Loader2,
  Monitor,
  Moon,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { fetchSettings, updateSettings } from '@/api/endpoints/settings';
import { isTauriRuntime, pickDirectory } from '@/api/tauriBridge';
import type { GroundingDefaults, ThemeMode } from '@/api/types';
import { useAppStore, type AppSettingsTabKey } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/controls';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

interface AppSettingsDraft {
  workspace_root: string;
  theme: ThemeMode;
  grounding_defaults: GroundingDefaults;
}

export function AppSettingsModal() {
  const queryClient = useQueryClient();
  const { appSettingsOpen, setAppSettingsOpen, appSettingsInitialTab, theme, setTheme } =
    useAppStore();
  const { setStrictVerify } = useChatStore();
  const [activeTab, setActiveTab] = useState<AppSettingsTabKey>(appSettingsInitialTab);
  const [draft, setDraft] = useState<AppSettingsDraft | null>(null);

  useEffect(() => {
    if (appSettingsOpen) {
      setActiveTab(appSettingsInitialTab);
    }
  }, [appSettingsOpen, appSettingsInitialTab]);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: fetchSettings,
    enabled: appSettingsOpen,
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setDraft({
        workspace_root: settingsQuery.data.workspace_root,
        theme,
        grounding_defaults: structuredClone(settingsQuery.data.grounding_defaults),
      });
    }
  }, [settingsQuery.data, appSettingsOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveMutation = useMutation({
    mutationFn: updateSettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(['settings'], updated);
      setStrictVerify(updated.grounding_defaults.strict_verify_default);
      setDraft({
        workspace_root: updated.workspace_root,
        theme: updated.theme,
        grounding_defaults: structuredClone(updated.grounding_defaults),
      });
      // Refresh project tree & notebook scope summary immediately when zero_loss_token_limit / workspace_root changes
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      void queryClient.invalidateQueries({ queryKey: ['notebook'] });
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      pushToast('应用设置已保存', 'success');
    },
    onError: (err: Error) => {
      pushToast('保存应用设置失败', 'error', err.message);
    },
  });

  const handleThemeChange = (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    setDraft((prev) => (prev ? { ...prev, theme: nextTheme } : prev));
  };

  const handlePickWorkspaceDir = async () => {
    if (!draft) return;
    const picked = await pickDirectory(draft.workspace_root);
    if (picked) {
      setDraft({ ...draft, workspace_root: picked });
    } else if (!isTauriRuntime()) {
      pushToast(
        '浏览器预览模式暂不支持系统目录选择框',
        'info',
        '请直接输入相对工作区路径，或使用 Tauri 桌面窗口选择'
      );
    }
  };

  const handleSave = () => {
    if (!draft) return;
    saveMutation.mutate({
      workspace_root: draft.workspace_root.trim() || './local_workspace',
      theme: draft.theme,
      grounding_defaults: draft.grounding_defaults,
    });
  };

  return (
    <Dialog open={appSettingsOpen} onOpenChange={setAppSettingsOpen}>
      <DialogContent
        className="max-w-2xl p-0 overflow-hidden"
        data-testid="app-settings-modal"
      >
        <div className="border-b border-border px-5 pt-4 pb-3">
          <DialogHeader className="mb-0">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Settings className="h-4 w-4 text-accent" strokeWidth={1.6} aria-hidden="true" />
              应用设置
            </DialogTitle>
            <DialogDescription>
              管理外观主题、本地工作区根目录以及默认低幻觉与扫描页视觉策略。
            </DialogDescription>
          </DialogHeader>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as AppSettingsTabKey)}
          className="flex flex-col"
        >
          <div className="border-b border-border bg-sidebar/60 px-5 py-2">
            <TabsList>
              <TabsTrigger value="general">
                <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                通用与外观
              </TabsTrigger>
              <TabsTrigger value="grounding">
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                研读与低幻觉
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="max-h-[60vh] overflow-y-auto px-5 py-4">
            {!draft ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                正在加载应用偏好...
              </div>
            ) : (
              <>
                <TabsContent value="general" className="space-y-4">
                  <div className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-2.5">
                    <div className="text-xs font-semibold text-foreground">界面主题</div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'light', label: '浅色纸张', icon: Sun },
                          { id: 'dark', label: '深色护眼', icon: Moon },
                          { id: 'system', label: '跟随系统', icon: Monitor },
                        ] as const
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = theme === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleThemeChange(opt.id)}
                            className={cn(
                              'flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-2">
                    <label
                      htmlFor="app-workspace-root-input"
                      className="block text-xs font-semibold text-foreground"
                    >
                      全局本地工作区目录（WorkspaceRoot）
                    </label>
                    <div className="flex gap-2">
                      <Input
                        id="app-workspace-root-input"
                        value={draft.workspace_root}
                        onChange={(e) => setDraft({ ...draft, workspace_root: e.target.value })}
                        className="font-mono text-xs"
                      />
                      <Button variant="outline" size="md" onClick={() => void handlePickWorkspaceDir()}>
                        <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        浏览目录
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      开发期默认使用相对路径 <code>./local_workspace</code>，所有原始文件、笔记与 SQLite 索引均本地透明可读。
                    </p>
                  </div>
                </TabsContent>

                <TabsContent value="grounding" className="space-y-3.5">
                  <div className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-foreground">
                          默认开启严苛核查模式（Critic Audit）
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          开启后每次回答自动追加断言蕴含校验，剔除无原文依据结论并展示核验得分
                        </div>
                      </div>
                      <Switch
                        aria-label="默认开启严苛核查模式"
                        checked={draft.grounding_defaults.strict_verify_default}
                        onCheckedChange={(checked) =>
                          setDraft({
                            ...draft,
                            grounding_defaults: {
                              ...draft.grounding_defaults,
                              strict_verify_default: checked,
                            },
                          })
                        }
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-2.5 border-t border-border">
                      <div>
                        <label
                          htmlFor="app-zero-loss-limit"
                          className="mb-1 block text-[11px] font-medium text-secondary-foreground"
                        >
                          全量直注 Token 上限
                        </label>
                        <Input
                          id="app-zero-loss-limit"
                          type="number"
                          min={4000}
                          max={200000}
                          step={2000}
                          className="font-mono tabular-nums"
                          value={draft.grounding_defaults.zero_loss_token_limit}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              grounding_defaults: {
                                ...draft.grounding_defaults,
                                zero_loss_token_limit: Number(e.target.value) || 48000,
                              },
                            })
                          }
                        />
                        <p className="mt-1 text-[10.5px] text-muted-foreground">
                          超出后自动切为目录树 + FTS5 检索
                        </p>
                      </div>
                      <div>
                        <label
                          htmlFor="app-vision-threshold"
                          className="mb-1 block text-[11px] font-medium text-secondary-foreground"
                        >
                          扫描页视觉确认阈值（页）
                        </label>
                        <Input
                          id="app-vision-threshold"
                          type="number"
                          min={1}
                          max={50}
                          className="font-mono tabular-nums"
                          value={draft.grounding_defaults.vision_confirm_page_threshold}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              grounding_defaults: {
                                ...draft.grounding_defaults,
                                vision_confirm_page_threshold: Number(e.target.value) || 5,
                              },
                            })
                          }
                        />
                        <p className="mt-1 text-[10.5px] text-muted-foreground">
                          超过该页数先弹窗确认视觉费用
                        </p>
                      </div>
                      <div>
                        <label
                          htmlFor="app-vision-dpi"
                          className="mb-1 block text-[11px] font-medium text-secondary-foreground"
                        >
                          视觉渲染 DPI
                        </label>
                        <Input
                          id="app-vision-dpi"
                          type="number"
                          min={72}
                          max={300}
                          step={10}
                          className="font-mono tabular-nums"
                          value={draft.grounding_defaults.vision_render_dpi}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              grounding_defaults: {
                                ...draft.grounding_defaults,
                                vision_render_dpi: Number(e.target.value) || 150,
                              },
                            })
                          }
                        />
                        <p className="mt-1 text-[10.5px] text-muted-foreground">
                          默认 150 DPI 兼顾清晰度与成本
                        </p>
                      </div>
                    </div>
                  </div>
                </TabsContent>
              </>
            )}
          </div>
        </Tabs>

        <div className="flex items-center justify-between border-t border-border bg-sidebar/40 px-5 py-3">
          <span className="text-[11px] text-muted-foreground">
            大模型 API Key 与槽位路由请在顶栏「大模型设置」中管理
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setAppSettingsOpen(false)}>
              关闭
            </Button>
            <Button disabled={!draft || saveMutation.isPending} onClick={handleSave}>
              {saveMutation.isPending && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              )}
              保存应用设置
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
