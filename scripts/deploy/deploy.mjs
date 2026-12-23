#!/usr/bin/env node
/* global process, fetch, setTimeout */
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const DEFAULT_BRANCHES = {
  dev: 'develop',
  stg: 'release/4.0',
  staging: 'release/4.0',
};

function log(message) {
  process.stdout.write(`[deploy] ${message}\n`);
}

function logError(message) {
  process.stderr.write(`[deploy] ${message}\n`);
}

function parseArgs(argv) {
  let envName = null;
  let envFile = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--env-file' && argv[i + 1]) {
      envFile = argv[i + 1];
      i += 1;
    } else if (!arg.startsWith('-') && !envName) {
      envName = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!envName) {
    throw new Error('Usage: node scripts/deploy/deploy.mjs <env> [--env-file <path>]');
  }
  return { envName, envFile };
}

function parseEnvFile(filePath) {
  const raw = readFileSync(filePath, 'utf8');
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function runCmd(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    env: options.env ?? process.env,
    cwd: options.cwd,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (!options.allowFail && res.status !== 0) {
    const detail = (res.stderr || res.stdout || '').trim();
    throw new Error(`${cmd} ${args.join(' ')} failed (${res.status}): ${detail}`);
  }
  return res;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function acquireLock(lockPath) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeFileSync(fd, `${process.pid}\n`);
      closeSync(fd);
      return true;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      let existingPid;
      try {
        existingPid = Number.parseInt(readFileSync(lockPath, 'utf8').trim(), 10);
      } catch {
        // Lock removed concurrently; retry once.
        continue;
      }
      if (isPidAlive(existingPid)) return false;
      try {
        unlinkSync(lockPath);
      } catch {
        // Ignore race on stale lock removal.
      }
    }
  }
  return false;
}

function readJsonIfExists(filePath, fallback = null) {
  if (!existsSync(filePath)) return fallback;
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, data) {
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function ensureRepo(repoDir, repoUrl, branch) {
  if (!existsSync(join(repoDir, '.git'))) {
    runCmd('git', ['clone', '--origin', 'origin', repoUrl, repoDir]);
  }
  runCmd('git', ['-C', repoDir, 'fetch', '--prune', 'origin', branch]);
}

function pickDeployableCommit(repoDir, githubRepo, branch, ghToken) {
  const revList = runCmd('git', ['-C', repoDir, 'rev-list', '--max-count=30', `origin/${branch}`])
    .stdout.trim()
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (revList.length === 0) return null;

  const ghEnv = { ...process.env };
  if (ghToken) ghEnv.GH_TOKEN = ghToken;

  const ghOut = runCmd(
    'gh',
    [
      'run',
      'list',
      '--repo',
      githubRepo,
      '--workflow',
      'ci.yml',
      '--branch',
      branch,
      '--event',
      'push',
      '--status',
      'success',
      '--limit',
      '30',
      '--json',
      'headSha,conclusion,databaseId,event',
    ],
    { env: ghEnv },
  ).stdout.trim();

  const runs = ghOut ? JSON.parse(ghOut) : [];
  const passedPushShas = new Set(
    runs
      .filter((run) => run.conclusion === 'success' && (!run.event || run.event === 'push'))
      .map((run) => run.headSha),
  );

  for (const sha of revList) {
    if (passedPushShas.has(sha)) return sha;
  }
  return null;
}

function ensureImage(envName, repoDir, commit, tree) {
  const targetImage = `aio-${envName}:${tree}`;
  const existing = runCmd('docker', ['image', 'inspect', targetImage], { allowFail: true });
  if (existing.status === 0) {
    log(`reusing image ${targetImage}`);
    return targetImage;
  }

  const labeled = runCmd(
    'docker',
    ['images', '--filter', `label=dev.aio.tree=${tree}`, '--format', '{{.Repository}}:{{.Tag}}'],
    { allowFail: true },
  )
    .stdout.trim()
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.includes('<none>'));

  if (labeled.length > 0) {
    log(`tagging existing tree image ${labeled[0]} as ${targetImage}`);
    runCmd('docker', ['tag', labeled[0], targetImage]);
    return targetImage;
  }

  log(`building ${targetImage} from ${commit.slice(0, 12)}`);
  runCmd('git', ['-C', repoDir, 'checkout', '--detach', commit]);
  runCmd('docker', [
    'build',
    '--label',
    `dev.aio.tree=${tree}`,
    '--label',
    `dev.aio.env=${envName}`,
    '-t',
    targetImage,
    repoDir,
  ]);
  return targetImage;
}

