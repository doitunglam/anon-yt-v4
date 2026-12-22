/** Shared timing and solid, edge-specific motion for drawer layers. */
const timing = {
  duration: 240,
  exitDuration: 180,
  timingFunction: 'ease-out',
} as const;

export const drawerMotion = {
  right: {
    ...timing,
    transition: {
      in: { transform: 'translateX(0)' },
      out: { transform: 'translateX(100%)' },
      transitionProperty: 'transform',
    },
  },
  bottom: {
    ...timing,
    transition: {
      in: { transform: 'translateY(0)' },
      out: { transform: 'translateY(100%)' },
      transitionProperty: 'transform',
    },
  },
} as const;
