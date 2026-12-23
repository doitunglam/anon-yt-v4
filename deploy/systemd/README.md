# Installing systemd user units

These units run `scripts/deploy/deploy.mjs` on a 2-minute timer for `dev` (`aio-dev`, port `4702`)
and `stg` (`aio-stg`, port `4802`). They are checked in as templates and are **not** installed or
enabled automatically.

## Prerequisites

1. Create the real environment files outside git and restrict their permissions:

   ```bash
   mkdir -p ~/.config/aio
   cp deploy/dev.env.example ~/.config/aio/dev.env
   cp deploy/stg.env.example ~/.config/aio/stg.env
   chmod 600 ~/.config/aio/dev.env ~/.config/aio/stg.env
   ```

   Replace `REPLACE_WITH_GENERATED_PASSWORD` (for example with `openssl rand -hex 24`) in each file.
   `GH_TOKEN` is optional — leave it unset to use `gh`'s own login (`gh auth login`).

2. Place a copy of `scripts/deploy/deploy.mjs` at `~/.local/share/aio-deploy/scripts/deploy/deploy.mjs`
   (or adjust `ExecStart` in the `.service` units to point at a dedicated checkout outside any
   developer worktree). Ensure `node`, `git`, `gh`, and `docker` are on the systemd user `PATH`.

## Install and enable

```bash
mkdir -p ~/.config/systemd/user
cp deploy/systemd/aio-deploy-*.service deploy/systemd/aio-deploy-*.timer ~/.config/systemd/user/

# Allow user timers to run without an active login session
loginctl enable-linger "$USER"

systemctl --user daemon-reload
systemctl --user enable --now aio-deploy-dev.timer aio-deploy-stg.timer
```

## Inspect status and logs

```bash
systemctl --user list-timers 'aio-deploy-*'
journalctl --user -u aio-deploy-dev.service -n 50
journalctl --user -u aio-deploy-stg.service -n 50
```
