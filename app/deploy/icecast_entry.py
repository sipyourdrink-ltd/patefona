"""Container entrypoint for Icecast: generate passwords once, render radio/icecast.xml.template, run icecast2
on 127.0.0.1:8001 behind a zero-buffering CF-IPCountry stream router on 0.0.0.0:8000, plus a lightweight internal
fallback source (/radio-fallback.mp3) so brief playout restarts never drop TCP clients.

Geo-routing on GET/HEAD /radio.mp3 and /radio-warm.mp3:
- 29 EU/EEA countries where 70y broadcast/composition term applies (EU-27 minus ES + IS, LI, NO) -> /radio-eu*.mp3
- All other countries (US 17 USC 1401 <= 1925, ES life+80, rest of world, or missing header) -> /radio-world*.mp3
Explicit mounts (/radio-eu*.mp3, /radio-world*.mp3), /status-json.xsl, /admin/*, and PUT/SOURCE encoder streams
pass straight through to 127.0.0.1:8001 unchanged.

Credentials live only in /private/tmp/ra-icecast/secrets.json inside the container (a host-side 0600 volume):
generated here on first start, never printed, never copied from a workstation. playout.py reads the same file.
"""
from __future__ import annotations

import errno
import http.client
import http.server
import json
import os
import re
import secrets
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

WORK = Path("/private/tmp/ra-icecast")
TEMPLATE = Path("/app/radio/icecast.xml.template")
HOST = os.environ.get("ICECAST_HOST", "patefona-icecast")  # name playout uses to reach the server
PUBLIC_HOST = os.environ.get("PUBLIC_HOSTNAME", "patefona.com")
PORT = 8000             # public/container port advertised in secrets.json and reached by Caddy, playout, aircheck
INTERNAL_PORT = 8001    # local icecast2 listen port inside this container
YP_RELAY_PORT = 8002    # local YP relay rewriting internal :8001/radio-world*.mp3 -> https://patefona.com/radio*.mp3
YP_UPSTREAM_URL = os.environ.get("YP_UPSTREAM_URL", "http://dir.xiph.org/cgi-bin/yp-cgi")
MOUNT = "/radio.mp3"
FALLBACK_MOUNT = "/radio-fallback.mp3"

# EU-27 minus Spain (where pre-1987 authors have life+80 p.m.a.) + EEA (IS, LI, NO) = 29 countries
EU_COUNTRIES = frozenset({
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR",
    "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL",
    "PL", "PT", "RO", "SK", "SI", "SE", "IS", "LI", "NO",
})


def write_private(path: Path, text: str) -> None:
    """0600 from creation, then an atomic rename: playout starting at the same moment never reads half a file."""
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def rewrite_http_request(head_bytes: bytes) -> tuple[bytes, bool, bool]:
    """Rewrite GET/HEAD /radio*.mp3:
    - /radio.mp3 & /radio-warm.mp3 -> /radio-{eu,world}*.mp3 by CF-IPCountry (inject Vary)
    - HEAD -> upstream GET (Icecast 2.4 rejects HEAD with 400; proxy strips body after headers)
    Returns (rewritten_head_bytes, inject_vary_header, is_head_request).
    """
    try:
        text = head_bytes.decode("iso-8859-1")
        lines = text.split("\r\n")
        parts = lines[0].split(" ")
        if len(parts) < 3 or parts[0] not in ("GET", "HEAD"):
            return head_bytes, False, False
        method, target, proto = parts[0], parts[1], " ".join(parts[2:])
        is_head = method == "HEAD"
        up_method = "GET" if is_head else method
        path, sep, query = target.partition("?")
        if path not in ("/radio.mp3", "/radio-warm.mp3"):
            if is_head:
                lines[0] = f"{up_method} {target} {proto}"
                return "\r\n".join(lines).encode("iso-8859-1"), False, True
            return head_bytes, False, False
        country = ""
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                if k.strip().lower() == "cf-ipcountry":
                    country = v.strip().upper()
                    break
        region = "eu" if country in EU_COUNTRIES else "world"
        new_path = f"/radio-{region}.mp3" if path == "/radio.mp3" else f"/radio-{region}-warm.mp3"
        lines[0] = f"{up_method} {new_path}{sep}{query} {proto}"
        return "\r\n".join(lines).encode("iso-8859-1"), True, is_head
    except Exception:  # noqa: BLE001
        return head_bytes, False, False


def inject_vary_response(resp_head: bytes) -> bytes:
    """Add Vary: CF-IPCountry and Cache-Control: no-store to upstream HTTP response header block."""
    lower = resp_head.lower()
    extra = []
    if b"\nvary:" not in lower:
        extra.append(b"Vary: CF-IPCountry")
    if b"\ncache-control:" not in lower:
        extra.append(b"Cache-Control: no-store")
    if not extra:
        return resp_head
    return resp_head + b"\r\n" + b"\r\n".join(extra)


