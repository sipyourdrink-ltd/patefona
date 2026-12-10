"""Fail closed on a stale, repeated, unauthorized or untested dispatch."""
import json
import os
import subprocess
import sys

if __package__:
    from .activate import checked_sha, require
else:
    from activate import checked_sha, require

REPO = "sipyourdrink-ltd/patefona"


def github(path):
    return json.loads(subprocess.check_output(["gh", "api", f"repos/{REPO}/{path}"], timeout=25))


def check(env, checkout, api=github):
    sha = checked_sha(env["GITHUB_SHA"])
    actor = env["GITHUB_ACTOR"]
    require(env["GITHUB_REPOSITORY"] == REPO and env["GITHUB_EVENT_NAME"] == "workflow_dispatch"
            and env["GITHUB_REF"] == "refs/heads/main" and env["GITHUB_RUN_ATTEMPT"] == "1"
            and actor == env["GITHUB_TRIGGERING_ACTOR"], "only a fresh main dispatch is allowed")
    require(checkout == sha and checked_sha(env["PREVIOUS"]) != sha, "invalid release pair")
    require(env["MODE"] in ("plan", "deploy"), "invalid operation")
    require(env["MODE"] == "plan" or env.get("READY") == "true", "receiver not enabled")
    role = api(f"collaborators/{actor}/permission")
    user = role["user"]
    require(user["login"] == actor and user["type"] == "User"
            and role["role_name"] in ("maintain", "admin"), "maintainer or admin required")
    runs = api(f"actions/workflows/ci.yml/runs?event=push&branch=main&head_sha={sha}&per_page=1")
    require(runs["workflow_runs"], "missing main CI")
    run = runs["workflow_runs"][0]
    require(run["head_sha"] == sha and run["head_branch"] == "main" and run["event"] == "push"
            and run["conclusion"] == "success", "main CI has not passed")
    jobs = api(f"actions/runs/{run['id']}/jobs?per_page=100")["jobs"]
    passed = {j["name"] for j in jobs if j["conclusion"] == "success" and j["head_sha"] == sha}
    require({"frontend", "ci-ok"} <= passed, "both CI jobs must pass on the release")
    require(api("commits/main")["sha"] == sha, "main has moved")
    return {"actor": actor, "sha": sha, "ci": run["id"], "mode": env["MODE"]}


def verify_receipt(result, sha, previous):
    require(set(result) == {"verified", "active", "previous"} and result["verified"] is True
            and result["active"] == checked_sha(sha) and result["previous"] == checked_sha(previous),
            "missing or mismatched release confirmation")


if __name__ == "__main__":
    if sys.argv[1:] == ["receipt"]:
        receipt = json.load(sys.stdin)
        verify_receipt(receipt, os.environ["GITHUB_SHA"], os.environ["PREVIOUS"])
        print(json.dumps(receipt))
    else:
        head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        print(json.dumps(check(os.environ, head)))
