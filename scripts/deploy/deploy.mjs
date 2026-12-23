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

const TRUSTED_ENV_REPOS = ['aio-dev', 'aio-stg'];
const REQUIRED_RUNNING_SERVICES = ['postgres', 'redis', 'api', 'worker', 'web'];
const DOCKER_HOST_ENV_KEYS = ['PATH', 'HOME', 'USER', 'XDG_RUNTIME_DIR', 'DOCKER_HOST', 'DOCKER_CONFIG'];

function buildComposeEnv(fileVars, appImage, versionFile) {
  const clean = {};
  for (const key of DOCKER_HOST_ENV_KEYS) {
    if (process.env[key] !== undefined) clean[key] = process.env[key];
  }
  return {
    ...clean,
    ...fileVars,
    APP_IMAGE: appImage,
    VERSION_FILE: versionFile,
  };
}

function log(message) {
  process.stdout.write(`[deploy] ${message}\n`);
}

function logError(message) {
  process.stderr.write(`[deploy] ${message}\n`);
}

function parseArgs(argv) {
  let envName = null;
  let envFile = null;
  let retry = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--env-file' && argv[i + 1]) {
      envFile = argv[i + 1];
      i += 1;
    } else if (arg === '--retry') {
      retry = true;
    } else if (!arg.startsWith('-') && !envName) {
      envName = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!envName) {
    throw new Error('Usage: node scripts/deploy/deploy.mjs <env> [--env-file <path>] [--retry]');
  }
  return { envName, envFile, retry };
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

