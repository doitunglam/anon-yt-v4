/* global console */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkStylesheet, NAMED_COLORS, readStylesheets } from './css-colors-check.mjs';

/**
 * The CSS colour guardrail (RULE-color-scheme, docs/ui-guide.md §2 "Colour scheme (light & dark)"):
 * a stylesheet that pins `color-scheme` or a colour literal cannot flip with the scheme, which is
 * exactly how a dark OS ended up with light text on light legacy surfaces. These tests pin the rule
 * the script enforces, so `pnpm verify` cannot lose it.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const created = [];

function scratchDir() {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'css-colors-'));
  created.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of created.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Violation messages of one stylesheet. */
function messages(css) {
  return checkStylesheet(css).map((violation) => violation.message);
}

describe('css-colors-check', () => {
  it('accepts a stylesheet whose colours all come from Mantine variables', () => {
    const css = `
      :root {
        --bg: var(--mantine-color-body);
        --text: var(--mantine-color-text);
        --border: var(--mantine-color-default-border);
      }

      body {
        background: var(--bg);
        color: var(--text);
        border-color: var(--mantine-color-default-border);
      }

      .badge--warning {
        background: var(--mantine-color-yellow-light);
        color: var(--mantine-color-yellow-light-color);
      }

      .button { color: inherit; background: transparent; }
      .icon { color: light-dark(var(--mantine-color-gray-7), var(--mantine-color-dark-1)); }
    `;

    assert.deepEqual(messages(css), []);
  });

  it('rejects color-scheme, which pins the page while Mantine paints the other scheme', () => {
    const violations = checkStylesheet(':root {\n  color-scheme: light;\n}\n', 'a.css');

    assert.equal(violations.length, 1);
    assert.equal(violations[0].line, 2);
    assert.match(violations[0].message, /color-scheme is set here/);
  });

  it('rejects every kind of colour literal, with its line', () => {
    const css = `.a {
  background: #ffffff;
  color: rgb(22, 27, 34);
  border-color: rgba(16, 24, 40, 0.06);
  outline-color: hsl(210, 50%, 40%);
  background: white;
}
`;

    const violations = checkStylesheet(css, 'a.css');
    assert.deepEqual(
      violations.map((violation) => violation.line),
      [2, 3, 4, 5, 6],
    );
    assert.match(violations[0].message, /colour literal "#ffffff"/);
    assert.match(violations[1].message, /colour literal "rgb\("/);
    assert.match(violations[2].message, /colour literal "rgba\("/);
    assert.match(violations[3].message, /colour literal "hsl\("/);
    assert.match(violations[4].message, /colour literal "white"/);
  });

  it('rejects a colour literal nested in a value, such as a gradient stop', () => {
    const violations = checkStylesheet('.a {\n  background: linear-gradient(#fff, #000);\n}');

    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /"#fff"/);
  });

  it('rejects a colour property set from anything but a variable', () => {
    const violations = checkStylesheet('.a {\n  background: someFrameworkSurface;\n  color: 0;\n}');

    assert.equal(violations.length, 2);
    assert.match(violations[0].message, /"background" is set from "someFrameworkSurface"/);
    assert.match(violations[1].message, /"color" is set from "0"/);
  });

  it('ignores comments and selector preludes, and reads a wrapped declaration as one value', () => {
    const css = `/* background: #ffffff; color-scheme: dark; */
.a,
.b {
  background:
    var(--mantine-color-body);
  transition:
    background-color 0.12s ease,
    opacity 0.12s ease;
}
`;

    assert.deepEqual(messages(css), []);
  });

  it('finds every stylesheet under a root, including nested folders', () => {
    const dir = scratchDir();
    mkdirSync(join(dir, 'nested', 'deeper'), { recursive: true });
    writeFileSync(join(dir, 'a.css'), '.a { color: var(--mantine-color-text); }');
    writeFileSync(join(dir, 'nested', 'deeper', 'b.css'), '.b { background: #f6f7f9; }');
    writeFileSync(join(dir, 'notes.txt'), 'background: #ffffff;');

    const found = readStylesheets(dir).map((entry) => [
      entry.path.slice(dir.length + 1),
      checkStylesheet(entry.text).length,
    ]);

    assert.deepEqual(found, [
      ['a.css', 0],
      ['nested/deeper/b.css', 1],
    ]);
  });

  it('keeps the registry of the app’s stylesheets clean', () => {
    const stylesheets = readStylesheets(join(REPO, 'apps', 'web', 'src'));

    assert.ok(stylesheets.length > 0, 'apps/web/src holds at least one stylesheet');
    for (const stylesheet of stylesheets) {
      assert.deepEqual(checkStylesheet(stylesheet.text, stylesheet.path), [], stylesheet.path);
    }
  });

  it('lists every CSS named colour as a forbidden literal', () => {
    for (const name of ['white', 'black', 'rebeccapurple', 'darkslategrey', 'tomato']) {
      assert.ok(NAMED_COLORS.has(name), `${name} is a named colour`);
    }
    assert.ok(!NAMED_COLORS.has('transparent'), 'transparent inherits the scheme');
    assert.ok(!NAMED_COLORS.has('currentColor'), 'currentColor inherits the scheme');
  });
});
