# Security Policy

## Reporting a Vulnerability

Please **do not** open public GitHub issues for suspected security vulnerabilities, rights/attribution concerns, or privacy issues.

Send reports privately to **`concerns@patefona.com`** with:

1. Affected component (`app/mixer/`, `app/radio/`, `app/rotator/`, `app/tv/`, `app/deploy/`, or `app/site/`).
2. Minimal reproduction steps or proof-of-concept payload.
3. Expected vs. observed behavior.

We acknowledge valid reports within **72 hours** and publish fixes before disclosure.

## Scope & Security Model

- **Zero secrets in source:** API keys (`MIXER_LLM_API_KEY`, `RESEND_API_KEY`, `PATEFONA_SUBSCRIBE_SECRET`, Icecast source credentials, and optional external `bernstein-broadcast` signing keys) live exclusively in `0600` host files outside the repository.
- **Stateless MCP & API surfaces:** `POST /mcp` (`app/mixer/mcp_server.py`) and `POST /api/mix` (`app/mixer/server.py`) run on Python stdlib only, enforce strict body-size caps (`32 KB` / `4 KB`), socket timeouts (`10 s`), bounded handler concurrency (`32`), per-IP rate limits, and redact key-shaped tokens before logging.
- **Constant-time double opt-in:** Email confirmations and RFC 8058 one-click unsubscribes (`app/mixer/subscribe.py`) verify HMAC-SHA256 signatures in constant time and return uniform non-oracle envelopes.
- **Container & process isolation:** All services in `app/deploy/compose.yaml` drop all Linux capabilities (`cap_drop: [ALL]`), enforce `no-new-privileges:true`, and publish no raw host ports.
