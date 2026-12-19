"""Run the shell tests for sync.sh deploy receipts (fake ssh/rsync/docker; needs bash, git, python3)."""
from pathlib import Path
import subprocess


def test_sync_receipt_shell_suite():
    script = Path(__file__).resolve().parent / "test_sync_receipt.sh"
    result = subprocess.run(["bash", str(script)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
