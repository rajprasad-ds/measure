/**
 * Shared motion language for Measure.
 *
 * Keep movement short and restrained. Components should use these variants
 * instead of inventing per-screen timings or easing curves.
 */
export const measureMotion = {
  duration: {
    instant: 0.12,
    fast: 0.16,
    standard: 0.22,
    screen: 0.28,
    sheet: 0.32,
  },
  ease: {
    standard: [0.22, 0.75, 0.25, 1],
    enter: [0.2, 0.8, 0.2, 1],
  },
} as const;

export const tabScreenVariants = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { duration: measureMotion.duration.standard },
  },
  exit: {
    opacity: 0,
    transition: { duration: measureMotion.duration.fast },
  },
};

export const screenVariants = {
  initial: { opacity: 0, y: 8 },
  animate: {
    opacity: 1,
    y: 0,
    transition: {
      duration: measureMotion.duration.screen,
      ease: measureMotion.ease.standard,
    },
  },
  exit: {
    opacity: 0,
    y: -4,
    transition: {
      duration: measureMotion.duration.fast,
      ease: measureMotion.ease.standard,
    },
  },
};

export const sheetVariants = {
  initial: { opacity: 0, y: 24 },
  animate: {
    opacity: 1,
    y: 0,
    transition: {
      duration: measureMotion.duration.sheet,
      ease: measureMotion.ease.enter,
    },
  },
  exit: {
    opacity: 0,
    y: 16,
    transition: {
      duration: measureMotion.duration.fast,
      ease: measureMotion.ease.standard,
    },
  },
};

export const overlayVariants = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { duration: measureMotion.duration.standard },
  },
  exit: {
    opacity: 0,
    transition: { duration: measureMotion.duration.fast },
  },
};

export const pressableMotion = {
  whileTap: { scale: 0.985 },
  transition: {
    duration: measureMotion.duration.instant,
    ease: measureMotion.ease.standard,
  },
};
