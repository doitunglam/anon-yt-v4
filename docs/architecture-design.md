# All-in-One System — Architecture & Delivery Design

Source: https://claude.ai/artifact/Y7m8KJ5sGBdNr6NoYAi4Hp (rev 105, copied 2026-11-29). Plain-text export for coding agents.

All-in-One System — Architecture & Delivery Design
 · 
Overview
The system is two planes joined by one spine. The product runtime is what users touch: a TanStack web app, a NestJS API, and a LangChain.js domain agent that runs hours-long, multi-agent background jobs. The delivery system is how it gets built: humans write specs, Orca dispatches coding agents into worktrees, and CI decides whether their work merges.
The spine both planes share is three things: requirement IDs (REQ-xxx), the packages/contract package, and one ClickHouse holding all telemetry. Those three are what make the system spec-driven, test-driven and fully visualized.
Everything is self-hosted and deployed with Kamal. Cloudflare is used only at the front door: domain, DNS, TLS, Tunnel and Access, plus R2 for object storage. Branches follow gitflow across three environments: dev, stg and prod.
Guiding rule for the delivery side: coding agents are untrusted contributors. Specs and locked tests control them, Orca schedules them, and CI decides whether they succeeded. No agent may change, in the same task, the spec or the tests it is judged against.
The web role enqueues jobs that the worker runs; both share Postgres and Redis. Prod deploys arrive by Kamal SSH over the tunnel from a GitHub-hosted runner, never from the runner box.
Decision log
Every choice below was either made by you or recommended and accepted during design. Assumptions are marked and can be reversed cheaply.

 | 
Area | 
Decision | 
Why
 | 
Frontend | 
React + TanStack | 
Your choice
 | 
API contract | 
oRPC contract-first with Zod in packages/contract; generates OpenAPI (HTTP) and AsyncAPI (WebSocket) | 
One contract for HTTP, SSE and WebSocket; end-to-end types; OpenAPI built in
 | 
Backend | 
NestJS with @orpc/nest, running as ESM | 
Your choice; @orpc/nest lets controllers implement the contract with DI intact
 | 
Domain agent | 
LangChain.js + LangGraph.js, Postgres checkpointer | 
Hours-long, background, multi-agent jobs that pause for approval and survive restarts
 | 
Job runner | 
BullMQ on Redis | 
Jobs last hours, not days; Temporal not needed
 | 
Live UI | 
SSE for progress, WebSocket for steer/chat/cancel, in-app notifications + Web Push for async | 
Users need all three modes
 | 
Data | 
Postgres (app data, checkpoints, outbox), Redis (queues, pub/sub), ClickHouse (telemetry only) | 
One job per store
 | 
Telemetry | 
Pino + OpenTelemetry → OTel Collector (redaction) → ClickStack (ClickHouse + HyperDX) | 
Your choice of Pino/OTel/ClickHouse; ClickStack adds the UI and schema
 | 
PII | 
Raw prompts and tool data stay in Postgres; spans carry IDs, sizes, hashes | 
Product handles personal data
 | 
Specs | 
OpenSpec; humans write, a spec agent asks clarifying questions, then agents run autonomously | 
Spec-anchored, long-lived specs
 | 
Work queue | 
GitHub Issues + Projects | 
Orca integrates with GitHub natively
 | 
Dev orchestration | 
Orca with a separate runner/staging box, SSH over Cloudflare Tunnel | 
Your choice of Orca; 2–5 devs, about 10 agents
 | 
Human gates | 
Spec freeze, PR review, release cut, prod approval; breaking contract change always stops | 
Autonomous from spec to PR
 | 
Code quality | 
ESLint + typescript-eslint, Prettier, dependency-cruiser + eslint-plugin-boundaries, Lefthook + lint-staged + commitlint | 
Your request; ESLint kept over Biome for boundary and type-aware rules
 | 
CI/CD | 
GitHub Actions + pnpm + Turborepo; images in GHCR; deploy with Kamal | 
Your choice of Kamal
 | 
