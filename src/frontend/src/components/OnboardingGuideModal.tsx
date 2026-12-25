import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import { markOnboardingCompleted } from '@/lib/releaseNotes';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface OnboardingGuideModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface OnboardingSlide {
  id: string;
  tag: string;
  title: string;
  description: string;
  imageSrc: string;
  imageAlt: string;
  highlights: string[];
}

const ONBOARDING_SLIDES: OnboardingSlide[] = [
  {
    id: 'home',
    tag: '第一步 · 笔记本大厅',
    title: '按主题创建独立笔记本',
    description:
      '为每门课程、项目或阅读计划建立专属笔记本，挑选喜欢的淡雅风景或自定义封面，每本空间里的资料、笔记和对话彼此独立、互不打扰。',
    imageSrc: '/onboarding/guide-home.webp',
    imageAlt: '笔记本大厅与风景封皮预览',
    highlights: ['多本空间独立隔离', '内置风景与自定义封面', '支持标签筛选与置顶'],
  },
  {
    id: 'split-notes',
    tag: '第二步 · 资料与笔记',
    title: '拖入资料对照看，边读边记笔记',
    description:
      '直接把 PDF、Word、PPT 拖进左侧目录即可浏览；拖动上方标签页就能多窗口并排对照。右侧新建笔记所见即所得，粘贴截图直接显示纯图（双击图片可微调、点空白恢复预览），还能一键导出为 PDF。',
    imageSrc: '/onboarding/guide-split-notes.webp',
    imageAlt: '多窗口分屏对照与所见即所得笔记预览',
    highlights: ['拖动标签多窗口对照', '截图粘贴即看即改', '一键导出图文 PDF'],
  },
  {
    id: 'ai-config',
    tag: '第三步 · AI 大模型配置',
    title: '两步接入你常用的 AI 助手',
    description:
      '点击右上角「AI设置」，挑选 DeepSeek、通义千问、豆包、Kimi、ChatGPT、Gemini 等常用平台并填入密钥即可启用；密钥由系统安全保管，日常对话随时一键切换不同模型。',
    imageSrc: '/onboarding/guide-ai-config.webp',
    imageAlt: 'AI 大模型配置向导预览',
    highlights: ['内置 13 家主流平台', '系统级加密保管密钥', '对话时随时切换模型'],
  },
  {
    id: 'ask-citations',
    tag: '第四步 · 溯源问答',
    title: '勾选参考资料，回答句句有出处',
    description:
      '在左侧目录勾选本次需要参考的资料，再到右侧直接提问。AI 会围绕你选中的内容作答，并在关键结论旁标出页码角标，点一下就能直达原文核对。',
    imageSrc: '/onboarding/guide-ask-citations.webp',
    imageAlt: '勾选来源与带页码角标的 AI 问答预览',
    highlights: ['只围绕已勾选资料作答', '点击数字角标直达原页', '精彩回答一键存为笔记'],
  },
  {
    id: 'studio-cards',
    tag: '第五步 · Studio 知识卡与导图',
    title: '把厚重资料变成知识卡与思维导图',
    description:
      '切到右侧「Studio 产物」，挑选参考资料即可在后台一键生成可翻转记忆的「概念知识卡」或脉络清晰的「层级思维导图」，生成期间不打断你当前的阅读和写作。',
    imageSrc: '/onboarding/guide-studio-cards.webp',
    imageAlt: 'Studio 概念知识卡与思维导图预览',
    highlights: ['立体翻卡轻松背诵要点', '展开分支自动适配视野', '后台悄悄生成不打断阅读'],
  },
  {
    id: 'studio-quiz',
    tag: '第六步 · Studio 问答自测',
    title: 'AI 自动出题批改，逐题附带原文解析',
    description:
      '自由选择题量和题型（单选、多选或填空），逐题作答后提交即可即时判分；每道题下方都会给出清晰的解析与原文页码入口，考前复盘一目了然。',
    imageSrc: '/onboarding/guide-studio-quiz.webp',
    imageAlt: 'Studio 问答自测即时判分与解析预览',
    highlights: ['单选 / 多选 / 填空自由组合', '提交即刻批改判分', '附带解析与原文页码直达'],
  },
];

/**
 * Interactive visual card walkthrough shown on a new user's first launch
 * and replayable anytime from AppSettingsModal.
 */
