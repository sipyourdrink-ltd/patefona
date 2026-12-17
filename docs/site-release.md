# Patefona frontend release

For the full source distribution, see [Patefona Broadcast Kit releases](kit-release.md).

**Actions → Deploy React site (maintainers) → Run workflow**, branch **main**.
A push, merge, tag or scheduled job cannot start this workflow. It ships only the
React frontend. Radio, schedules, catalogs, TV, hosted media, nginx and Docker
are outside its release tree. For live sampling use the separate [public
receiver workflow](../ops/streams/README.md).

## Language routes

Update the host receiver before sending the first multilingual archive. The
receiver validates and probes both `/hi/` and `/zh-hans/` against the release
manifest. A legacy snapshot can omit both pages. On rollback the same relative
links point into the older snapshot, so newer pages cannot leak into that
release. The sitemap remains host-managed and must be verified separately.

## Release procedure

1. Get the full active SHA from the last verified operator receipt. Confirm
   current main has successful **frontend** and **ci-ok** push jobs.
2. Run **plan** with that active SHA in **previous**. This builds and validates
   the archive without a server connection. The summary records the candidate,
   predecessor and SHA-256. The artifact expires in seven days.
3. To publish, select **deploy** in a new run and supply the same verified
   predecessor. Review the actual deploy run's SHA and digest before approving
   the protected environment. A new run builds its own archive. A plan from
   another run cannot be substituted. A changed main or predecessor stops the run.
4. Require the final JSON with the expected active and previous SHA and
   `verified: true`. Check a returning browser with the previous service worker,
   direct navigation to /air and /studio, TV and radio playback. Run the public
   receiver workflow for a separate stream report.

Only the original dispatcher with the built-in **maintain** or **admin**
[repository role](https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user)
may release. The workflow checks `role_name` and the human account type,
rejects re-runs and rechecks the main SHA, role and both CI jobs after any wait.
If the read-only token cannot read this information, the job fails closed.
A skipped activation is never a deployment receipt.

## One-time onboarding by the native operator

* Confirm the exact **currently served** React SHA against the live files.
  Keep an independent backup. Stop the previous site writer, including
  frontend overlays, old rollbacks, default or site-only sync and prune tasks.
  These can overwrite the stable links or delete the releases. Existing data
  jobs must have disjoint paths. Verify the 19 regular shell files listed in
  `ops/bluegreen/activate.py`, generated worker format, same-filesystem hard
  links, available space and nginx read access. Stop on drift.
* Keep the existing `/srv/patefona/site` bind mount. Ensure nginx follows
  internal relative links, does not expose /.pf-* directly, returns 404 for
  absent assets and serves the correct HTML for SPA routes. Leave the parent
  mount in place. Verify these conditions with the host operator before setup.
* Install the reviewed `activate.py` **outside** the web root and release
  archive, owned by the operator and read-only for the receiver. Use a dedicated
  restricted service account, Python 3.12 and a 022 umask so nginx can read
  new files. Under the site lock, the local operator initializes the baseline
  with `python3 /opt/patefona/activate.py bootstrap CURRENT_SHA`. This copies
  the live bytes and replaces each fixed entry with a relative link to those
  same bytes. Check the bootstrap receipt and served files. An interrupted
  bootstrap can resume only with that same SHA. Do not proceed on failure.
* The dedicated deployment identity must run only the fixed forced command
  `python3 /opt/patefona/activate.py receive` with no client command, PTY,
  forwarding or other shell access. The receiver reads its archive on stdin.
  The archive never installs or upgrades the receiver. Review receiver updates
  separately. Provisioning and access changes belong to the native operator.
* Preconfigure the protected GitHub environment **patefona-production** for
  **main only**, with mandatory maintainer review, self-review disabled and
  no bypass. Protect changes to workflows, the release helpers and main.
  Use only an environment-scoped secret `PATEFONA_DEPLOY_KEY` and environment
  variables `PATEFONA_SSH_HOST`, `PATEFONA_SSH_USER` and
  `PATEFONA_KNOWN_HOSTS` containing independently verified host lines.
  Never put credentials in repository variables, logs or artifacts.
  Enable the **repository** variable `PATEFONA_BLUEGREEN_READY=true` last.
  This gates queueing. For an already queued job, withhold environment approval.

## Switch and recovery

The per-site file lock serializes changes. The receiver validates archive types,
size, SHA pair, file allowlist, digests, HTML entries and worker chunk inventory.
It stages a new immutable directory, retains old hash-named assets for open
tabs and atomically replaces one relative link, `.pf-current`. New hashed
asset source maps are omitted because checkout paths can differ across runners.
The release manifest records every shipped byte by SHA-256.

The receiver compares public HTTPS response hashes for the shell, entry assets,
worker and manifest, checks SPA routes and requires a missing asset to return
404. A failed check restores the old pointer and probes it again. In case of
power loss, interruption, ambiguous SSH results or failed recovery probes,
freeze releases and read back the pointer and served bytes before proceeding.
A local operator may run `python3 /opt/patefona/activate.py rollback EXPECTED_ACTIVE_SHA`
to return to its recorded predecessor. Verify the receipt and browser again.
No automatic garbage collection runs. Monitor disk usage and retain old assets
for cached clients. Public samples and browser/device acceptance are separate.
