/** Shared timing and solid, edge-specific motion for drawer layers. */
const timing = {
  duration: 240,
  exitDuration: 180,
  timingFunction: 'ease-out',
} as const;

/*
 * The resting style is `transform: none`, never `translate(0)`: any transform makes the panel the
 * containing block of its `position: fixed` descendants, which breaks a dragged row.
 */
export const drawerMotion = {
  right: {
    ...timing,
    transition: {
      in: { transform: 'none' },
      out: { transform: 'translateX(100%)' },
      transitionProperty: 'transform',
    },
  },
  bottom: {
    ...timing,
    transition: {
      in: { transform: 'none' },
      out: { transform: 'translateY(100%)' },
      transitionProperty: 'transform',
    },
  },
} as const;
