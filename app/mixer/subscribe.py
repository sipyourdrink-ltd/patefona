"""Stateless HMAC-SHA256 Double Opt-In subscription handler on Resend (stdlib only, zero campaigns sent).

Flow:
  1. POST /api/subscribe (or /api/mix/subscribe) {"email": "...", "lang": "ru"|"en"}
     - Validates email, enforces per-IP rate limit (5 / 10 min).
     - Uniform non-oracle success envelope: {"ok": true, "status": "check_inbox"} regardless of whether the address
       is already subscribed (prevents address enumeration).
     - Sends ONE transactional double-opt-in confirmation email via Resend (`POST https://api.resend.com/emails`)
       carrying a 24-hour HMAC-SHA256 signed link. Contact is NOT added to the Resend audience yet!
  2. GET /api/subscribe/confirm?e=<email>&l=<lang>&x=<exp>&t=<hmac>
     - Verifies constant-time HMAC + expiry; adds contact (`unsubscribed: false`) to `PATEFONA_RESEND_AUDIENCE_ID`;
       renders a clean HTML confirmation page with a 365-day signed one-click unsubscribe link.
  3. GET|POST /api/subscribe/unsubscribe?e=<email>&l=<lang>&x=<exp>&t=<hmac>
     - Verifies constant-time HMAC + expiry; PATCHes contact `unsubscribed: true` in Resend (RFC 8058 + browser GET).

Env vars (kept in /srv/patefona/mixer-secrets/mixer.env, 0600, never in repo):
  - RESEND_API_KEY               : Resend API key
  - PATEFONA_RESEND_AUDIENCE_ID  : Resend Audience UUID for Patefona updates
  - PATEFONA_SUBSCRIBE_SECRET    : >=32 char random HMAC secret
  - RESEND_FROM                  : default "Patefona <studio@patefona.com>" (patefona.com verified in Resend)
  - PATEFONA_PUBLIC_ORIGIN       : default "https://patefona.com"
  - PATEFONA_ENV                 : "production" (loud 503 if unconfigured) | "preview" / "dev" (200 ok:false noop)
"""
import hashlib
import hmac
import html
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

EMAIL_RE = re.compile(r"^[^\s@<>\"'/\\]{1,64}@[^\s@<>\"'./\\]+\.[^\s@<>\"'/\\]{2,}$")
CONFIRM_TTL_SEC = 24 * 3600


class SubscribeLimiter:
    """5 requests per 10 minutes per normalized client IP prefix."""

    def __init__(self, limit=5, window_sec=600):
        self.limit = limit
        self.window = window_sec
        self._lock = threading.Lock()
        self._hits = {}

    def allow(self, client_key: str, now=None) -> bool:
        now = time.monotonic() if now is None else now
        cutoff = now - self.window
        with self._lock:
            if len(self._hits) > 4096:
                self._hits = {k: [t for t in ts if t > cutoff] for k, ts in self._hits.items() if ts and ts[-1] > cutoff}
            arr = [t for t in self._hits.get(client_key, []) if t > cutoff]
            if len(arr) >= self.limit:
                self._hits[client_key] = arr
                return False
            arr.append(now)
            self._hits[client_key] = arr
            return True


def _cfg():
    return {
        "api_key": os.environ.get("RESEND_API_KEY", "").strip(),
        "audience_id": os.environ.get("PATEFONA_RESEND_AUDIENCE_ID", "").strip(),
        "secret": os.environ.get("PATEFONA_SUBSCRIBE_SECRET", "").strip(),
        "from_addr": (
            os.environ.get("RESEND_FROM")
            or os.environ.get("PATEFONA_RESEND_FROM")
            or "Patefona <studio@patefona.com>"
        ).strip(),
        "reply_to": os.environ.get("PATEFONA_RESEND_REPLY_TO", "studio@patefona.com").strip(),
        "origin": os.environ.get("PATEFONA_PUBLIC_ORIGIN", "https://patefona.com").rstrip("/"),
        "prod": os.environ.get("PATEFONA_ENV", "preview").lower() == "production",
        "api_prefix": os.environ.get("PATEFONA_SUBSCRIBE_PREFIX", "/api/mix/subscribe").rstrip("/"),
    }


def is_configured(cfg=None) -> bool:
    c = cfg or _cfg()
    return bool(c["api_key"] and c["audience_id"] and len(c["secret"]) >= 32)


