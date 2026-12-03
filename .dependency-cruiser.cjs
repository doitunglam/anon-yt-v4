/* global module, require */
/* eslint-disable @typescript-eslint/no-require-imports */
const { existsSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
/**
 * Layer boundaries, enforced by dependency-cruiser in `pnpm verify`.
 *
 * Every rule below restates one row of the AGENTS.md "Layer Rules" table (plus the
 * composition-root, domain-purity, worker-tool, and web layering rules written there).
 * Nothing is allowlisted except the known violations listed in `options.knownViolations`;
 * each entry carries a `comment` that names the task which removes it.
 */

/** Test, story, and e2e files may be excluded from app-layer rules (never from no-circular). */
const TEST_FILES = '\\.(test|stories|spec)\\.(ts|tsx|js|jsx)$';
const TEST_DIRS = '(^|/)(test|e2e|__tests__|\\.storybook|visual|scripts)/|(^|/)src/test(?:ing)?/';

/** A `from` that skips tests and non-src tooling. */
const SRC_ONLY = {
  pathNot: `${TEST_FILES}|${TEST_DIRS}`,
};

/** Third-party runtime libraries the pure domain layer must never touch. */
const INFRA_LIBS = {
  path: '(^|/)(@nestjs(/|$)|drizzle-orm(/|$)|pg(/|$)|ioredis(/|$)|bullmq(/|$)|@langchain(/|$))',
};

const knownViolations = [];

// Each indexed unit exposes its index to consumers; its own files may use private siblings.
function indexedUnits(dir) {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const child = `${dir}/${entry.name}`;
    return [...(existsSync(join(child, 'index.ts')) ? [child] : []), ...indexedUnits(child)];
  });
}

