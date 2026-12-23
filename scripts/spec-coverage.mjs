#!/usr/bin/env node
/* global process, console */
// Checks section 3 of docs/spec-standard.md for every specs/changes/<stage>/ whose proposal.md
// starts with a `Standard: v1` line:
//   - every REQ has MUST (M<n>) and MUST NOT (N<n>) items, and every item is proved by a scenario;
//   - every scenario id has at least one test whose title starts with that id;
//   - every state-table cell in design.md is filled, and every cell that is not `n/a` names a
//     scenario id that exists;
//   - design.md has the required sections (state x action, concurrency, cross-cutting, definitions).
// Prints every gap and exits 1 when there is any. No dependencies.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REQ_HEADING = /^###\s+(REQ-[a-z0-9-]+-\d{3})\b.*$/gm;
const SCENARIO_HEADING = /^####\s+Scenario\s+(REQ-[a-z0-9-]+-\d{3}\.S\d+)\s*:.*$/gm;
const ITEM_LINE = /^\s*[-*]\s+\*{0,2}([MN]\d+)\*{0,2}[.:)]\s+\S/;
const PROVES_LINE = /Proves\**\s*:?\s*\**\s*:?\s*(.+)$/m;
const LAYERS_LINE = /Layers\**\s*:?\s*\**\s*:?\s*(.+)$/m;
const SCENARIO_ID = /REQ-[a-z0-9-]+-\d{3}\.S\d+/g;
const CHECKLIST_TAG = /\[(UIC-[A-Z]\d+)\]/g;
const CHECKLIST_BLOCKER_LINE = /^\s*[-*]\s+\[[ xX]\]\s+\*\*([A-Z]\d+)\*\*\s+⛔\s+(.+)$/;
const CHECKLIST_MODE_TAG = /\(\s*`(auto|manual)\s*:\s*([^`]+)`\s*\)/i;
const CHARTER_HEADING = /^#{2,4}\s+`?(CH-[A-Z0-9-]+)`?\b/;
const TEST_CALL =
  /\b(it|test)((?:\.(?:only|concurrent|fails|sequential|skip|todo|skipIf\([^)]*\)|runIf\([^)]*\)))*)\(\s*(['"`])((?:\\.|(?!\3)[\s\S])*?)\3/g;
const LEADING_IDS = /^((?:\s*\[[^\]]+\])+)/;
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo']);

/** The six test layers of docs/testing-guide.md §1, in spec order. */
export const LAYERS = ['ut', 'it', 'api-e2e', 'web-e2e', 'ui', 'visual'];

/**
 * Where each layer's scenario-titled tests live (docs/testing-guide.md §3). `visual` is proved
 * through the stories the BackstopJS config turns into scenarios, so it shares the UI file set.
 */
const LAYER_FILES = {
  ut: /(?<!\.pg)(?<!\.concurrency\.pg)\.(?:test|scenarios\.test)\.(?:[cm]?[jt]sx?)$/,
  it: /\.(?:pg\.test|concurrency\.pg\.test)\.(?:[cm]?[jt]sx?)$/,
  'api-e2e': /\.e2e-spec\.(?:[cm]?[jt]sx?)$/,
  'web-e2e': /\.spec\.(?:[cm]?[jt]sx?)$/,
  ui: /\.stories\.(?:[cm]?[jt]sx?)$/,
  visual: /\.stories\.(?:[cm]?[jt]sx?)$/,
};

/** True when the proposal opts into the standard with a `Standard: v1` line at the top. */
export function hasStandardV1(proposalText) {
  const head = proposalText.split(/\r?\n/).slice(0, 10);
  return head.some((line) => /^\s*(?:[-*]\s*)?(?:\*\*)?Standard(?:\*\*)?\s*:\s*v1\s*$/.test(line));
}