Branching | 
Gitflow: feature/* → develop → release/* → main, plus hotfix/* | 
Your choice; maps to dev / stg / prod
 | 
Hosting | 
Self-hosted servers; Cloudflare for domain, DNS, TLS, Tunnel, Access, plus R2 for storageTunnel, Access only | 
Your choice
 | 
CI runners | 
All PR checks on GitHub-hosted runners; the self-hosted runner on the staging box only deploys dev, stg and previews | 
Your choice; agents share the staging box and must never touch the judge
 | 
PR previews | 
Per-PR Docker Compose stack on the staging box, behind Tunnel + Access, capped concurrency | 
Your choice; Kamal has no ephemeral environments
 | 
Notifications | 
In-app notification center + Web Push | 
Your choice; no email or Slack notifications; email only for authno email or Slack for now
 | 
Secrets | 
Vaultwarden, read by Kamal's bitwarden adapter (bw CLI) | 
Your choice; fits self-hosting everything
 | 
Retention | 
7 days for raw prompts, tool data, checkpoints of finished runs and all ClickHouse telemetry | 
Your choice; keeps PII exposure short
 | 
Architecture docs | 
LikeC4 models in docs/, rendered on the docs site | 
Your choice; C4 as code, versioned with the repo
 | 
User auth | 
Better Auth inside NestJS, sessions in Postgres; SMTP only for auth emails (verification, magic link, reset) | 
Your choice; self-hosted, supports organizations and roles
 | 
Tenancy | 
Multi-tenant: organizations with members and roles; every tenant table carries org_id, isolated by Postgres row-level security | 
Your choice; isolation enforced in the database, not only in code
 | 
Object storage | 
Cloudflare R2 for uploads (signed URLs) and off-site backups (Postgres WAL, Vaultwarden) | 
Your choice; relaxes the front-door-only Cloudflare rule for storage
 | 
LLM data rule | 
Models never receive PII: it is stripped or tokenized before every LLM call. Provider still open | 
Your rule
 | 
Agent code execution | 
Domain-agent tools may run code, only in a sandboxed container (gVisor or Firecracker) with no network, no secrets and per-run CPU/memory/time limits; tool output treated as untrusted | 
The agent runs code; contains escapes and prompt injection
 | 
Alerting | 
Hosted uptime checker pings prod from outside; no metric alerts yet | 
Your choice; still alerts when the prod server itself is down
 | 
Assumption | 
ClickStack self-hosted on the prod data server | 
You run Postgres yourself already; move it to its own box if volume competes
 | 
Assumption | 
Orca runners on a separate box from production | 
Agents run unreviewed code; they must never share a machine with production data
Product runtime
The web app calls one typed contract over three transports; the API enqueues agent jobs that workers run durably and stream back as typed events.
Contract (packages/contract)

oRPC + Zod is the single source of truth. Server, client, OpenAPI and AsyncAPI all derive from it.

HTTP for request/response. SSE (oRPC event iterators) for job progress, resumable from the last event ID. WebSocket (oRPC WS adapter) only for two-way needs: steer, chat with a running job, cancel.

One WebSocket stack only. Do not run Nest's @WebSocketGateway/socket.io alongside oRPC WS.

Risks: @orpc/nest is marked experimental, and oRPC is ESM-only, so NestJS must build as ESM. Prove both in the walking skeleton. Fallback: mount a plain oRPC server next to Nest, same contract.
Job event protocol
Every job emits a typed, ordered stream. Each event carries runId, seq and traceId; clients resume from the last seq after any disconnect.
queued → running → step → tool.call / tool.result → message.delta → awaiting_approval → resumed → completed | failed | cancelled
The same stream feeds SSE, WebSocket and notifications. Notifications fire on awaiting_approval, completed and failed: stored in Postgres for the in-app center and sent by Web Push (VAPID keys) to each user's subscribed browsers. The frontend never parses raw LangChain output.
Domain agent

LangGraph.js supervisor graph with sub-agents as subgraphs. Each sub-agent has its own budget, span and allowed-tool list.

Runs in a BullMQ worker, never inside an API request.

Pauses with interrupt() and resumes with Command({ resume }). This needs the durable Postgres checkpointer; the in-memory saver loses pending approvals on deploy.

Version graphs: renaming a node while an interrupt is pending can drop it.

Tools are safe to retry: each call has an idempotency key, and side effects go through an outbox.

Steering: a WebSocket message is pushed onto a per-run Redis queue and read at the next graph step. Cancel: an abort signal relayed to the worker over Redis pub/sub; it aborts the in-flight LLM call and stops before the next step. Steering lands at defined points, never mid-tool-call, which keeps runs reproducible.

Graceful shutdown: on deploy, a worker finishes its current step, writes the checkpoint and re-queues the job. A deploy costs a pause, never a lost run.

Redis runs with AOF persistence and maxmemory-policy noeviction, which BullMQ requires. Hours-long jobs set lockDuration and keep renewing the lock, so BullMQ never marks a busy job as stalled and runs it twice.
Data stores

 | 
Store | 
Holds
 | 
Postgres | 
App data, LangGraph checkpoints, job event log (replayed by seq for SSE/WebSocket resume), outbox, raw prompts and tool data (access-controlled, deleted after 7 days)
 | 
Redis | 
BullMQ queues, pub/sub for WebSocket fan-out across instances, per-run steering queues
 | 
ClickHouse | 
Telemetry only (logs, traces, metrics, CI spans), 7-day TTL
Auth and scale

WebSocket auth is checked at the handshake and re-checked on long-lived sockets; user context flows into the agent run.

Any API instance can serve any client: WebSocket fan-out goes through Redis pub/sub.

LLM calls carry per-user token budgets and rate limits in the worker; prompts are versioned.
Hosting and environments
All servers are outbound-only: Cloudflare Tunnel carries every request in, so no ports are open. Kamal deploys the same images to every environment.
Machines

 | 
Machine | 
Runs | 
Reached by
 | 
Prod server | 
cloudflared, kamal-proxy, web + worker roles, Postgres, Redis, ClickStack (ClickHouse + HyperDX + OTel Collector) | 
Tunnel hostnames; SSH via Tunnel for Kamal
 | 
Runner + staging box | 
cloudflared, Orca worktrees, dev and stg environments, PR previews, self-hosted GitHub Actions runner (dev/stg/preview deploys only, no PR checks) | 
Tunnel hostnames; SSH via Tunnel for Orca and Kamal
The runner box never holds production credentials or production data.
PR checks never run on this box. Agents here run unreviewed code, so they could tamper with a self-hosted runner that judges them. tests.lock, path ownership, mutation testing and the review agent run on GitHub-hosted runners. The self-hosted runner only deploys dev, stg and PR previews, under an OS user the agents cannot reach.
Cloudflare (front door only)

DNS and TLS for the domain; WAF and DDoS protection on public hostnames.

Tunnel: cloudflared on each machine sends hostnames to kamal-proxy on port 80. Run a second cloudflared instance for failover.

Access in front of internal tools: staging, PR previews, HyperDX, docs site, runner SSH. Kamal's SSH uses an Access service token.
Kamal
> **Current implementation note (`dev` and `stg`)**: On the single host running `dev` (`aio-dev`, `127.0.0.1:4702`, `develop` → `https://d-yts.pinekin.dev`) and `stg` (`aio-stg`, `127.0.0.1:4802`, `release/4.0`), we currently deploy with Docker Compose (`docker-compose.deploy.yml`), Caddy as the single-origin reverse proxy, and a pull-based deploy script (`scripts/deploy/deploy.mjs`) run by systemd user timers instead of Kamal and a self-hosted GitHub Actions runner (because the repository is public and never runs PR/fork code on this host). The core rules are unchanged: one image per git tree hash, pull-based deploys, and separate databases per environment. See `docs/deployment.md`.

```
config/deploy.yml          shared: service, image (GHCR), builder, healthcheck
config/deploy.dev.yml      host: dev.
```
<
```
domain>      → runner/staging box
config/deploy.stg.yml      host: stg.
```
<
```
domain>      → runner/staging box
config/deploy.prod.yml     host: app.
```
<
```
domain>      → prod server
.kamal/secrets.{dev,stg,prod}   pulled from 
```

```
Vaultwarden (bitwarden adapter)
```

```
, never in git
```

Roles: web (NestJS API + static frontend) and worker (BullMQ + LangGraph). Same image, different commands, scaled separately.

Accessories per environment: Postgres, Redis, ClickStack. Prod's on the prod server; dev and stg get their own on the staging box.

kamal-proxy routes by hostname and switches traffic only after the healthcheck passes, giving zero-downtime deploys and kamal rollback.

SSH through the tunnel: proxy_command: cloudflared access ssh --hostname %h.

Secrets: Vaultwarden, self-hosted on the prod server behind Access, one collection per environment. The staging-box runner's account reads only dev and stg; the GitHub-hosted prod job reads prod.

PR previews at pr-<n>.preview.<domain> run as a per-PR Docker Compose stack on the staging box (not through Kamal), behind Access, at most 5 at once (raise once the box is sized). Removed when the PR closes.
Tunnel constraints

 | 
Constraint | 
Effect | 
Fix
 | 
Idle origin responses are cut after about 100 s | 
Silent SSE streams and idle WebSockets drop | 
SSE keep-alive comments and WebSocket pings every 15–30 s
 | 
Cloudflare or cloudflared restarts | 
WebSocket connections drop | 
Clients resume from the last seq
 | 
Request body size cap (100 MB on the free plan) | 
Large uploads fail | 
Chunked uploads or signed URLs to object storage
 | 
No inbound ports | 
CI cannot push to servers | 
Pull model for dev/stg; prod via Kamal SSH over Tunnel
Self-hosted Postgres

Backups: WAL archiving to off-site object storage (pgBackRest or WAL-G); a monthly restore test on the prod side, since prod data never reaches the runner box.

Separate databases for dev, stg and prod. Prod data is never copied down; dev and stg use synthetic seed data.
Git flow and release
Each gitflow branch deploys to one environment, and production only ever runs an image that already passed staging.
Promotion moves one image down the chain; only release/* and hotfix/* reach main, and prod waits for a human.

 | 
Branch | 
Who pushes or merges | 
Deploys to | 
Rules
 | 
feature/* | 
Coding agents and humans | 
PR preview | 
PRs target develop only; agents are blocked from targeting release/* or main
 | 
develop | 
PR merges only | 
dev (auto) | 
All CI gates required
 | 
release/x.y | 
Cut by a human from develop | 
stg (auto) | 
Fixes only; full end-to-end tests and evals; release-please writes version and changelog here, before the final stg run, since prod only deploys the tree stg tested
 | 
main | 
Merges from release/* or hotfix/* only | 
prod (after human approval) | 
Tagged vX.Y.Z; approval via a GitHub Environment
 | 
hotfix/* | 
Humans (agents only if assigned) | 
stg smoke test, then prod | 
Must be merged back into develop and any open release/* (otherwise that release's tree won't match main and the prod deploy refuses); CI fails if the back-merge is missing
Build once, promote the image
Gitflow merges with --no-ff, so main gets a new commit SHA; rebuilding there would ship an image stg never ran.

Tag images by the git tree hash (git rev-parse HEAD^{tree}). A merge with no file changes keeps the same tree, so it maps to the same image.

Prod deploys with kamal deploy -d prod --version <tree-hash>, no rebuild. If the tree on main differs from what stg tested, the deploy refuses.
Migrations
kamal rollback restores old code, not the old schema. So:

Migrations follow expand/contract: add the new schema first, remove the old one in a later release.

CI lints them with squawk.

They run in Kamal's pre-deploy hook.

Old code must keep working on the new schema.
Release hygiene
Keep release/* branches short-lived (days, not weeks) so they don't drift from develop. If releases end up cut every few days, revisit trunk-based development with environment promotion.
Delivery plane: spec-driven pipeline
A frozen spec on a GitHub issue triggers a three-level Orca task graph; humans gate only the spec and the PR.
Pipeline

Spec (outside the DAG). A human writes an OpenSpec change: requirements with IDs and Given/When/Then scenarios. A spec agent posts clarifying questions on the GitHub issue, the human answers, and the spec is frozen with the spec:ready label. That label is the only trigger for the autonomous run.

Contract + red (one test-writer agent). Updates packages/contract, regenerates OpenAPI and AsyncAPI, and writes failing tests tagged [REQ-xxx] at every relevant layer. CI proves they fail on assertions, not on syntax or import errors. The contract generates handler stubs that throw NotImplemented, so new tests can import their targets before any code exists. The tests are then locked in tests.lock.

Green (parallel, one worktree each). green-api, green-web, green-agent make the locked tests pass. CI fails if any locked test changed. Each green agent branches off feature/<spec-id>; verify merges them there and opens the one PR. pnpm verify must pass before worker_done.

Verify (review-only agent, ideally a different model). Code review, mutation testing on changed code, requirement coverage check, evals. Then a PR with an evidence bundle into develop.
The DAG stays three levels deep (contract+red, green, verify), matching Orca's guidance against deep dependency chains.
What Orca does and doesn't do

Orca provides runs, tasks with dependencies, dispatch, worker_done / escalation messages, decision gates, and a circuit breaker after three consecutive failures on one task.

Orca does not know what a spec or requirement is. tools/orca-plan (the spec compiler) reads specs/changes/<id>/tasks.md and issues task-create with --deps, gates for breaking contract changes, then orca orchestration run. Each task carries its REQ IDs, allowed paths and verify command.

worker_done is the agent's own report, not proof. CI is the judge.

A task that trips the circuit breaker escalates to a human; no automatic retry.

Ambiguity found after the spec freeze goes back to the issue as a question; only that task pauses.
Work queue

One GitHub issue per spec change. Claiming = assignee + label, so two people can't dispatch the same spec.

The Projects board doubles as a simple flow view. PRs link back to their issue.

A kill-switch label stops a run; every run has a token budget.
Enforcement in CI

tests.lock hashes every REQ-tagged test file and what it depends on (fixtures, recorded LLM responses, MSW handlers, test setup, Vitest and Playwright config); green branches fail CI if a hash changes.

Path ownership per task (and CODEOWNERS) matches the layer rules; checked from the diff, not from filesModified.

Red-phase check runs new tests against old code and requires assertion failures.

StrykerJS on changed files; surviving mutants send the task back to the test-writer, not the implementer.

oasdiff on generated OpenAPI; a breaking change opens an Orca gate for a human.
Worktree isolation

Each worktree gets .env.worktree with a port offset and its own Compose project: Postgres, Redis, ClickHouse database.

LLM calls in tests use recorded fixtures or a fake model, so parallel agents don't burn tokens or flake.

Coding agents only see synthetic data. Runner secrets are scoped per worktree.
Agent rules file
AGENTS.md / CLAUDE.md at the repo root: phase rules (no test edits in green), the verify command, path limits, commit trailer format, never --no-verify, and when to ask instead of guessing.
Code quality
Every check runs locally through git hooks and again in CI as a required check, because any agent can run git commit --no-verify.
Tools

ESLint (flat config) + typescript-eslint with type-aware rules.

Prettier for formatting.

dependency-cruiser for repo-wide layer rules; it also exports the dependency graph to the docs site.

eslint-plugin-boundaries to flag layer violations in the editor.

Lefthook + lint-staged for hooks; commitlint for commit messages.

squawk for Postgres migrations.
Layer rules

 | 
Scope | 
Rule
 | 
Monorepo | 
apps/* may import packages/*, never the reverse. packages/contract imports nothing from the repo except Zod.
 | 
NestJS API | 
interface (controllers, oRPC handlers) → application → domain. infrastructure implements domain ports. domain imports no Nest, DB or LangChain code.
 | 
Worker / domain agent | 
Graph nodes call tools only through domain ports. Tools never import each other.
 | 
Frontend | 
routes → features → shared. A feature never imports another feature. Only shared/api imports the oRPC client.
 | 
Coding agents | 
Path ownership in tests.lock and CODEOWNERS follows these layers.
Git hooks

 | 
Hook | 
Runs | 
Budget
 | 
pre-commit | 
Prettier, ESLint --fix, typecheck, layer check on staged files | 
A few seconds
 | 
commit-msg | 
commitlint: Conventional Commits + required Refs: REQ-xxx trailer | 
Instant
 | 
pre-push | 
Affected unit tests; tests.lock check on green branches | 
Under a minute
The Refs: trailer feeds requirement traceability and release-please.
Testing strategy
Deterministic tests block merges; LLM-quality evals gate on a score threshold instead, because raw model output is nondeterministic.

 | 
Layer | 
Tool | 
Blocks merge?
 | 
Contract | 
oRPC types + MSW mocks generated from the contract + oasdiff | 
Yes
 | 
Unit (api, web, worker) | 
Vitest workspace | 
Yes
 | 
Component | 
Vitest Browser Mode (Playwright provider) + Storybook Vitest addon, with visual snapshots | 
Yes
 | 
End-to-end | 
Playwright against the Compose stack | 
Yes
 | 
Domain-agent logic | 
Vitest with a fake chat model and recorded tool responses | 
Yes
 | 
Trace-based | 
In-memory OTel exporter; assert on spans (e.g. tool X called before Y) | 
Yes
 | 
Domain-agent quality | 
Evalite, per sub-agent and end-to-end flow | 
Fails below threshold
 | 
Test strength | 
StrykerJS mutation score on changed files | 
Yes
 | 
Migrations | 
squawk | 
Yes
Traceability

Every test name carries its requirement: it('[REQ-042] rejects expired token'); Playwright uses @REQ-042 tags.

tools/req-trace parses JUnit reports and tests.lock to produce the requirement × layer matrix and emit test spans.
Rules

Red tests must fail on assertions against the old code before they are locked.

Approval and resume paths get a dedicated end-to-end test on stg, including a worker restart mid-run.

Evals run with LLM-call caching in watch mode; full evals run on release/*.
CI/CD pipeline
GitHub Actions runs only affected packages via Turborepo; PR checks and the production deploy run on GitHub-hosted runners, so neither the judge nor production credentials share the agent box.
On every pull request

Format check, lint, typecheck, layer rules, commit messages.

Unit and component tests, contract diff (oasdiff), migration lint (squawk), CodeQL.

End-to-end tests on the Compose stack, mutation testing on changed files, cached evals for the sub-agents the PR touches (full evals on release/*).

Evidence bundle posted to the PR: requirements covered, test and trace links, mutation score, agent cost, the plan the agents worked from. CI spans go to ClickHouse.

PR preview deployed to pr-<n>.preview.<domain>.
Deploy jobs

 | 
Trigger | 
Job | 
Runner
 | 
Merge to develop | 
Build image (tagged by tree hash), Trivy scan + SBOM, push to GHCR, kamal deploy -d dev | 
Self-hosted runner on the staging box
 | 
Push to release/* | 
Same image flow, kamal deploy -d stg, smoke + full end-to-end + evals | 
Self-hosted runner on the staging box
 | 
Tag vX.Y.Z on main | 
No rebuild; verify tree hash matches the stg image; kamal deploy -d prod --version <tree-hash> after GitHub Environment approval | 
GitHub-hosted runner with prod-only secrets and an Access service token
 | 
Push to hotfix/* | 
Same image flow, kamal deploy -d stg, smoke tests | 
Self-hosted runner on the staging box
 | 
PR closed | 
Remove preview | 
Self-hosted runner
Alongside

release-please writes versions and changelogs from Conventional Commits on the release branch.

Renovate opens dependency PRs that pass through the same gates.

Monthly job restores the latest prod backup on the prod side (a throwaway container on the prod server or a separate restore box), never on the runner box, and runs smoke tests against it.
Telemetry and observability
One pipeline for every signal: everything goes to one OTel Collector, which redacts and writes to ClickStack.
Pipeline

Browser: OpenTelemetry web SDK; traceparent on every HTTP call.

API and worker: OTel Node SDK + @opentelemetry/instrumentation-pino for trace_id / span_id on every log line and log sending to the OTel Logs SDK. Check the Pino major version: the instrumentation supports Pino 5.14 up to (not including) 10, and log sending needs Pino 7+.

oRPC: @orpc/otel for procedure spans.

LLM spans: OpenInference instrumentation for LangChain.js (manual instrumentation of @langchain/core/callbacks/manager). Each sub-agent gets its own span, budget and cost attributes.

CI/CD and dev runs: orca-plan and CI emit spans: run → task → dispatch → ci.job → test (with REQ ID), plus deploy spans per environment.

Collector → ClickStack (ClickHouse + HyperDX UI). The collector's OTLP endpoint is reachable through the tunnel behind an Access service token. Browsers cannot hold that token, so browser spans go through a public, rate-limited /otel route on the API (or a separate public collector hostname with CORS and sampling).
Trace propagation
HTTP carries traceparent automatically. WebSocket messages and BullMQ job payloads do not, so both carry traceparent explicitly. One trace runs from click → API → queue → worker → LLM → tool.
PII rules

Raw prompts and tool data live in Postgres behind access control, never in spans.

Spans carry IDs, sizes, token counts and hashes.

The collector redacts anything that slips through.

Retention is 7 days: ClickHouse tables carry a 7-day TTL, and a nightly job deletes raw prompts, tool data and checkpoints of finished runs older than 7 days from Postgres.
Visualization
Four views, two surfaces: HyperDX for everything with a timeline, a CI-built docs site for everything static; both link through requirement IDs.

 | 
View | 
Question it answers | 
Source | 
Surface
 | 
Spec → test traceability | 
Is every requirement specified, tested and passing at every layer? | 
REQ-tagged test spans, tests.lock | 
HyperDX dashboard + requirement × layer matrix on the docs site
 | 
Agent dev flow | 
What are coding agents doing now, and how did past runs go? | 
Orca state (live), orca-plan + CI spans (history) | 
Orca UI (live); HyperDX: lead time per REQ, retries and failures per agent/model, cost per task, where tasks stall
 | 
Runtime observability | 
How is the product behaving, including each sub-agent? | 
OTel from browser, API, worker, LLM | 
HyperDX
 | 
Architecture and contracts | 
How is the system built and what does each API look like? | 
LikeC4 models, OpenAPI, AsyncAPI, LangGraph Mermaid export, dependency-cruiser graph | 
Docs site, rebuilt on every merge
Test-level detail stays in its native tools: Vitest UI (coverage, module graph, trace view), Playwright UI and Trace Viewer, Storybook, Evalite UI. All internal surfaces sit behind Cloudflare Access.
Because CI spans and production telemetry share REQ IDs, one query links "REQ-042 merged by green-api" to "REQ-042's endpoint is erroring in prod".
Repository layout
One pnpm + Turborepo monorepo; the contract and specs sit at the centre.
```
specs/                     OpenSpec (specs/ + changes/)
packages/contract          oRPC + Zod; generates openapi.json / asyncapi.yaml
packages/agent-events      typed job event union
packages/domain-agent      LangGraph graphs, sub-agents, tools; evals/
apps/web                   React + TanStack (routes / features / shared)
apps/api                   NestJS (interface / application / domain / infrastructure)
apps/worker                BullMQ consumers running the domain agent
tools/orca-plan            spec compiler → Orca tasks and gates
tools/req-trace            JUnit + tests.lock → spans + REQ matrix
docs/                      
```

```
Like
```

```
C4 models, docs-site config
config/deploy*.yml         Kamal (shared + dev / stg / prod)
.kamal/                    secrets adapters per destination
.github/workflows/         CI gates and deploy jobs
AGENTS.md  tests.lock  lefthook.yml  docker-compose.worktree.yml
```

Risks and open questions
The three riskiest pieces are proven first in the walking skeleton; the rest have a named mitigation.

 | 
Risk | 
Impact | 
Mitigation
 | 
@orpc/nest is experimental; NestJS must run as ESM | 
Contract layer blocked | 
Prove in week 1; fallback to a plain oRPC server mounted beside Nest, same contract
 | 
LangGraph resume after worker restart or graph change | 
Lost approvals or runs | 
Durable Postgres checkpointer, graph versioning, a restart-mid-run e2e test
 | 
Single prod server | 
Its uptime is the product's uptime | 
Second cloudflared instance, off-site WAL backups, monthly restore test, hosted uptime check; add a replica when needed
 | 
ClickStack shares the prod server with Postgres | 
Telemetry load competes with the database | 
Watch resource use; move ClickStack to its own box
 | 
Coding agents weaken tests or overreach | 
Bad code merged autonomously | 
tests.lock, path ownership, mutation testing, review agent, human PR review
 | 
Prod credentials exposed via the agent box | 
Production compromise | 
Prod deploys only from GitHub-hosted runners with prod-only secrets
 | 
Gitflow release branches drift | 
Painful merges | 
Short-lived release/*; revisit trunk-based if release cadence is high
 | 
Cost of parallel agents and evals | 
Budget overrun | 
Per-run token budgets, kill-switch label, cached LLM calls in tests
 | 
One runner box carries ~10 worktree stacks, dev, stg, previews and CI | 
Agents starve stg tests and each other | 
Size it before delivery automation; one shared Postgres and ClickHouse server with a database per worktree; cap concurrent previews
 | 
Vaultwarden runs on the prod server | 
If prod dies, the secrets needed to rebuild it are unreachable | 
Docker container with an encrypted nightly backup to R2, plus an offline break-glass export
Open questions
LLM provider for the domain agent (models never receive PII).None left: retention (7 days) and architecture docs (LikeC4) are settled in the Decision log.
Build plan
Start with a walking skeleton that takes one requirement through every layer and gate, then harden and automate in order.

Walking skeleton (weeks 1–2). One requirement end to end: OpenSpec spec → oRPC contract → NestJS (ESM, @orpc/nest) → BullMQ job → LangGraph step that pauses for approval → SSE progress → WebSocket cancel → one trace in HyperDX → PR with evidence bundle → Kamal deploy to dev through the tunnel. Exit criteria: resume works after a worker restart; ESM Nest builds; the trace spans browser to LLM.

Code quality and gates. ESLint, Prettier, layer rules, Lefthook, commitlint; tests.lock, path ownership, StrykerJS, oasdiff, squawk, evals, evidence bundle. All required checks on develop.

Environments and release. Gitflow branch protection; dev / stg / prod Kamal destinations; tree-hash image promotion; GitHub Environment approval for prod; PR previews; backups and restore test.

Delivery automation. Worktree Compose isolation on the runner box; orca-plan; spec-agent clarification loop on issues; token budgets and kill switch.

Visualization. CI and orca-plan spans, HyperDX dashboards (traceability, dev flow, runtime), docs site with LikeC4, Scalar, AsyncAPI, dependency graph and REQ matrix.
Run one real requirement through the pipeline by hand before automating the Orca DAG.
Sources

Orca (stablyai/orca) README

Orca orchestration docs

Orca orchestration skill primitives

oRPC: implement contract in NestJS

oRPC: event iterator (SSE)

oRPC WebSocket adapters

LangGraph.js interrupts

LangGraph.js checkpointers

ClickStack overview

@opentelemetry/instrumentation-pino

OpenSpec on the Thoughtworks Technology Radar

Vitest trace view

Storybook Vitest addon

Evalite

AsyncAPI documentation generators (3.x)
