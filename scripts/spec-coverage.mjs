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
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REQ_HEADING = /^###\s+(REQ-[a-z0-9-]+-\d{3})\b.*$/gm;
const SCENARIO_HEADING = /^####\s+Scenario\s+(REQ-[a-z0-9-]+-\d{3}\.S\d+)\s*:.*$/gm;
const ITEM_LINE = /^\s*[-*]\s+\*{0,2}([MN]\d+)\*{0,2}[.:)]\s+\S/;
const PROVES_LINE = /Proves\**\s*:?\s*\**\s*:?\s*(.+)$/m;
const SCENARIO_ID = /REQ-[a-z0-9-]+-\d{3}\.S\d+/g;
const TEST_CALL =
  /\b(it|test)((?:\.(?:only|concurrent|fails|sequential|skip|todo|skipIf\([^)]*\)|runIf\([^)]*\)))*)\(\s*(['"`])((?:\\.|(?!\3)[\s\S])*?)\3/g;
const LEADING_IDS = /^((?:\s*\[[^\]]+\])+)/;
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo']);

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
      scenarios.push({
        id: sMatch[1],
        proves: proves ? [...proves[1].matchAll(/\b([MN]\d+)\b/g)].map((m) => m[1]) : [],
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

/** Checks one stage. Returns { applies, gaps: string[], stats }. */
export function checkStage(root, stage, testsById = collectTests(root)) {
  const stageDir = join(root, 'specs', 'changes', stage);
  const proposalPath = join(stageDir, 'proposal.md');
  if (!existsSync(proposalPath) || !hasStandardV1(readFileSync(proposalPath, 'utf8'))) {
    return { applies: false, gaps: [], stats: null };
  }

  const gaps = [];
  const specFiles = walk(join(stageDir, 'specs'), []).filter((f) => f.endsWith('spec.md'));
  if (specFiles.length === 0) gaps.push(`${stage}: no specs/**/spec.md files`);

  const reqs = specFiles.flatMap((file) =>
    parseSpec(readFileSync(file, 'utf8'), relative(root, file)),
  );
  const scenarioIds = new Set();
  const seenReqs = new Set();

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
      if (scenarioIds.has(scenario.id)) gaps.push(`DUPLICATE scenario: ${scenario.id}`);
      scenarioIds.add(scenario.id);
      if (scenario.proves.length === 0) gaps.push(`MISSING Proves line: ${scenario.id}`);
      if (!scenario.hasGiven || !scenario.hasWhen || !scenario.hasThen) {
        gaps.push(`MISSING Given/When/Then: ${scenario.id}`);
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
    if (!testsById.has(id)) gaps.push(`MISSING test: ${id}`);
  }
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
    },
  };
}

export function main(argv = process.argv.slice(2), root = process.cwd()) {
  const changesDir = join(root, 'specs', 'changes');
  const stages =
    argv.length > 0
      ? argv
      : existsSync(changesDir)
        ? readdirSync(changesDir).filter((d) => statSync(join(changesDir, d)).isDirectory())
        : [];
  const testsById = collectTests(root);
  let failed = false;
  for (const stage of stages) {
    const result = checkStage(root, stage, testsById);
    if (!result.applies) {
      console.log(`spec-coverage: ${stage}: skipped (no 'Standard: v1' in proposal.md)`);
      continue;
    }
    const { requirements, items, scenarios, cells } = result.stats;
    if (result.gaps.length === 0) {
      console.log(
        `spec-coverage: ${stage}: ok (${requirements} REQs, ${items} M/N items, ${scenarios} scenarios, ${cells} state cells)`,
      );
    } else {
      failed = true;
      console.log(`spec-coverage: ${stage}: ${result.gaps.length} gap(s)`);
      for (const gap of result.gaps) console.log(`  ${gap}`);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
