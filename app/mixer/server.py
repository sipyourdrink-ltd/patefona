"""HTTP front for the AI mixer: POST /api/mix {"q": "...", "lang": "ru"|"en"} -> {picks, wider, clarify, cached}.

Stdlib only. The LLM API key stays on the server (env MIXER_LLM_API_KEY).
Limits (limits.py) protect the free quota: per client (IPv4 /32, IPv6 /64) MIXER_MINUTE/min (default 5) and
MIXER_DAY model calls/day (default 30), global MIXER_DAILY_CAP/day (default 900), max 3 concurrent model calls,
4 KB request body (Content-Type: application/json, Content-Length required, no chunked); at most MAX_HANDLERS
(32) requests are served at once, the rest get 503 immediately. Identical concurrent uncached queries share one
model call. A reserved model call is refunded only when the model was never reached (upstream busy / no response);
a call that produced a response, even an unusable one, stays counted. Answers are cached by normalized query.
Limit hits answer 429 and model failures 503, both with a RU/EN `message`; the site then keeps showing its local
shelf results. Failures are logged to stderr as exception type + status only (no query text, no key material).

    MIXER_ORIGIN=https://example.org MIXER_LLM_API_KEY=… python3 -I mixer/server.py --port 8787
Env: MIXER_MODEL (a :free id), MIXER_WIDER=1 to include unverified out-of-catalogue suggestions,
     MIXER_ORIGIN (CORS origin, default *), MIXER_CACHE (jsonl path),
     MIXER_TRUST_CF=1 (take the client IP from CF-Connecting-IP; only behind an edge that enforces Cloudflare).
"""
import argparse
import html
import http.client
import ipaddress
import json
import os
import sys
import threading
import time
import urllib.parse
import unicodedata
from email.utils import parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from limits import Cache, Limits, Rejected, SingleFlight, client_key, message  # noqa: E402
from llm_client import Busy  # noqa: E402
from mcp_server import LEGACY_PROTOCOLS, MCP_MAX_BODY, PROGRAMS, McpLimiter, handle_mcp_post, render_mcp_landing_html, read_skill_markdown  # noqa: E402
from mixer import Mixer  # noqa: E402
from subscribe import SubscribeLimiter, confirm_subscription, request_double_opt_in, unsubscribe_contact  # noqa: E402

APP = Path(__file__).resolve().parents[1]
CACHE = Path(os.environ.get("MIXER_CACHE", APP / "mixer/cache.jsonl"))
WIDER = os.environ.get("MIXER_WIDER", "0") == "1"
DAILY_CAP = int(os.environ.get("MIXER_DAILY_CAP", "900"))
MINUTE = int(os.environ.get("MIXER_MINUTE", "5"))
DAY = int(os.environ.get("MIXER_DAY", "30"))
ORIGIN = os.environ.get("MIXER_ORIGIN", "*")
MCP_ALLOWED_ORIGINS = frozenset(filter(None, (
    origin.strip() for origin in os.environ.get(
        "MCP_ALLOWED_ORIGINS",
        "https://patefona.com,https://mcp.patefona.com,https://chatgpt.com,"
        "https://chat.openai.com,https://claude.ai,https://gemini.google.com",
    ).split(",")
)))
TRUST_CF = os.environ.get("MIXER_TRUST_CF", "0") == "1"
MAX_HANDLERS = 32     # concurrent request threads (192 MB container); the 33rd connection gets a bare 503
SOCKET_TIMEOUT = 10   # seconds a client may stall on any single socket read
MAX_BODY = 4096


def norm(q):
    return " ".join(str(q).lower().replace("ё", "е").split())[:200]


def log_error(where, exc):
    """Log only the fixed call site, exception type and optional numeric status."""
    status = getattr(exc, "status", None)
    suffix = f" status={status}" if type(status) is int and 100 <= status <= 599 else ""
    try:
        sys.stderr.write(f"mixer error in {where}: {type(exc).__name__}{suffix}\n")
        sys.stderr.flush()
    except (OSError, ValueError):
        pass


