"""Check first-party MCP discovery and the registry alias without network access."""

import hashlib
import json
import re
import unittest
from pathlib import Path

import mcp_server

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "app/site"
CLIENT_URL = "https://mcp.patefona.com/mcp"
REGISTRY_ALIAS = "https://patefona.com/mcp"


class TestMcpDiscovery(unittest.TestCase):
    def test_card_and_registry_describe_one_service(self):
        card = json.loads((SITE / ".well-known/mcp.json").read_bytes())
        manifest = json.loads((ROOT / "server.json").read_bytes())
        for descriptor, url in ((card, CLIENT_URL), (manifest, REGISTRY_ALIAS)):
            with self.subTest(url=url):
                self.assertEqual(descriptor["name"], mcp_server.SERVER_NAME)
                self.assertEqual(descriptor["version"], mcp_server.SERVER_VERSION)
                self.assertIn(
                    ("streamable-http", url),
                    [(remote["type"], remote["url"]) for remote in descriptor["remotes"]],
                )
        remote = next(item for item in card["remotes"] if item["url"] == CLIENT_URL)
        self.assertCountEqual(remote["supportedProtocolVersions"], mcp_server.SUPPORTED_PROTOCOLS)
        self.assertLessEqual(len(card["description"]), 100)

    def test_client_guides_use_the_dedicated_url(self):
        for document in ("SKILL.md", "llms.txt"):
            with self.subTest(document=document):
                self.assertIn(CLIENT_URL, (SITE / document).read_text(encoding="utf-8"))
        self.assertIn(f"--transport http patefona {CLIENT_URL}", mcp_server.render_mcp_landing_html())
        guide = (ROOT / "docs/mcp.md").read_text(encoding="utf-8")
        setup, heading, registry = guide.partition("\n## ")
        self.assertTrue(heading, "The registry address needs its own section")
        endpoint = r"`(https://(?:mcp\.)?patefona\.com/mcp)`"
        self.assertEqual(re.findall(endpoint, setup), [CLIENT_URL])
        self.assertEqual(re.findall(endpoint, registry), [REGISTRY_ALIAS])

    def test_discovery_index_matches_the_served_skill_source(self):
        index = json.loads((SITE / ".well-known/agent-skills/index.json").read_bytes())
        skill = next(item for item in index["skills"] if item["name"] == "patefona")
        self.assertEqual(skill["url"], "https://patefona.com/SKILL.md")
        self.assertEqual(skill["digest"], "sha256:" + hashlib.sha256((SITE / "SKILL.md").read_bytes()).hexdigest())
