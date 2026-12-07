import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import { GLIDE_EASE } from '../core/motion';
import { AppLogo } from './AppLogo';

interface SplashIntroProps {
  onDone: () => void;
}

export const SplashIntro: React.FC<SplashIntroProps> = ({ onDone }) => {
  useEffect(() => {
    const timer = setTimeout(onDone, 2050);
    return () => clearTimeout(timer);
  }, [onDone]);

  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.06, filter: 'blur(14px)' }}
      transition={{ duration: 0.68, ease: GLIDE_EASE }}
      onClick={onDone}
      className="fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-center bg-[#f4f5fb]/72 backdrop-blur-2xl dark:bg-[#080b14]/82"
    >
      <div className="relative flex items-center justify-center">
        {/* 5-Color Expanding Prismatic Halo */}
        <motion.div
          initial={{ scale: 0.25, opacity: 0 }}
          animate={{ scale: [0.25, 1.65, 1.32], opacity: [0, 0.72, 0.34] }}
          transition={{ duration: 1.75, ease: GLIDE_EASE }}
          className="pointer-events-none absolute h-56 w-56 rounded-full blur-3xl"
          style={{
            background:
              'conic-gradient(from 0deg, rgba(139,92,246,0.72), rgba(236,72,153,0.68), rgba(250,204,21,0.58), rgba(34,211,238,0.68), rgba(59,130,246,0.72), rgba(139,92,246,0.72))'
          }}
        />

        {/* Deliberate Slow -> Fast -> Silky Glide Emblem Bloom */}
        <motion.div
          initial={{ scale: 0.42, rotate: -26, opacity: 0, y: 12 }}
          animate={{
            scale: [0.42, 1.16, 0.98, 1.02, 1],
            rotate: [-26, 8, -3, 1, 0],
            opacity: [0, 1, 1, 1, 1],
            y: [12, -4, 1, 0, 0]
          }}
          transition={{
            duration: 1.65,
            times: [0, 0.34, 0.66, 0.86, 1],
            ease: GLIDE_EASE
          }}
          className="relative drop-shadow-[0_24px_48px_rgba(99,102,241,0.5)]"
        >
          <AppLogo className="h-22 w-22" />
        </motion.div>
      </div>

      {/* Claude-style Editorial Wordmark with Slow Deceleration */}
      <motion.div
        initial={{ opacity: 0, y: 16, letterSpacing: '0.14em' }}
        animate={{ opacity: 1, y: 0, letterSpacing: '0.01em' }}
        transition={{ delay: 0.45, duration: 0.92, ease: GLIDE_EASE }}
        className="mt-7 text-center"
      >
        <div className="font-serif text-[28px] font-semibold tracking-tight">
          <span className="gemini-gradient-text">LocalNotebook</span>
        </div>
        <div className="mt-2 font-serif text-xs text-slate-500 dark:text-slate-400">
          任务规划 · 概念精通 · 辅助读书 · 本地主权
        </div>
      </motion.div>
    </motion.div>
  );
};
