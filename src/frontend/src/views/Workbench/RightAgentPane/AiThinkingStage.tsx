import React, { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { BlueRobotMascot } from '@/views/Workbench/RightAgentPane/BlueRobotMascot';

interface AiThinkingStageProps {
  stageDetail?: string | null;
  reasoningContent?: string | null;
}

const DEFAULT_THINKING_LINES = [
  '正在研读已勾选的来源内容...',
  '正在梳理核心逻辑与知识脉络...',
  '正在核对原文页码与精准出处...',
];

function extractThinkingSlides(
  stageDetail?: string | null,
  reasoningContent?: string | null
): string[] {
  const slides: string[] = [];
  const pushUnique = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 4) return;
    const clipped = cleaned.length > 52 ? `${cleaned.slice(0, 50)}…` : cleaned;
    if (!slides.includes(clipped)) {
      slides.push(clipped);
    }
  };

  if (stageDetail) {
    pushUnique(stageDetail);
  }

  if (reasoningContent && reasoningContent.trim()) {
    const chunks = reasoningContent
      .split(/[\n。！？!?；;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 6);
    for (const sentence of chunks.slice(-6)) {
      pushUnique(sentence);
    }
  }

  if (slides.length === 0) {
    return DEFAULT_THINKING_LINES;
  }
  if (slides.length === 1) {
    for (const fallback of DEFAULT_THINKING_LINES) {
      if (fallback !== slides[0]) {
        slides.push(fallback);
        if (slides.length >= 3) break;
      }
    }
  }
  return slides;
}

/**
 * Centered frameless Blue-White Robot thinking animation carousel
 * with animated loading icon and rotating thinking-process text directly underneath.
 */
export const AiThinkingStage = React.memo(function AiThinkingStage({
  stageDetail,
  reasoningContent,
}: AiThinkingStageProps) {
  const slides = useMemo(
    () => extractThinkingSlides(stageDetail, reasoningContent),
    [stageDetail, reasoningContent]
  );
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (reasoningContent && reasoningContent.trim()) {
      setActiveIndex(slides.length - 1);
    } else {
      setActiveIndex(0);
    }
  }, [slides.length, stageDetail, reasoningContent]);

  useEffect(() => {
    if (slides.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 2400);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  const currentLine = slides[activeIndex % slides.length] ?? DEFAULT_THINKING_LINES[0];

  return (
    <div
      data-testid="ai-thinking-stage"
      className="my-3 flex w-full flex-col items-center justify-center gap-2.5 py-2 text-center select-none"
    >
      {/* Compact pure-90° 8-bit White Pixel Cat Head wearing graduation cap during thinking */}
      <BlueRobotMascot mode="thinking" size={38} />

      {/* Animated loader + smooth rotating thinking process carousel */}
      <div className="flex w-full min-w-0 max-w-[92%] items-center justify-center gap-2 text-[0.82rem] text-muted-foreground">
        <Loader2
          data-testid="robot-loading-spinner"
          className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400"
          aria-hidden="true"
        />
        <div className="min-w-0 overflow-hidden">
          <p
            key={`${activeIndex}-${currentLine}`}
            data-testid="robot-thought-carousel"
            className="thought-carousel-enter truncate text-secondary-foreground"
            title={currentLine}
          >
            {currentLine}
          </p>
        </div>
      </div>
    </div>
  );
});
