"""Abuse limits and answer cache for the public mixer endpoint (stdlib only, in-process).

Per client: `minute` requests/min (cheap flood guard, counts cache hits too) and `day` model calls per UTC day.
Global: `daily_cap` model calls per UTC day. Cached answers cost no model quota.
Clients are keyed by client_key(): IPv4 /32, IPv6 /64.
"""
import ipaddress
import json
import os
import threading
import time
from collections import OrderedDict, deque
from datetime import datetime, timezone

MSG = {
    "minute": {"ru": "Слишком часто. Подождите минуту; поиск по полке работает.",
               "en": "Too many requests. Wait a minute; shelf search still works."},
    "day": {"ru": "Ваш дневной лимит ИИ-запросов исчерпан. Поиск по полке работает без ограничений.",
            "en": "Your daily AI limit is used up. Shelf search is still unlimited."},
    "global": {"ru": "Сегодняшний бесплатный лимит ИИ на сайте исчерпан, завтра он обновится. Поиск по полке работает.",
               "en": "Today's free AI quota for the site is used up and resets tomorrow. Shelf search still works."},
    "busy": {"ru": "ИИ сейчас недоступен — показаны результаты поиска по полке.",
             "en": "The AI is unavailable right now; showing shelf results."},
}


def message(kind, lang):
    return MSG[kind]["en" if lang == "en" else "ru"]


def utc_day(now):
    return datetime.fromtimestamp(now, timezone.utc).date()


def client_key(ip):
    """Rate-limit key for a client address: IPv4 stays /32, IPv6 collapses to its /64 (a host owns the whole /64,
    so rotating the low 64 bits must not mint new quotas); IPv4-mapped IPv6 maps back to the IPv4 address."""
    try:
        a = ipaddress.ip_address(str(ip).split("%", 1)[0].strip())
    except ValueError:
        return str(ip)
    if a.version == 6:
        if a.ipv4_mapped is not None:
            return str(a.ipv4_mapped)
        return str(ipaddress.ip_network((a, 64), strict=False))
    return str(a)


class Limits:
    def __init__(self, minute=5, day=30, daily_cap=900, clock=time.time):
        self.minute, self.day, self.daily_cap, self.clock = minute, day, daily_cap, clock
        self.lock = threading.Lock()
        self.window = {}      # client -> deque of timestamps (last 60 s)
        self.per_day = {}     # client -> model calls today
        self.today = None
        self.total = 0

    def _roll(self, now):
        d = utc_day(now)
        if d != self.today:
            # new UTC day: drop every per-client counter of the previous day
            self.today, self.per_day, self.total = d, {}, 0

    def check_minute(self, client):
        """Count one request in the sliding minute window. Returns None or 'minute'."""
        now = self.clock()
        with self.lock:
            self._roll(now)
            dq = self.window.setdefault(client, deque())
            while dq and now - dq[0] > 60:
                dq.popleft()
            if len(dq) >= self.minute:
                return "minute"
            dq.append(now)
            if len(self.window) > 5000:  # prune idle clients
                for k in [k for k, v in self.window.items() if not v or now - v[-1] > 60]:
                    del self.window[k]
            return None

    def reserve(self, client):
        """Reserve one upstream model call. Returns (None, token) or ('day' | 'global', None).
        The token (utc_day, client) must be handed back to refund_call()."""
        now = self.clock()
        with self.lock:
            self._roll(now)
            if self.total >= self.daily_cap:
                return "global", None
            if self.per_day.get(client, 0) >= self.day:
                return "day", None
            self.per_day[client] = self.per_day.get(client, 0) + 1
            self.total += 1
            return None, (self.today, client)

    def reserve_call(self, client):
        """Like reserve() but returns only None or 'day' / 'global' (the token is dropped: refund by client)."""
        return self.reserve(client)[0]

    def refund_call(self, token):
        """Give the slot back, but only for a call that never reached the model (see server.py). `token` is the
        (utc_day, client) pair from reserve(); a bare client string means "today". A token from an earlier UTC
        day is ignored: that day's counters are already gone and today's must not be decremented."""
        day, client = token if isinstance(token, tuple) else (None, token)
        with self.lock:
            self._roll(self.clock())
            if day is not None and day != self.today:
                return
            if self.total > 0:
                self.total -= 1
            n = self.per_day.get(client, 0)
            if n > 1:
                self.per_day[client] = n - 1
            elif n == 1:
                del self.per_day[client]  # keep the dict free of zero rows


