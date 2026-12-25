import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

export type RobotMascotMode = 'idle' | 'thinking' | 'happy-scholar';

interface BlueRobotMascotProps {
  mode?: RobotMascotMode;
  size?: number;
  animate?: boolean;
  className?: string;
}

// Flat 8-bit pixel palette: predominantly pure white + serene misty sea-blue accents
const P = {
  blue: '#47728A', // Serene misty sea-blue outline & graduation cap
  ice: '#CFE0E9', // Soft pale sea-mist inner ear accents & thinking dots
  sky: '#7EAEC7', // Mid moonlit sea-blue sparkle / dot accent
  white: '#FFFFFF', // Pure snow-white cat head interior & cap detail lines
  eye: '#1D2830', // Calm deep sea-ink blocky square eyes
} as const;

/**
 * Pure 90-degree blocky 8-bit pixel-art WHITE Cat Head mascot (Claude Clawd square minimalism).
 * Crisp integer 20×16 pixel grid (`shapeRendering="crispEdges"`) with 100% transparent background.
 * - `idle`: compact pure-90° rectangular white cat head with subtle pixel blink.
 * - `thinking`: wears the blue-and-white pixel graduation cap and cycles 4 crisp minimal frames.
 */
export const BlueRobotMascot = React.memo(function BlueRobotMascot({
  mode = 'idle',
  size = 40,
  animate = true,
  className,
}: BlueRobotMascotProps) {
  const [thinkFrame, setThinkFrame] = useState(0);

  useEffect(() => {
    if (mode !== 'thinking') {
      setThinkFrame(0);
      return;
    }
    const timer = window.setInterval(() => {
      setThinkFrame((prev) => (prev + 1) % 4);
    }, 1400);
    return () => window.clearInterval(timer);
  }, [mode]);

  const width = Math.round((size * 20) / 16);
  const isHappyScholar = mode === 'happy-scholar';
  const showCap = mode === 'thinking' || isHappyScholar;

  return (
    <svg
      width={width}
      height={size}
      viewBox="0 0 20 16"
      shapeRendering="crispEdges"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={
        mode === 'thinking'
          ? '白色像素猫头正在思考'
          : isHappyScholar
            ? '戴博士帽的开心小猫'
            : '白色像素猫头研读助手'
      }
      data-testid={
        mode === 'thinking'
          ? 'robot-mascot-thinking'
          : isHappyScholar
            ? 'robot-mascot-happy-scholar'
            : 'robot-mascot-idle'
      }
      data-think-frame={mode === 'thinking' ? String(thinkFrame) : mode}
      className={cn(
        'shrink-0 select-none overflow-visible',
        mode === 'thinking'
          ? 'pixel-cat-think'
          : mode === 'idle' && animate
            ? 'pixel-cat-idle'
            : undefined,
        className
      )}
    >
      {/* === 1. Pure Snow-White Interior Fill (Sharp 90° Rectangular Head + Ears) === */}
      {/* Left & right ear interiors */}
      <rect x="3" y="4" width="1" height="3" fill={P.white} />
      <rect x="4" y="5" width="1" height="2" fill={P.white} />
      <rect x="16" y="4" width="1" height="3" fill={P.white} />
      <rect x="15" y="5" width="1" height="2" fill={P.white} />
      {/* Full sharp 90° rectangular face block (x=3..16, y=7..13) */}
      <rect x="3" y="7" width="14" height="7" fill={P.white} />

      {/* === 2. Pale Ice-Blue Inner Ear Accents === */}
      <rect x="3" y="5" width="1" height="2" fill={P.ice} />
      <rect x="4" y="6" width="1" height="1" fill={P.ice} />
      <rect x="16" y="5" width="1" height="2" fill={P.ice} />
      <rect x="15" y="6" width="1" height="1" fill={P.ice} />

      {/* === 3. Crisp 90° Single-Pixel Cobalt-Sky Blue Contour === */}
      {/* Left ear top & stepped inner edge */}
      <rect x="2" y="3" width="2" height="1" fill={P.blue} />
      <rect x="4" y="4" width="1" height="1" fill={P.blue} />
      <rect x="5" y="5" width="1" height="1" fill={P.blue} />
      {/* Right ear top & stepped inner edge */}
      <rect x="16" y="3" width="2" height="1" fill={P.blue} />
      <rect x="15" y="4" width="1" height="1" fill={P.blue} />
      <rect x="14" y="5" width="1" height="1" fill={P.blue} />
      {/* Flat forehead bridge between ears */}
      <rect x="6" y="6" width="8" height="1" fill={P.blue} />
      {/* Straight 90° vertical left & right side walls (from ear top to square chin corner) */}
      <rect x="2" y="3" width="1" height="12" fill={P.blue} />
      <rect x="17" y="3" width="1" height="12" fill={P.blue} />
      {/* Straight 90° flat horizontal bottom chin edge */}
      <rect x="2" y="14" width="16" height="1" fill={P.blue} />

      {/* === 4. Graduation Cap (Thinking & Static Happy Scholar) + Minimal FX === */}
      {showCap && (
        <g data-testid={mode === 'thinking' ? 'robot-thinking-fx' : 'robot-scholar-cap-fx'}>
          <g data-testid="pixel-cat-grad-cap">
            {/* Diamond mortarboard */}
            <rect x="9" y="1" width="2" height="1" fill={P.blue} />
            <rect x="7" y="2" width="6" height="1" fill={P.blue} />
            <rect x="5" y="3" width="10" height="1" fill={P.blue} />
            <rect x="4" y="4" width="12" height="1" fill={P.blue} />
            <rect x="5" y="5" width="10" height="1" fill={P.blue} />
            {/* Cap crown */}
            <rect x="6" y="6" width="6" height="2" fill={P.blue} />
            <rect x="7" y="8" width="4" height="1" fill={P.blue} />

            {/* Crisp white 1px pixel detail lines carving tassel cord & mortarboard rim */}
            <rect x="10" y="4" width="1" height="1" fill={P.white} />
            <rect x="11" y="5" width="2" height="1" fill={P.white} />
            <rect x="6" y="6" width="2" height="1" fill={P.white} />
            <rect x="8" y="7" width="3" height="1" fill={P.white} />
            <rect x="11" y="6" width="1" height="1" fill={P.white} />
            {/* Clean white separation gap beside hanging tassel */}
            <rect x="12" y="6" width="1" height="3" fill={P.white} />
            {/* Hanging blue pixel tassel cleanly above & left of right eye */}
            <rect x="13" y="6" width="1" height="3" fill={P.blue} />
          </g>

          {/* Frame 2 FX: Three minimalist bouncing pale-blue pixel thought dots */}
          {mode === 'thinking' && thinkFrame === 2 && (
            <g>
              <rect x="16" y="1" width="1" height="1" fill={P.ice} className="robot-dot-1" />
              <rect x="18" y="0" width="1" height="1" fill={P.sky} className="robot-dot-2" />
              <rect x="19" y="2" width="1" height="1" fill={P.blue} className="robot-dot-3" />
            </g>
          )}

          {/* Frame 3 FX: Minimalist 3×3 pale-blue pixel sparkle */}
          {mode === 'thinking' && thinkFrame === 3 && (
            <g className="pixel-sparkle-pop">
              <rect x="18" y="0" width="1" height="1" fill={P.sky} />
              <rect x="17" y="1" width="1" height="1" fill={P.sky} />
              <rect x="18" y="1" width="1" height="1" fill={P.blue} />
              <rect x="19" y="1" width="1" height="1" fill={P.sky} />
              <rect x="18" y="2" width="1" height="1" fill={P.sky} />
            </g>
          )}
        </g>
      )}

      {/* === 5. Wide-Set 2×2 Dark Square Eyes === */}
      {isHappyScholar ? (
        /* Static happy smiling `^ ^` eyes under graduation cap */
        <g>
          <rect x="4" y="11" width="1" height="1" fill={P.eye} />
          <rect x="5" y="10" width="2" height="1" fill={P.eye} />
          <rect x="7" y="11" width="1" height="1" fill={P.eye} />
          <rect x="12" y="11" width="1" height="1" fill={P.eye} />
          <rect x="13" y="10" width="2" height="1" fill={P.eye} />
          <rect x="15" y="11" width="1" height="1" fill={P.eye} />
        </g>
      ) : mode === 'idle' ? (
        <g className={animate ? 'pixel-cat-blink' : undefined}>
          <rect x="5" y="10" width="2" height="2" fill={P.eye} />
          <rect x="13" y="10" width="2" height="2" fill={P.eye} />
        </g>
      ) : thinkFrame === 0 ? (
        <g>
          <rect x="5" y="10" width="2" height="2" fill={P.eye} />
          <rect x="13" y="10" width="2" height="2" fill={P.eye} />
        </g>
      ) : thinkFrame === 1 ? (
        <g className="pixel-eyes-scan">
          <rect x="5" y="10" width="2" height="2" fill={P.eye} />
          <rect x="13" y="10" width="2" height="2" fill={P.eye} />
        </g>
      ) : thinkFrame === 2 ? (
        <g>
          <rect x="5" y="9" width="2" height="2" fill={P.eye} />
          <rect x="13" y="9" width="2" height="2" fill={P.eye} />
        </g>
      ) : (
        <g>
          <rect x="4" y="11" width="1" height="1" fill={P.eye} />
          <rect x="5" y="10" width="2" height="1" fill={P.eye} />
          <rect x="7" y="11" width="1" height="1" fill={P.eye} />
          <rect x="12" y="11" width="1" height="1" fill={P.eye} />
          <rect x="13" y="10" width="2" height="1" fill={P.eye} />
          <rect x="15" y="11" width="1" height="1" fill={P.eye} />
        </g>
      )}
    </svg>
  );
});

export const BluePixelCatMascot = BlueRobotMascot;
