/**
 * Flagship consumer-app motion presets (inspired by iOS / macOS / Gemini / Craft):
 * Deliberate pacing, pronounced slow-fast-slow deceleration, and weighty physical springs.
 */

// Pronounced fast-launch, long silky deceleration curve
export const GLIDE_EASE = [0.19, 1, 0.22, 1] as const;

// Smooth variable-speed S-curve for organic reveals
export const SILK_EASE = [0.22, 1, 0.36, 1] as const;

// Smooth critically-damped spring (fast silky launch, long velvet deceleration, ZERO bounce)
export const WEIGHTY_SPRING = {
  type: 'spring' as const,
  stiffness: 250,
  damping: 32,
  mass: 0.92
};

// Tactile spring for interactive buttons & cards
export const TACTILE_SPRING = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 30,
  mass: 0.88
};

// Zoom + depth-blur transition when entering/exiting a Notebook Workspace
export const WORKSPACE_ZOOM_TRANSITION = {
  initial: { opacity: 0, scale: 0.96, y: 14 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.98, y: 8 },
  transition: { duration: 0.48, ease: SILK_EASE }
};

// Calm depth transition between main App Modules (no horizontal X jump)
export const MODULE_SLIDE_TRANSITION = {
  initial: { opacity: 0, y: 12, scale: 0.99 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -8, scale: 0.99 },
  transition: { duration: 0.42, ease: SILK_EASE }
};

// Modal / Sheet bloom transition (pure silky variable-speed easing, zero spring jitter)
export const MODAL_BLOOM = {
  initial: { opacity: 0, scale: 0.95, y: 18 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97, y: 12 },
  transition: { duration: 0.38, ease: SILK_EASE }
};