export function OnboardingGuideModal({ open, onOpenChange }: OnboardingGuideModalProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');

  // Always start cleanly from slide 1 whenever opened
  useEffect(() => {
    if (open) {
      setStepIndex(0);
      setDirection('next');
    }
  }, [open]);

  const finishAndClose = useCallback(() => {
    markOnboardingCompleted();
    onOpenChange(false);
  }, [onOpenChange]);

  const goNext = useCallback(() => {
    if (stepIndex >= ONBOARDING_SLIDES.length - 1) {
      finishAndClose();
      return;
    }
    setDirection('next');
    setStepIndex((i) => Math.min(ONBOARDING_SLIDES.length - 1, i + 1));
  }, [stepIndex, finishAndClose]);

  const goPrev = useCallback(() => {
    if (stepIndex <= 0) return;
    setDirection('prev');
    setStepIndex((i) => Math.max(0, i - 1));
  }, [stepIndex]);

  const goToIndex = useCallback(
    (target: number) => {
      if (target === stepIndex) return;
      setDirection(target > stepIndex ? 'next' : 'prev');
      setStepIndex(target);
    },
    [stepIndex]
  );

  // Keyboard navigation while open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finishAndClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, goNext, goPrev, finishAndClose]);

  const slide = ONBOARDING_SLIDES[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === ONBOARDING_SLIDES.length - 1;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          finishAndClose();
        } else {
          onOpenChange(true);
        }
      }}
    >
      <DialogContent
        hideClose
        className="max-w-[760px] p-0 overflow-hidden bg-elevated"
        style={{ backgroundColor: 'hsl(var(--surface-elevated))' }}
        data-testid="onboarding-guide-modal"
      >
        {/* Top Bar with Brand Badge & Skip Button */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
          <DialogHeader className="mb-0">
            <DialogTitle className="flex items-center gap-2 text-[15.5px]">
              <Sparkles className="h-4 w-4 text-accent" strokeWidth={1.8} aria-hidden="true" />
              <span>新手引导</span>
              <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11.5px] font-medium text-muted-foreground tabular-nums">
                {stepIndex + 1} / {ONBOARDING_SLIDES.length}
              </span>
            </DialogTitle>
            <DialogDescription className="sr-only">
              通过应用内局部界面预览快速了解 Notebook Assistant 的主要功能
            </DialogDescription>
          </DialogHeader>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="onboarding-skip-btn"
            className="h-8 rounded-lg px-3 text-[0.84rem] text-muted-foreground hover:text-foreground"
            onClick={finishAndClose}
          >
            跳过
          </Button>
        </div>

        {/* Animated Card Stage */}
        <div className="overflow-hidden px-6 pt-5 pb-4">
          <div
            key={slide.id}
            data-testid={`onboarding-slide-${slide.id}`}
            className={cn(
              'space-y-4',
              direction === 'next' ? 'na-guide-slide-next' : 'na-guide-slide-prev'
            )}
          >
            {/* Visual Screenshot Frame */}
            <div className="relative overflow-hidden rounded-2xl border border-border bg-canvas shadow-subtle">
              <div className="flex h-[320px] sm:h-[360px] w-full items-center justify-center bg-canvas/80 p-2.5">
                <img
                  src={slide.imageSrc}
                  alt={slide.imageAlt}
                  className="max-h-full max-w-full rounded-xl border border-border/70 object-contain shadow-subtle"
                  draggable={false}
                />
              </div>
              <span className="absolute left-4 top-4 rounded-full border border-border/80 bg-elevated/95 px-3 py-1 text-[11.5px] font-semibold text-accent shadow-subtle backdrop-blur-sm">
                {slide.tag}
              </span>
            </div>

            {/* Plain-language Title, Description & Highlight Pills */}
            <div className="space-y-2.5 px-1">
              <h3 className="text-[1.12rem] font-bold tracking-tight text-foreground">
                {slide.title}
              </h3>
              <p className="text-[0.88rem] leading-relaxed text-secondary-foreground">
                {slide.description}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {slide.highlights.map((chip) => (
                  <span
                    key={chip}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-canvas/80 px-3 py-1 text-[0.78rem] font-medium text-foreground/90"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
                    {chip}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Navigation Bar */}
        <div className="flex items-center justify-between gap-3 border-t border-border bg-canvas/50 px-6 py-3.5">
          {/* Clickable Progress Dots */}
          <div className="flex items-center gap-1.5" role="tablist" aria-label="引导步骤">
            {ONBOARDING_SLIDES.map((item, idx) => {
              const active = idx === stepIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`第 ${idx + 1} 步：${item.title}`}
                  onClick={() => goToIndex(idx)}
                  className={cn(
                    'h-2 rounded-full transition-all duration-300 cursor-pointer',
                    active
                      ? 'w-6 bg-accent'
                      : 'w-2 bg-border-strong hover:bg-muted-foreground/60'
                  )}
                />
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="onboarding-prev-btn"
              disabled={isFirst}
              onClick={goPrev}
              className="gap-1"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              上一步
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="onboarding-next-btn"
              onClick={goNext}
              className="gap-1"
            >
              {isLast ? '开始使用' : '下一步'}
              {!isLast && <ChevronRight className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
