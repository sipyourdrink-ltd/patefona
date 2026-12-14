import time
import unittest
import urllib.parse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from subscribe import (
    SubscribeLimiter,
    build_signed_url,
    confirm_subscription,
    render_status_page,
    request_double_opt_in,
    unsubscribe_contact,
)


CFG = {
    "api_key": "re_test_dummy_000000000000000000",
    "audience_id": "aud_12345",
    "secret": "s" * 40,
    "from_addr": "Patefona <noreply@alexchernysh.com>",
    "origin": "https://patefona.com",
    "prod": True,
    "api_prefix": "/api/mix/subscribe",
}


class TestSubscribeDoubleOptIn(unittest.TestCase):
    def test_status_pages_suppress_referrers(self):
        for lang in ("en", "ru"):
            for kind in ("confirmed", "unsubscribed", "invalid", "error"):
                with self.subTest(lang=lang, kind=kind):
                    page = render_status_page(kind, lang, CFG["origin"])
                    self.assertIn('<meta name="referrer" content="no-referrer">', page.split("</head>")[0])

    def test_double_opt_in_sends_email_only_and_adds_contact_on_confirm(self):
        calls = []

        def fake_resend(method, path, key, payload=None):
            calls.append((method, path, payload))
            if method == "GET":
                return 404, {}
            return 200, {"id": "ok"}

        st, res = request_double_opt_in("Reader@Example.com", lang="en", cfg=CFG, transport=fake_resend)
        self.assertEqual(st, 200)
        self.assertEqual(res, {"ok": True, "status": "check_inbox"})
        # Contact MUST NOT be created before clicking the confirmation link
        self.assertEqual([c[0] for c in calls], ["GET", "POST"])
        self.assertEqual(calls[1][1], "/emails")
        html_body = calls[1][2]["html"]
        self.assertIn("/api/mix/subscribe/confirm?", html_body)
        self.assertIn("Alex Chernysh · Haifa, Israel", html_body)

        # Extract the signed confirmation query from the sent email
        q = html_body.split("/api/mix/subscribe/confirm?", 1)[1].split('"', 1)[0].replace("&amp;", "&")
        calls.clear()
        st_c, page = confirm_subscription(q, cfg=CFG, transport=fake_resend)
        self.assertEqual(st_c, 200)
        self.assertIn("You&#x27;re subscribed", page)
        self.assertEqual(calls[0][0], "POST")
        self.assertEqual(calls[0][1], "/audiences/aud_12345/contacts")
        self.assertEqual(calls[0][2], {"email": "reader@example.com", "unsubscribed": False})

    def test_existing_active_subscriber_returns_identical_response_without_sending_mail(self):
        calls = []

        def fake_resend(method, path, key, payload=None):
            calls.append((method, path))
            return 200, {"email": "a@b.co", "unsubscribed": False}

        st, res = request_double_opt_in("a@b.co", lang="ru", cfg=CFG, transport=fake_resend)
        self.assertEqual(st, 200)
        self.assertEqual(res, {"ok": True, "status": "check_inbox"})
        self.assertEqual(len(calls), 1)  # GET only, no email spam, identical wire response

    def test_tampered_or_expired_token_rejected(self):
        url = build_signed_url("confirm", "x@y.org", lang="en", cfg=CFG, ttl_sec=-10)
        q = urllib.parse.urlsplit(url).query
        st, _ = confirm_subscription(q, cfg=CFG, transport=lambda *a: (200, {}))
        self.assertEqual(st, 400)

        url2 = build_signed_url("confirm", "x@y.org", lang="en", cfg=CFG, ttl_sec=600)
        q2 = urllib.parse.urlsplit(url2).query.replace("x%40y.org", "evil%40y.org")
        st2, _ = confirm_subscription(q2, cfg=CFG, transport=lambda *a: (200, {}))
        self.assertEqual(st2, 400)

    def test_one_click_unsubscribe_patches_contact(self):
        patched = []
        url = build_signed_url("unsubscribe", "bye@example.com", lang="ru", cfg=CFG)
        q = urllib.parse.urlsplit(url).query
        self.assertNotIn("x=", q)
        st, res = unsubscribe_contact(
            q, one_click_post=True, cfg=CFG,
            transport=lambda m, p, k, payload=None: (patched.append((m, p, payload)) or (200, {})),
        )
        self.assertEqual(st, 200)
        self.assertEqual(res, {"ok": True, "status": "unsubscribed"})
        self.assertEqual(patched[0][2], {"unsubscribed": True})

        # Legacy unsubscribe link minted with an ancient expired `x` timestamp must STILL succeed (never expire unsubscribe!)
        old_url = build_signed_url("unsubscribe", "bye@example.com", lang="en", cfg=CFG, ttl_sec=-800 * 86400)
        old_q = urllib.parse.urlsplit(old_url).query
        st_old, _ = unsubscribe_contact(
            old_q, one_click_post=False, cfg=CFG,
            transport=lambda m, p, k, payload=None: (200, {}),
        )
        self.assertEqual(st_old, 200)

        # Tampered unsubscribe signature is still rejected
        bad_q = q.replace("bye%40example.com", "other%40example.com")
        st_bad, _ = unsubscribe_contact(bad_q, one_click_post=True, cfg=CFG)
        self.assertEqual(st_bad, 400)

    def test_unconfigured_dev_vs_prod(self):
        empty_cfg = {**CFG, "api_key": "", "prod": False}
        st_dev, res_dev = request_double_opt_in("a@b.co", cfg=empty_cfg)
        self.assertEqual(st_dev, 200)
        self.assertEqual(res_dev["ok"], False)
        self.assertEqual(res_dev["status"], "noop")

        prod_cfg = {**CFG, "api_key": "", "prod": True}
        st_prod, _ = request_double_opt_in("a@b.co", cfg=prod_cfg)
        self.assertEqual(st_prod, 503)

    def test_rate_limiter(self):
        lim = SubscribeLimiter(limit=2, window_sec=60)
        t0 = time.monotonic()
        self.assertTrue(lim.allow("1.2.3.4", now=t0))
        self.assertTrue(lim.allow("1.2.3.4", now=t0 + 1))
        self.assertFalse(lim.allow("1.2.3.4", now=t0 + 2))
        self.assertTrue(lim.allow("1.2.3.4", now=t0 + 61))

    def test_slash_and_path_traversal_rejected_and_quote_safe_empty(self):
        for bad in ["user/evil@example.com", "../contacts@example.com", "a\\b@example.com", "user@ex/ample.com"]:
            st, res = request_double_opt_in(bad, lang="en", cfg=CFG, transport=lambda *a: (200, {}))
            self.assertEqual(st, 400, f"expected 400 for {bad}")
            self.assertEqual(res["error"], "invalid_email")

            forged = build_signed_url("unsubscribe", bad, lang="en", cfg=CFG)
            q_bad = urllib.parse.urlsplit(forged).query
            st_u, _ = unsubscribe_contact(q_bad, one_click_post=True, cfg=CFG, transport=lambda *a: (200, {}))
            self.assertEqual(st_u, 400, f"expected 400 on unsubscribe for {bad}")

        seen_paths = []
        st_ok, _ = request_double_opt_in(
            "reader+tag@example.com",
            lang="en",
            cfg=CFG,
            transport=lambda m, p, k, payload=None: (seen_paths.append((m, p)) or (404 if m == "GET" else 200, {"id": "1"})),
        )
        self.assertEqual(st_ok, 200)
        self.assertEqual(seen_paths[0], ("GET", "/audiences/aud_12345/contacts/reader%2Btag%40example.com"))


if __name__ == "__main__":
    unittest.main()