class Failed(Exception):
    """The mixer could not answer (shared by every request waiting on the same query): 503."""


class State:
    mixer = None
    limits = Limits(minute=MINUTE, day=DAY, daily_cap=DAILY_CAP)
    sub_limits = SubscribeLimiter(limit=5, window_sec=600)
    mcp_limits = McpLimiter(limit=60, window_sec=60)
    cache = None
    upstream = threading.BoundedSemaphore(3)  # at most 3 concurrent model calls
    flight = SingleFlight()


def mix_once(key, q, lang, client):
    """Leader work for one normalized query: returns (answer, cached) or raises Rejected(kind) / Failed.

    Refund rule: the reserved quota comes back only when the model was never reached (no upstream slot, or Busy =
    no response / 429 / 5xx). BadOutput and every other failure after a response keep the quota spent."""
    hit = State.cache.get(key)  # a previous leader may have finished between our cache miss and becoming leader
    if hit is not None:
        return hit, True
    why, token = State.limits.reserve(client)
    if why:
        raise Rejected(why)
    if not State.upstream.acquire(timeout=5):
        State.limits.refund_call(token)
        raise Failed("upstream slots busy")
    try:
        out = State.mixer.mix(q, lang)
    except Busy as e:
        State.limits.refund_call(token)
        log_error("upstream busy", e)
        raise Failed("busy") from None
    except Exception as e:  # BadOutput or anything else: never leak details to the browser
        log_error("mixer", e)
        raise Failed("failed") from None
    finally:
        State.upstream.release()
    State.cache.put(key, out)
    return out, False


_BADGE_ROUTES = {f"/nowplaying-{region}.svg": region for region in ("eu", "world", "kids")}
_KIDS_SHOWS = {"morning_tales": "Morning Playroom", "music_box": "Music Box", "bedtime": "Bedtime Lullabies"}
_BADGE_READS = threading.BoundedSemaphore(3)


def _badge_slot(region):
    """Only the explicit, uncached regional feed from the station's web container."""
    if not _BADGE_READS.acquire(blocking=False):
        return None
    conn = http.client.HTTPConnection("patefona-web", 8080, timeout=1)
    try:
        conn.request("GET", f"/nowplaying-{region}.json")
        response = conn.getresponse()
        if response.status != 200:
            return None
        payload = response.read(16385)
        if len(payload) > 16384:
            return None
        slot = json.loads(payload)
        if not isinstance(slot, dict) or slot.get("scope") != region or slot.get("replacement_reason"):
            return None
        if slot.get("k") != "music" or not isinstance(slot.get("title"), str):
            return None
        # Match Studio's snapshot lifetime. The track itself can last much longer.
        date = parsedate_to_datetime(response.headers.get("Date", ""))
        age = int(response.headers.get("Age", "0"))
        now = time.time()
        if date.tzinfo is None or not (0 <= now - date.timestamp() < 90 and 0 <= age < 90):
            return None
        start, duration = slot.get("t"), slot.get("d")
        if type(start) not in (int, float) or type(duration) not in (int, float):
            return None
        if not (0 < duration <= 3600 and 0 < start <= now < start + duration):
            return None
        title = " ".join(slot["title"].split())
        title = "".join(c for c in title if c.isprintable()).strip()
        if not title:
            return None
        slug = slot.get("p")
        show = _KIDS_SHOWS.get(slug) if region == "kids" else PROGRAMS.get(slug, {}).get("en")
        until = time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime(start + duration))
        columns = 0
        for i, char in enumerate(title):
            columns += 2 if unicodedata.east_asian_width(char) in ("W", "F") else 1
            if columns > 45:
                title = title[:i] + "…"
                break
        return show or "Radio", title, until
    except (OSError, http.client.HTTPException, ValueError, TypeError, OverflowError, RecursionError):
        return None
    finally:
        conn.close()
        _BADGE_READS.release()