/** Parses REQ blocks with their M/N items and scenarios from one spec.md text. */
export function parseSpec(text, file = 'spec.md') {
  const reqs = [];
  const heads = [...text.matchAll(REQ_HEADING)];
  heads.forEach((match, index) => {
    const start = match.index;
    const end = index + 1 < heads.length ? heads[index + 1].index : text.length;
    const block = text.slice(start, end);
    const firstScenario = block.search(/^####\s+Scenario/m);
    const head = firstScenario === -1 ? block : block.slice(0, firstScenario);
    const items = [];
    for (const line of head.split(/\r?\n/)) {
      const item = ITEM_LINE.exec(line);
      if (item) items.push(item[1]);
    }
    const scenarios = [];
    const scenarioHeads = [...block.matchAll(SCENARIO_HEADING)];
    scenarioHeads.forEach((sMatch, sIndex) => {
      const sStart = sMatch.index;
      const sEnd =
        sIndex + 1 < scenarioHeads.length ? scenarioHeads[sIndex + 1].index : block.length;
      const body = block.slice(sStart, sEnd);
      const proves = PROVES_LINE.exec(body);
      const layers = LAYERS_LINE.exec(body);
      scenarios.push({
        id: sMatch[1],
        proves: proves ? [...proves[1].matchAll(/\b([MN]\d+)\b/g)].map((m) => m[1]) : [],
        layers: layers
          ? layers[1]
              .split(',')
              .map((layer) => layer.trim().replace(/^`|`$/g, ''))
              .filter(Boolean)
          : null,
        hasGiven: /\*\*Given\*\*/.test(body),
        hasWhen: /\*\*When\*\*/.test(body),
        hasThen: /\*\*Then\*\*/.test(body),
      });
    });
    reqs.push({ id: match[1], file, items, scenarios });
  });
  return reqs;
}

function sectionOf(text, headingPattern) {
  const lines = text.split(/\r?\n/);
  const startIndex = lines.findIndex((line) => /^#{2,}\s/.test(line) && headingPattern.test(line));
  if (startIndex === -1) return null;
  const level = /^(#+)/.exec(lines[startIndex])[1].length;
  let endIndex = lines.length;
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    const heading = /^(#+)\s/.exec(lines[i]);
    if (heading && heading[1].length <= level) {
      endIndex = i;
      break;
    }
  }
  return lines.slice(startIndex, endIndex);
}

function splitRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  let inCode = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '`') inCode = !inCode;
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

/** Parses every table inside the design's state x action section. */
export function parseStateTables(designText) {
  const section = sectionOf(designText, /state\s*(?:×|x)\s*action/i);
  if (!section) return null;
  const tables = [];
  let title = 'state table';
  for (let i = 0; i < section.length; i += 1) {
    const line = section[i];
    const heading = /^#{2,}\s+(.*)$/.exec(line);
    if (heading) {
      title = heading[1].trim();
      continue;
    }
    if (!line.trim().startsWith('|')) continue;
    const rows = [];
    while (i < section.length && section[i].trim().startsWith('|')) {
      rows.push(section[i]);
      i += 1;
    }
    if (rows.length < 2) continue;
    const header = splitRow(rows[0]);
    const body = rows.slice(2).map(splitRow);
    tables.push({ title, header, rows: body });
  }
  return tables;
}

/** Collects scenario ids named at the start of test titles, per test file. */
export function extractTestIds(source) {
  const ids = new Set();
  for (const match of source.matchAll(TEST_CALL)) {
    const modifiers = match[2] ?? '';
    if (/\.(?:skip|todo)\b/.test(modifiers) || /skipIf/.test(modifiers)) continue;
    const title = match[4];
    const leading = LEADING_IDS.exec(title);
    if (!leading) continue;
    for (const bracket of leading[1].matchAll(/\[([^\]]+)\]/g)) {
      ids.add(bracket[1].trim());
    }
  }
  return ids;
}

function walk(dir, out) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Maps scenario id -> list of test files whose test titles start with it. */
export function collectTests(root, testDirs = ['apps', 'packages', 'scripts', 'tools']) {
  const byId = new Map();
  for (const dir of testDirs) {
    for (const file of walk(join(root, dir), [])) {
      if (!/\.test\.(?:[cm]?[jt]sx?)$/.test(file)) continue;
      for (const id of extractTestIds(readFileSync(file, 'utf8'))) {
        const list = byId.get(id) ?? [];
        list.push(relative(root, file));
        byId.set(id, list);
      }
    }
  }
  return byId;
}

/**
 * Index of the `}` that closes the `{` at `open`, skipping string literals, template literals
 * (with their nested `${...}` expressions) and `//` / `/* *\/` comments, so an apostrophe or a
 * brace inside a comment or a string never shifts the match. -1 when it never closes.
 */
function closingBrace(source, open) {
  // Each frame is a brace context: 'code' for `{`, 'template' for the `${` of a template literal.
  const frames = [];
  let i = open;
  const n = source.length;
  const skipTemplate = (from) => {
    // `from` is just past a backtick or a template `}`: scan to the closing backtick or a `${`.
    for (let j = from; j < n; j += 1) {
      const ch = source[j];
      if (ch === '\\') j += 1;
      else if (ch === '`') return { end: j, interpolation: false };
      else if (ch === '$' && source[j + 1] === '{') return { end: j + 1, interpolation: true };
    }
    return { end: n, interpolation: false };
  };
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      const eol = source.indexOf('\n', i);
      i = eol === -1 ? n : eol + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const close = source.indexOf('*/', i + 2);
      i = close === -1 ? n : close + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < n && source[j] !== ch && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
      i = j + 1;
      continue;
    }
    if (ch === '`') {
      const { end, interpolation } = skipTemplate(i + 1);
      if (interpolation) frames.push('template');
      i = end + 1;
      continue;
    }
    if (ch === '{') {
      frames.push('code');
      i += 1;
      continue;
    }
    if (ch === '}') {
      const frame = frames.pop();
      if (frame === undefined) return -1;
      if (frame === 'template') {
        const { end, interpolation } = skipTemplate(i + 1);
        if (interpolation) frames.push('template');
        i = end + 1;
        continue;
      }
      if (frames.length === 0) return i;
      i += 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

/** Brace-matching slice from `({` to its `})`, so one story's tags never leak into the next. */
function storyBlocks(source) {
  const blocks = [];
  for (const match of source.matchAll(
    /export\s+const\s+([A-Za-z0-9_$]+)\s*(?::[^=]+)?=\s*[A-Za-z0-9_$.]*\.story\(\s*\{/g,
  )) {
    const end = closingBrace(source, match.index + match[0].length - 1);
    if (end !== -1)
      blocks.push({ exportName: match[1], block: source.slice(match.index, end + 1) });
  }
  return blocks;
}

/** Reads a `name:` / `title:` string literal out of a story or meta block. */
function stringField(block, field) {
  const match = new RegExp(`\\b${field}\\s*:\\s*(['"\`])((?:\\\\.|(?!\\1)[\\s\\S])*?)\\1`).exec(
    block,
  );
  return match ? match[2] : null;
}

/** Tags of one story, from `tags: ['a', 'b']` in the story block. */
function tagsOf(block) {
  const match = /\btags\s*:\s*\[([^\]]*)\]/.exec(block);
  if (!match) return [];
  return [...match[1].matchAll(/(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g)].map((m) => m[2].trim());
}

/**
 * Parses a `*.stories.tsx` file into its component title and its stories, each with the text a
 * scenario id may appear in (its `name`, and the meta `title`) and its Storybook tags.
 */
export function parseStories(source) {
  const title = stringField(source, 'title');
  const stories = storyBlocks(source).map(({ exportName, block }) => {
    const name = stringField(block, 'name');
    return {
      exportName,
      name,
      tags: tagsOf(block),
      texts: [title, name, name === null ? exportName : null].filter(
        (text) => typeof text === 'string',
      ),
    };
  });
  return { title, stories };
}

/** The Storybook tag that keeps a story out of the BackstopJS scenario set (visual/backstop.config.cjs). */
export const NO_VISUAL_TAG = 'no-visual';

function scenarioIdsIn(text) {
  return [...text.matchAll(SCENARIO_ID)].map((match) => match[0]);
}

/**
 * Maps scenario id -> files for the UI and Visual layers: a story proves a scenario when its name
 * or its component title contains the scenario id. A story tagged `no-visual` is not part of the
 * BackstopJS scenario set, so it never proves the visual layer.
 */
export function collectStories(root, testDirs = ['apps', 'packages', 'tools']) {
  const ui = new Map();
  const visual = new Map();
  for (const dir of testDirs) {
    for (const file of walk(join(root, dir), [])) {
      if (!/\.stories\.(?:[cm]?[jt]sx?)$/.test(file)) continue;
      const rel = relative(root, file);
      const parsed = parseStories(readFileSync(file, 'utf8'));
      const add = (map, id) => {
        const list = map.get(id) ?? [];
        list.push(rel);
        map.set(id, list);
      };
      for (const id of scenarioIdsIn(parsed.title ?? '')) add(ui, id);
      for (const story of parsed.stories) {
        for (const text of story.texts) for (const id of scenarioIdsIn(text)) add(ui, id);
        if (story.tags.includes(NO_VISUAL_TAG)) continue;
        for (const text of story.texts) for (const id of scenarioIdsIn(text)) add(visual, id);
      }
    }
  }
  return { ui, visual };
}

/** Files that can carry a layer's scenario-titled test, per docs/testing-guide.md §3. */
export function collectLayerTests(root, testDirs = ['apps', 'packages', 'scripts', 'tools']) {
  const byLayer = new Map(LAYERS.map((layer) => [layer, new Map()]));
  for (const dir of testDirs) {
    for (const file of walk(join(root, dir), [])) {
      if (
        !/\.(?:test|pg\.test|scenarios\.test|concurrency\.pg\.test|e2e-spec|spec|stories)\.(?:[cm]?[jt]sx?)$/.test(
          file,
        )
      ) {
        continue;
      }
      const rel = relative(root, file);
      const ids = extractTestIds(readFileSync(file, 'utf8'));
      if (ids.size === 0) continue;
      for (const layer of LAYERS) {
        if (layer === 'ui' || layer === 'visual') continue;
        if (!LAYER_FILES[layer].test(rel)) continue;
        if (!placementMatches(layer, rel)) continue;
        for (const id of ids) {
          const map = byLayer.get(layer);
          const list = map.get(id) ?? [];
          list.push(rel);
          map.set(id, list);
        }
      }
    }
  }
  const stories = collectStories(root, testDirs);
  byLayer.set('ui', stories.ui);
  byLayer.set('visual', stories.visual);
  return byLayer;
}

/** A layer's suffix is only valid in its documented location (docs/testing-guide.md §3). */
function placementMatches(layer, file) {
  if (layer === 'api-e2e') return file.startsWith('apps/api/test/');
  if (layer === 'web-e2e') return file.startsWith('apps/web/e2e/');
  return file.split('/').includes('src');
}

/** Reads `scripts/spec-coverage.allow.json`: the (scenario, layer) pairs not proved yet. */
export function readLayerAllowlist(root, fileName = 'scripts/spec-coverage.allow.json') {
  const path = join(root, fileName);
  const gaps = [];
  if (!existsSync(path)) return { pairs: new Set(), gaps };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { pairs: new Set(), gaps: [`INVALID allowlist JSON: ${fileName}`] };
  }
  if (!parsed || !Array.isArray(parsed.pairs)) {
    return { pairs: new Set(), gaps: [`INVALID allowlist shape: ${fileName}`] };
  }
  const pairs = new Set();
  for (const entry of parsed.pairs) {
    const match =
      typeof entry === 'string' ? /^(REQ-[a-z0-9-]+-\d{3}\.S\d+):([a-z0-9-]+)$/.exec(entry) : null;
    if (!match || !LAYERS.includes(match[2])) {
      gaps.push(`INVALID allowlist entry: ${JSON.stringify(entry)} in ${fileName}`);
      continue;
    }
    pairs.add(entry);
  }
  return { pairs, gaps };
}

/** The stage directories under `specs/changes`, or the ones named on the command line. */
export function listStages(root, stages = null) {
  if (stages) return stages;
  const changesDir = join(root, 'specs', 'changes');
  if (!existsSync(changesDir)) return [];
  return readdirSync(changesDir).filter((d) => statSync(join(changesDir, d)).isDirectory());
}

/**
 * Parses one stage's scenarios when its proposal opts into `Standard: v1`, or returns null.
 * `reqs` keeps the REQ blocks for the item checks; `scenarioIds`/`declaredLayers` are what the
 * layer allowlist is judged against.
 */
export function parseStage(root, stage) {
  const stageDir = join(root, 'specs', 'changes', stage);
  const proposalPath = join(stageDir, 'proposal.md');
  if (!existsSync(proposalPath) || !hasStandardV1(readFileSync(proposalPath, 'utf8'))) return null;
  const specFiles = walk(join(stageDir, 'specs'), []).filter((f) => f.endsWith('spec.md'));
  const reqs = specFiles.flatMap((file) =>
    parseSpec(readFileSync(file, 'utf8'), relative(root, file)),
  );
  const scenarioIds = new Set();
  const declaredLayers = new Map();
  for (const req of reqs) {
    for (const scenario of req.scenarios) {
      scenarioIds.add(scenario.id);
      if (scenario.layers) {
        declaredLayers.set(
          scenario.id,
          scenario.layers.filter((layer) => LAYERS.includes(layer)),
        );
      }
    }
  }
  return { reqs, specFiles, scenarioIds, declaredLayers };
}

/**
 * Scenario ids, declared layers and proved (scenario, layer) pairs across every stage that applies,
 * so the global `scripts/spec-coverage.allow.json` is judged against the whole change set instead of
 * one stage at a time (an entry for another stage's scenario is never stale).
 */
export function globalContext(root, byLayer, stages = null) {
  const parsed = listStages(root, stages)
    .map((stage) => parseStage(root, stage))
    .filter((stage) => stage !== null);
  const scenarioIds = new Set();
  const declaredLayers = new Map();
  const provedPairs = new Set();
  for (const stage of parsed) {
    for (const id of stage.scenarioIds) scenarioIds.add(id);
    for (const [id, layers] of stage.declaredLayers) {
      declaredLayers.set(id, layers);
      for (const layer of layers) {
        if ((byLayer.get(layer)?.get(id) ?? []).length > 0) provedPairs.add(`${id}:${layer}`);
      }
    }
  }
  return { scenarioIds, declaredLayers, provedPairs };
}

/**
 * Allowlist entries that no stage of the change set resolves: a scenario that exists in no stage,
 * or a layer that no stage declares. A pair that is now proved is reported by the stage that proves
 * it (with the stage-local message below), so it is skipped here.
 */
export function unresolvedAllowlistGaps(allowed, context) {
  const gaps = [];
  for (const pair of allowed) {
    const [id, layer] = pair.split(':');
    if (context.provedPairs.has(pair)) continue;
    if (!context.scenarioIds.has(id)) {
      gaps.push(`STALE allowlist entry (no such scenario): ${pair}`);
    } else if (!context.declaredLayers.get(id)?.includes(layer)) {
      gaps.push(`STALE allowlist entry (layer not declared): ${pair}`);
    }
  }
  return gaps;
}

/** Checks one stage. Returns { applies, gaps: string[], stats }. */
export function checkStage(root, stage, testsById = collectTests(root), extra = {}) {
  const parsed = parseStage(root, stage);
  if (parsed === null) return { applies: false, gaps: [], stats: null };
  const stageDir = join(root, 'specs', 'changes', stage);

  const gaps = [];
  if (parsed.specFiles.length === 0) gaps.push(`${stage}: no specs/**/spec.md files`);

  const { reqs, scenarioIds, declaredLayers } = parsed;
  const seenReqs = new Set();
  const seenScenarios = new Set();

  for (const req of reqs) {
    if (seenReqs.has(req.id)) gaps.push(`DUPLICATE requirement: ${req.id}`);
    seenReqs.add(req.id);

    const ms = req.items.filter((i) => i.startsWith('M'));
    const ns = req.items.filter((i) => i.startsWith('N'));
    if (ms.length === 0) gaps.push(`MISSING MUST items: ${req.id}`);
    if (ns.length === 0) gaps.push(`MISSING MUST NOT items: ${req.id}`);
    const duplicates = req.items.filter((item, index) => req.items.indexOf(item) !== index);
    for (const dup of new Set(duplicates)) gaps.push(`DUPLICATE item: ${req.id}.${dup}`);
    if (req.scenarios.length === 0) gaps.push(`MISSING scenarios: ${req.id}`);

    const proved = new Set();
    for (const scenario of req.scenarios) {
      if (!scenario.id.startsWith(`${req.id}.S`)) {
        gaps.push(`MISPLACED scenario: ${scenario.id} under ${req.id}`);
      }
      if (seenScenarios.has(scenario.id)) gaps.push(`DUPLICATE scenario: ${scenario.id}`);
      seenScenarios.add(scenario.id);
      if (scenario.proves.length === 0) gaps.push(`MISSING Proves line: ${scenario.id}`);
      if (!scenario.hasGiven || !scenario.hasWhen || !scenario.hasThen) {
        gaps.push(`MISSING Given/When/Then: ${scenario.id}`);
      }
      if (scenario.layers) {
        const unknown = scenario.layers.filter((layer) => !LAYERS.includes(layer));
        for (const layer of unknown) {
          gaps.push(`UNKNOWN layer: ${scenario.id} declares "${layer}"`);
        }
        const known = scenario.layers.filter((layer) => LAYERS.includes(layer));
        if (known.length === 0) gaps.push(`MISSING layers: ${scenario.id}`);
        declaredLayers.set(scenario.id, known);
      }
      for (const item of scenario.proves) {
        if (!req.items.includes(item)) gaps.push(`UNKNOWN item: ${scenario.id} proves ${item}`);
        proved.add(item);
      }
    }
    for (const item of req.items) {
      if (!proved.has(item)) gaps.push(`UNPROVED item: ${req.id}.${item}`);
    }
  }

  for (const id of scenarioIds) {
    if (!declaredLayers.has(id) && !testsById.has(id)) gaps.push(`MISSING test: ${id}`);
  }

  // Layer coverage (docs/spec-standard.md §3): every declared layer needs a scenario-titled test
  // in that layer's documented location. Scenarios without a `Layers:` line keep the any-layer
  // check above, so nothing breaks before the backfill tags them.
  const byLayer = extra.byLayer ?? collectLayerTests(root);
  const { pairs: allowed, gaps: allowlistGaps } = extra.allowlist ?? readLayerAllowlist(root);
  gaps.push(...allowlistGaps);
  let layerChecks = 0;
  const provedPairs = new Set();
  for (const [id, layers] of declaredLayers) {
    for (const layer of layers) {
      layerChecks += 1;
      const files = byLayer.get(layer)?.get(id) ?? [];
      const pair = `${id}:${layer}`;
      if (files.length > 0) {
        provedPairs.add(pair);
        if (allowed.has(pair)) gaps.push(`STALE allowlist entry (now proved): ${pair}`);
        continue;
      }
      if (allowed.has(pair)) continue;
      gaps.push(`MISSING ${layer} test: ${id}`);
    }
  }

  // The allowlist is one global file while this check runs per stage, so only the staleness that
  // this stage cannot decide — an entry whose scenario exists in no stage, or whose layer no stage
  // declares — is judged across the whole change set. A pair this stage now proves is reported
  // above, and `main` runs every stage, so a pair some other stage proves is reported there.
  const context = extra.globalContext ?? globalContext(root, byLayer, extra.stages);
  gaps.push(...unresolvedAllowlistGaps(allowed, context));
  const stagePrefixes = new Set(reqs.map((r) => r.id));
  for (const id of testsById.keys()) {
    const scenario = /^(REQ-[a-z0-9-]+-\d{3})\.S\d+$/.exec(id);
    if (scenario && stagePrefixes.has(scenario[1]) && !scenarioIds.has(id)) {
      gaps.push(`UNKNOWN scenario in tests: ${id} (${testsById.get(id).join(', ')})`);
    }
  }

  let cellCount = 0;
  const designPath = join(stageDir, 'design.md');
  if (!existsSync(designPath)) {
    gaps.push(`MISSING design.md: ${stage}`);
  } else {
    const design = readFileSync(designPath, 'utf8');
    const required = [
      ['state x action section', /state\s*(?:×|x)\s*action/i],
      ['concurrency section', /concurrency/i],
      ['cross-cutting v3 section', /cross-cutting/i],
      ['definitions section', /definitions/i],
    ];
    for (const [name, pattern] of required) {
      if (!sectionOf(design, pattern)) gaps.push(`MISSING design ${name}: ${stage}`);
    }
    const tables = parseStateTables(design) ?? [];
    if (tables.length === 0) gaps.push(`MISSING state tables: ${stage}`);
    for (const table of tables) {
      for (const row of table.rows) {
        const state = row[0] || '(no state)';
        for (let c = 1; c < table.header.length; c += 1) {
          const cell = (row[c] ?? '').trim();
          const where = `${table.title} [${state} × ${table.header[c]}]`;
          cellCount += 1;
          if (cell.length === 0) {
            gaps.push(`EMPTY cell: ${where}`);
            continue;
          }
          if (/^`?n\/a\b/i.test(cell)) continue;
          const ids = cell.match(SCENARIO_ID) ?? [];
          if (ids.length === 0) gaps.push(`CELL without scenario: ${where}`);
          for (const id of ids) {
            if (!scenarioIds.has(id)) gaps.push(`CELL names unknown scenario ${id}: ${where}`);
          }
        }
      }
    }
  }

  return {
    applies: true,
    gaps,
    stats: {
      requirements: reqs.length,
      items: reqs.reduce((n, r) => n + r.items.length, 0),
      scenarios: scenarioIds.size,
      cells: cellCount,
      layerChecks,
      allowedPairs: allowed.size,
    },
  };
}

/**
 * Locked web test files that still locate by CSS class or tag structure.
 * Only `e2e/support/playbook.ts` is left: it is shared Playwright support for the old Playbook UI
 * and is retargeted when the Studio desk Playbook pages land. The list may only shrink — a migrated
 * file is removed in the same change, and any new CSS/structure locator fails the check.
 */
export const CLASS_LOCATOR_ALLOWLIST = ['apps/web/e2e/support/playbook.ts'];

/**
 * The element-identity registries `test-ids.ts` mirrors, one per UI change. The first is the
 * required Channel registry; each further entry is read the same way once its file exists, so a
 * change's keys are checked for parity, usage and duplicates without a code change here. A key is
 * registered by exactly one change, so the union is what `test-ids.ts` must match.
 */
export const UI_ID_REGISTRIES = [
  { name: 'channel', path: join('specs', 'changes', 'channel', 'ui-ids.md') },
  { name: 'series', path: join('specs', 'changes', 'series', 'ui-ids.md') },
  { name: 'playbook', path: join('specs', 'changes', 'playbook', 'ui-ids.md') },
  { name: 'video', path: join('specs', 'changes', 'video', 'ui-ids.md') },
  { name: 'ai-support', path: join('specs', 'changes', 'ai-support', 'ui-ids.md') },
];

const FORBIDDEN_LOCATOR_PATTERNS = [
  /\.locator\(\s*['"`]\.[^'"`]*['"`]/g,
  /\.querySelector(?:All)?\(\s*['"`]\.[^'"`]*['"`]/g,
  /\.getElementsByClassName\(/g,
  /\.closest\(\s*['"`]\.[^'"`]*['"`]/g,
  /\.toHaveClass\(/g,
  /\.locator\(\s*['"`]#[^'"`]*['"`]/g,
  /\.querySelector(?:All)?\(\s*['"`]#[^'"`]*['"`]/g,
  /nth-child/g,
  /\.locator\(\s*['"`][a-zA-Z][a-zA-Z0-9-]*['"`]\s*\)/g,
  /\.querySelector(?:All)?\(\s*['"`][a-zA-Z][a-zA-Z0-9-]*['"`]\s*\)/g,
];

/** Parses the markdown registry table in `specs/changes/channel/ui-ids.md`. */
export function parseUiIdsRegistry(markdown) {
  const keys = new Set();
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue;
    const cells = splitRow(line);
    if (cells.length < 3) continue;
    const rawKey = cells[0].replace(/^`|`$/g, '').trim();
    const rawForm = cells[1].replace(/^`|`$/g, '').trim();
    if (
      !rawKey ||
      rawKey === 'Key' ||
      /^-+$/.test(rawKey) ||
      (rawForm !== 'role+name' && rawForm !== 'testid')
    ) {
      continue;
    }
    keys.add(rawKey);
  }
  return keys;
}

function objectBlockKeys(source, exportName) {
  const startMatch = new RegExp(`export\\s+const\\s+${exportName}\\s*=\\s*\\{`).exec(source);
  if (!startMatch) return [];
  let depth = 0;
  let quote = '';
  let end = -1;
  const openIndex = startMatch.index + startMatch[0].length - 1;
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return [];
  const body = source.slice(openIndex + 1, end);
  const keys = [];
  for (const line of body.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_$]+)\s*:/.exec(line);
    if (match) keys.push(match[1]);
  }
  return keys;
}

/** Parses `TID` and `UI` keys from `apps/web/src/shared/ui/lib/test-ids.ts`. */
export function parseTestIdsModule(source) {
  return new Set([...objectBlockKeys(source, 'TID'), ...objectBlockKeys(source, 'UI')]);
}

/** Returns forbidden CSS/structure locator matches in one test file. */
export function findForbiddenLocators(source) {
  const matches = [];
  for (const pattern of FORBIDDEN_LOCATOR_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags);
    for (const match of source.matchAll(re)) {
      matches.push(match[0]);
    }
  }
  return matches;
}

function collectWebTestFiles(root) {
  const files = [];
  const e2eDir = join(root, 'apps', 'web', 'e2e');
  for (const file of walk(e2eDir, [])) {
    if (/\.(?:ts|tsx)$/.test(file)) files.push(file);
  }
  const srcDir = join(root, 'apps', 'web', 'src');
  for (const file of walk(srcDir, [])) {
    if (/\.(?:test|stories)\.(?:ts|tsx)$/.test(file)) files.push(file);
  }
  return files;
}

/**
 * Checks ui-ids.md <-> test-ids.ts parity, unused test-ids.ts keys, and forbidden CSS/structure
 * locators in `apps/web` tests.
 *
 * `test-ids.ts` is one module for every UI change, so it mirrors the union of the identity
 * registries: Channel's is required, and each further change's registry (Series) is read the same
 * way once it exists. A key may be registered by exactly one change — the same identity is never
 * declared twice, so a shared key is reported once.
 */
export function checkUiIds(root, { allowlist = CLASS_LOCATOR_ALLOWLIST } = {}) {
  const registryPaths = UI_ID_REGISTRIES.map((registry) => ({
    name: registry.name,
    path: join(root, registry.path),
  }));
  const testIdsPath = join(root, 'apps', 'web', 'src', 'shared', 'ui', 'lib', 'test-ids.ts');
  const present = registryPaths.filter((registry) => existsSync(registry.path));
  const hasTestIds = existsSync(testIdsPath);
  const gaps = [];

  if (present.length === 0 && !hasTestIds) {
    return { applies: false, gaps };
  }
  const required = registryPaths[0];
  if (!existsSync(required.path)) {
    gaps.push(`MISSING ${UI_ID_REGISTRIES[0].path.split(sep).join('/')}`);
    return { applies: true, gaps };
  }
  if (!hasTestIds) {
    gaps.push('MISSING apps/web/src/shared/ui/lib/test-ids.ts');
    return { applies: true, gaps };
  }

  const registryKeys = new Set();
  for (const registry of present) {
    for (const key of parseUiIdsRegistry(readFileSync(registry.path, 'utf8'))) {
      registryKeys.add(key);
    }
  }
  const testIdsKeys = parseTestIdsModule(readFileSync(testIdsPath, 'utf8'));

  for (const key of registryKeys) {
    if (!testIdsKeys.has(key)) {
      gaps.push(`MISSING test-ids.ts key for ui-ids.md: ${key}`);
    }
  }
  for (const key of testIdsKeys) {
    if (!registryKeys.has(key)) {
      gaps.push(`EXTRA test-ids.ts key not in ui-ids.md: ${key}`);
    }
  }

  const webTestFiles = collectWebTestFiles(root);
  const usedKeys = new Set();
  const allowSet = new Set(allowlist);
  const foundFiles = new Set();

  for (const file of webTestFiles) {
    const rel = relative(root, file).replace(/\\/g, '/');
    foundFiles.add(rel);
    const source = readFileSync(file, 'utf8');
    for (const key of testIdsKeys) {
      if (new RegExp(`\\b(?:TID|UI)\\.${key}\\b`).test(source)) {
        usedKeys.add(key);
      }
    }
    const forbidden = findForbiddenLocators(source);
    if (forbidden.length > 0 && !allowSet.has(rel)) {
      gaps.push(`FORBIDDEN CSS/structure locator in ${rel}: ${forbidden[0]}`);
    } else if (forbidden.length === 0 && allowSet.has(rel)) {
      gaps.push(`STALE class-locator allowlist entry (now clean): ${rel}`);
    }
  }

  for (const allowedFile of allowSet) {
    if (!foundFiles.has(allowedFile)) {
      gaps.push(`STALE class-locator allowlist entry (file missing): ${allowedFile}`);
    }
  }

  for (const key of testIdsKeys) {
    if (!usedKeys.has(key)) {
      gaps.push(`UNUSED test-ids.ts key: ${key}`);
    }
  }

  return { applies: true, gaps };
}

/**
 * Parses every ⛔ blocker item and every `CH-*` manual charter heading from `docs/ui-checklist.md`.
 */
export function parseUiChecklist(markdown) {
  const items = [];
  const charters = new Set();
  for (const line of markdown.split(/\r?\n/)) {
    const charterMatch = CHARTER_HEADING.exec(line);
    if (charterMatch) {
      charters.add(charterMatch[1]);
      continue;
    }
    const blockerMatch = CHECKLIST_BLOCKER_LINE.exec(line);
    if (!blockerMatch) continue;
    const id = blockerMatch[1];
    const body = blockerMatch[2];
    const modeMatch = CHECKLIST_MODE_TAG.exec(body);
    items.push({
      id,
      mode: modeMatch ? modeMatch[1].toLowerCase() : null,
      target: modeMatch ? modeMatch[2].trim() : null,
    });
  }
  return { items, charters };
}

/** Collects `[UIC-<id>]` tags from non-skipped `it`/`test` titles in one test file. */
export function extractChecklistIds(source) {
  const ids = new Set();
  for (const match of source.matchAll(TEST_CALL)) {
    const modifiers = match[2] ?? '';
    if (/\.(?:skip|todo)\b/.test(modifiers) || /skipIf/.test(modifiers)) continue;
    const title = match[4];
    for (const tag of title.matchAll(CHECKLIST_TAG)) {
      ids.add(tag[1]);
    }
  }
  return ids;
}

/** Maps `UIC-<id>` -> list of web test/story files carrying that tag. */
export function collectWebChecklistTests(root) {
  const byId = new Map();
  const add = (id, rel) => {
    const list = byId.get(id) ?? [];
    if (!list.includes(rel)) list.push(rel);
    byId.set(id, list);
  };
  for (const file of collectWebTestFiles(root)) {
    const rel = relative(root, file).replace(/\\/g, '/');
    const source = readFileSync(file, 'utf8');
    if (/\.stories\.(?:[cm]?[jt]sx?)$/.test(file)) {
      const parsed = parseStories(source);
      for (const tag of (parsed.title ?? '').matchAll(CHECKLIST_TAG)) add(tag[1], rel);
      for (const story of parsed.stories) {
        for (const text of story.texts) {
          for (const tag of text.matchAll(CHECKLIST_TAG)) add(tag[1], rel);
        }
      }
      continue;
    }
    if (!/\.(?:spec|test|scenarios\.test)\.(?:[cm]?[jt]sx?)$/.test(file)) continue;
    for (const id of extractChecklistIds(source)) add(id, rel);
  }
  return byId;
}

/**
 * Checks `docs/ui-checklist.md` blocker coverage:
 *   - every ⛔ item is tagged `(`auto: ...`)` or `(`manual: CH-...`)`;
 *   - every `manual:` charter id exists in the checklist's Manual Charters section;
 *   - every `auto:` ⛔ item has at least one web test or story tagged `[UIC-<id>]`.
 */
export function checkUiChecklist(root) {
  const checklistPath = join(root, 'docs', 'ui-checklist.md');
  if (!existsSync(checklistPath)) {
    return { applies: false, gaps: [], stats: null };
  }
  const { items, charters } = parseUiChecklist(readFileSync(checklistPath, 'utf8'));
  const coveredById = collectWebChecklistTests(root);
  const gaps = [];
  let autoCount = 0;
  let manualCount = 0;
  let coveredAuto = 0;

  for (const item of items) {
    const tag = `UIC-${item.id}`;
    if (!item.mode) {
      gaps.push(`UNTAGGED checklist blocker: ${tag} (tag auto: <oracle> or manual: <charter>)`);
      continue;
    }
    if (item.mode === 'manual') {
      manualCount += 1;
      const charterIds = [...item.target.matchAll(/\bCH-[A-Z0-9-]+\b/g)].map((m) => m[0]);
      if (charterIds.length === 0) {
        gaps.push(`MISSING manual charter id for ${tag}: ${item.target}`);
      } else {
        for (const charterId of charterIds) {
          if (!charters.has(charterId)) {
            gaps.push(`MISSING manual charter ${charterId} in docs/ui-checklist.md: ${tag}`);
          }
        }
      }
      continue;
    }
    autoCount += 1;
    const files = coveredById.get(tag) ?? [];
    if (files.length === 0) {
      gaps.push(`MISSING web test for auto checklist item: ${tag} (${item.target})`);
    } else {
      coveredAuto += 1;
    }
  }

  return {
    applies: true,
    gaps,
    stats: {
      blockers: items.length,
      auto: autoCount,
      manual: manualCount,
      covered: coveredAuto,
    },
  };
}

export function main(argv = process.argv.slice(2), root = process.cwd()) {
  const stages = listStages(root, argv.length > 0 ? argv : null);
  const testsById = collectTests(root);
  const byLayer = collectLayerTests(root);
  const allowlist = readLayerAllowlist(root);
  // The layer allowlist is one file for every stage, so resolve its context across ALL stages of the
  // change set (even when the command line narrows which stages are checked) and judge staleness
  // once across that set instead of once per stage.
  const context = globalContext(root, byLayer);
  let failed = false;
  for (const stage of stages) {
    const result = checkStage(root, stage, testsById, {
      byLayer,
      allowlist,
      globalContext: context,
    });
    if (!result.applies) {
      console.log(`spec-coverage: ${stage}: skipped (no 'Standard: v1' in proposal.md)`);
      continue;
    }
    const { requirements, items, scenarios, cells, layerChecks, allowedPairs } = result.stats;
    if (result.gaps.length === 0) {
      console.log(
        `spec-coverage: ${stage}: ok (${requirements} REQs, ${items} M/N items, ${scenarios} scenarios, ${cells} state cells, ${layerChecks} layer checks, ${allowedPairs} allowlisted)`,
      );
    } else {
      failed = true;
      console.log(`spec-coverage: ${stage}: ${result.gaps.length} gap(s)`);
      for (const gap of result.gaps) console.log(`  ${gap}`);
    }
  }
  const uiIdsResult = checkUiIds(root);
  if (uiIdsResult.applies) {
    if (uiIdsResult.gaps.length === 0) {
      console.log('spec-coverage: ui-ids: ok');
    } else {
      failed = true;
      console.log(`spec-coverage: ui-ids: ${uiIdsResult.gaps.length} gap(s)`);
      for (const gap of uiIdsResult.gaps) console.log(`  ${gap}`);
    }
  }
  const uiChecklistResult = checkUiChecklist(root);
  if (uiChecklistResult.applies) {
    const { auto, manual, covered } = uiChecklistResult.stats;
    if (uiChecklistResult.gaps.length === 0) {
      console.log(
        `spec-coverage: ui-checklist: ok (${covered}/${auto} auto covered, ${manual} manual)`,
      );
    } else {
      failed = true;
      console.log(`spec-coverage: ui-checklist: ${uiChecklistResult.gaps.length} gap(s)`);
      for (const gap of uiChecklistResult.gaps) console.log(`  ${gap}`);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