def _set_nodelay(sock: socket.socket) -> None:
    try:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except OSError:
        pass


def _pipe(src: socket.socket, dst: socket.socket, close_dst_on_eof: bool = False) -> None:
    try:
        while True:
            chunk = src.recv(65536)
            if not chunk:
                break
            dst.sendall(chunk)
    except OSError:
        pass
    finally:
        try:
            if close_dst_on_eof:
                dst.close()
            else:
                dst.shutdown(socket.SHUT_WR)
        except OSError:
            pass


def handle_proxy_client(cli: socket.socket, upstream_host: str, upstream_port: int) -> None:
    up: socket.socket | None = None
    try:
        _set_nodelay(cli)
        cli.settimeout(15.0)
        buf = cli.recv(4096)
        if not buf:
            return

        inject_vary = False
        is_head = False
        is_get_or_head = buf.startswith((b"GET ", b"HEAD "))
        if is_get_or_head:
            while b"\r\n\r\n" not in buf and len(buf) < 16384:
                more = cli.recv(4096)
                if not more:
                    break
                buf += more
            if b"\r\n\r\n" in buf:
                head_bytes, rest = buf.split(b"\r\n\r\n", 1)
                new_head, inject_vary, is_head = rewrite_http_request(head_bytes)
                buf = new_head + b"\r\n\r\n" + rest

        up = socket.create_connection((upstream_host, upstream_port), timeout=5.0)
        _set_nodelay(up)
        cli.settimeout(None)
        up.sendall(buf)

        # For GET/HEAD listener sockets, if the client disconnects, close `up` only via shutdown(SHUT_WR);
        # when icecast writes the next MP3 frame (<100 ms), `cli.sendall` fails and closes both cleanly.
        t_in = threading.Thread(target=_pipe, args=(cli, up, False), daemon=True)
        t_in.start()

        if inject_vary or is_head:
            up.settimeout(15.0)
            rbuf = b""
            while b"\r\n\r\n" not in rbuf and len(rbuf) < 16384:
                chunk = up.recv(4096)
                if not chunk:
                    break
                rbuf += chunk
            up.settimeout(None)
            if b"\r\n\r\n" in rbuf:
                rhead, rbody = rbuf.split(b"\r\n\r\n", 1)
                out_head = inject_vary_response(rhead) if inject_vary else rhead
                if is_head:
                    cli.sendall(out_head + b"\r\n\r\n")
                    return
                cli.sendall(out_head + b"\r\n\r\n" + rbody)
            elif rbuf and not is_head:
                cli.sendall(rbuf)
        else:
            up.settimeout(None)

        _pipe(up, cli, close_dst_on_eof=False)
        if not is_get_or_head:
            t_in.join(timeout=2.0)
    except OSError:
        pass
    finally:
        for s in (cli, up):
            if s is not None:
                try:
                    s.close()
                except OSError:
                    pass



_ACCEPT_RETRY_ERRNOS = {
    errno.EAGAIN, errno.EWOULDBLOCK, errno.EINTR, errno.ECONNABORTED,
    errno.EMFILE, errno.ENFILE, errno.ENOBUFS, errno.ENOMEM,
    # Linux accept(2) can report pending TCP/IP errors from the new socket.
    errno.ENETDOWN, errno.EPROTO, errno.ENOPROTOOPT, errno.EHOSTDOWN,
    errno.EHOSTUNREACH, errno.EOPNOTSUPP, errno.ENETUNREACH,
}
if hasattr(errno, "ENONET"):
    _ACCEPT_RETRY_ERRNOS.add(errno.ENONET)

_ACCEPT_RETRY_INITIAL = 0.05
_ACCEPT_RETRY_MAX = 0.2
_ACCEPT_LOG_INTERVAL = 5.0


def start_geo_proxy(bind_host: str, bind_port: int, upstream_host: str, upstream_port: int,
                    stop_ev: threading.Event) -> socket.socket:
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((bind_host, bind_port))
    srv.listen(256)
    srv.settimeout(1.0)

    def _accept_loop() -> None:
        retry_delay = _ACCEPT_RETRY_INITIAL
        next_log_at = 0.0
        while not stop_ev.is_set():
            try:
                cli, _ = srv.accept()
            except socket.timeout:
                continue
            except OSError as exc:
                if exc.errno not in _ACCEPT_RETRY_ERRNOS:
                    break
                now = time.monotonic()
                if now >= next_log_at:
                    reason = errno.errorcode[exc.errno]
                    print(f"icecast geo-proxy: accept temporarily failed ({reason}); retrying",
                          file=sys.stderr, flush=True)
                    next_log_at = now + _ACCEPT_LOG_INTERVAL
                if stop_ev.wait(retry_delay):
                    break
                retry_delay = min(retry_delay * 2, _ACCEPT_RETRY_MAX)
                continue
            retry_delay = _ACCEPT_RETRY_INITIAL
            threading.Thread(
                target=handle_proxy_client, args=(cli, upstream_host, upstream_port), daemon=True
            ).start()
        try:
            srv.close()
        except OSError:
            pass
        _PROXY_THREADS.pop(id(srv), None)

    t = threading.Thread(target=_accept_loop, daemon=True)
    t.start()
    _PROXY_THREADS[id(srv)] = t
    return srv


