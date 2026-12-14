"""Exercise sync.sh with real rsync filters, a local destination and no SSH."""
import os
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.parametrize("prune", [False, True])
def test_data_only_sync_preserves_host_catalog_and_schedule(tmp_path, prune):
    rsync = shutil.which("rsync")
    if not rsync or subprocess.run([rsync, "--chmod=D755,F644", "--version"], capture_output=True).returncode:
        pytest.skip("requires rsync with --chmod")

    original = Path(__file__).resolve().parents[1] / "app/deploy/sync.sh"
    script = tmp_path / "app/deploy/sync.sh"
    script.parent.mkdir(parents=True)
    script.write_text(original.read_text().replace("LOCK=/tmp/patefona-sync.lock", 'LOCK="$APP/sync.lock"'))
    # A slash before the colon makes this a local rsync pathname.
    source = tmp_path / "app/site"
    target = tmp_path / "local:/srv/patefona/site"
    for site in (source, target):
        (site / "data/schedule").mkdir(parents=True)
        for name in ("catalog.json", "schedule/index.json", "radio-credits.json", "showcase-fr.json", "lexicon.json"):
            (site / "data" / name).write_text("new" if site == source else "existing")
    (source / "config.js").write_text("mixerApi: null")
    (target / "data/schedule/live.json").write_text("host-only day")
    (target / "data/stale.json").write_text("ordinary data")
    (target / "old-page.html").write_text("outside data")

    # Add itemization to the real command without changing its file selection.
    wrapper = tmp_path / "rsync"
    wrapper.write_text('#!/bin/sh\nexec "$REAL_RSYNC" --itemize-changes "$@"\n')
    wrapper.chmod(0o700)
    env = dict(os.environ, PATH=f"{tmp_path}:{os.environ['PATH']}", REAL_RSYNC=rsync,
               RSYNC_RSH="false", PATEFONA_SSH=str(tmp_path / "local"))
    args = ["bash", str(script), "--dry-run", "--site-only", "--data-only-site"]
    if prune:
        args.append("--prune-site")
    plan = subprocess.run(args, env=env, capture_output=True, text=True, check=True).stdout
    assert "lexicon.json" in plan
    assert ("stale.json" in plan) == prune
    for protected in ("catalog.json", "schedule/", "radio-credits.json", "showcase-fr.json", "old-page.html", "config.js"):
        assert protected not in plan