def sign_token(purpose: str, audience_id: str, email: str, expiry: int, secret: str) -> str:
    if purpose == "unsubscribe" and expiry == 0:
        msg = f"{purpose}|{audience_id}|{email.lower()}".encode("utf-8")
    else:
        msg = f"{purpose}|{audience_id}|{email.lower()}|{expiry}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def build_signed_url(purpose: str, email: str, lang: str = "en", cfg=None, ttl_sec=None) -> str:
    c = cfg or _cfg()
    params = {"e": email.lower(), "l": "ru" if lang == "ru" else "en"}
    if purpose == "unsubscribe" and ttl_sec is None:
        tok = sign_token(purpose, c["audience_id"], email, 0, c["secret"])
        params["t"] = tok
    else:
        ttl = CONFIRM_TTL_SEC if ttl_sec is None else ttl_sec
        exp = int(time.time()) + ttl
        tok = sign_token(purpose, c["audience_id"], email, exp, c["secret"])
        params["x"] = str(exp)
        params["t"] = tok
    q = urllib.parse.urlencode(params)
    return f"{c['origin']}{c['api_prefix']}/{purpose}?{q}"


def verify_signed_query(purpose: str, query_str: str, cfg=None):
    c = cfg or _cfg()
    if len(c["secret"]) < 32 or not c["audience_id"]:
        return False, None, "en", "not_configured"
    qs = urllib.parse.parse_qs(query_str, keep_blank_values=False)
    email = (qs.get("e") or [""])[0].strip().lower()
    lang = "ru" if (qs.get("l") or ["en"])[0] == "ru" else "en"
    exp_s = (qs.get("x") or [""])[0].strip()
    tok = (qs.get("t") or [""])[0].strip()
    if not email or not EMAIL_RE.match(email) or not tok:
        return False, None, lang, "missing"
    if purpose == "unsubscribe":
        # Non-expiring HMAC unsubscribe links (RFC 8058 / GDPR Art. 7(3) / IL Spam Law §30A);
        # also accept legacy links minted with an `x` parameter without expiring them.
        candidates = [sign_token("unsubscribe", c["audience_id"], email, 0, c["secret"])]
        if exp_s.isdigit():
            candidates.append(sign_token("unsubscribe", c["audience_id"], email, int(exp_s), c["secret"]))
        if not any(hmac.compare_digest(exp_tok, tok) for exp_tok in candidates):
            return False, None, lang, "bad_signature"
        return True, email, lang, None
    if not exp_s.isdigit():
        return False, None, lang, "missing"
    exp = int(exp_s)
    if exp < int(time.time()):
        return False, None, lang, "expired"
    expected = sign_token(purpose, c["audience_id"], email, exp, c["secret"])
    if not hmac.compare_digest(expected, tok):
        return False, None, lang, "bad_signature"
    return True, email, lang, None


def _resend_call(method: str, path: str, api_key: str, payload=None):
    data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {"Authorization": f"Bearer {api_key}", "User-Agent": "patefona-subscribe/1.0"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"https://api.resend.com{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw = resp.read()
            return resp.status, json.loads(raw.decode("utf-8")) if raw else {}
    except urllib.error.HTTPError as e:
        return e.code, {}
    except (urllib.error.URLError, TimeoutError, ValueError):
        return 0, {}


def _confirm_email_html(confirm_url: str, unsub_url: str, lang: str) -> tuple[str, str]:
    esc_c = html.escape(confirm_url, quote=True)
    esc_u = html.escape(unsub_url, quote=True)
    if lang == "ru":
        subj = "Патефона — подтвердите подписку"
        eyebrow = "PATEFONA.COM · РАДИО И КНИГИ"
        h1 = "Подтвердите адрес почты"
        p1 = "Кто-то (скорее всего, вы) оставил этот адрес на patefona.com. Нажмите кнопку ниже, чтобы подтвердить подписку. Никаких автоматических рассылок — только редкие заметки вручную, когда на станции появляется что-то стоящее."
        cta = "Подтвердить подписку"
        p2 = "Если вы не оставляли адрес — просто проигнорируйте это письмо, мы никуда вас не добавим. Ссылка действует 24 часа."
        unsub = "Отписаться в один клик"
    else:
        subj = "Patefona — confirm your subscription"
        eyebrow = "PATEFONA.COM · LITERATURE ON AIR"
        h1 = "Confirm your email"
        p1 = "Someone (likely you) entered this address on patefona.com. Follow the link below to confirm. No automated campaigns or drip sequences — only rare, hand-written notes when something worth hearing lands."
        cta = "Confirm subscription"
        p2 = "If you didn't ask for this, ignore this email — your address has not been added to any list. Link expires in 24 hours."
        unsub = "Unsubscribe"

    body = f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(subj)}</title></head>
