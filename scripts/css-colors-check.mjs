#!/usr/bin/env node
/* global process, console */
// Enforces RULE-color-scheme and RULE-theme-tokens (docs/ui-guide.md §2 "Colour scheme (light &
// dark)") for every stylesheet under `apps/web/src`:
//   - no `color-scheme` declaration: Mantine derives it from `data-mantine-color-scheme`, and a
//     second declaration pins the page to one scheme while Mantine paints the other;
//   - no colour literal: hex, `rgb()`/`rgba()`, `hsl()`/`hsla()`, or a named colour keyword. A
//     literal cannot flip with the scheme, so it ends up as light-on-light / dark-on-dark text;
//   - no pinned surface or text colour: `color`, `background`, `background-color` and
//     `border-color` take only a variable (`var(--mantine-…)`, `light-dark(…)`) or an inherited
//     value (`inherit`, `currentColor`, `transparent`, `none`).
//
// Prints every violation and exits 1 when there is any. No dependencies.
//
// Usage:
//   node scripts/css-colors-check.mjs            check `apps/web/src`
//   node scripts/css-colors-check.mjs <dir>      check another root (the tests use this)

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Stylesheet extensions the rule covers. */
const STYLESHEET = /\.css$/;

/** Colour literals: hex, `rgb()`/`rgba()`, `hsl()`/`hsla()`. */
export const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(/;

/**
 * CSS named colours. `transparent` and `currentColor` are deliberately absent: they inherit the
 * scheme instead of pinning a colour, so they stay allowed.
 */
export const NAMED_COLORS = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
  brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue
  darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange
  darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise
  darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen
  fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred
  indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
  lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta
  maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
  mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin
  navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen
  paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red
  rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue
  slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white
  whitesmoke yellow yellowgreen`
    .split(/\s+/)
    .filter(Boolean),
);

/** Colour properties whose value must come from a variable, not a pinned colour. */
const COLOR_PROPERTY = /^(?:color|background|background-color|border-color)$/;

/** A value that takes its colour from a variable, or inherits the scheme, instead of pinning one. */
const VARIABLE_VALUE =
  /var\(--|light-dark\(|^(?:inherit|currentColor|transparent|none|initial|unset|revert)$/i;

/** Every stylesheet under `root`, as absolute paths, sorted, as `{ path, text }`. */
export function readStylesheets(root) {
  const out = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (STYLESHEET.test(entry)) out.push({ path: full, text: readFileSync(full, 'utf8') });
    }
  };
  walk(root);
  return out;
}

/** Replaces a span with blanks, keeping its newlines, so line numbers stay exact. */
function blank(span) {
  return span.replace(/[^\n]/g, ' ');
}

/**
 * Blanks comments and selector/at-rule preludes (everything before a `{`), keeping every newline,
 * so what is left is declarations plus their surrounding braces. A comment or a selector can never
 * be read as a declaration, and every reported line is still the file's own line.
 */
function stripNonDeclarations(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[{}])\s*[^{}]*\{/g, (match, lead) => lead + blank(match.slice(lead.length)));
}

/** The first offending token of one declaration value, or null. */
function literalIn(value) {
  const hex = /#[0-9a-fA-F]{3,8}\b/.exec(value);
  if (hex) return hex[0];
  const fn = /\b(?:rgba?|hsla?)\s*\(/.exec(value);
  if (fn) return fn[0];
  for (const word of value.split(/[\s,()/]+/)) {
    if (NAMED_COLORS.has(word.toLowerCase())) return word;
  }
  return null;
}

/** One-line form of a declaration value, for the message. */
function compact(value) {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/!important$/i, '')
    .trim();
}

/**
 * Checks one stylesheet's text. Returns `{ path, line, message }` violations, so the caller can
 * print them as `path:line: message`.
 */
export function checkStylesheet(text, file = 'stylesheet.css') {
  const violations = [];
  const css = stripNonDeclarations(text);

  // `property: value` pairs, wherever they sit inside a block. The preludes are already blank, so
  // these are exactly the declarations; a wrapped value is read as a whole.
  for (const match of css.matchAll(/([-a-zA-Z]+)\s*:\s*([^;{}]*)/g)) {
    const property = match[1].toLowerCase();
    const value = compact(match[2]);
    const line = css.slice(0, match.index).split('\n').length;

    if (property === 'color-scheme') {
      violations.push({
        path: file,
        line,
        message:
          'color-scheme is set here; Mantine already derives it from data-mantine-color-scheme (RULE-color-scheme)',
      });
      continue;
    }

    const literal = literalIn(value);
    if (literal) {
      violations.push({
        path: file,
        line,
        message: `colour literal "${literal}" in "${property}: ${value}"; use a var(--mantine-*) value (RULE-color-scheme)`,
      });
      continue;
    }

    if (COLOR_PROPERTY.test(property) && !VARIABLE_VALUE.test(value)) {
      violations.push({
        path: file,
        line,
        message: `"${property}" is set from "${value}"; use var(--mantine-color-body|text|dimmed|default-border|<c>-light) (RULE-color-scheme)`,
      });
    }
  }

  return violations;
}

export function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const root = resolve(cwd, argv[0] ?? 'apps/web/src');
  if (!existsSync(root)) {
    console.log(`css-colors: ${root} does not exist`);
    return 1;
  }

  const stylesheets = readStylesheets(root);
  const violations = stylesheets.flatMap(({ path, text }) =>
    checkStylesheet(text, relative(cwd, path).split('\\').join('/')),
  );

  if (violations.length === 0) {
    console.log(`css-colors: ok (${stylesheets.length} stylesheet(s))`);
    return 0;
  }
  console.log(`css-colors: ${violations.length} violation(s)`);
  for (const violation of violations) {
    console.log(`  ${violation.path}:${violation.line}: ${violation.message}`);
  }
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
