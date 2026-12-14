"""Check release metadata directly from the kit source tree."""

import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_kit_version_matches_latest_changelog_entry() -> None:
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    version = project["version"]
    number = r"(?:0|[1-9][0-9]*)"
    assert re.fullmatch(rf"{number}\.{number}\.{number}", version), "Expected MAJOR.MINOR.PATCH"
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    latest = next((line for line in changelog.splitlines() if line.startswith("## ")), None)
    assert latest == f"## {version}"