<body style="margin:0;padding:32px 16px;background:#EFE5CF;color:#1C1A17;font-family:Georgia,'Times New Roman',serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;margin:0 auto;background:#F7F0DF;border:1px solid #CDBF9F;">
    <tr><td style="height:3px;background:#9A2E24;font-size:0;line-height:3px;">&nbsp;</td></tr>
    <tr><td style="padding:36px 32px 28px;">
      <p style="margin:0 0 16px;font:700 11px/1.2 system-ui,sans-serif;letter-spacing:0.14em;text-transform:uppercase;color:#4B443A;">{eyebrow}</p>
      <h1 style="margin:0 0 18px;font-size:26px;line-height:1.18;color:#1C1A17;">{h1}</h1>
      <p style="margin:0 0 24px;font-size:16px;line-height:1.6;color:#4B443A;">{p1}</p>
      <p style="margin:0 0 24px;">
        <a href="{esc_c}" style="display:inline-block;padding:12px 22px;background:#9A2E24;color:#FFF8EA;text-decoration:none;font:700 14px/1 system-ui,sans-serif;letter-spacing:0.08em;text-transform:uppercase;border-radius:3px;">{cta}</a>
      </p>
      <p style="margin:0;font-size:14px;line-height:1.55;color:#5E5547;">{p2}</p>
    </td></tr>
    <tr><td style="padding:16px 32px 24px;border-top:1px solid #CDBF9F;font:400 12px/1.5 system-ui,sans-serif;color:#5E5547;">
      patefona.com · Alex Chernysh · Haifa, Israel · <a href="{esc_u}" style="color:#4B443A;">{unsub}</a>
    </td></tr>
  </table>
