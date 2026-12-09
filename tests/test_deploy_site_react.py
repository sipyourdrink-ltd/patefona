"""Deployment acceptance against temporary directories and a mocked HTTP origin."""

import importlib.util
import io
import os
import re
import tempfile
import unittest
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from fnmatch import fnmatchcase
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlsplit


SCRIPT = Path(__file__).resolve().parents[1] / ".sdd/ops/deploy_site_react.py"
SPEC = importlib.util.spec_from_file_location("deploy_site_react", SCRIPT)
deploy = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(deploy)


def write(root, name, contents):
    target = root / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(contents)


class Response(io.BytesIO):
    def __init__(self, body, url):
        super().__init__(body)
        self.url = url

    def geturl(self):
        return self.url


class DeploymentPlanTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.base = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.site, self.dist, self.snap = (self.base / n for n in ("site", "dist", "backup"))
        self.legacy = {
            "index.html": '<section id="set">Vanilla</section>',
            "sw.js": "legacy-worker",
            "manifest.webmanifest": '{"name":"legacy"}',
            "registerSW.js": "legacy-register",
            "workbox-old.js": "legacy-workbox",
            "hanukkah/index.html": "legacy-hanukkah",
            "legacy-unique.css": "legacy-style",
        }
        self.runtime = {
            "data/schedule/live.json": "live scheduler",
            ".well-known/public-key": "runtime-public-key",
            "nowplaying-world.json": "runtime-nowplaying",
            "jingles/one.mp3": "runtime-jingle",
        }
        self.build = {
            "index.html": '<div id="root"></div><script src="/assets/main-123.js"></script>',
            "assets/main-123.js": 'document.getElementById("root");',
            "sw.js": "react-worker",
            "manifest.webmanifest": '{"name":"react"}',
        }
        for name, contents in {**self.legacy, **self.runtime}.items():
            write(self.site, name, contents)
        for name, contents in {**self.build, **dict.fromkeys(self.runtime, "build overwrite")}.items():
            write(self.dist, name, contents)
        for field, value in {"DIST": self.dist, "DEST": str(self.site) + "/",
                             "ROLLBACK": self.snap, "LOCK": self.base / "deploy.lock"}.items():
            stack.enter_context(patch.object(deploy, field, value))
        self.paths = []
        self.misroute = None
        nginx = (SCRIPT.parents[2] / "app/deploy/nginx.conf").read_text()
        shell_routes = re.findall(r"location ~ (\S+) \{\s*try_files /index\.html =404;", nginx)

        def fake_http(request, timeout):
            url = request if isinstance(request, str) else request.full_url
            route = urlsplit(url).path
            self.paths.append(route)
            if route in ("/sw.js", "/manifest.webmanifest") or (route.startswith("/assets/") and (self.site / route[1:]).is_file()):
                file = self.site / route[1:]
            elif route == "/" or any(re.fullmatch(pattern, route) for pattern in shell_routes):
                file = self.site / "index.html"
            else:
                raise HTTPError(url, 404, "fixture missing", {}, None)
            return Response(file.read_bytes(), deploy.URL if route == self.misroute else url)

        stack.enter_context(patch.object(deploy.urllib.request, "urlopen", side_effect=fake_http))

    def run_mode(self, *args):
        with patch.object(deploy.sys, "argv", [str(SCRIPT), *args]), redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            return deploy.main()

    def test_dist_location_and_entrypoint_validation(self):
        self.assertEqual(deploy.ROOT / "dist", SCRIPT.parents[2] / "dist")
        self.assertEqual(self.run_mode("check"), 0)
        write(self.dist, "assets/main-123.js", "-----BEGIN PRIVATE KEY-----")
        self.assertEqual(self.run_mode("check"), 3)
        (self.dist / "assets/main-123.js").unlink()
        self.assertEqual(self.run_mode("check"), 2)

    def test_dry_run_is_itemized_and_writes_nothing(self):
        command = deploy.rsync_command(self.dist, deploy.DEST, dry=True)
        self.assertIn("--itemize-changes", command)
        self.assertIn("-n", command)
        self.assertFalse(any(arg.startswith("--delete") for arg in command))
        self.assertEqual(self.run_mode("dry-run"), 0)
        self.assertEqual((self.site / "index.html").read_text(), self.legacy["index.html"])
        self.assertFalse(self.snap.exists())

    def test_deploy_then_rollback_preserves_legacy_and_runtime_and_restores_worker(self):
        self.assertEqual(self.run_mode("deploy"), 0)
        for name, body in self.build.items():
            self.assertEqual((self.site / name).read_text(), body)
        for name in ("registerSW.js", "workbox-old.js", "hanukkah/index.html", "legacy-unique.css"):
            self.assertEqual((self.site / name).read_text(), self.legacy[name])
        for name, body in self.runtime.items():
            self.assertEqual((self.site / name).read_text(), body)
        self.assertTrue({"/shelf/OST1", "/hanukkah", "/air", "/sw.js", "/manifest.webmanifest"} <= set(self.paths))
        self.assertTrue(any(path.startswith("/api/") for path in self.paths))
        write(self.site, "data/schedule/live.json", "running scheduler update")
        self.paths.clear()
        self.assertEqual(self.run_mode("rollback"), 0)
        for name, body in self.legacy.items():
            self.assertEqual((self.site / name).read_text(), body)
        self.assertEqual((self.site / "data/schedule/live.json").read_text(), "running scheduler update")
        self.assertTrue({"/", "/sw.js", "/manifest.webmanifest"} <= set(self.paths))

    def test_two_saves_never_mix_and_failed_save_never_publishes(self):
        self.assertEqual(self.run_mode("save"), 0)
        first = (self.snap / "current").read_text().strip()
        (self.site / "legacy-unique.css").unlink()
        write(self.site, "next.css", "second snapshot")
        self.assertEqual(self.run_mode("save"), 0)
        second = (self.snap / "current").read_text().strip()
        self.assertNotEqual(first, second)
        self.assertFalse((self.snap / second / "site/legacy-unique.css").exists())
        self.assertFalse((self.snap / first / "site/next.css").exists())
        self.assertFalse((self.snap / second / "site/data").exists())
        with patch.object(deploy.subprocess, "call", return_value=23):
            self.assertEqual(self.run_mode("save"), 23)
        self.assertEqual((self.snap / "current").read_text().strip(), second)
        self.assertEqual(self.run_mode("rollback", first), 0)
        self.assertTrue((self.site / "legacy-unique.css").exists())

    def test_refuses_missing_incomplete_corrupt_or_wrong_target_snapshot(self):
        self.assertEqual(self.run_mode("rollback"), 2)
        (self.site / "sw.js").unlink()
        self.assertEqual(self.run_mode("deploy"), 2)
        self.assertEqual((self.site / "index.html").read_text(), self.legacy["index.html"])
        write(self.site, "sw.js", self.legacy["sw.js"])
        self.assertEqual(self.run_mode("save"), 0)
        name = (self.snap / "current").read_text().strip()
        with patch.object(deploy, "DEST", str(self.base / "other-site") + "/"):
            self.assertEqual(self.run_mode("rollback"), 2)
        write(self.snap / name / "site", "workbox-old.js", "corrupt")
        self.assertEqual(self.run_mode("rollback"), 2)
        self.assertEqual(self.run_mode("rollback", "../outside"), 2)

    def test_same_size_worker_with_unchanged_mtime_is_replaced_and_restored(self):
        write(self.site, "sw.js", "old-worker")
        write(self.dist, "sw.js", "new-worker")
        for worker in (self.site / "sw.js", self.dist / "sw.js"):
            os.utime(worker, (1600000000, 1600000000))
        self.assertEqual(self.run_mode("deploy"), 0)
        self.assertEqual((self.site / "sw.js").read_text(), "new-worker")
        self.assertEqual(self.run_mode("rollback"), 0)
        self.assertEqual((self.site / "sw.js").read_text(), "old-worker")

    def test_existing_react_shell_missing_its_entry_cannot_become_the_rollback(self):
        write(self.site, "index.html", self.build["index.html"])
        self.assertEqual(self.run_mode("deploy"), 2)
        self.assertFalse((self.snap / "current").exists())
        self.assertEqual((self.site / "sw.js").read_text(), self.legacy["sw.js"])

    def test_postcheck_rejects_deep_link_redirecting_to_root(self):
        self.misroute = "/shelf/OST1"
        self.assertEqual(self.run_mode("deploy"), 4)

    def test_public_postchecks_leave_caddy_backends_untouched(self):
        caddy = (SCRIPT.parents[2] / "app/deploy/patefona.caddy").read_text()
        origin = caddy.split("\npatefona.com {", 1)[1].split("\n}", 1)[0]
        named = dict(re.findall(r"(?m)^  (@\S+) path (.+)$", origin))
        backend_paths = []
        for selector, block in re.findall(r"(?ms)^  handle(?:_path)? (\S+) \{(.*?)^  \}", origin):
            if re.search(r"(?m)^    reverse_proxy (?!patefona-web:)\S+", block):
                paths = named[selector] if selector.startswith("@") else selector
                backend_paths.extend(paths.split())

        self.assertIn("/mcp", backend_paths)
        self.assertEqual(self.run_mode("deploy"), 0)
        conflicts = [path for path in self.paths if any(fnmatchcase(path, pattern) for pattern in backend_paths)]
        self.assertEqual(conflicts, [])

    def test_nginx_routes_match_only_site_routes_and_one_shelf_segment(self):
        config = (SCRIPT.parents[2] / "app/deploy/nginx.conf").read_text()
        allow = re.findall(r"location ~ (\S+) \{\s*try_files /index\.html =404;", config)
        self.assertTrue(allow)
        for path in ("/air", "/shelf/", "/shelf/OST1", "/find", "/studio", "/showcase",
                     "/hanukkah", "/hanukkah/", "/about", "/terms", "/mcp", "/privacy", "/credits"):
            self.assertTrue(any(re.fullmatch(pattern, path) for pattern in allow), path)
        for path in ("/unknown", "/api/unknown", "/assets/missing.js", "/shelf/a/b",
                     "/shelf/missing.js", "/hanukkah/extra", "/air/extra"):
            self.assertFalse(any(re.fullmatch(pattern, path) for pattern in allow), path)
        self.assertIn("location / { try_files $uri $uri/ =404; }", config)


if __name__ == "__main__":
    unittest.main()
