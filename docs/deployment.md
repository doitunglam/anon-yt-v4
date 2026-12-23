# Deployment

Both `dev` and `stg` run on the same host from **one multi-stage Docker image per git tree hash** (`git rev-parse HEAD^{tree}`), orchestrated with [`docker-compose.deploy.yml`](../docker-compose.deploy.yml) and pulled by [`scripts/deploy/deploy.mjs`](../scripts/deploy/deploy.mjs).

## Environments and ports

| Environment | Compose project | Branch        | Local web bind    | Public origin            | Env file template                                     |
| ----------- | --------------- | ------------- | ----------------- | ------------------------ | ----------------------------------------------------- |
| `dev`       | `aio-dev`       | `develop`     | `127.0.0.1:4702`  | `https://d-yts.pinekin.dev` | [`deploy/dev.env.example`](../deploy/dev.env.example) |
| `stg`       | `aio-stg`       | `release/4.0` | `127.0.0.1:4802`  | configured in `stg.env`  | [`deploy/stg.env.example`](../deploy/stg.env.example) |

- **Single origin**: Caddy (`deploy/caddy/Caddyfile`) serves the Vite bundle, `/version.json`, and proxies API routes, `/health`, `/ws`, and `/media/` to the NestJS API on one origin. No hostname or `VITE_API_URL` is baked into the image at build time; CORS allows only the environment's `WEB_ORIGIN`.
- **Loopback only**: Only the `web` service publishes a host port, bound to `127.0.0.1`. Postgres 17, Redis 7, and the API remain private to each Compose project's network.
- **Separate data**: Each environment has its own Postgres volume (initialized with `docker/postgres/init.sql` for the `langgraph` schema), Redis volume, and media volume.
- **No paid providers**: `TTS_ADAPTER=fake` and `VIDEO_RENDERER=fake` are configured by default.
- **Public repo safety**: Do not install a self-hosted GitHub Actions runner on this host. `deploy.mjs` never runs pull-request or fork code — it only deploys commits on `origin/<branch>` whose `push` CI run finished with `conclusion: success`.

## Setup

1. Create real env files outside git (for example `~/.config/aio/dev.env` and `~/.config/aio/stg.env`, `chmod 600`) from `deploy/dev.env.example` and `deploy/stg.env.example`.
2. Generate a strong `POSTGRES_PASSWORD` (for example `openssl rand -hex 24`) and put the same password in `DATABASE_URL`.
3. Set `GH_TOKEN` to a read-only GitHub token able to query workflow runs (`gh run list`).
4. Install the systemd user timers as documented in [`deploy/systemd/README.md`](../deploy/systemd/README.md).

## How a deploy happens

`node scripts/deploy/deploy.mjs <env> --env-file ~/.config/aio/<env>.env` is safe to run every 2 minutes and prints nothing when nothing changed:

1. **Lock**: Acquires `~/.local/share/aio-deploy/<env>/deploy.lock` so overlapping runs exit quietly.
2. **Fetch**: Updates an isolated git clone at `~/.local/share/aio-deploy/<env>/repo` (outside any developer worktree).
3. **Select commit**: Intersects `git rev-list origin/<branch>` with passing `push` runs of `ci.yml` from `gh run list` and picks the newest passing commit on that branch.
4. **Skip if live**: Resolves `git rev-parse <commit>^{tree}` and compares it with `version.json`. If the tree is already live, exits `0` quietly.
5. **Build or reuse image**: Reuses an existing `aio-<env>:<tree>` or another local image carrying label `dev.aio.tree=<tree>`; otherwise builds the multi-stage `Dockerfile` and tags `aio-<env>:<tree>`.
6. **Pre-migration dump**: If `postgres` is already running, dumps the database to `~/.local/share/aio-deploy/<env>/dumps/<env>-<timestamp>-<prevTree>.sql`.
7. **Start and migrate**: Writes `version.json` and runs `docker compose up -d --remove-orphans`. The `migrate` service runs `apps/api/dist/infrastructure/db/migrate.js` to completion before `api`, `worker`, and `web` start.
8. **Verify**: Polls `http://127.0.0.1:<WEB_PUBLISH_PORT>/health` and `/version.json` until both succeed and match the target tree.
9. **Retention**: Keeps the last 5 `aio-<env>:*` images and 5 `<env>-*.sql` dumps for that environment only. Never touches another environment's containers, volumes, images, or dumps.

## Rollback

- **Automatic**: If the health check fails after starting a new image, `deploy.mjs` restores the previous `version.json`, restarts the stack with the previous `aio-<env>:<prevTree>` image, logs that the database schema was **not** rolled back, and exits non-zero.
- **Manual**: To roll back to any retained tree hash `<tree>`:
  ```bash
  export APP_IMAGE="aio-dev:<tree>"
  export VERSION_FILE="$HOME/.local/share/aio-deploy/dev/version.json"
  docker compose -p aio-dev -f "$HOME/.local/share/aio-deploy/dev/repo/docker-compose.deploy.yml" \
    --env-file "$HOME/.config/aio/dev.env" up -d
  ```
- **Database schema**: Rollback restores code only, never the database schema. Migrations follow expand/contract so the previous image remains compatible with the newer schema. Pre-migration SQL dumps in `~/.local/share/aio-deploy/<env>/dumps/` are available if a manual restore is ever required.

## Logs

```bash
# Container logs (replace aio-dev with aio-stg for staging)
docker compose -p aio-dev -f "$HOME/.local/share/aio-deploy/dev/repo/docker-compose.deploy.yml" \
  --env-file "$HOME/.config/aio/dev.env" logs -f --tail=100

# Deploy timer / script logs
journalctl --user -u aio-deploy-dev.service -n 50 --no-pager
```

## Resetting data

To wipe one environment's Postgres, Redis, and media volumes without affecting any other environment:

```bash
APP_IMAGE=aio-dev:reset docker compose -p aio-dev \
  -f "$HOME/.local/share/aio-deploy/dev/repo/docker-compose.deploy.yml" \
  --env-file "$HOME/.config/aio/dev.env" down -v
```

Then run `node scripts/deploy/deploy.mjs dev --env-file ~/.config/aio/dev.env` (after removing `~/.local/share/aio-deploy/dev/version.json` if the same tree should be re-started) to recreate the stack with a fresh migrated database.
