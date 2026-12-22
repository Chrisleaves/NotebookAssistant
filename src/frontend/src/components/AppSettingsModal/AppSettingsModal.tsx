import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import {
  Check,
  Globe,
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
import type {
  FontFamilyId,
  FontScaleMode,
  GroundingDefaults,
  LanguageCode,
  ThemeMode,
} from '@/api/types';
import { useAppStore, type AppSettingsTabKey } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { FONT_FAMILY_OPTIONS, preloadGoogleFontPreviews } from '@/lib/fonts';
import { LANGUAGE_OPTIONS, useI18n } from '@/i18n';
import {
  Dialog,
  DialogContent,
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
  font_family: FontFamilyId;
  language: LanguageCode;
  grounding_defaults: GroundingDefaults;
}

export function AppSettingsModal() {
  const queryClient = useQueryClient();
  const { t, language: activeLanguage } = useI18n();
  const { appSettingsOpen, appSettingsInitialTab, theme, fontScale, fontFamily, language } =
    useAppStore(
      useShallow((s) => ({
        appSettingsOpen: s.appSettingsOpen,
        appSettingsInitialTab: s.appSettingsInitialTab,
        theme: s.theme,
        fontScale: s.fontScale,
        fontFamily: s.fontFamily,
        language: s.language,
      }))
    );
  const { setAppSettingsOpen, setTheme, setFontScale, setFontFamily, setLanguage } =
    useAppStore.getState();
  const setStrictVerify = useChatStore.getState().setStrictVerify;
  const [activeTab, setActiveTab] = useState<AppSettingsTabKey>(appSettingsInitialTab);
  const [draft, setDraft] = useState<AppSettingsDraft | null>(null);

  useEffect(() => {
    if (appSettingsOpen) {
      setActiveTab(appSettingsInitialTab);
      preloadGoogleFontPreviews(language);
    }
  }, [appSettingsOpen, appSettingsInitialTab, language]);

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
        font_family: fontFamily,
        language,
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
      if (updated.font_family) {
        setFontFamily(updated.font_family);
      }
      if (updated.language) {
        setLanguage(updated.language);
      }
      setDraft({
        workspace_root: updated.workspace_root,
        theme: updated.theme,
        font_scale: updated.font_scale ?? fontScale,
        font_family: updated.font_family ?? fontFamily,
        language: updated.language ?? language,
        grounding_defaults: structuredClone(updated.grounding_defaults),
      });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      void queryClient.invalidateQueries({ queryKey: ['notebook'] });
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      pushToast(t('settings.savedToast'), 'success');
    },
    onError: (err: Error) => {
      pushToast(t('settings.saveFailedToast'), 'error', err.message);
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

  const handleFontFamilyChange = (nextFont: FontFamilyId) => {
    setFontFamily(nextFont);
    setDraft((prev) => (prev ? { ...prev, font_family: nextFont } : prev));
  };

  const handleLanguageChange = (nextLang: LanguageCode) => {
    setLanguage(nextLang);
    setDraft((prev) => (prev ? { ...prev, language: nextLang } : prev));
  };

  const handleSave = () => {
    if (!draft) return;
    saveMutation.mutate({
      workspace_root: draft.workspace_root.trim() || './local_workspace',
      theme: draft.theme,
      font_scale: draft.font_scale,
      font_family: draft.font_family,
      language: draft.language,
      grounding_defaults: draft.grounding_defaults,
    });
  };

  const fontScaleOptions: Array<{
    id: FontScaleMode;
    label: string;
    desc: string;
    previewClass: string;
  }> = [
    {
      id: 'standard',
      label: t('settings.scaleStandard'),
      desc: t('settings.scaleStandardDesc'),
      previewClass: 'text-[13px]',
    },
    {
      id: 'comfortable',
      label: t('settings.scaleComfortable'),
      desc: t('settings.scaleComfortableDesc'),
      previewClass: 'text-[15px]',
    },
    {
      id: 'large',
      label: t('settings.scaleLarge'),
      desc: t('settings.scaleLargeDesc'),
      previewClass: 'text-[17px]',
    },
  ];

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
              {t('settings.title')}
            </DialogTitle>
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
                {t('settings.tabGeneral')}
              </TabsTrigger>
              <TabsTrigger value="grounding">
                <ShieldCheck className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                {t('settings.tabGrounding')}
              </TabsTrigger>
            </TabsList>
          </div>

          <AnimatedModalBody
            contentKey={`${activeTab}-${!draft ? 'loading' : 'ready'}`}
            maxHeightVh={0.68}
            innerClassName="px-6 py-5"
          >
            {!draft ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[13.5px] text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t('settings.loading')}
              </div>
            ) : (
              <>
                <TabsContent value="general" className="space-y-4">
                  {/* Display Language (4 Languages) */}
                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-3">
                    <div className="flex items-center gap-1.5 text-[0.92rem] font-semibold text-foreground">
                      <Globe className="h-4 w-4 text-accent" strokeWidth={1.7} aria-hidden="true" />
                      {t('settings.languageLabel')}
                    </div>
                    <div
                      className="grid grid-cols-2 sm:grid-cols-4 gap-2"
                      role="radiogroup"
                      aria-label={t('settings.languageLabel')}
                      data-testid="app-language-group"
                    >
                      {LANGUAGE_OPTIONS.map((opt) => {
                        const active = language === opt.code;
                        return (
                          <button
                            key={opt.code}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-testid={`lang-option-${opt.code}`}
                            onClick={() => handleLanguageChange(opt.code)}
                            className={cn(
                              'flex flex-col items-center justify-center gap-0.5 rounded-lg border px-3 py-2.5 transition-all cursor-pointer',
                              active
                                ? 'border-accent bg-accent-soft text-accent shadow-subtle'
                                : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                            )}
                          >
                            <span className="text-[0.88rem] font-semibold leading-snug">
                              {opt.nativeLabel}
                            </span>
                            <span className="text-[0.72rem] opacity-75">{opt.subLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Theme Mode */}
                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-3">
                    <div className="text-[0.92rem] font-semibold text-foreground">
                      {t('settings.themeLabel')}
                    </div>
                    <div className="grid grid-cols-3 gap-2.5">
                      {(
                        [
                          { id: 'light', label: t('settings.themeLight'), icon: Sun },
                          { id: 'dark', label: t('settings.themeDark'), icon: Moon },
                          { id: 'system', label: t('settings.themeSystem'), icon: Monitor },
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

                  {/* User Font Family Picker (10 Mainstream Fonts with Live Preview) */}
                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-3">
                    <div className="flex items-center gap-1.5 text-[0.92rem] font-semibold text-foreground">
                      <Type className="h-4 w-4 text-accent" strokeWidth={1.7} aria-hidden="true" />
                      {t('settings.fontFamilyLabel')}
                    </div>
                    <div
                      className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                      role="radiogroup"
                      aria-label={t('settings.fontFamilyLabel')}
                      data-testid="app-font-family-group"
                    >
                      {FONT_FAMILY_OPTIONS.map((opt) => {
                        const active = fontFamily === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-testid={`font-family-${opt.id}`}
                            onClick={() => handleFontFamilyChange(opt.id)}
                            className={cn(
                              'flex items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-all cursor-pointer',
                              active
                                ? 'border-accent bg-accent-soft/85 text-accent shadow-subtle'
                                : 'border-border bg-elevated text-foreground hover:bg-muted/80'
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="truncate text-[0.88rem] font-semibold leading-snug"
                                  style={{ fontFamily: opt.cssStack }}
                                >
                                  {opt.labels[activeLanguage]}
                                </span>
                                {active && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2.2} aria-hidden="true" />
                                )}
                              </div>
                              <div className="mt-0.5 truncate text-[0.72rem] text-muted-foreground">
                                {opt.tags[activeLanguage]}
                              </div>
                            </div>
                            <span
                              className="shrink-0 rounded-md border border-border/70 bg-canvas/85 px-2 py-1 text-[0.82rem] text-foreground/90"
                              style={{ fontFamily: opt.cssStack }}
                            >
                              {opt.samples[activeLanguage]}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Font & Icon Scale */}
                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-3">
                    <div className="flex items-center gap-1.5 text-[0.92rem] font-semibold text-foreground">
                      <Type className="h-4 w-4 text-accent" strokeWidth={1.7} aria-hidden="true" />
                      {t('settings.fontScaleLabel')}
                    </div>
                    <div
                      className="grid grid-cols-3 gap-2.5"
                      role="radiogroup"
                      aria-label={t('settings.fontScaleLabel')}
                      data-testid="app-font-scale-group"
                    >
                      {fontScaleOptions.map((opt) => {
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
                </TabsContent>

                <TabsContent value="grounding" className="space-y-4">
                  <div className="rounded-xl border border-border bg-canvas/60 p-4 space-y-4">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[14px] font-semibold text-foreground">
                          {t('settings.strictVerifyTitle')}
                        </div>
                        <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">
                          {t('settings.strictVerifyDesc')}
                        </div>
                      </div>
                      <Switch
                        aria-label={t('settings.strictVerifyTitle')}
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
                        {t('settings.groundingLimitTitle')}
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
                        {t('settings.groundingLimitDesc')}
                      </p>
                    </div>
                  </div>
                </TabsContent>
              </>
            )}
          </AnimatedModalBody>
        </Tabs>

        <div className="flex items-center justify-end border-t border-border bg-sidebar/50 px-6 py-3.5">
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setAppSettingsOpen(false)}>
              {t('common.close')}
            </Button>
            <Button disabled={!draft || saveMutation.isPending} onClick={handleSave}>
              {saveMutation.isPending && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              {t('settings.saveBtn')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
