/* global module */
/**
 * CSS Modules pipeline (docs/ui-guide.md §5).
 *
 * `postcss-preset-mantine` provides the Mantine mixins and variables used inside `*.module.css`,
 * and `postcss-simple-vars` turns the breakpoint tokens into literal `em` values because CSS
 * variables cannot be used inside media queries.
 *
 * The breakpoint values mirror `theme.breakpoints` (Mantine defaults); change both together.
 */
module.exports = {
  plugins: {
    'postcss-preset-mantine': {},
    'postcss-simple-vars': {
      variables: {
        'mantine-breakpoint-xs': '36em',
        'mantine-breakpoint-sm': '48em',
        'mantine-breakpoint-md': '62em',
        'mantine-breakpoint-lg': '75em',
        'mantine-breakpoint-xl': '88em',
      },
    },
  },
};