def _badge_svg(region):
    show, title, until = _badge_slot(region) or ("Radio", "Unavailable", "")
    heading = html.escape(f"Patefona  ·  {region.upper()}  ·  {show}")
    title = html.escape(title)
    stamp = f"Until {until}" if until else ""
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="88" viewBox="0 0 512 88" role="img">'
        f'<title>{heading} — {title} {stamp}</title>'
        '<rect width="512" height="88" rx="8" fill="#182923"/>'
        '<g font-family="sans-serif" font-size="12" fill="#efc884">'
        f'<text x="15" y="22" font-weight="bold">{heading}</text>'
        f'<text x="15" y="74">{stamp}</text>'
        f'<text x="15" y="49" font-family="monospace" font-size="16" fill="#fdf9ed">{title}</text>'
        '</g></svg>'
    ).encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "patefona-mixer"
    timeout = SOCKET_TIMEOUT  # slow-client guard: applied to the connection socket by StreamRequestHandler.setup

    def log_message(self, fmt, *args):  # no client IPs, emails, or query strings in logs (path + status code only)
        path_only = urllib.parse.urlsplit(getattr(self, "path", "") or "/").path or "/"
        code = args[1] if len(args) >= 2 else "-"
        sys.stderr.write("%s %s %s\n" % (self.log_date_time_string(), path_only, code))

    def send(self, code, obj=None):
        body = b"" if obj is None else json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        if code == 204:  # no body, no Content-Length
            self.send_header("Access-Control-Max-Age", "600")
            self.end_headers()
            return
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_html(self, code, html_str, *, no_referrer=False):
        body = html_str.encode("utf-8")
        self.send_response(code)
        self.send_header("Cache-Control", "no-store")
        if no_referrer:
            self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_mcp(self, code, obj=None, retry_after=None):
        version = self.headers.get("MCP-Protocol-Version")
        if version is not None and version not in LEGACY_PROTOCOLS and isinstance(obj, dict) and obj.get("id") is None:
            obj = {key: value for key, value in obj.items() if key != "id"}
        body = b"" if obj is None else json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        if retry_after is not None:
            self.send_header("Retry-After", str(retry_after))
        if code in (202, 204):
            if code == 204:
                self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_text(self, code, text_str, ctype="text/markdown; charset=utf-8"):
        body = text_str.encode("utf-8")
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "public, max-age=300")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def is_mcp_path(self, path):
        return path in ("/mcp", "/mcp/", "/api/mcp", "/api/mcp/")

    def accept_mcp_origin(self):
        origin = self.headers.get("Origin")
        if origin is None or origin in MCP_ALLOWED_ORIGINS:
            return True
        # A local development server permits its own loopback origin only.
        host = self.headers.get("Host", "")
        try:
            origin_url = urllib.parse.urlsplit(origin)
            if (
                origin_url.scheme in ("http", "https")
                and origin_url.hostname in ("localhost", "127.0.0.1", "::1")
                and origin_url.netloc == host
                and not (origin_url.username or origin_url.password or origin_url.path or origin_url.query or origin_url.fragment)
            ):
                return True
        except ValueError:
            pass
        self.send_mcp(403, {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": "Origin is not allowed."}})
        return False

    def do_OPTIONS(self):
        parsed = urllib.parse.urlsplit(self.path)
        if self.is_mcp_path(parsed.path):
            if not self.accept_mcp_origin():
                return
            return self.send_mcp(204)
        self.send(204)

    def do_DELETE(self):
        parsed = urllib.parse.urlsplit(self.path)
        if self.is_mcp_path(parsed.path):
            if not self.accept_mcp_origin():
                return
            return self.send_mcp(405, {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": "Method not allowed. This endpoint is stateless: use POST."}})
        self.send(405, {"error": "method not allowed"})

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        host = (self.headers.get("Host") or "").split(":", 1)[0].lower()
        if parsed.path in ("/api/health", "/api/mix/health"):
            self.send(200, {"ok": True, "model": State.mixer.model if State.mixer else None, "version": State.mixer.version if State.mixer else None, "wider": WIDER})
        elif parsed.path in ("/", "/mcp-landing") and (host.startswith("mcp.") or parsed.path == "/mcp-landing"):
            self.send_html(200, render_mcp_landing_html())
        elif parsed.path in _BADGE_ROUTES:
            body = _badge_svg(_BADGE_ROUTES[parsed.path])
            self.send_response(200)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Type", "image/svg+xml; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif parsed.path == "/SKILL.md":
            self.send_text(200, read_skill_markdown(), "text/markdown; charset=utf-8")
        elif self.is_mcp_path(parsed.path):
            if not self.accept_mcp_origin():
                return
            self.send_mcp(405, {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": "Method not allowed. This endpoint is stateless: use POST."}})
        elif parsed.path in ("/api/subscribe/confirm", "/api/mix/subscribe/confirm"):
            code, page = confirm_subscription(parsed.query)
            self.send_html(code, page, no_referrer=True)
        elif parsed.path in ("/api/subscribe/unsubscribe", "/api/mix/subscribe/unsubscribe"):
            code, page = unsubscribe_contact(parsed.query, one_click_post=False)
            self.send_html(code, page, no_referrer=True)
        else:
            self.send(404, {"error": "not found"})

    def client_ip(self):
        # CF-Connecting-IP is trustworthy only because the edge enforces Cloudflare origin pull (MIXER_TRUST_CF=1)
        if TRUST_CF:
            try:
                return client_key(ipaddress.ip_address(self.headers.get("CF-Connecting-IP", "").strip()))
            except ValueError:
                pass
        return client_key(self.client_address[0])

    def limited(self, code, kind, lang):
        self.send(code, {"error": "limit" if code == 429 else "busy", "scope": kind, "message": message(kind, lang)})

    def read_body(self, max_bytes=MAX_BODY, is_mcp=False):
        """Returns the body bytes, or None after having sent the error response."""
        err = (
            (lambda code, rpc_code, msg: self.send_mcp(code, {"jsonrpc": "2.0", "id": None, "error": {"code": rpc_code, "message": msg}}))
            if is_mcp
            else (lambda code, _rpc_code, msg: self.send(code, {"error": msg}))
        )
        if self.headers.get("Transfer-Encoding") is not None:  # chunked (or any TE): we only read Content-Length
            err(411, -32600, "length required")
            return None
        lens = self.headers.get_all("Content-Length") or ["0"]
        cl = lens[0].strip()
        if len(lens) > 1 or not (cl.isascii() and cl.isdigit()):  # negative, non-numeric, duplicated
            err(400, -32600, "bad content-length")
            return None
        n = int(cl)
        if n > max_bytes:
            err(413, -32600, "too large")
            return None
        ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if ctype != "application/json":
            err(415, -32600, "content-type must be application/json")
            return None
        try:
            return self.rfile.read(n)
        except OSError:  # socket timeout / reset: nobody to answer
            self.close_connection = True
            return None

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        host = (self.headers.get("Host") or "").split(":", 1)[0].lower()
        if self.is_mcp_path(parsed.path) or (parsed.path == "/" and host.startswith("mcp.")):
            if not self.accept_mcp_origin():
                return
            ok, retry = State.mcp_limits.check(self.client_ip())
            if not ok:
                return self.send_mcp(429, {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": f"Too many requests; retry in {retry}s."}}, retry_after=retry)
            raw = self.read_body(max_bytes=MCP_MAX_BODY, is_mcp=True)
            if raw is None:
                return
            code, out = handle_mcp_post(raw, headers=self.headers)
            return self.send_mcp(code, out)
        if parsed.path in ("/api/subscribe/unsubscribe", "/api/mix/subscribe/unsubscribe"):
            code, obj = unsubscribe_contact(parsed.query, one_click_post=True)
            return self.send(code, obj)
        if parsed.path in ("/api/subscribe", "/api/subscribe/", "/api/mix/subscribe", "/api/mix/subscribe/"):
            raw = self.read_body()
            if raw is None:
                return
            try:
                req = json.loads(raw or b"{}")
                email = str(req.get("email", "")).strip()
                lang = "en" if req.get("lang") == "en" else "ru"
            except (ValueError, AttributeError, TypeError, RecursionError):
                return self.send(400, {"ok": False, "error": "bad_request"})
            if not State.sub_limits.allow(self.client_ip()):
                return self.limited(429, "minute", lang)
            code, out = request_double_opt_in(email, lang=lang)
            return self.send(code, out)
        if parsed.path not in ("/api/mix", "/api/mix/"):
            return self.send(404, {"error": "not found"})
        raw = self.read_body()
        if raw is None:
            return
        try:
            req = json.loads(raw or b"{}")
            q, lang = norm(req.get("q", "")), "en" if req.get("lang") == "en" else "ru"
        except (ValueError, AttributeError, TypeError, RecursionError):
            return self.send(400, {"error": "bad request"})
        if len(q) < 2:
            return self.send(400, {"error": "empty query"})
        client = self.client_ip()
        why = State.limits.check_minute(client)
        if why:
            return self.limited(429, why, lang)
        key = f"{State.mixer.version}|{lang}|{q}"
        hit = State.cache.get(key)
        if hit is not None:
            return self.send(200, self.shape(hit, cached=True))
        try:
            (out, cached), led = State.flight.run(key, lambda: mix_once(key, q, lang, client), retry_on=(Rejected,))
        except Rejected as r:
            return self.limited(429, str(r), lang)
        except Failed:
            return self.limited(503, "busy", lang)
        except Exception as e:  # e.g. a follower timed out waiting for its leader
            log_error("mix", e)
            return self.limited(503, "busy", lang)
        self.send(200, self.shape(out, cached=cached or not led))

    @staticmethod
    def shape(out, cached=False):
        res = {"picks": out["picks"], "clarify": out.get("clarify"), "cached": cached}
        if WIDER:
            res["wider"] = out.get("wider", [])
        return res


class BoundedServer(ThreadingHTTPServer):
    """ThreadingHTTPServer with a hard cap on concurrent handler threads: when all slots are taken the new
    connection gets an immediate 503 from the accept loop instead of another thread."""

    daemon_threads = True

    def __init__(self, addr, handler, max_handlers=MAX_HANDLERS):
        super().__init__(addr, handler)
        self.slots = threading.BoundedSemaphore(max_handlers)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            return self.reject(request)
        try:
            super().process_request(request, client_address)
        except BaseException:  # thread could not be started: give the slot back
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def reject(self, request):
        body = json.dumps({"error": "busy", "scope": "busy", "message": message("busy", "ru")},
                          ensure_ascii=False).encode()
        head = ("HTTP/1.0 503 Service Unavailable\r\nContent-Type: application/json; charset=utf-8\r\n"
                f"Access-Control-Allow-Origin: {ORIGIN}\r\nRetry-After: 5\r\nCache-Control: no-store\r\n"
                f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n").encode()
        try:
            request.settimeout(2)
            request.sendall(head + body)
        except OSError:
            pass
        finally:
            self.shutdown_request(request)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--bind", default="127.0.0.1")
    a = ap.parse_args()
    if not os.environ.get("MIXER_LLM_API_KEY", "").strip():
        sys.exit("MIXER_LLM_API_KEY is not set")
    State.mixer = Mixer()
    State.cache = Cache(CACHE)
    print(f"mixer on http://{a.bind}:{a.port}  model={State.mixer.model} wider={WIDER} "
          f"limits={MINUTE}/min {DAY}/day/client cap={DAILY_CAP}/day trust_cf={TRUST_CF} max_conn={MAX_HANDLERS}",
          flush=True)
    BoundedServer((a.bind, a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