</body></html>"""
    return subj, body


def request_double_opt_in(email: str, lang: str = "en", cfg=None, transport=None) -> tuple[int, dict]:
    """Initiates double opt-in. Returns (http_status, json_dict)."""
    c = cfg or _cfg()
    call = transport or _resend_call
    email = str(email or "").strip().lower()
    lang = "ru" if lang == "ru" else "en"
    if not EMAIL_RE.match(email) or len(email) > 254:
        return 400, {"ok": False, "error": "invalid_email"}

    if not is_configured(c):
        if c["prod"]:
            return 503, {"ok": False, "error": "not_configured"}
        return 200, {"ok": False, "status": "noop", "reason": "not_configured"}

    # Check if already active in Resend; return identical wire response (no membership oracle)
    st, existing = call("GET", f"/audiences/{c['audience_id']}/contacts/{urllib.parse.quote(email, safe='')}", c["api_key"])
    if st == 200 and existing and existing.get("unsubscribed") is False:
        return 200, {"ok": True, "status": "check_inbox"}

    confirm_url = build_signed_url("confirm", email, lang=lang, cfg=c, ttl_sec=CONFIRM_TTL_SEC)
    unsub_url = build_signed_url("unsubscribe", email, lang=lang, cfg=c)
    subj, body = _confirm_email_html(confirm_url, unsub_url, lang)

    email_payload = {
        "from": c["from_addr"],
        "to": [email],
        "subject": subj,
        "html": body,
        "headers": {
            "List-Unsubscribe": f"<{unsub_url}>, <mailto:concerns@patefona.com>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
    }
    if c.get("reply_to"):
        email_payload["reply_to"] = c["reply_to"]
    st_send, _ = call("POST", "/emails", c["api_key"], email_payload)
    if st_send not in (200, 201, 202):
        return 502, {"ok": False, "error": "upstream_failed"}
    return 200, {"ok": True, "status": "check_inbox"}


def confirm_subscription(query_str: str, cfg=None, transport=None) -> tuple[int, str]:
    c = cfg or _cfg()
    call = transport or _resend_call
    ok, email, lang, reason = verify_signed_query("confirm", query_str, cfg=c)
    if not ok:
        return 400, render_status_page("invalid", lang, c["origin"], reason=reason)
    st, _ = call("POST", f"/audiences/{c['audience_id']}/contacts", c["api_key"], {"email": email, "unsubscribed": False})
    if st not in (200, 201):
        # Also PATCH unsubscribed=false in case contact existed as unsubscribed
        st2, _ = call("PATCH", f"/audiences/{c['audience_id']}/contacts/{urllib.parse.quote(email, safe='')}", c["api_key"], {"unsubscribed": False})
        if st2 not in (200, 201):
            return 502, render_status_page("error", lang, c["origin"])
    unsub_url = build_signed_url("unsubscribe", email, lang=lang, cfg=c)
    return 200, render_status_page("confirmed", lang, c["origin"], unsub_url=unsub_url)


def unsubscribe_contact(query_str: str, one_click_post: bool = False, cfg=None, transport=None):
    c = cfg or _cfg()
    call = transport or _resend_call
    ok, email, lang, _ = verify_signed_query("unsubscribe", query_str, cfg=c)
    if not ok:
        if one_click_post:
            return 400, {"ok": False, "error": "invalid_token"}
        return 400, render_status_page("invalid", lang, c["origin"])
    st, _ = call("PATCH", f"/audiences/{c['audience_id']}/contacts/{urllib.parse.quote(email, safe='')}", c["api_key"], {"unsubscribed": True})
    if st not in (200, 201, 404):
        if one_click_post:
            return 502, {"ok": False, "error": "upstream_failed"}
        return 502, render_status_page("error", lang, c["origin"])
    if one_click_post:
        return 200, {"ok": True, "status": "unsubscribed"}
    return 200, render_status_page("unsubscribed", lang, c["origin"])


def render_status_page(kind: str, lang: str, origin: str, unsub_url: str = "", reason: str = "") -> str:
    ru = lang == "ru"
    if kind == "confirmed":
        title = "Подписка подтверждена · Патефона" if ru else "Subscription confirmed · Patefona"
        h1 = "Подписка подтверждена." if ru else "You're subscribed."
        sub = "Адрес добавлен. Автоматических кампаний нет — напишем только по делу." if ru else "Your email is confirmed. No automated campaigns are sent — only rare notes when warranted."
    elif kind == "unsubscribed":
        title = "Вы отписались · Патефона" if ru else "Unsubscribed · Patefona"
        h1 = "Вы отписались." if ru else "You're unsubscribed."
        sub = "Мы больше не напишем на этот адрес." if ru else "We won't email this address again."
    elif kind == "error":
        title = "Ошибка сервиса · Патефона" if ru else "Service error · Patefona"
        h1 = "Не удалось завершить запрос." if ru else "Could not complete request."
        sub = "Попробуйте чуть позже или напишите на concerns@patefona.com." if ru else "Please try again shortly or email concerns@patefona.com."
    else:
        title = "Ссылка недействительна · Патефона" if ru else "Invalid link · Patefona"
        h1 = "Ссылка устарела или повреждена." if ru else "This link is invalid or expired."
        sub = "Отправьте форму на сайте ещё раз, чтобы получить свежую ссылку." if ru else "Submit the form on patefona.com again for a fresh confirmation link."
    back = "Вернуться в эфир" if ru else "Return to Patefona"
    unsub_line = (
        f'<p style="margin-top:20px;font-size:13px;"><a href="{html.escape(unsub_url, quote=True)}" style="color:#5E5547;">{"Отписаться" if ru else "Unsubscribe"}</a></p>'
        if unsub_url else ""
    )
    return f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow"><title>{html.escape(title)}</title>
<style>
  body{{margin:0;padding:72px 24px;background:#EFE5CF;color:#1C1A17;font-family:Georgia,'Times New Roman',serif;text-align:center;}}
  .card{{max-width:500px;margin:0 auto;padding:40px 32px;background:#F7F0DF;border:1px solid #CDBF9F;border-radius:4px;}}
  .eyebrow{{font:700 11px/1.2 system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#4B443A;margin:0 0 16px;}}
  h1{{font-size:28px;line-height:1.18;margin:0 0 14px;}}
  p{{font-size:16px;line-height:1.6;color:#4B443A;margin:0 0 24px;}}
  a.btn{{display:inline-block;padding:11px 20px;background:#1C1A17;color:#EFE5CF;text-decoration:none;font:700 13px/1 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;border-radius:3px;}}
</style></head>
<body><main class="card"><p class="eyebrow">PATEFONA.COM</p><h1>{html.escape(h1)}</h1><p>{html.escape(sub)}</p>
<a class="btn" href="{html.escape(origin, quote=True)}">{html.escape(back)}</a>{unsub_line}</main></body></html>"""