function dumpPostgresIfRunning({ project, composeFile, envFile, dumpsDir, envName, prevTree, pgUser, pgDb, composeEnv }) {
  const running = runCmd(
    'docker',
    [
      'compose',
      '-p',
      project,
      '-f',
      composeFile,
      '--env-file',
      envFile,
      'ps',
      '--status',
      'running',
      '--services',
    ],
    { env: composeEnv, allowFail: true },
  )
    .stdout.trim()
    .split('\n')
    .map((s) => s.trim());

  if (!running.includes('postgres')) return null;

  mkdirSync(dumpsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const dumpPath = join(dumpsDir, `${envName}-${stamp}-${prevTree || 'initial'}.sql`);
  log(`taking pre-migration Postgres dump -> ${dumpPath}`);
  const dumpRes = runCmd(
    'docker',
    [
      'compose',
      '-p',
      project,
      '-f',
      composeFile,
      '--env-file',
      envFile,
      'exec',
      '-T',
      'postgres',
      'pg_dump',
      '-U',
      pgUser,
      '-d',
      pgDb,
    ],
    { env: composeEnv },
  );
  writeFileSync(dumpPath, dumpRes.stdout);
  return dumpPath;
}

function composeUp({ project, composeFile, envFile, appImage, versionFile, baseEnv }) {
  runCmd(
    'docker',
    ['compose', '-p', project, '-f', composeFile, '--env-file', envFile, 'up', '-d', '--remove-orphans'],
    {
      env: {
        ...baseEnv,
        APP_IMAGE: appImage,
        VERSION_FILE: versionFile,
      },
    },
  );
}

async function waitForHealth({ port, expectedTree, timeoutMs, intervalMs }) {
  const healthUrl = `http://127.0.0.1:${port}/health`;
  const versionUrl = `http://127.0.0.1:${port}/version.json`;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    try {
      const [healthRes, versionRes] = await Promise.all([fetch(healthUrl), fetch(versionUrl)]);
      if (healthRes.ok && versionRes.ok) {
        const version = await versionRes.json();
        if (version?.tree === expectedTree) return true;
      }
    } catch {
      // Retry until deadline.
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

function pruneEnvironment({ envName, liveTree, stateDir, dumpsDir, keepImages, keepDumps }) {
  const historyPath = join(stateDir, 'history.json');
  const prevHistory = readJsonIfExists(historyPath, []);
  const history = [liveTree, ...prevHistory.filter((t) => t !== liveTree)];
  writeJson(historyPath, history);

  const keepTrees = new Set(history.slice(0, keepImages));
  keepTrees.add(liveTree);

  const imageRepo = `aio-${envName}`;
  const listed = runCmd('docker', ['images', '--format', '{{.Repository}}:{{.Tag}}', imageRepo], {
    allowFail: true,
  })
    .stdout.trim()
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${imageRepo}:`) && !line.endsWith(':<none>'));

  const staleImages = listed.filter((ref) => {
    const tag = ref.slice(`${imageRepo}:`.length);
    return !keepTrees.has(tag);
  });

  if (staleImages.length > 0) {
    log(`pruning ${staleImages.length} old image(s) for ${envName}: ${staleImages.join(', ')}`);
    runCmd('docker', ['rmi', ...staleImages], { allowFail: true });
  }

  if (existsSync(dumpsDir)) {
    const envDumps = readdirSync(dumpsDir)
      .filter((name) => name.startsWith(`${envName}-`) && name.endsWith('.sql'))
      .sort()
      .reverse();
    const staleDumps = envDumps.slice(keepDumps);
    for (const file of staleDumps) {
      unlinkSync(join(dumpsDir, file));
    }
    if (staleDumps.length > 0) {
      log(`pruning ${staleDumps.length} old dump(s) for ${envName}`);
    }
  }
}

async function main() {
  const { envName, envFile: cliEnvFile } = parseArgs(process.argv.slice(2));
  const envFile = resolve(
    cliEnvFile ?? process.env.DEPLOY_ENV_FILE ?? join(homedir(), '.config/aio', `${envName}.env`),
  );

  if (!existsSync(envFile)) {
    throw new Error(`Env file not found: ${envFile}`);
  }

  const fileVars = parseEnvFile(envFile);
  const cfg = { ...fileVars, ...process.env };

  const project = cfg.COMPOSE_PROJECT_NAME || `aio-${envName}`;
  const branch = cfg.DEPLOY_BRANCH || DEFAULT_BRANCHES[envName];
  if (!branch) {
    throw new Error(`DEPLOY_BRANCH must be set for environment "${envName}"`);
  }
  const repoUrl = cfg.DEPLOY_REPO_URL;
  const githubRepo = cfg.DEPLOY_GITHUB_REPO;
  const webPort = cfg.WEB_PUBLISH_PORT;
  if (!repoUrl || !githubRepo || !webPort) {
    throw new Error('DEPLOY_REPO_URL, DEPLOY_GITHUB_REPO, and WEB_PUBLISH_PORT are required');
  }

  const stateDir = resolve(cfg.DEPLOY_STATE_DIR || join(homedir(), '.local/share/aio-deploy', envName));
  const repoDir = join(stateDir, 'repo');
  const dumpsDir = join(stateDir, 'dumps');
  const versionFile = join(stateDir, 'version.json');
  const lockPath = join(stateDir, 'deploy.lock');

  const keepImages = Number.parseInt(cfg.DEPLOY_KEEP_IMAGES || '5', 10);
  const keepDumps = Number.parseInt(cfg.DEPLOY_KEEP_DUMPS || '5', 10);
  const healthTimeoutMs = Number.parseInt(cfg.DEPLOY_HEALTH_TIMEOUT_MS || '60000', 10);
  const healthIntervalMs = Number.parseInt(cfg.DEPLOY_HEALTH_INTERVAL_MS || '1000', 10);

  mkdirSync(stateDir, { recursive: true });
  if (!acquireLock(lockPath)) {
    return;
  }

  try {
    ensureRepo(repoDir, repoUrl, branch);
    const targetCommit = pickDeployableCommit(repoDir, githubRepo, branch, cfg.GH_TOKEN);
    if (!targetCommit) return;

    const targetTree = runCmd('git', ['-C', repoDir, 'rev-parse', `${targetCommit}^{tree}`]).stdout.trim();
    const prevVersion = readJsonIfExists(versionFile, null);
    if (prevVersion?.tree === targetTree) {
      return;
    }

    const targetImage = ensureImage(envName, repoDir, targetCommit, targetTree);
    const composeFile = join(repoDir, 'docker-compose.deploy.yml');
    const composeEnv = {
      ...process.env,
      ...fileVars,
      APP_IMAGE: targetImage,
      VERSION_FILE: versionFile,
    };

    dumpPostgresIfRunning({
      project,
      composeFile,
      envFile,
      dumpsDir,
      envName,
      prevTree: prevVersion?.tree ?? 'initial',
      pgUser: cfg.POSTGRES_USER || 'app',
      pgDb: cfg.POSTGRES_DB || 'app',
      composeEnv,
    });

    const nextVersion = {
      env: envName,
      branch,
      commit: targetCommit,
      tree: targetTree,
      deployedAt: new Date().toISOString(),
    };
    writeJson(versionFile, nextVersion);

    log(`deploying ${targetImage} (commit ${targetCommit.slice(0, 12)}) to ${project}`);
    let healthy = false;
    try {
      composeUp({
        project,
        composeFile,
        envFile,
        appImage: targetImage,
        versionFile,
        baseEnv: { ...process.env, ...fileVars },
      });

      healthy = await waitForHealth({
        port: webPort,
        expectedTree: targetTree,
        timeoutMs: healthTimeoutMs,
        intervalMs: healthIntervalMs,
      });
    } catch (err) {
      logError(`deploy startup failed for ${targetImage}: ${err.message}`);
      healthy = false;
    }

    if (!healthy) {
      logError(`health check failed for ${targetImage} on 127.0.0.1:${webPort}`);
      if (prevVersion?.tree) {
        const prevImage = `aio-${envName}:${prevVersion.tree}`;
        logError(
          `rolling back to ${prevImage}; note: the database schema is NOT rolled back (migrations are expand/contract)`,
        );
        writeJson(versionFile, prevVersion);
        composeUp({
          project,
          composeFile,
          envFile,
          appImage: prevImage,
          versionFile,
          baseEnv: { ...process.env, ...fileVars },
        });
        await waitForHealth({
          port: webPort,
          expectedTree: prevVersion.tree,
          timeoutMs: healthTimeoutMs,
          intervalMs: healthIntervalMs,
        });
      }
      process.exitCode = 1;
      return;
    }

    log(`deployed ${targetImage} successfully`);
    pruneEnvironment({ envName, liveTree: targetTree, stateDir, dumpsDir, keepImages, keepDumps });
  } finally {
    try {
      unlinkSync(lockPath);
    } catch {
      // Ignore if already removed.
    }
  }
}

await main();
