import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import {
  FolderOpen,
  Loader2,
  Monitor,
  Moon,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Type,
} from 'lucide-react';
import { fetchSettings, updateSettings } from '@/api/endpoints/settings';
import { isTauriRuntime, pickDirectory } from '@/api/tauriBridge';
import type { FontScaleMode, GroundingDefaults, ThemeMode } from '@/api/types';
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
import { AnimatedModalBody } from '@/components/ui/AnimatedModalBody';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/controls';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

interface AppSettingsDraft {
  workspace_root: string;
  theme: ThemeMode;
  font_scale: FontScaleMode;
  grounding_defaults: GroundingDefaults;
}

const FONT_SCALE_OPTIONS: Array<{
  id: FontScaleMode;
  label: string;
  desc: string;
  previewClass: string;
}> = [
  { id: 'standard', label: '标准', desc: '15px 紧凑', previewClass: 'text-[13px]' },
  { id: 'comfortable', label: '舒适大号', desc: '16.5px 推荐', previewClass: 'text-[15px]' },
  { id: 'large', label: '特大号', desc: '18px 护眼', previewClass: 'text-[17px]' },
];

export function AppSettingsModal() {
  const queryClient = useQueryClient();
  const { appSettingsOpen, appSettingsInitialTab, theme, fontScale } = useAppStore(
    useShallow((s) => ({
      appSettingsOpen: s.appSettingsOpen,
      appSettingsInitialTab: s.appSettingsInitialTab,
      theme: s.theme,
      fontScale: s.fontScale,
    }))
  );
  const { setAppSettingsOpen, setTheme, setFontScale } = useAppStore.getState();
  const setStrictVerify = useChatStore.getState().setStrictVerify;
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
        font_scale: fontScale,
        grounding_defaults: structuredClone(settingsQuery.data.grounding_defaults),
      });
    }
  }, [settingsQuery.data, appSettingsOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveMutation = useMutation({
    mutationFn: updateSettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(['settings'], updated);
      setStrictVerify(updated.grounding_defaults.strict_verify_default);
      if (updated.font_scale) {
        setFontScale(updated.font_scale);
      }
      setDraft({
        workspace_root: updated.workspace_root,
        theme: updated.theme,
        font_scale: updated.font_scale ?? fontScale,
        grounding_defaults: structuredClone(updated.grounding_defaults),
      });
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

  const handleFontScaleChange = (nextScale: FontScaleMode) => {
    setFontScale(nextScale);
    setDraft((prev) => (prev ? { ...prev, font_scale: nextScale } : prev));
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
      font_scale: draft.font_scale,
      grounding_defaults: draft.grounding_defaults,
    });
  };

  return (
    <Dialog open={appSettingsOpen} onOpenChange={setAppSettingsOpen}>
      <DialogContent
        className="max-w-2xl p-0 overflow-hidden"
        data-testid="app-settings-modal"
      >
        <div className="border-b border-border px-6 pt-5 pb-3.5">
          <DialogHeader className="mb-0">
            <DialogTitle className="flex items-center gap-2 text-[16px]">
              <Settings className="h-[18px] w-[18px] text-accent" strokeWidth={1.65} aria-hidden="true" />
              应用设置
            </DialogTitle>
            <DialogDescription>
              管理显示偏好、本地工作区根目录以及默认低幻觉研读策略。
            </DialogDescription>
          </DialogHeader>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as AppSettingsTabKey)}
          className="flex flex-col"
        >
          <div className="border-b border-border bg-sidebar/60 px-6 py-2.5">
            <TabsList>
              <TabsTrigger value="general">
                <SlidersHorizontal className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                通用与外观
              </TabsTrigger>
              <TabsTrigger value="grounding">
                <ShieldCheck className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                研读与低幻觉
              </TabsTrigger>
            </TabsList>
          </div>

          <AnimatedModalBody
            contentKey={`${activeTab}-${!draft ? 'loading' : 'ready'}`}
            maxHeightVh={0.62}
            innerClassName="px-6 py-5"
          >
            {!draft ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[13.5px] text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                正在加载应用偏好...
              </div>
            ) : (
              <>
                <TabsContent value="general" className="space-y-4">
                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-3">
                    <div className="text-[14px] font-semibold text-foreground">显示模式</div>
                    <div className="grid grid-cols-3 gap-2.5">
                      {(
                        [
                          { id: 'light', label: '浅色', icon: Sun },
                          { id: 'dark', label: '深色', icon: Moon },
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
                              'flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-[13.5px] font-medium transition-all cursor-pointer',
                              active
                                ? 'border-accent bg-accent-soft text-accent shadow-subtle'
                                : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                            )}
                          >
                            <Icon className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[0.92rem] font-semibold text-foreground">
                        <Type className="h-4 w-4 text-accent" strokeWidth={1.7} aria-hidden="true" />
                        字号与图标缩放
                      </div>
                      <span className="text-[0.78rem] text-muted-foreground">
                        同步缩放全局字体、目录树与工具栏图标
                      </span>
                    </div>
                    <div
                      className="grid grid-cols-3 gap-2.5"
                      role="radiogroup"
                      aria-label="字号与图标缩放档位"
                      data-testid="app-font-scale-group"
                    >
                      {FONT_SCALE_OPTIONS.map((opt) => {
                        const active = fontScale === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-testid={`font-scale-${opt.id}`}
                            onClick={() => handleFontScaleChange(opt.id)}
                            className={cn(
                              'flex flex-col items-center justify-center gap-1 rounded-lg border px-3 py-2.5 transition-all cursor-pointer',
                              active
                                ? 'border-accent bg-accent-soft text-accent shadow-subtle'
                                : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                            )}
                          >
                            <span className={cn('font-semibold leading-none', opt.previewClass)}>
                              Aa · {opt.label}
                            </span>
                            <span className="text-[0.76rem] opacity-80">{opt.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-2.5">
                    <label
                      htmlFor="app-workspace-root-input"
                      className="block text-[14px] font-semibold text-foreground"
                    >
                      全局本地工作区目录（WorkspaceRoot）
                    </label>
                    <div className="flex gap-2">
                      <Input
                        id="app-workspace-root-input"
                        value={draft.workspace_root}
                        onChange={(e) => setDraft({ ...draft, workspace_root: e.target.value })}
                        className="font-mono text-[13px]"
                      />
                      <Button variant="outline" size="md" onClick={() => void handlePickWorkspaceDir()}>
                        <FolderOpen className="h-4 w-4" aria-hidden="true" />
                        浏览目录
                      </Button>
                    </div>
                    <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                      开发期默认使用相对路径 <code>./local_workspace</code>，所有原始文件、笔记与 SQLite 索引均本地透明可读。
                    </p>
                  </div>
                </TabsContent>

                <TabsContent value="grounding" className="space-y-4">
                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-4">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[14px] font-semibold text-foreground">
                          默认开启严苛核查模式（Critic Audit）
                        </div>
                        <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">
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

                    <div className="pt-3.5 border-t border-border max-w-sm">
                      <label
                        htmlFor="app-zero-loss-limit"
                        className="mb-1.5 block text-[13.5px] font-medium text-foreground"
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
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
                        选中来源总 Token 不超过此上限时直接全量注入原文，超出后自动切换为目录树与 FTS5 混合检索。
                      </p>
                    </div>
                  </div>
                </TabsContent>
              </>
            )}
          </AnimatedModalBody>
        </Tabs>

        <div className="flex items-center justify-between border-t border-border bg-sidebar/50 px-6 py-3.5">
          <span className="text-[12.5px] text-muted-foreground">
            大模型 API Key 与槽位路由请在顶栏「大模型设置」中管理
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setAppSettingsOpen(false)}>
              关闭
            </Button>
            <Button disabled={!draft || saveMutation.isPending} onClick={handleSave}>
              {saveMutation.isPending && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              保存应用设置
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
