# Deploy receipt, build id and cache headers

Why: a manual deploy left no record of which commit was live or whether Icecast had been restarted, so stream interruptions could not be traced to a release.

## What a deploy now leaves behind

| Where | What |
|---|---|
| `app/.deploy-receipts/deploys.jsonl` (git-ignored, local) | one JSON line per real `app/deploy/sync.sh` run |
| `/srv/patefona/receipts/deploys.jsonl` (host, same ssh target) | the same line, uploaded before anything is changed |
| `https://patefona.com/version.json` and `<meta name="build">` | `{"sha","builtAt","version"}` of the React build (`dist/`) |

Receipt fields: `ts` (UTC, `Z`), `sha`, `dirty`, `operator`, `host`, `flags`, `services_restarted`, `icecast_restart`, `icecast_restart_approved`, `compose_up`, `dry_run`.
`sync.sh --dry-run` prints the receipt it would write and writes nothing.

Icecast: when `icecast.xml.template` or `icecast_entry.py` differ on the host (rsync dry-run, decided before any change), the run prints a loud warning and needs `--allow-icecast-restart` or a typed `yes` on a terminal. Non-interactive runs without the flag abort with exit 1 before touching the host.
Not covered: `docker compose up -d --build icecast` can still recreate the container if its image or compose definition changed; the receipt does not predict that.

Build id: `PATEFONA_BUILD_SHA` (else `GITHUB_SHA`, else `git rev-parse HEAD`, `-dirty` suffix if the tree is modified, else `unknown`). `SOURCE_DATE_EPOCH` fixes `builtAt`.
`ops/bluegreen/pack.py` skips `version.json` (the receiver's inventory does not list it and `builtAt` is not reproducible), so a blue-green release does not publish it; the rsync path (`.sdd/ops/deploy_site_react.py`) does.
The service worker serves `/version.json` NetworkOnly and never precaches it.

## Cache headers (proposal, NOT applied)

`/sw.js` was seen with `cache-control: max-age=14400`. `app/deploy/nginx.conf:22` already sends `no-cache` at server level, so 4 h (14400 s) most likely comes from the Cloudflare edge Browser Cache TTL, not from nginx. Check first: `curl -sI https://patefona.com/sw.js | grep -i -e cache-control -e cf-cache-status`. If the origin header is `no-cache` and the response still says 14400, the fix is a Cloudflare Cache Rule (Browser TTL: "Respect origin" for `/sw.js` and `/version.json`). The nginx blocks below make the origin explicit and survive a later `add_header` in a parent location.

```diff
--- a/app/deploy/nginx.conf
+++ b/app/deploy/nginx.conf
@@ location / { try_files $uri $uri/ =404; }
+    # build identity and the service worker must always be revalidated
+    location = /sw.js        { add_header Cache-Control "no-cache" always; add_header X-Content-Type-Options "nosniff" always; }
+    location = /version.json { add_header Cache-Control "no-cache" always; add_header X-Content-Type-Options "nosniff" always; }
     location / { try_files $uri $uri/ =404; }
```

Edge (`app/deploy/patefona.caddy`, inside the `patefona.com { ... }` block; untested here):

```diff
+  @buildfiles path /sw.js /version.json
+  header @buildfiles Cache-Control "no-cache"
```

After applying: `curl -sI https://patefona.com/version.json | grep -i cache-control` must say `no-cache`; reload nginx with `docker compose restart web` (a bind-mounted single file is read only at start).

## Rollback

| Change | Undo |
|---|---|
| everything in this branch | `git revert <commit>...` (or do not merge); no host state depends on it |
| `sync.sh` receipt and gate | revert `app/deploy/sync.sh`; old behaviour returns, including restarting Icecast without a prompt |
| host receipts | `/srv/patefona/receipts/` is inert; delete it by hand if unwanted |
| local log | delete `app/.deploy-receipts/` (git-ignored) |
| build id | revert `vite.config.ts`, `src/build/`, `src/sw.ts`; `/version.json` disappears at the next deploy, a copy already on the host is harmless (remove `site/version.json` by hand) |
| `pack.py` skip | revert; then `version.json` in `dist/` would fail the pack step, so revert it together with `vite.config.ts` |
| cache headers | not applied here; if applied later, remove the two `location =` blocks / the `@buildfiles` matcher and restart `web` / reload Caddy |
