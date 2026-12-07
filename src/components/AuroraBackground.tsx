import React, { useEffect, useId, useRef } from 'react';
import { UIStyle } from '../core/types';

export const GeminiSparkle: React.FC<{ className?: string; animated?: boolean }> = ({
  className = 'h-5 w-5',
  animated = false
}) => {
  const gradId = useId().replace(/:/g, '_');
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${className} ${animated ? 'animate-pulse' : ''}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="32%" stopColor="#8B5CF6" />
          <stop offset="65%" stopColor="#EC4899" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <path
        d="M14 2C14.8 9.2 18.8 13.2 26 14C18.8 14.8 14.8 18.8 14 26C13.2 18.8 9.2 14.8 2 14C9.2 13.2 13.2 9.2 14 2Z"
        fill={`url(#${gradId})`}
      />
    </svg>
  );
};

interface ColorOrb {
  baseX: number;
  baseY: number;
  ampX: number;
  ampY: number;
  freqX: number;
  freqY: number;
  phase: number;
  radius: number;
  rgbLight: [number, number, number];
  rgbDark: [number, number, number];
}

// 5 Signature Colors: Purple, Pink, Blue, Yellow, Cyan
const ORBS: ColorOrb[] = [
  {
    // Purple (紫色)
    baseX: 0.22,
    baseY: 0.26,
    ampX: 0.18,
    ampY: 0.16,
    freqX: 0.17,
    freqY: 0.13,
    phase: 0.0,
    radius: 0.62,
    rgbLight: [155, 114, 248],
    rgbDark: [124, 58, 237]
  },
  {
    // Pink (粉色)
    baseX: 0.78,
    baseY: 0.24,
    ampX: 0.16,
    ampY: 0.19,
    freqX: 0.14,
    freqY: 0.19,
    phase: 1.4,
    radius: 0.58,
    rgbLight: [244, 134, 186],
    rgbDark: [219, 39, 119]
  },
  {
    // Blue (蓝色)
    baseX: 0.5,
    baseY: 0.52,
    ampX: 0.22,
    ampY: 0.15,
    freqX: 0.12,
    freqY: 0.16,
    phase: 2.7,
    radius: 0.65,
    rgbLight: [96, 165, 250],
    rgbDark: [37, 99, 235]
  },
  {
    // Yellow (暖金黄)
    baseX: 0.75,
    baseY: 0.78,
    ampX: 0.2,
    ampY: 0.14,
    freqX: 0.15,
    freqY: 0.11,
    phase: 4.1,
    radius: 0.56,
    rgbLight: [251, 207, 94],
    rgbDark: [217, 148, 24]
  },
  {
    // Cyan (青色)
    baseX: 0.24,
    baseY: 0.76,
    ampX: 0.19,
    ampY: 0.17,
    freqX: 0.13,
    freqY: 0.18,
    phase: 5.3,
    radius: 0.6,
    rgbLight: [56, 214, 232],
    rgbDark: [8, 145, 178]
  }
];

export const AuroraBackground: React.FC<{ uiStyle?: UIStyle }> = ({
  uiStyle = 'minimal'
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (uiStyle !== 'gemini') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Low internal resolution upscaled smoothly by CSS blur for silky 60fps fluid mesh
    const W = 180;
    const H = 108;
    canvas.width = W;
    canvas.height = H;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let startTime = performance.now();

    const renderFrame = (now: number) => {
      const t = prefersReduced ? 0 : (now - startTime) / 1000;
      const isDark = document.documentElement.classList.contains('dark');

      // Base canvas fill
      ctx.fillStyle = isDark ? '#080b14' : '#f5f6fb';
      ctx.fillRect(0, 0, W, H);

      // Periodic mood cycle (~24s full rotation across the 5 colors so dominant tones evolve over time)
      const cycle = t * 0.26;

      ctx.globalCompositeOperation = isDark ? 'screen' : 'source-over';

      for (let i = 0; i < ORBS.length; i++) {
        const orb = ORBS[i];
        const cx = (orb.baseX + Math.sin(t * orb.freqX + orb.phase) * orb.ampX) * W;
        const cy = (orb.baseY + Math.cos(t * orb.freqY + orb.phase * 1.1) * orb.ampY) * H;
        const r = orb.radius * Math.max(W, H);

        // Periodic breathing weight for each of the 5 colors (Purple, Pink, Blue, Yellow, Cyan)
        const wave = 0.55 + 0.45 * Math.sin(cycle + (i * Math.PI * 2) / ORBS.length);
        const alpha = isDark ? 0.22 + wave * 0.24 : 0.24 + wave * 0.24;
        const [cr, cg, cb] = isDark ? orb.rgbDark : orb.rgbLight;

        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.45).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }

      ctx.globalCompositeOperation = 'source-over';

      if (!prefersReduced) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [uiStyle]);

  if (uiStyle === 'claude') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 bg-[#f5f2eb] transition-colors duration-500 dark:bg-[#21201d]"
      />
    );
  }

  if (uiStyle === 'minimal') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 bg-[#f6f5f1] transition-colors duration-500 dark:bg-[#111215]"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#f5f6fb] transition-colors duration-700 dark:bg-[#080b14]"
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full scale-110 object-cover blur-[52px] saturate-[125%] dark:blur-[60px] dark:saturate-[130%]"
      />
      {/* Ultra-fine grain + soft vignette for crisp editorial typography legibility */}
      <div className="aurora-grain absolute inset-0 opacity-35 dark:opacity-20" />
      <div className="absolute inset-0 bg-gradient-to-b from-white/30 via-transparent to-white/35 dark:from-[#080b14]/35 dark:via-transparent dark:to-[#080b14]/55" />
    </div>
  );
};
