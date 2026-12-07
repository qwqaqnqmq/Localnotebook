import React from 'react';

/**
 * Simple Abstract Comic / Editorial Illustration Style App Icon
 * Bold ink strokes, warm cream paper card, playful tilted open notebook + abstract spark doodle.
 */
export const AppLogo: React.FC<{ className?: string }> = ({ className = 'h-8 w-8' }) => {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="LocalNotebook Logo"
    >
      {/* Offset Comic Hard Shadow */}
      <rect x="8" y="9" width="50" height="50" rx="14" fill="#18181B" />

      {/* Warm Cream Comic Card */}
      <rect
        x="5"
        y="6"
        width="50"
        height="50"
        rx="14"
        fill="#FFFBF2"
        stroke="#18181B"
        strokeWidth="3"
      />

      {/* Abstract Comic Yellow Sunburst / Idea Dot */}
      <circle
        cx="41.5"
        cy="18.5"
        r="6"
        fill="#FACC15"
        stroke="#18181B"
        strokeWidth="2.6"
      />
      {/* Tiny Comic Motion Ticks */}
      <path
        d="M21 15.5L23.5 18.5M28 13L28.5 16.5"
        stroke="#18181B"
        strokeWidth="2.5"
        strokeLinecap="round"
      />

      {/* Abstract Comic Open Notebook (Left Page - Crisp White) */}
      <path
        d="M13.5 26.5C13.5 25.1 14.7 24.1 16.1 24.4L29.5 27.5V46.5L15.5 43.2C14.3 42.9 13.5 41.8 13.5 40.6V26.5Z"
        fill="#FFFFFF"
        stroke="#18181B"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Abstract Comic Open Notebook (Right Page - Soft Sky Tint) */}
      <path
        d="M46.5 26.5C46.5 25.1 45.3 24.1 43.9 24.4L30.5 27.5V46.5L44.5 43.2C45.7 42.9 46.5 41.8 46.5 40.6V26.5Z"
        fill="#BAE6FD"
        stroke="#18181B"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Coral-Orange Comic Bookmark Ribbon */}
      <path
        d="M35.5 26.5V37.5L39 34.8L42.5 37.5V25"
        fill="#FB7185"
        stroke="#18181B"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />

      {/* Minimal Hand-drawn Ink Text Lines on Left Page */}
      <path
        d="M18 31L25 32.6M18 36.5L24 37.9"
        stroke="#18181B"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
};