function removeIfExists(filePath) {
  try {
    unlinkSync(filePath);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
}

function ensureRepo(repoDir, repoUrl, branch) {
  if (!existsSync(join(repoDir, '.git'))) {
    runCmd('git', ['clone', '--origin', 'origin', repoUrl, repoDir]);
  }
  runCmd('git', ['-C', repoDir, 'fetch', '--prune', 'origin', branch]);
}

function checkoutCommit(repoDir, commit) {
  runCmd('git', ['-C', repoDir, 'checkout', '--detach', commit]);
}

function pickDeployableCommit(repoDir, githubRepo, branch, ghToken) {
  const revList = runCmd('git', ['-C', repoDir, 'rev-list', '--max-count=30', `origin/${branch}`])
    .stdout.trim()
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (revList.length === 0) return null;

  const ghEnv = { ...process.env };
  if (ghToken && ghToken.trim().length > 0) {
    ghEnv.GH_TOKEN = ghToken.trim();
  } else {
    delete ghEnv.GH_TOKEN;
  }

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

  for (const repo of TRUSTED_ENV_REPOS) {
    if (repo === `aio-${envName}`) continue;
    const candidate = `${repo}:${tree}`;
    const found = runCmd('docker', ['image', 'inspect', candidate], { allowFail: true });
    if (found.status === 0) {
      log(`tagging trusted environment image ${candidate} as ${targetImage}`);
      runCmd('docker', ['tag', candidate, targetImage]);
      return targetImage;
    }
  }

  log(`building ${targetImage} from ${commit.slice(0, 12)}`);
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

function dumpPostgresIfRunning({
  project,
  composeFile,
  envFile,
  dumpsDir,
  envName,
  prevTree,
  pgUser,
  pgDb,
  composeEnv,
}) {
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

function composeUp({ project, composeFile, envFile, composeEnv }) {
  runCmd(
    'docker',
    ['compose', '-p', project, '-f', composeFile, '--env-file', envFile, 'up', '-d', '--remove-orphans'],
    { env: composeEnv },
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

function parseComposePsJson(stdout) {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) return JSON.parse(trimmed);
  return trimmed
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function verifyServicesStable({ project, composeFile, envFile, composeEnv, settleMs }) {
  if (settleMs > 0) {
    await new Promise((r) => setTimeout(r, settleMs));
  }

  const psRes = runCmd(
    'docker',
    ['compose', '-p', project, '-f', composeFile, '--env-file', envFile, 'ps', '-a', '--format', 'json'],
    { env: composeEnv },
  );
  const containers = parseComposePsJson(psRes.stdout);
  const byService = new Map(containers.map((c) => [c.Service, c]));

  const migrate = byService.get('migrate');
  if (!migrate || migrate.State !== 'exited' || Number(migrate.ExitCode) !== 0) {
    return {
      ok: false,
      reason: `migrate did not exit 0 (state=${migrate?.State ?? 'missing'}, exitCode=${migrate?.ExitCode ?? 'unknown'})`,
    };
  }

  for (const service of REQUIRED_RUNNING_SERVICES) {
    const entry = byService.get(service);
    if (!entry || entry.State !== 'running') {
      return {
        ok: false,
        reason: `service "${service}" is not running (state=${entry?.State ?? 'missing'})`,
      };
    }
    if (entry.Health === 'unhealthy') {
      return {
        ok: false,
        reason: `service "${service}" is unhealthy`,
      };
    }
    if (entry.ID) {
      const inspectRes = runCmd('docker', ['inspect', '--format', '{{.RestartCount}}', entry.ID], {
        allowFail: true,
      });
      const restarts = Number.parseInt(inspectRes.stdout.trim(), 10);
      if (Number.isInteger(restarts) && restarts > 0) {
        return {
          ok: false,
          reason: `service "${service}" restarted ${restarts} time(s) during settle window`,
        };
      }
    }
  }

  return { ok: true };
}

function pruneDumps({ envName, dumpsDir, keepDumps }) {
  if (!existsSync(dumpsDir)) return;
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

function pruneImages({ envName, liveTree, stateDir, keepImages }) {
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
}

async function main() {
  const { envName, envFile: cliEnvFile, retry } = parseArgs(process.argv.slice(2));
  const envFile = resolve(
    cliEnvFile ?? process.env.DEPLOY_ENV_FILE ?? join(homedir(), '.config/aio', `${envName}.env`),
  );

  if (!existsSync(envFile)) {
    throw new Error(`Env file not found: ${envFile}`);
  }

  const fileVars = parseEnvFile(envFile);
  // Env file values win over caller process.env so host/CI variables cannot leak into a deploy.
  const cfg = { ...process.env, ...fileVars };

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
  const liveFile = join(stateDir, 'live.json');
  const failedFile = join(stateDir, 'failed.json');
  const lockPath = join(stateDir, 'deploy.lock');

  const keepImages = Number.parseInt(cfg.DEPLOY_KEEP_IMAGES || '5', 10);
  const keepDumps = Number.parseInt(cfg.DEPLOY_KEEP_DUMPS || '5', 10);
  const healthTimeoutMs = Number.parseInt(cfg.DEPLOY_HEALTH_TIMEOUT_MS || '60000', 10);
  const healthIntervalMs = Number.parseInt(cfg.DEPLOY_HEALTH_INTERVAL_MS || '1000', 10);
  const settleMs = Number.parseInt(cfg.DEPLOY_SETTLE_MS || '5000', 10);

  mkdirSync(stateDir, { recursive: true });
  if (!acquireLock(lockPath)) {
    return;
  }

  try {
    if (retry) {
      removeIfExists(failedFile);
    }

    ensureRepo(repoDir, repoUrl, branch);
    const targetCommit = pickDeployableCommit(repoDir, githubRepo, branch, cfg.GH_TOKEN);
    if (!targetCommit) return;

    const targetTree = runCmd('git', ['-C', repoDir, 'rev-parse', `${targetCommit}^{tree}`]).stdout.trim();
    const prevLive = readJsonIfExists(liveFile, null);
    if (prevLive?.tree === targetTree) {
      return;
    }

    const failedState = readJsonIfExists(failedFile, null);
    if (!retry && failedState?.tree === targetTree) {
      if (!failedState.skippedLogged) {
        log(
          `skipping previously failed tree ${targetTree} (${failedState.reason}); pass --retry to try again`,
        );
        writeJson(failedFile, { ...failedState, skippedLogged: true });
      }
      return;
    }

    // Always check out the exact target commit so docker-compose.deploy.yml and init.sql match it.
    checkoutCommit(repoDir, targetCommit);
    const targetImage = ensureImage(envName, repoDir, targetCommit, targetTree);
    const composeFile = join(repoDir, 'docker-compose.deploy.yml');
    const composeEnv = buildComposeEnv(fileVars, targetImage, versionFile);

    dumpPostgresIfRunning({
      project,
      composeFile,
      envFile,
      dumpsDir,
      envName,
      prevTree: prevLive?.tree ?? 'initial',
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
    let failureReason = null;
    try {
      composeUp({
        project,
        composeFile,
        envFile,
        composeEnv,
      });

      const healthy = await waitForHealth({
        port: webPort,
        expectedTree: targetTree,
        timeoutMs: healthTimeoutMs,
        intervalMs: healthIntervalMs,
      });

      if (!healthy) {
        failureReason = `health check failed on 127.0.0.1:${webPort}`;
      } else {
        const stability = await verifyServicesStable({
          project,
          composeFile,
          envFile,
          composeEnv,
          settleMs,
        });
        if (!stability.ok) {
          failureReason = stability.reason;
        }
      }
    } catch (err) {
      failureReason = `deploy startup failed: ${err.message}`;
    }

    if (failureReason) {
      logError(`deploy failed for ${targetImage}: ${failureReason}`);
      writeJson(failedFile, {
        env: envName,
        branch,
        commit: targetCommit,
        tree: targetTree,
        failedAt: new Date().toISOString(),
        reason: failureReason,
        skippedLogged: false,
      });

      if (prevLive?.tree) {
        const prevImage = `aio-${envName}:${prevLive.tree}`;
        logError(
          `rolling back to ${prevImage}; note: the database schema is NOT rolled back (migrations are expand/contract)`,
        );
        if (prevLive.commit) {
          checkoutCommit(repoDir, prevLive.commit);
        }
        writeJson(versionFile, prevLive);
        composeUp({
          project,
          composeFile,
          envFile,
          composeEnv: buildComposeEnv(fileVars, prevImage, versionFile),
        });
        await waitForHealth({
          port: webPort,
          expectedTree: prevLive.tree,
          timeoutMs: healthTimeoutMs,
          intervalMs: healthIntervalMs,
        });
      }

      pruneDumps({ envName, dumpsDir, keepDumps });
      process.exitCode = 1;
      return;
    }

    writeJson(liveFile, nextVersion);
    removeIfExists(failedFile);
    log(`deployed ${targetImage} successfully`);
    pruneImages({ envName, liveTree: targetTree, stateDir, keepImages });
    pruneDumps({ envName, dumpsDir, keepDumps });
  } finally {
    removeIfExists(lockPath);
  }
}

await main();
