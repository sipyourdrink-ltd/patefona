"""Exercise a real temporary release tree, no network, no production mutation."""
import importlib.util
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("pf_activate", Path(__file__).with_name("activate.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)

OLD, NEW, THIRD = "1" * 40, "2" * 40, "3" * 40
HOSTED = ("data/catalog.json", "data/schedule/today.json", "idents/ad.mp4", "covers/cover.jpg",
          "jingles/one.mp3", "media/movie.mp4", "press/index.html", "hanukkah/index.html",
          "tavrem/index.html", "SKILL.md", "llms.txt", "sitemap.xml", ".well-known/assetlinks.json")


def sample(version):
    files = {n: f"{version}-{n}".encode() for n in release.MUTABLE}
    js = f"assets/main-a_bcdef{version}.js"
    css = f"assets/main-L-abcde{version}.css"
    lazy = f"assets/hls-X123456{version}.js"
    files[js] = f"js-{version}".encode()
    files[css] = f"css-{version}".encode()
    files[lazy] = f"hls-{version}".encode()
    files["sw.js"] = (f'var precache=[{{url:"{js}",revision:null}},{{url:"{css}",revision:null}},'
                      f'{{url:"{lazy}",revision:null}}]').encode()
    files["index.html"] = (f'<div id="root"></div><link href="/{css}"><script src="/{js}"></script>').encode()
    return files


def bundle(files, sha=NEW, previous=OLD, mutate=lambda entries: None):
    manifest = {"sha": sha, "previous": previous, "files": {n: release.digest(v) for n, v in files.items()}}
    entries = [("release.json", json.dumps(manifest).encode())]
    entries.extend(("dist/" + n, data) for n, data in files.items())
    mutate(entries)
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w:gz") as output:
        for name, body in entries:
            info = tarfile.TarInfo(name)
            if body is None:
                info.type = tarfile.SYMTYPE
                info.linkname = "/data/catalog.json"
                output.addfile(info)
            else:
                info.size = len(body)
                output.addfile(info, io.BytesIO(body))
    stream.seek(0)
    return stream


class PublicProbeTest(unittest.TestCase):
    def test_probe_identifies_itself_and_hashes_the_public_response(self):
        body = b"published worker"

        def open_request(request, timeout):
            self.assertEqual(request.get_method(), "GET")
            prefix = "https://patefona.com/sw.js?release_probe="
            self.assertTrue(request.full_url.startswith(prefix))
            self.assertEqual(release.uuid.UUID(request.full_url[len(prefix):]).version, 4)
            self.assertEqual(request.get_header("User-agent"),
                             "Patefona-release-verifier/1 (+https://github.com/sipyourdrink-ltd/patefona)")
            self.assertEqual(request.get_header("Cache-control"), "no-cache")
            self.assertEqual(request.get_header("Accept-encoding"), "identity")
            self.assertEqual(timeout, 8)
            response = io.BytesIO(body)
            response.status = 200
            response.geturl = lambda: request.full_url
            return response

        with patch.object(release.urllib.request, "urlopen", side_effect=open_request) as opened:
            self.assertEqual(release.http_get("/sw.js"), release.digest(body))
        self.assertEqual(opened.call_count, 1)

    def test_refusals_and_redirected_responses_still_fail(self):
        for status, redirected in ((403, False), (404, False), (404, True), (200, True)):
            with self.subTest(status=status, redirected=redirected):
                def open_request(request, timeout):
                    url = "https://elsewhere.example/sw.js" if redirected else request.full_url
                    if status != 200:
                        raise release.urllib.error.HTTPError(url, status, "test response", {}, None)
                    response = io.BytesIO(b"worker")
                    response.status = status
                    response.geturl = lambda: url
                    return response

                with patch.object(release.urllib.request, "urlopen", side_effect=open_request):
                    if status == 404 and not redirected:
                        self.assertIsNone(release.http_get("/assets/__pf_missing__.js"))
                    else:
                        with self.assertRaises((release.urllib.error.HTTPError, ValueError)):
                            release.http_get("/sw.js")


class ActivationTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.site = Path(temp.name).resolve()
        self.a, self.b = sample("1"), sample("2")
        self.probes = []
        self.corrupt_route = None
        self.hosted = {k: f"preserve-{k}".encode() for k in HOSTED}
        for name, body in {**self.a, **self.hosted}.items():
            path = self.site / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(body)
        self.host_inodes = {n: (self.site / n).stat().st_ino for n in HOSTED}
        for mocked in (patch.object(release, "http_get", self.response), patch.object(release.time, "sleep")):
            mocked.start()
            self.addCleanup(mocked.stop)

    def response(self, route):
        sha = release.current_sha(self.site)
        self.probes.append((sha, route))
        if self.corrupt_route == (sha, route):
            return release.digest(b"stale")
        name = "index.html" if route in ("/", "/air", "/studio") else route.lstrip("/")
        path = self.site / name
        if route in ("/hi/", "/zh-hans/"):
            path = path / "index.html"
        return release.digest(path.read_bytes()) if path.is_file() else None

    def check_tree(self, sha, files):
        self.assertEqual(release.current_sha(self.site), sha)
        for name, body in files.items():
            path = self.site / name
            self.assertEqual(path.read_bytes(), body)
            if name in release.MUTABLE:
                self.assertFalse(os.path.isabs(os.readlink(path)))
                self.assertEqual(path.resolve(), self.site / release.RELEASES / sha / "dist" / name)
        for name, data in self.hosted.items():
            self.assertEqual((self.site / name).read_bytes(), data)
            self.assertEqual((self.site / name).stat().st_ino, self.host_inodes[name])

    def test_localized_pair_and_pre_language_rollback(self):
        release.bootstrap(self.site, OLD)
        self.b["hi/index.html"] = self.b["index.html"]
        with self.assertRaisesRegex(ValueError, "language pair"):
            release.receive(self.site, bundle(self.b))
        self.b["zh-hans/index.html"] = b"missing entry"
        with self.assertRaisesRegex(ValueError, "React root"):
            release.receive(self.site, bundle(self.b))
        self.b["zh-hans/index.html"] = self.b["index.html"]
        release.receive(self.site, bundle(self.b))
        self.check_tree(NEW, self.b)
        for route in ("/hi/", "/zh-hans/"):
            self.assertIn((NEW, route), self.probes)
        release.rollback(self.site, NEW)
        self.check_tree(OLD, self.a)
        for name in release.HOMES:
            self.assertFalse((self.site / name).exists())
        release.receive(self.site, bundle(self.b))
        self.check_tree(NEW, self.b)

    def test_localized_bootstrap(self):
        for name in release.HOMES:
            path = self.site / name
            path.parent.mkdir()
            path.write_bytes(self.a["index.html"])
        release.bootstrap(self.site, OLD)
        for name in release.HOMES:
            self.assertTrue((self.site / name).is_symlink())
            self.assertEqual((self.site / name).read_bytes(), self.a["index.html"])

    def test_refuse_unmanaged_locale_paths(self):
        release.bootstrap(self.site, OLD)
        self.b.update({name: self.b["index.html"] for name in release.HOMES})
        (self.site / "hi").symlink_to("press")
        with self.assertRaisesRegex(ValueError, "directory"):
            release.receive(self.site, bundle(self.b))
        (self.site / "hi").unlink()
        (self.site / "hi").mkdir()
        (self.site / "hi/index.html").write_bytes(b"reserved")
        with self.assertRaisesRegex(ValueError, "unmanaged"):
            release.receive(self.site, bundle(self.b))
        self.assertEqual((self.site / "hi/index.html").read_bytes(), b"reserved")
        self.check_tree(OLD, self.a)

    def test_bootstrap_promote_and_manual_rollback_keep_both_asset_sets(self):
        with self.assertRaises(ValueError):
            release.receive(self.site, bundle(self.b))
        release.bootstrap(self.site, OLD)
        self.check_tree(OLD, self.a)
        # A partially completed bootstrap can resume only for identical old bytes.
        (self.site / "sw.js").unlink()
        (self.site / "sw.js").write_bytes(self.a["sw.js"])
        release.bootstrap(self.site, OLD)
        self.check_tree(OLD, self.a)
        result = release.receive(self.site, bundle(self.b))
        self.assertEqual(result, {"active": NEW, "previous": OLD, "verified": True})
        self.check_tree(NEW, self.b)
        with self.assertRaisesRegex(ValueError, "unexpected active"):
            release.rollback(self.site, OLD)
        release.rollback(self.site, NEW)
        self.check_tree(OLD, self.a)
        for name, body in {**self.a, **self.b}.items():
            if name.startswith("assets/"):
                self.assertEqual((self.site / name).read_bytes(), body)
        with self.assertRaisesRegex(ValueError, "no predecessor"):
            release.rollback(self.site, OLD)

    def test_served_worker_or_routing_failure_reverts_pointer_and_rechecks_baseline(self):
        release.bootstrap(self.site, OLD)
        for route in ("/sw.js", "/studio", "/assets/__pf_missing__.js", "/assets/main-L-abcde2.css"):
            with self.subTest(route=route):
                self.probes.clear()
                self.corrupt_route = (NEW, route)
                with self.assertRaisesRegex(RuntimeError, "Restored and verified"):
                    release.receive(self.site, bundle(self.b))
                self.assertIn((NEW, route), self.probes)
                self.assertIn((OLD, "/sw.js"), self.probes)
                self.check_tree(OLD, self.a)

    def test_interrupted_postcheck_restores_predecessor(self):
        release.bootstrap(self.site, OLD)
        real_canary = release.canary

        def interrupted_canary(site, meta):
            if meta["sha"] == NEW:
                release.interrupted(1, None)
            return real_canary(site, meta)

        with patch.object(release, "canary", interrupted_canary), self.assertRaisesRegex(
                RuntimeError, "Restored and verified"):
            release.receive(self.site, bundle(self.b))
        self.check_tree(OLD, self.a)

    def test_drift_content_collision_and_concurrent_writer_block_promotion(self):
        release.bootstrap(self.site, OLD)
        with self.assertRaisesRegex(ValueError, "stale expected"):
            release.receive(self.site, bundle(self.b, previous=THIRD))
        with release.locked(self.site), self.assertRaises(BlockingIOError):
            release.receive(self.site, bundle(self.b))
        self.assertFalse((self.site / release.RELEASES / NEW).exists())
        conflict = dict(self.b)
        conflict["assets/main-a_bcdef1.js"] = b"same public filename, different bytes"
        with self.assertRaisesRegex(ValueError, "asset collision"):
            release.receive(self.site, bundle(conflict))
        with self.assertRaisesRegex(ValueError, "immutable release"):
            release.receive(self.site, bundle(self.b))
        self.check_tree(OLD, self.a)

    def test_truncated_forged_or_unapproved_inputs_do_not_stage(self):
        release.bootstrap(self.site, OLD)
        bad = [io.BytesIO(b"not gzip"), io.BytesIO(bundle(self.b).getvalue()[:-12]),
               bundle(self.b, sha="../not-a-commit"),
               bundle({**self.b, "index.html": b'<div id="root"></div><script src="/assets/bad.js"></script>'}),
               bundle(self.b, mutate=lambda x: x.append(x[1])),
               bundle(self.b, mutate=lambda x: x.append(("dist/assets/Foo-12345678.js", None))),
               bundle(self.b, mutate=lambda x: x.pop()),
               bundle(self.b, mutate=lambda x: x.__setitem__(1, (x[1][0], b"inconsistent")))]
        for name in (*HOSTED, "../data/catalog.json", "/tmp/foo", "assets/../sw.js", "assets/nohash.js"):
            bad.append(bundle({**self.b, name: b"foreign"}))
        for index, archive in enumerate(bad):
            with self.subTest(case=index), self.assertRaises((ValueError, OSError, tarfile.TarError, EOFError)):
                release.receive(self.site, archive)
        self.assertFalse((self.site / release.RELEASES / NEW).exists())
        self.check_tree(OLD, self.a)

    def test_rollback_refuses_corrupt_snapshot(self):
        release.bootstrap(self.site, OLD)
        release.receive(self.site, bundle(self.b))
        (self.site / release.RELEASES / OLD / "dist/sw.js").write_bytes(b"drift")
        with self.assertRaisesRegex(ValueError, "changed release file"):
            release.rollback(self.site, NEW)
        self.check_tree(NEW, self.b)

    def test_missing_precached_chunk_blocks_promotion_even_with_consistent_hashes(self):
        release.bootstrap(self.site, OLD)
        incomplete = dict(self.b)
        del incomplete["assets/hls-X1234562.js"]
        with self.assertRaisesRegex(ValueError, "worker precaches missing asset"):
            release.receive(self.site, bundle(incomplete))
        with self.assertRaisesRegex(ValueError, "worker missing shell entries"):
            release.receive(self.site, bundle({**self.b, "sw.js": b"var precache=[]"}))
        self.assertFalse((self.site / release.RELEASES / NEW).exists())
        self.check_tree(OLD, self.a)

    def test_incomplete_precache_blocks_bootstrap_and_rollback(self):
        chunk = "assets/hls-X1234561.js"
        (self.site / chunk).unlink()
        with self.assertRaisesRegex(ValueError, "worker precaches missing asset"):
            release.bootstrap(self.site, OLD)
        self.assertFalse((self.site / release.CURRENT).is_symlink())
        (self.site / chunk).write_bytes(self.a[chunk])
        release.bootstrap(self.site, OLD)
        release.receive(self.site, bundle(self.b))
        previous = self.site / release.RELEASES / OLD
        (previous / "dist" / chunk).unlink()
        meta = json.loads((previous / "release.json").read_text())
        del meta["files"][chunk]
        (previous / "release.json").write_text(json.dumps(meta))
        with self.assertRaisesRegex(ValueError, "worker precaches missing asset"):
            release.rollback(self.site, NEW)
        self.check_tree(NEW, self.b)

    def test_receive_does_not_follow_an_unmanaged_public_link(self):
        release.bootstrap(self.site, OLD)
        path = self.site / "sw.js"
        path.unlink()
        path.symlink_to("data/catalog.json")
        with self.assertRaisesRegex(ValueError, "unmanaged"):
            release.receive(self.site, bundle(self.b))
        self.assertEqual(path.read_bytes(), self.hosted["data/catalog.json"])
        self.assertEqual(release.current_sha(self.site), OLD)

    def test_restricted_receive_rejects_remote_commands(self):
        with patch.dict(os.environ, {"SSH_ORIGINAL_COMMAND": "rollback " + NEW}):
            for args in (["receive"], ["rollback", NEW], ["bootstrap", OLD]):
                with self.assertRaises(ValueError):
                    release.main(args)


if __name__ == "__main__":
    unittest.main()