_PROXY_THREADS: dict[int, threading.Thread] = {}


def is_proxy_alive(srv: socket.socket) -> bool:
    t = _PROXY_THREADS.get(id(srv))
    return t is not None and t.is_alive()


YP_PUBLIC_MOUNTS = {
    "/radio-world.mp3": "/radio.mp3",
    "/radio-world-warm.mp3": "/radio-warm.mp3",
}


def rewrite_yp_body(body: bytes, public_host: str = PUBLIC_HOST) -> bytes | None:
    """Rewrite Icecast YP form-urlencoded POST so dir.xiph.org receives the public HTTPS main mounts
    (https://patefona.com/radio.mp3 & /radio-warm.mp3) instead of internal :8001/radio-world*.mp3.
    Returns None if the request targets a non-public mount or lacks required YP fields."""
    if not body:
        return None
    pairs = urllib.parse.parse_qsl(body.decode("utf-8", errors="replace"), keep_blank_values=True)
    if not pairs:
        return None
    params = dict(pairs)
    action = params.get("action", "")
    has_listenurl = any(k == "listenurl" for k, _ in pairs)
    if action == "add" and not has_listenurl:
        return None
    if action in ("touch", "remove") and not params.get("sid"):
        return None
    if action not in ("add", "touch", "remove") and not has_listenurl:
        return None

    out: list[tuple[str, str]] = []
    for k, v in pairs:
        if k == "listenurl":
            mount_path = urllib.parse.urlsplit(v).path
            pub_path = YP_PUBLIC_MOUNTS.get(mount_path)
            if pub_path is None:
                return None
            v = f"https://{public_host}{pub_path}"
        elif k == "sn":
            v = v.replace(" (World)", "")
        elif k == "url" and (not v or "localhost" in v):
            v = f"https://{public_host}"
        out.append((k, v))
    return urllib.parse.urlencode(out).encode("utf-8")


