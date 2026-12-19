"""Exercise dispatch policy and real packaging without a network or credentials."""
import io
from pathlib import Path
import re

import pytest

from ops.bluegreen import activate, gate, pack
from ops.bluegreen.test_activate import NEW, OLD, sample


def dispatch():
    return dict(GITHUB_SHA=NEW, GITHUB_REPOSITORY=gate.REPO, GITHUB_EVENT_NAME="workflow_dispatch",
                GITHUB_REF="refs/heads/main", GITHUB_RUN_ATTEMPT="1", GITHUB_ACTOR="tester",
                GITHUB_TRIGGERING_ACTOR="tester", MODE="deploy", PREVIOUS=OLD, READY="true")


def responses():
    run = dict(head_sha=NEW, head_branch="main", event="push", conclusion="success", id=42)
    return {
        "collaborators/tester/permission": {"user": {"login": "tester", "type": "User"},
                                            "role_name": "maintain", "permission": "write"},
        f"actions/workflows/ci.yml/runs?event=push&branch=main&head_sha={NEW}&per_page=1": {"workflow_runs": [run]},
        "actions/runs/42/jobs?per_page=100": {"jobs": [dict(name=n, head_sha=NEW, conclusion="success")
                                                       for n in ("frontend", "ci-ok")]},
        "commits/main": {"sha": NEW},
    }


def test_plan_without_production_and_maintainer_dispatch():
    env = dispatch()
    assert gate.check(env, NEW, responses().__getitem__)["ci"] == 42
    env.update(MODE="plan", READY="")
    api = responses()
    api["collaborators/tester/permission"]["role_name"] = "admin"
    assert gate.check(env, NEW, api.__getitem__)["mode"] == "plan"


@pytest.mark.parametrize("change", [
    dict(GITHUB_REF="refs/heads/pr"), dict(GITHUB_REPOSITORY="fork/patefona"),
    dict(GITHUB_RUN_ATTEMPT="2"), dict(GITHUB_EVENT_NAME="push"),
    dict(GITHUB_TRIGGERING_ACTOR="someone-else"), dict(PREVIOUS="latest"),
    dict(PREVIOUS=NEW), dict(READY=""), dict(MODE="other"),
])
def test_reject_dispatch(change):
    with pytest.raises(ValueError):
        gate.check(dispatch() | change, NEW, responses().__getitem__)


def test_recheck_after_approval():
    api = responses()
    role, runs, jobs, branch = api.values()
    run = runs["workflow_runs"][0]
    for obj, key, value in [
        (role, "role_name", "write"), (role["user"], "login", "former-user"),
        (role["user"], "type", "Bot"), (run, "conclusion", None),
        (run, "head_sha", OLD), (run, "head_branch", "feature"), (run, "event", "pull_request"),
        (runs, "workflow_runs", []), (jobs, "jobs", []), (jobs["jobs"][1], "conclusion", "skipped"),
        (jobs["jobs"][0], "head_sha", OLD), (branch, "sha", OLD),
    ]:
        original = obj[key]
        obj[key] = value
        with pytest.raises(ValueError):
            gate.check(dispatch(), NEW, api.__getitem__)
        obj[key] = original
    with pytest.raises(ValueError):
        gate.check(dispatch(), OLD, api.__getitem__)


def test_receiver_must_confirm_the_pair():
    good = {"previous": OLD, "active": NEW, "verified": True}
    gate.verify_receipt(good, NEW, OLD)
    for change in [dict(previous=NEW), dict(active=OLD), dict(verified="true"), dict(verified=False)]:
        with pytest.raises(ValueError):
            gate.verify_receipt(good | change, NEW, OLD)


def test_nginx_hides_receiver_state_but_keeps_public_paths():
    config = (Path(__file__).resolve().parents[2] / "app/deploy/nginx.conf").read_text()
    denied = tuple(re.findall(r"(?m)^\s*location\s+\^~\s+(\S+)\s*\{\s*return\s+404;\s*\}", config))
    for name in (activate.CURRENT, f"{activate.RELEASES}/{OLD}/release.json", ".pf-lock", ".pf-next-test"):
        assert f"/{name}".startswith(denied), name
    for name in (*activate.MUTABLE, ".well-known/mcp.json", "assets/main-12345678.js", "air", "studio"):
        assert not f"/{name}".startswith(denied), name


def test_reproducible_package_excludes_data_and_path_dependent_sourcemaps(tmp_path):
    payload = sample("2")
    for name, body in payload.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
    archive = pack.build(tmp_path, NEW, OLD)
    (tmp_path / "sitemap.xml").write_text("host-managed sitemap")
    (tmp_path / "version.json").write_text('{"sha":"x","builtAt":"2026-12-19T00:00:00.000Z","version":"0"}')
    (tmp_path / "data").mkdir()
    (tmp_path / "data/catalog.json").write_text("hosted input")
    (tmp_path / "assets/main-a_bcdef2.js.map").write_bytes(b"source paths")
    assert pack.build(tmp_path, NEW, OLD) == archive
    meta, files = activate.unpack(io.BytesIO(archive))
    assert files == payload and meta["previous"] == OLD and meta["sha"] == NEW
    unexpected = tmp_path / "media.mp4"
    unexpected.write_bytes(b"hosted")
    with pytest.raises(ValueError, match="unexpected output"):
        pack.build(tmp_path, NEW, OLD)
    unexpected.unlink()
    unexpected.symlink_to("index.html")
    with pytest.raises(ValueError, match="symlink"):
        pack.build(tmp_path, NEW, OLD)


def test_production_workflow_has_only_manual_entry_and_scoped_key():
    path = Path(__file__).resolve().parents[2] / ".github/workflows/deploy-site.yml"
    workflow = path.read_text()
    triggers = workflow.split("\non:\n")[1].split("\npermissions:")[0]
    assert [line for line in triggers.splitlines() if line.startswith("  ") and not line.startswith("   ")] == ["  workflow_dispatch:"]
    assert "default: plan" in triggers
    build, send = workflow.split("  activate:\n")
    assert "secrets." not in build and "environment: patefona-production" in send
    assert "inputs.mode == 'deploy'" in send and "PATEFONA_BLUEGREEN_READY" in send
    assert "ops/bluegreen/gate.py" in build and send.index("ops/bluegreen/gate.py") < send.index("secrets.")
    assert "StrictHostKeyChecking=yes" in send and "ops/bluegreen/gate.py receipt" in send
