"""Local-only deployment-plan tests. No SSH, rsync or HTTP request is executed."""

import importlib.util
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / ".sdd/ops/deploy_site_react.py"
SPEC = importlib.util.spec_from_file_location("deploy_site_react", SCRIPT)
deploy = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(deploy)


def built_site(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text('<div id="root"></div><script src="/assets/main-123.js"></script>')
    (dist / "assets/main-123.js").write_text('document.getElementById("root");')
    return dist


class DeploymentPlanTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.directory.name)

    def tearDown(self):
        self.directory.cleanup()

    def test_rollback_verification_accepts_the_saved_vanilla_shell(self):
        # A successful rollback to vanilla must not be reported as a failure just
        # because the restored page has no React root. HTTP is mocked completely.
        with patch.object(deploy.urllib.request, "urlopen", return_value=io.BytesIO(b'<html><section id="set"></section></html>')):
            assert deploy.head_check(expect_react=False) == 0
        with patch.object(deploy.urllib.request, "urlopen", return_value=io.BytesIO(b'<html><section id="set"></section></html>')):
            assert deploy.head_check() == 4

    def test_dist_is_relative_to_repository_not_invocation_directory(self):
        assert deploy.DIST == SCRIPT.parents[2] / "dist"
    
    
    def test_rsync_copies_contents_and_protects_hosted_inputs(self):
        tmp_path = self.tmp_path
        dist = built_site(tmp_path)
        command = deploy.rsync_command(dist, "example:/srv/patefona/site/", dry=True)
        assert command[-2:] == [str(dist.resolve()) + "/", "example:/srv/patefona/site/"]
        assert "-n" in command
        assert "--delete-excluded" not in command
        patterns = [command[i + 1] for i, value in enumerate(command[:-1]) if value == "--exclude"]
        for protected in ("/data/", "/jingles/", "/idents/", "/media/", "/covers/", "/.well-known/", "/nowplaying*.json"):
            assert protected in patterns
    
    
    def test_missing_and_unbuilt_dist_fail_before_running_rsync(self):
        tmp_path = self.tmp_path
        with patch.object(deploy, "DIST", tmp_path / "missing"), patch.object(deploy.subprocess, "call") as call:
            assert deploy.rsync(dry=True) == 2
            call.assert_not_called()
        empty_dist = tmp_path / "empty"
        empty_dist.mkdir()
        with patch.object(deploy, "DIST", empty_dist):
            assert deploy.check() == 2
    
    
    def test_built_entrypoint_is_checked_locally(self):
        tmp_path = self.tmp_path
        dist = built_site(tmp_path)
        with patch.object(deploy, "DIST", dist), patch.object(deploy.subprocess, "call") as call:
            assert deploy.check() == 0
            call.assert_not_called()
            (dist / "index.html").write_text('<div id="root"></div><script src="/src/main.tsx"></script>')
            assert deploy.check() == 2
    
    
    def test_key_shaped_build_output_is_rejected(self):
        tmp_path = self.tmp_path
        dist = built_site(tmp_path)
        (dist / "assets/main-123.js").write_text('const forbidden = "-----BEGIN PRIVATE KEY-----";')
        with patch.object(deploy, "DIST", dist):
            assert deploy.check() == 3
    
    
    def test_missing_rollback_cannot_delete_site(self):
        tmp_path = self.tmp_path
        with patch.object(deploy, "ROLLBACK", tmp_path / "no-snapshot"), patch.object(deploy.sys, "argv", [str(SCRIPT), "rollback"]), patch.object(deploy.subprocess, "call") as call:
            assert deploy.main() == 2
            call.assert_not_called()

if __name__ == "__main__":
    unittest.main()