const unitRules = [
  ...indexedUnits('apps/web/src/features').filter((path) => path.split('/').length > 5),
  ...indexedUnits('apps/web/src/shared/ui'),
].map((unit) => ({
  name: 'web-unit-entrypoint',
  comment: 'Imports from outside a unit go through its index.',
  severity: 'error',
  from: { path: '^apps/web/', pathNot: `^${unit}/` },
  to: { path: `^${unit}/`, pathNot: `^${unit}/index\\.ts$` },
}));

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    ...unitRules,
    {
      name: 'web-shared-ui-barrel',
      comment: 'Features import shared UI through its barrel.',
      severity: 'error',
      from: { path: '^apps/web/src/features/' },
      to: { path: '^apps/web/src/shared/ui/', pathNot: '^apps/web/src/shared/ui/index\\.ts$' },
    },
    // ---- AGENTS.md / Layer Rules: no circular imports anywhere -----------------
    {
      name: 'no-circular',
      comment: 'No circular imports anywhere (AGENTS.md Layer Rules).',
      severity: 'error',
      from: {},
      to: { circular: true },
    },

    // ---- AGENTS.md / Layer Rules: Monorepo ------------------------------------
    {
      name: 'packages-not-to-apps',
      comment: '`apps/*` may import `packages/*`, never the reverse (AGENTS.md Layer Rules).',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },

    // ---- AGENTS.md / Layer Rules: packages/contract --------------------------
    {
      name: 'contract-imports-only-zod-and-orpc',
      comment:
        '`packages/contract` imports only `zod` and `@orpc/*` (no other repo packages, no Node APIs); `generate-openapi.ts` is a script.',
      severity: 'error',
      from: {
        path: '^packages/contract/src/',
        pathNot: `${TEST_FILES}|generate-openapi\\.ts$`,
      },
      to: {
        pathNot: '^packages/contract/src/|(^|/)(zod)(/|$)|(^|/)@orpc/',
      },
    },

    // ---- AGENTS.md / Layer Rules: apps/api (interface -> application -> domain)
    {
      name: 'api-interface-not-to-infrastructure',
      comment:
        '`interface` never imports `infrastructure`; the `src/{main,app.module,config,telemetry}.ts` composition root is the only wiring point.',
      severity: 'error',
      from: { path: '^apps/api/src/interface/', ...SRC_ONLY },
      to: { path: '^apps/api/src/infrastructure/' },
    },
    {
      name: 'api-application-not-to-infrastructure',
      comment:
        '`application` reaches the outside world only through `domain` ports, never through a concrete `infrastructure` adapter.',
      severity: 'error',
      from: { path: '^apps/api/src/application/', ...SRC_ONLY },
      to: { path: '^apps/api/src/infrastructure/' },
    },
    {
      name: 'api-application-not-to-interface',
      comment: '`interface` -> `application` -> `domain`: the arrow never points back up.',
      severity: 'error',
      from: { path: '^apps/api/src/application/', ...SRC_ONLY },
      to: { path: '^apps/api/src/interface/' },
    },
    {
      name: 'api-infrastructure-not-to-outer-layers',
      comment:
        '`infrastructure` implements domain ports: it never imports `interface` or `application`.',
      severity: 'error',
      from: { path: '^apps/api/src/infrastructure/', ...SRC_ONLY },
      to: { path: '^apps/api/src/(interface|application)/' },
    },
    {
      name: 'api-domain-not-to-outer-layers',
      comment:
        '`domain` is the bottom of the API layering: it imports nothing from `interface`, `application`, or `infrastructure`.',
      severity: 'error',
      from: { path: '^apps/api/src/domain/', ...SRC_ONLY },
      to: { path: '^apps/api/src/(interface|application|infrastructure)/' },
    },
    {
      name: 'api-domain-no-infrastructure-libs',
      comment:
        '`domain` is pure: it imports no NestJS, database, Redis, queue, or LangChain code (AGENTS.md Layer Rules).',
      severity: 'error',
      from: { path: '^apps/api/src/domain/', ...SRC_ONLY },
      to: INFRA_LIBS,
    },
    {
      name: 'api-composition-root-only-wires-infrastructure',
      comment:
        '`src/{main,app.module,config,telemetry}.ts` are the only files outside `infrastructure/` that may import it (AGENTS.md Layer Rules: the composition root).',
      severity: 'error',
      from: {
        path: '^apps/api/src/',
        pathNot: `^apps/api/src/(main|app\\.module|config|telemetry)\\.ts$|^apps/api/src/infrastructure/|${TEST_DIRS}`,
      },
      to: { path: '^apps/api/src/infrastructure/' },
    },

    // ---- AGENTS.md / Layer Rules: apps/worker + packages/domain-agent --------
    {
      name: 'domain-agent-tools-never-import-each-other',
      comment: 'Tools never import each other (AGENTS.md Layer Rules).',
      severity: 'error',
      from: { path: '^packages/domain-agent/src/tools/', ...SRC_ONLY },
      to: { path: '^packages/domain-agent/src/tools/' },
    },
    {
      name: 'domain-agent-nodes-use-ports-only',
      comment:
        'Graph nodes call tools only through domain ports: a subgraph never imports a concrete tool.',
      severity: 'error',
      from: { path: '^packages/domain-agent/src/subgraphs/', ...SRC_ONLY },
      to: { path: '^packages/domain-agent/src/tools/' },
    },

    // ---- AGENTS.md / Layer Rules: apps/web (routes -> features -> shared) ----
    {
      name: 'web-features-not-to-routes',
      comment: '`routes` -> `features` -> `shared`: a feature never imports a route.',
      severity: 'error',
      from: { path: '^apps/web/src/features/', ...SRC_ONLY },
      to: { path: '^apps/web/src/routes/' },
    },
    {
      name: 'web-shared-not-to-features-or-routes',
      comment:
        '`shared` is the bottom of the web layering: it imports no `features` and no `routes`.',
      severity: 'error',
      from: { path: '^apps/web/src/shared/', ...SRC_ONLY },
      to: { path: '^apps/web/src/(features|routes)/' },
    },
    {
      name: 'web-features-not-to-features',
      comment: 'A feature never imports another feature (AGENTS.md Layer Rules).',
      severity: 'error',
      from: { path: '^apps/web/src/features/([^/]+)/', ...SRC_ONLY },
      to: {
        path: '^apps/web/src/features/([^/]+)/',
        pathNot: '^apps/web/src/features/$1/',
      },
    },
    {
      name: 'web-orpc-client-only-in-shared-api',
      comment: 'Only `shared/api` imports the oRPC client (AGENTS.md Layer Rules).',
      severity: 'error',
      from: { path: '^apps/web/src/', pathNot: '^apps/web/src/shared/api/' },
      to: { path: '(^|/)@orpc/(client|openapi-client)(/|$)' },
    },
  ],

  options: {
    // Resolve every TypeScript source of the workspace from one base config.
    tsConfig: { fileName: 'tsconfig.base.json' },
    // Cruise app and package sources only; generated and vendored output is never ours to check.
    exclude: {
      path: '/dist/|/storybook-static/|/coverage/|/\\.turbo/|backstop_data/(bitmaps_test|html_report|json_report|ci_report|reports)/',
    },
    // Stop at each third-party package instead of following it: the dependency is still recorded
    // (and matched by `to.path` rules, e.g. `api-domain-no-infrastructure-libs`), but its own
    // internals are not cruised.
    doNotFollow: { path: '(^|/)node_modules/' },
    knownViolations,
  },
};