def start_yp_relay(bind_host: str, bind_port: int, upstream_url: str,
                   stop_ev: threading.Event, public_host: str = PUBLIC_HOST) -> http.server.ThreadingHTTPServer:
    """Local HTTP relay on 127.0.0.1:8002/yp-cgi forwarding rewritten YP POSTs to dir.xiph.org."""
    yp_headers = ("sid", "ypresponse", "ypmessage", "touchfreq")

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args) -> None:  # noqa: A002
            return

        def _send_yp_error(self, code: int, msg: str) -> None:
            clean_msg = re.sub(r"[\r\n]+", " ", msg)[:120]
            try:
                self.send_response(code)
                self.send_header("YPResponse", "0")
                self.send_header("YPMessage", clean_msg)
                self.send_header("SID", "-1")
                self.send_header("Content-Length", "0")
                self.end_headers()
            except OSError:
                pass

        def do_POST(self) -> None:  # noqa: N802
            try:
                n = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                self._send_yp_error(400, "invalid content-length")
                return
            if n < 0:
                self._send_yp_error(400, "invalid content-length")
                return
            raw = self.rfile.read(min(n, 65536)) if n > 0 else b""
            payload = rewrite_yp_body(raw, public_host=public_host)
            if payload is None:
                self._send_yp_error(200, "mount not public")
                return
            req = urllib.request.Request(
                upstream_url,
                data=payload,
                headers={
                    "Content-Type": "application/x-www-form-urlencoded",
                    "User-Agent": self.headers.get("User-Agent") or "Icecast 2.4.4",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=12) as resp:
                    status, hdrs, rbody = resp.status, resp.headers, resp.read()
            except urllib.error.HTTPError as e:
                with e:
                    status, hdrs, rbody = e.code, e.headers, e.read() if e.fp else b""
            except (OSError, http.client.HTTPException, ValueError) as e:
                self._send_yp_error(502, str(e))
                return

            try:
                self.send_response(status)
                for hk, hv in hdrs.items():
                    if hk.lower() in yp_headers:
                        self.send_header(hk, hv)
                self.send_header("Content-Length", str(len(rbody)))
                self.end_headers()
                if rbody:
                    self.wfile.write(rbody)
            except OSError:
                pass

    class _Srv(http.server.ThreadingHTTPServer):
        allow_reuse_address = True
        daemon_threads = True

    srv = _Srv((bind_host, bind_port), Handler)

    def _serve() -> None:
        try:
            srv.serve_forever(poll_interval=0.5)
        except OSError:
            if not stop_ev.is_set():
                raise

    yp_thread = threading.Thread(target=_serve, daemon=True)
    yp_thread.start()
    srv._yp_thread = yp_thread  # type: ignore[attr-defined]
    return srv


def fallback_loop(pw: str, stop_ev: threading.Event) -> None:
    """Feed gentle -38 LUFS gramophone surface noise into /radio-fallback.mp3 so fallback-override keeps sockets open."""
    time.sleep(2.0)
    cmd = [
        "ffmpeg", "-v", "error", "-nostdin", "-re",
        "-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.025:r=44100,highpass=f=140,lowpass=f=2600",
        "-ac", "2", "-c:a", "libmp3lame", "-b:a", "128k", "-content_type", "audio/mpeg",
        "-ice_name", "Patefona · standby", "-password", pw,
        "-f", "mp3", f"icecast://source@127.0.0.1:{INTERNAL_PORT}{FALLBACK_MOUNT}",
    ]
    while not stop_ev.is_set():
        p = subprocess.Popen(cmd)
        while p.poll() is None and not stop_ev.is_set():
            time.sleep(0.5)
        if p.poll() is None:
            p.terminate()
            try:
                p.wait(timeout=3)
            except subprocess.TimeoutExpired:
                p.kill()
        if not stop_ev.is_set():
            time.sleep(3.0)


def main() -> None:
    (WORK / "log").mkdir(parents=True, exist_ok=True)
    sec = WORK / "secrets.json"
    cfg = json.loads(sec.read_text()) if sec.exists() else {
        "source_password": secrets.token_urlsafe(24),
        "admin_password": secrets.token_urlsafe(24),
        "relay_password": secrets.token_urlsafe(24),
    }
    cfg.update({"host": HOST, "port": PORT, "mount": MOUNT})
    write_private(sec, json.dumps(cfg, indent=1) + "\n")

    xml = TEMPLATE.read_text()
    subs = {
        "SOURCE_PW": cfg["source_password"],
        "ADMIN_PW": cfg["admin_password"],
        "RELAY_PW": cfg["relay_password"],
        "PORT": str(INTERNAL_PORT),
        "MOUNT": MOUNT,
        "LOGDIR": str(WORK / "log"),
        "WEBROOT": "/usr/share/icecast2/web",
        "ADMINROOT": "/usr/share/icecast2/admin",
    }
    for k, v in subs.items():
        xml = xml.replace("{{" + k + "}}", v)
    xml = xml.replace("<hostname>localhost</hostname>", f"<hostname>{PUBLIC_HOST}</hostname>")
    conf = WORK / "icecast.xml"
    write_private(conf, xml)

    stop_ev = threading.Event()
    ice: subprocess.Popen[bytes] | None = None

    def _shutdown(*_):
        stop_ev.set()
        if ice is not None and ice.poll() is None:
            ice.terminate()

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)

    yp_srv = start_yp_relay("127.0.0.1", YP_RELAY_PORT, YP_UPSTREAM_URL, stop_ev)
    srv = start_geo_proxy("0.0.0.0", PORT, "127.0.0.1", INTERNAL_PORT, stop_ev)
    rc = 1
    try:
        ice = subprocess.Popen(["icecast2", "-c", str(conf)])
        t = threading.Thread(target=fallback_loop, args=(cfg["source_password"], stop_ev), daemon=True)
        t.start()
        while True:
            polled = ice.poll()
            if polled is not None:
                rc = polled
                break
            if not stop_ev.is_set():
                if not yp_srv._yp_thread.is_alive() or not is_proxy_alive(srv):  # type: ignore[attr-defined]
                    print("fatal: YP relay or geo-proxy thread died; stopping icecast2", file=sys.stderr, flush=True)
                    stop_ev.set()
                    ice.terminate()
                    try:
                        ice.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        ice.kill()
                    rc = 1
                    break
            time.sleep(0.5)
    finally:
        stop_ev.set()
        try:
            yp_srv.shutdown()
        except OSError:
            pass
        try:
            yp_srv.server_close()
        except OSError:
            pass
        try:
            srv.close()
        except OSError:
            pass
        _PROXY_THREADS.pop(id(srv), None)
        if ice is not None and ice.poll() is None:
            ice.terminate()
            try:
                ice.wait(timeout=3)
            except subprocess.TimeoutExpired:
                ice.kill()
    sys.exit(rc)


if __name__ == "__main__":
    main()
