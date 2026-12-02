#!/usr/bin/env node
/* global process, console */
/**
 * Seeded-fault test-strength harness (`specs/changes/channel/test-list.md`).
 *
 * Re-introduces each of the 8 known entity-UI escapes one at a time, runs the targeted regression
 * guard in `apps/web/e2e/channels-quality.spec.ts`, and asserts that the suite FAILS for every
 * fault (caught = pass, survived = fail).
 *
 * Isolation & git hygiene (no `git worktree`, no `git stash`):
 *   - Copies every file touched by the patch into a temporary backup directory under `os.tmpdir()`.
 *   - Applies the patch in place with `git apply`.
 *   - Runs Playwright (`--workers=1`) against the active isolation slot (`E2E_*` env vars).
 *   - Restores every touched file byte-for-byte from the `$TMPDIR` backup in `finally` (and on
 *     `SIGINT`/`SIGTERM`), deletes the backup directory, and verifies `git status --short` is
 *     unchanged.
 *
 * Usage:
 *   pnpm test:seeded-faults
 *   node scripts/seeded-faults/run.mjs [--only <fault-id>]
 */

import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../..');

const FAULTS = [
  {
    id: '01-status-popover-mouseleave',
    patch: '01-status-popover-mouseleave.patch',
    description: 'EntityStatusBadge raw onMouseLeave (breaks hover-across and touch tap pinning)',
    grep: 'EntityStatusBadge Setup refusal Popover',
  },
  {
    id: '02-modal-close-button-28px',
    patch: '02-modal-close-button-28px.patch',
    description: 'EditChannelModal stock 28px Modal.CloseButton duplicating Cancel',
    grep: 'EditChannelModal passes size, touch-target',
  },
  {
    id: '03-description-no-wrap',
    patch: '03-description-no-wrap.patch',
    description: 'DescriptionCard without wrapAnywhere on unbroken URLs',
    grep: 'DescriptionCard Collapse boundaries',
  },
  {
    id: '04-outputs-card-no-compact',
    patch: '04-outputs-card-no-compact.patch',
    description: 'OutputPlanCard without compact timeline density (> 900px at 1440x900)',
    grep: 'DescriptionCard Collapse boundaries',
  },
  {
    id: '05-missing-review-map-anchor',
    patch: '05-missing-review-map-anchor.patch',
    description: 'OutputPlanCard missing id="outputs-review-map" anchor target',
    grep: 'ActivityZone is absent when idle and resolves #outputs-review-map',
  },
  {
    id: '06-toasts-bottom-right',
    patch: '06-toasts-bottom-right.patch',
    description: 'ToastProvider default bottom-right position covering EditChannelModal footer',
    grep: 'Saving EditChannelModal keeps toasts clear of modal footer',
  },
  {
    id: '07-channel-card-hovercard-no-wrap',
    patch: '07-channel-card-hovercard-no-wrap.patch',
    description: 'ChannelCard HoverCard fixed 360px width without wrap overflowing 320px viewport',
    grep: 'ChannelCard description HoverCard fits viewport',
  },
  {
    id: '08-drag-drop-race',
    patch: '08-drag-drop-race.patch',
    description: 'OutputPlanCard stock useMouseSensor dropping queued move on fast mouseup',
    grep: 'OutputPlanCard fast single-frame pointer drag',
  },
];

/** Extracts repo-relative file paths touched by a unified diff (`+++ b/<path>`). */
function touchedFilesOf(patchPath) {
  const content = readFileSync(patchPath, 'utf8');
  const files = new Set();
  for (const line of content.split(/\r?\n/)) {
    const match = /^\+\+\+\s+b\/(.+)$/.exec(line);
    if (match && match[1] !== '/dev/null') {
      files.add(match[1].trim());
    }
  }
  return [...files];
}

/** Resolves `DATABASE_URL` from env, `.env`, or `.env.example` (never touching the `app` DB). */
function resolveDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const candidate of ['.env', '.env.example']) {
    const full = join(REPO_ROOT, candidate);
    if (!existsSync(full)) continue;
    for (const raw of readFileSync(full, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('=');
      if (idx > 0 && line.slice(0, idx).trim() === 'DATABASE_URL') {
        return line.slice(idx + 1).trim();
      }
    }
  }
  return undefined;
}