class Rejected(Exception):
    """Raised inside a single-flight leader when the leader's own quota said no; followers retry as leaders."""


class _Call:
    __slots__ = ("event", "value", "exc")

    def __init__(self):
        self.event, self.value, self.exc = threading.Event(), None, None


class SingleFlight:
    """Coalesce concurrent identical work: the first caller for a key runs fn(), the others wait for its result.
    If the leader raises an exception of type `retry_on` (e.g. its client's quota was exhausted) the followers
    take another turn instead of inheriting that error."""

    def __init__(self, wait=75.0, attempts=3):
        self.lock, self.calls, self.wait, self.attempts = threading.Lock(), {}, wait, attempts

    def run(self, key, fn, retry_on=()):
        """Returns (value, led): led is True for the caller that actually ran fn()."""
        last = None
        for _ in range(self.attempts):
            with self.lock:
                call = self.calls.get(key)
                leader = call is None
                if leader:
                    call = self.calls[key] = _Call()
            if leader:
                try:
                    call.value = fn()
                    return call.value, True
                except BaseException as e:
                    call.exc = e
                    raise
                finally:
                    with self.lock:
                        self.calls.pop(key, None)
                    call.event.set()
            if not call.event.wait(self.wait):
                raise TimeoutError("single-flight leader did not finish")
            if call.exc is None:
                return call.value, False
            if retry_on and isinstance(call.exc, retry_on):
                last = call.exc
                continue
            raise call.exc
        raise last


MAX_LINE = 64 * 1024  # a cache row longer than this is junk; skip it instead of buffering it


def _rows(f):
    """Yield the lines of a binary file (None for an overlong one), holding at most MAX_LINE bytes at a time."""
    while True:
        line = f.readline(MAX_LINE + 1)
        if not line:
            return
        if len(line) > MAX_LINE and not line.endswith(b"\n"):
            while True:  # overlong line: discard through its newline
                rest = f.readline(MAX_LINE)
                if not rest or rest.endswith(b"\n"):
                    break
            yield None
            continue
        yield line


class Cache:
    """Normalized-query -> answer: bounded LRU in memory, append-only JSONL on disk.
    The file is read as a stream (memory bounded by max_entries) and rewritten atomically to the live
    entries once it holds more than 2 * max_entries rows."""

    def __init__(self, path=None, max_entries=2000):
        self.path, self.max, self.lock = path, max_entries, threading.Lock()
        self.data = OrderedDict()
        self.rows = 0  # rows currently in the file
        if path and path.exists():
            try:
                with path.open("rb") as f:
                    for line in _rows(f):
                        self.rows += 1
                        try:
                            row = json.loads(line.decode("utf-8"))
                            k, v = row["k"], row["v"]
                        except (ValueError, KeyError, TypeError, AttributeError):  # incl. None / bad UTF-8
                            continue
                        self.data[k] = v
                        self.data.move_to_end(k)
                        while len(self.data) > self.max:
                            self.data.popitem(last=False)
            except OSError:
                pass
            if self.rows > 2 * self.max:
                self._compact()

    def get(self, k):
        with self.lock:
            if k in self.data:
                self.data.move_to_end(k)
                return self.data[k]
        return None

    def _compact(self):
        """Rewrite the file with the live entries only: temp file in the same directory, fsync, os.replace."""
        tmp = self.path.with_name(self.path.name + ".tmp")
        try:
            with tmp.open("w", encoding="utf-8") as f:
                for k, v in self.data.items():
                    f.write(json.dumps({"k": k, "v": v}, ensure_ascii=False) + "\n")
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, self.path)
            self.rows = len(self.data)
        except OSError:
            try:
                tmp.unlink()
            except OSError:
                pass

    def put(self, k, v):
        with self.lock:
            self.data[k] = v
            self.data.move_to_end(k)
            while len(self.data) > self.max:
                self.data.popitem(last=False)
            if self.path:
                try:
                    with self.path.open("a", encoding="utf-8") as f:
                        f.write(json.dumps({"k": k, "v": v}, ensure_ascii=False) + "\n")
                    self.rows += 1
                except OSError:
                    return
                if self.rows > 2 * self.max:
                    self._compact()
