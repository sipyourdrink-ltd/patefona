"""Modern MCP wire contracts and legacy compatibility, with no external requests."""

import base64
import http.client
import json
import threading
import unittest

import mcp_server as mcp
import server


def modern_request(method, params=None, version=mcp.MODERN_PROTOCOL):
    params = dict(params or {})
    params["_meta"] = {
        mcp.META_PREFIX + "protocolVersion": version,
        mcp.META_PREFIX + "clientCapabilities": {},
        mcp.META_PREFIX + "clientInfo": {"name": "patefona-contract-test", "version": "1.0"},
    }
    headers = {
        "MCP-Protocol-Version": version, "Mcp-Method": method,
        "Content-Type": "application/json", "Accept": "application/json, text/event-stream",
    }
    name = params.get("name") if method in ("tools/call", "prompts/get") else params.get("uri")
    if name is not None:
        headers["Mcp-Name"] = name
    return {"jsonrpc": "2.0", "id": "test-1", "method": method, "params": params}, headers


def dispatch(body, headers=None):
    return mcp.handle_mcp_post(json.dumps(body).encode(), fetcher=lambda _url: None, headers=headers)


class TestModernProtocol(unittest.TestCase):
    def test_discovery_advertises_versions_and_identity_without_initialization(self):
        body, headers = modern_request("server/discover")
        status, reply = dispatch(body, headers)
        self.assertEqual(status, 200)
        result = reply["result"]
        self.assertEqual(result["supportedVersions"], mcp.SUPPORTED_PROTOCOLS)
        self.assertEqual(result["resultType"], "complete")
        self.assertEqual(result["_meta"][mcp.META_PREFIX + "serverInfo"]["version"], "1.0.1")
        self.assertFalse(result["capabilities"]["resources"]["subscribe"])
        self.assertNotIn("extensions", result["capabilities"])

    def test_all_cacheable_operations_have_required_hints(self):
        for method, params in (
            ("server/discover", {}), ("tools/list", {}), ("resources/list", {}),
            ("resources/templates/list", {}), ("prompts/list", {}),
            ("resources/read", {"uri": "patefona://streams.m3u"}),
        ):
            with self.subTest(method=method):
                body, headers = modern_request(method, params)
                status, reply = dispatch(body, headers)
                self.assertEqual(status, 200)
                result = reply["result"]
                self.assertEqual((result["resultType"], result["ttlMs"], result["cacheScope"]), ("complete", 0, "private"))

    def test_tools_and_prompts_work_without_a_session(self):
        for method, params in (
            ("tools/call", {"name": "list_streams", "arguments": {}}),
            ("prompts/get", {"name": "what_is_playing"}),
        ):
            with self.subTest(method=method):
                body, headers = modern_request(method, params)
                status, reply = dispatch(body, headers)
                self.assertEqual(status, 200)
                self.assertEqual(reply["result"]["resultType"], "complete")
                self.assertNotIn("ttlMs", reply["result"])

    def test_tool_input_errors_are_actionable_tool_results(self):
        for name, arguments in (
            ("setup_device", {}), ("now_playing", {"region": "unsupported"}),
            ("get_schedule", {"hours": "tomorrow"}), ("get_schedule", {"hours": 25}),
            ("search_archive", {"query": "jazz", "limit": True}),
        ):
            with self.subTest(name=name, arguments=arguments):
                status, reply = dispatch(*modern_request("tools/call", {"name": name, "arguments": arguments}))
                self.assertEqual(status, 200)
                self.assertTrue(reply["result"]["isError"])
                self.assertEqual(reply["result"]["resultType"], "complete")

    def test_modern_results_do_not_leak_into_a_later_legacy_request(self):
        body, headers = modern_request("tools/list")
        dispatch(body, headers)
        status, reply = dispatch({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        self.assertEqual(status, 200)
        self.assertEqual(set(reply["result"]), {"tools"})

    def test_every_legacy_revision_keeps_the_handshake_shape(self):
        for version in mcp.LEGACY_PROTOCOLS:
            with self.subTest(version=version):
                status, reply = dispatch({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": version}})
                self.assertEqual(status, 200)
                self.assertEqual(reply["result"]["protocolVersion"], version)
                self.assertIn("serverInfo", reply["result"])
                self.assertNotIn("resultType", reply["result"])

    def test_a_legacy_handshake_cannot_claim_modern_semantics(self):
        _, reply = dispatch({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": mcp.MODERN_PROTOCOL}})
        self.assertEqual(reply["result"]["protocolVersion"], "2025-11-25")

    def test_unknown_or_removed_modern_methods_return_http_404(self):
        for method in ("ping", "initialize", "unknown/method", "subscriptions/listen"):
            with self.subTest(method=method):
                status, reply = dispatch(*modern_request(method))
                self.assertEqual((status, reply["error"]["code"]), (404, -32601))

    def test_unsupported_revision_lists_supported_versions(self):
        status, reply = dispatch(*modern_request("server/discover", version="2099-01-01"))
        self.assertEqual((status, reply["error"]["code"]), (400, -32022))
        self.assertEqual(reply["error"]["data"]["supported"], mcp.SUPPORTED_PROTOCOLS)

    def test_required_headers_are_checked_against_the_body(self):
        for key in ("MCP-Protocol-Version", "Mcp-Method", "Mcp-Name"):
            for replacement in (None, "does-not-match"):
                with self.subTest(key=key, replacement=replacement):
                    body, headers = modern_request("tools/call", {"name": "list_streams"})
                    if replacement is None:
                        headers.pop(key)
                    else:
                        headers[key] = replacement
                    status, reply = dispatch(body, headers)
                    self.assertEqual((status, reply["error"]["code"]), (400, -32020))

    def test_headers_are_case_insensitive_and_encoded_names_are_decoded(self):
        body, headers = modern_request("tools/call", {"name": "list_streams"})
        headers["Mcp-Name"] = "=?base64?" + base64.b64encode(b"list_streams").decode() + "?="
        status, reply = dispatch(body, {key.lower(): value for key, value in headers.items()})
        self.assertEqual(status, 200)
        self.assertTrue(reply["result"]["structuredContent"]["streams"])

    def test_unicode_name_encoding_is_decoded_before_dispatch(self):
        uri = "patefona://несуществующий"
        body, headers = modern_request("resources/read", {"uri": uri})
        headers["Mcp-Name"] = "=?base64?" + base64.b64encode(uri.encode()).decode() + "?="
        _, reply = dispatch(body, headers)
        self.assertEqual(reply["error"]["code"], -32602)  # Unknown resource, not a header mismatch.

    def test_each_request_requires_its_own_capabilities(self):
        body, headers = modern_request("tools/list")
        body["params"]["_meta"].pop(mcp.META_PREFIX + "clientCapabilities")
        status, reply = dispatch(body, headers)
        self.assertEqual((status, reply["error"]["code"]), (400, -32602))

    def test_null_client_info_is_not_an_implementation_object(self):
        body, headers = modern_request("tools/list")
        body["params"]["_meta"][mcp.META_PREFIX + "clientInfo"] = None
        status, reply = dispatch(body, headers)
        self.assertEqual((status, reply["error"]["code"]), (400, -32602))

    def test_modern_method_errors_use_the_matching_http_status(self):
        for method, params in (
            ("tools/call", {"name": "unknown"}), ("prompts/get", {"name": "unknown"}),
            ("resources/read", {"uri": "patefona://unknown"}),
            ("prompts/get", {"name": "tune_my_device"}),
            ("prompts/get", {"name": "what_is_playing", "arguments": {"device": 1}}),
        ):
            status, reply = dispatch(*modern_request(method, params))
            self.assertEqual((status, reply["error"]["code"]), (400, -32602))
        status, reply = dispatch({"jsonrpc": "2.0", "id": 1, "method": "resources/read", "params": {"uri": "unknown"}})
        self.assertEqual((status, reply["error"]["code"]), (200, -32602))

    def test_lists_reject_cursors_the_server_never_issued(self):
        for method in ("tools/list", "resources/list", "resources/templates/list", "prompts/list"):
            for cursor in ("unknown", "", None):
                status, reply = dispatch(*modern_request(method, {"cursor": cursor}))
                self.assertEqual((status, reply["error"]["code"]), (400, -32602))

    def test_modern_and_recent_legacy_batches_are_rejected(self):
        body, headers = modern_request("tools/list")
        for request_headers in (headers, {"MCP-Protocol-Version": "2025-11-25"}):
            status, reply = dispatch([body], request_headers)
            self.assertEqual((status, reply["error"]["code"]), (400, -32600))
        status, replies = dispatch([{"jsonrpc": "2.0", "id": 1, "method": "ping"}], {"MCP-Protocol-Version": "2025-03-26"})
        self.assertEqual((status, replies[0]["result"]), (200, {}))

    def test_modern_unreadable_request_ids_are_omitted(self):
        body, headers = modern_request("tools/list")
        for raw in (b"{", json.dumps({**body, "id": None}).encode(), json.dumps([body]).encode()):
            status, reply = mcp.handle_mcp_post(raw, headers=headers)
            self.assertEqual(status, 400)
            self.assertNotIn("id", reply)
        _, reply = mcp.handle_mcp_post(b"{")
        self.assertIsNone(reply["id"])
        body["id"] = "known-id"
        headers.pop("Mcp-Method")
        _, reply = dispatch(body, headers)
        self.assertEqual(reply["id"], "known-id")

    def test_notification_acknowledgment_has_no_body(self):
        status, reply = dispatch({"jsonrpc": "2.0", "method": "notifications/initialized"})
        self.assertEqual((status, reply), (202, None))

    def test_invalid_params_are_not_silently_replaced(self):
        for params in ([], "not-an-object"):
            status, reply = dispatch({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": params})
            self.assertEqual((status, reply["error"]["code"]), (400, -32602))


class TestModernHttpTransport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.State.mcp_limits = mcp.McpLimiter(limit=1000, window_sec=60)
        cls.httpd = server.BoundedServer(("127.0.0.1", 0), server.Handler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=5)

    def request(self, method, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(method, "/mcp", body=json.dumps(body).encode() if body is not None else None,
                         headers={"Content-Type": "application/json", **(headers or {})})
            response = conn.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            conn.close()

    def test_real_http_front_passes_modern_headers(self):
        body, headers = modern_request("server/discover")
        status, response_headers, raw = self.request("POST", body, headers)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(raw)["result"]["resultType"], "complete")
        self.assertNotIn("Mcp-Session-Id", response_headers)

    def test_preflight_allows_modern_headers(self):
        status, headers, raw = self.request("OPTIONS", headers={"Origin": "https://chatgpt.com"})
        self.assertEqual((status, raw), (204, b""))
        for name in ("Mcp-Method", "Mcp-Name", "MCP-Protocol-Version"):
            self.assertIn(name, headers["Access-Control-Allow-Headers"])

    def test_modern_http_requires_json_and_both_response_media_types(self):
        body, headers = modern_request("server/discover")
        for key, value, expected in (
            ("Content-Type", "text/plain", 415), ("Accept", "", 406),
            ("Accept", "application/json", 406), ("Accept", "application/json, text/event-stream;q=0", 406),
            ("Accept", "application/json; q=1, text/event-stream; q=0.5", 200),
        ):
            with self.subTest(key=key, value=value):
                status, _, _ = self.request("POST", body, {**headers, key: value})
                self.assertEqual(status, expected)

    def test_origin_validation_applies_to_browser_mcp_requests(self):
        body, headers = modern_request("server/discover")
        for origin, expected in (("https://patefona.com", 200), (f"http://127.0.0.1:{self.port}", 200), ("https://example.com", 403)):
            with self.subTest(origin=origin):
                status, _, _ = self.request("POST", body, {**headers, "Origin": origin})
                self.assertEqual(status, expected)


if __name__ == "__main__":
    unittest.main()
