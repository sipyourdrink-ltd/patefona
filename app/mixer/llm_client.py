"""Minimal OpenAI-compatible chat client for the mixer: one named free model per call, no fallback, no retries.

The key comes from the environment (MIXER_LLM_API_KEY) and is never logged. Only model ids
ending in ":free" are accepted, so a misconfiguration cannot turn into a paid call; the key
itself also carries a 0 USD credit limit.

Error contract for callers (server.py decides refunds from it):
  Busy       - no usable response was received (network failure before a response, 408/429/5xx): nothing was billed.
  BadOutput  - the model/API answered with something unusable: the call happened and counts against quota.
  other      - config errors (non-free model, missing key) and non-retryable HTTP statuses.
"""
import http.client
import json
import os
import urllib.error
import urllib.request

API = os.environ.get("MIXER_LLM_URL", "https://api.openai.com/v1/chat/completions")
DEFAULT_MODEL = os.environ.get("MIXER_MODEL", "nvidia/nemotron-3-ultra-550b-a55b:free")


class Busy(Exception):
    """Rate-limited or upstream unavailable; the caller degrades to local search."""


class BadOutput(Exception):
    """The model answered without a usable JSON object; the caller degrades to local search."""


def chat(messages, *, model=DEFAULT_MODEL, max_tokens=4000, json_mode=True, timeout=int(os.environ.get("MIXER_TIMEOUT", "60"))):
    if not model.endswith(":free"):
        raise ValueError(f"refusing non-free model id: {model}")
    key = os.environ.get("MIXER_LLM_API_KEY", "").strip()
    if not key:
        raise RuntimeError("MIXER_LLM_API_KEY is not set")
    body = {"model": model, "messages": messages, "max_tokens": max_tokens, "temperature": 0.2,
            "provider": {"allow_fallbacks": False}}
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    req = urllib.request.Request(API, data=json.dumps(body).encode(), method="POST")
    req.add_header("Authorization", "Bearer " + key)
    req.add_header("Content-Type", "application/json")
    req.add_header("X-Title", "Patefona")
    try:
        r = urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as e:
        try:
            if e.code in (408, 429, 500, 502, 503, 504):
                raise Busy(f"HTTP {e.code}") from None
            try:
                detail = e.read(300).decode("utf-8", errors="replace")
            except (OSError, http.client.HTTPException):
                detail = ""
            raise RuntimeError(f"LLM gateway HTTP {e.code}: {detail[:300]}") from None
        finally:
            e.close()
    except (urllib.error.URLError, OSError, http.client.HTTPException) as e:  # no response at all
        raise Busy(type(e).__name__) from None
    # a response started: from here on the model call counts, so failures are BadOutput, not Busy
    try:
        with r:
            js = json.loads(r.read().decode("utf-8", errors="replace"))
    except (OSError, http.client.HTTPException, ValueError):
        raise BadOutput("unreadable response body") from None
    if not isinstance(js, dict):
        raise BadOutput("response is not a JSON object")
    if "error" in js:
        err = js["error"]
        code = err.get("code") if isinstance(err, dict) else None
        if code in (429, 502, 503):
            raise Busy(str(code))
        raise RuntimeError(f"LLM gateway error: {json.dumps(err)[:300]}")
    choices = js.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        raise BadOutput("no choices in response")
    msg = choices[0].get("message")
    if not isinstance(msg, dict):
        raise BadOutput("no message in choice")
    content = msg.get("content") or ""
    if not isinstance(content, str):
        raise BadOutput("message content is not text")
    usage = js.get("usage")
    usage = usage if isinstance(usage, dict) else {}
    if usage.get("cost"):
        raise RuntimeError(f"unexpected cost {usage['cost']} on a free model")
    return content, {"model": js.get("model"), "provider": js.get("provider"), "usage": usage}


def parse_json(text):
    """Models sometimes wrap JSON in prose or fences; take the outermost object."""
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b <= a:
        raise ValueError("no JSON object in model output")
    return json.loads(text[a : b + 1])