function gitStatusShort() {
  return execFileSync('git', ['status', '--short'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
}

/** Extracts the first diagnostic oracle or assertion line from Playwright output. */
function summarizeFailure(output) {
  const lines = output.split(/\r?\n/);
  const interesting = lines.find(
    (line) =>
      line.includes('[oracle:') ||
      line.includes('Error: expect(') ||
      line.includes('Expected:') ||
      line.includes('Expected substring:'),
  );
  return interesting ? interesting.trim().slice(0, 140) : 'suite exited non-zero';
}

let activeRestore = null;

function handleSignal(signal) {
  console.error(`\n[seeded-faults] caught ${signal}; restoring patched files…`);
  if (activeRestore) {
    try {
      activeRestore();
    } catch (err) {
      console.error(`[seeded-faults] restore error: ${err.message}`);
    }
  }
  process.exit(130);
}

process.on('SIGINT', () => handleSignal('SIGINT'));
process.on('SIGTERM', () => handleSignal('SIGTERM'));

function parseOnlyArg(argv) {
  const idx = argv.indexOf('--only');
  if (idx === -1) return null;
  return argv[idx + 1] ?? null;
}

function main() {
  const only = parseOnlyArg(process.argv.slice(2));
  const selected = only ? FAULTS.filter((f) => f.id === only) : FAULTS;
  if (selected.length === 0) {
    console.error(`[seeded-faults] unknown fault id: ${only}`);
    process.exit(1);
  }

  const databaseUrl = resolveDatabaseUrl();
  const childEnv = {
    ...process.env,
    ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}),
  };

  const baselineStatus = gitStatusShort();
  const startedAll = Date.now();
  const results = [];

  console.log(
    `[seeded-faults] running ${selected.length} seeded fault(s) against apps/web/e2e/channels-quality.spec.ts`,
  );

  for (const fault of selected) {
    const patchPath = join(HERE, fault.patch);
    const touched = touchedFilesOf(patchPath);
    if (touched.length === 0) {
      throw new Error(`Patch ${fault.patch} touches no files`);
    }

    const backupDir = mkdtempSync(join(tmpdir(), `aio-seeded-fault-${fault.id}-`));
    const restore = () => {
      for (const rel of touched) {
        const backupFile = join(backupDir, rel);
        if (existsSync(backupFile)) {
          copyFileSync(backupFile, join(REPO_ROOT, rel));
        }
      }
      rmSync(backupDir, { recursive: true, force: true });
      activeRestore = null;
    };

    for (const rel of touched) {
      const dst = join(backupDir, rel);
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(join(REPO_ROOT, rel), dst);
    }
    activeRestore = restore;

    const started = Date.now();
    let caught;
    let detail;

    try {
      execFileSync('git', ['apply', patchPath], { cwd: REPO_ROOT, stdio: 'pipe' });

      const run = spawnSync(
        'pnpm',
        [
          '--filter',
          '@aio/web',
          'exec',
          'playwright',
          'test',
          'e2e/channels-quality.spec.ts',
          '--workers=1',
          '--grep',
          fault.grep,
        ],
        {
          cwd: REPO_ROOT,
          env: childEnv,
          encoding: 'utf8',
          maxBuffer: 20 * 1024 * 1024,
        },
      );

      const combined = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
      if (run.status !== 0) {
        caught = true;
        detail = summarizeFailure(combined);
      } else {
        caught = false;
        detail = 'SURVIVED — targeted suite exited 0 despite seeded fault!';
      }
    } finally {
      restore();
    }

    const diffAfter = execFileSync('git', ['diff', '--name-only', '--', ...touched], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
    if (diffAfter.length > 0) {
      throw new Error(`Failed to restore clean files after ${fault.id}: ${diffAfter}`);
    }

    const elapsedSec = ((Date.now() - started) / 1000).toFixed(1);
    results.push({ ...fault, caught, elapsedSec, detail });
    console.log(
      `  [${caught ? 'CAUGHT' : 'SURVIVED'}] ${fault.id} (${elapsedSec}s) — ${detail}`,
    );
  }

  const finalStatus = gitStatusShort();
  if (finalStatus !== baselineStatus) {
    console.error(
      `[seeded-faults] git status changed during run!\nBefore:\n${baselineStatus}\nAfter:\n${finalStatus}`,
    );
    process.exit(1);
  }

  const totalSec = ((Date.now() - startedAll) / 1000).toFixed(1);
  const caughtCount = results.filter((r) => r.caught).length;
  console.log(
    `\n[seeded-faults] summary: ${caughtCount}/${results.length} faults caught in ${totalSec}s (git status verified clean)`,
  );

  if (caughtCount !== results.length) {
    process.exit(1);
  }
}

main();
