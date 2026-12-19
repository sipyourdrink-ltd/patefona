# Connect to Patefona over MCP

For a new connection, select Streamable HTTP and use `https://mcp.patefona.com/mcp`.
We recommend Claude Code for local setup. Other Streamable HTTP clients can use the same endpoint.

Для локальной настройки рекомендуем Claude Code. Другие клиенты с поддержкой Streamable HTTP могут использовать тот же адрес.

The [setup guide](https://mcp.patefona.com/) has client examples.
The server supports MCP revision `2026-07-28` and legacy clients through
`2025-11-25`. Modern clients can call `server/discover` or `tools/list` directly;
legacy clients start with `initialize`. Both use the same endpoint.

Modern requests use `Content-Type: application/json` and
`Accept: application/json, text/event-stream`. They include
`MCP-Protocol-Version: 2026-07-28`, `Mcp-Method`, and
`params._meta` fields `io.modelcontextprotocol/protocolVersion` and
`io.modelcontextprotocol/clientCapabilities`. Calls to tools, resources and prompts
also mirror the name or URI into `Mcp-Name`. Successful modern responses include
`resultType: "complete"`; discovery, listings and resource reads carry conservative
`ttlMs: 0` and `cacheScope: "private"` hints. Legacy responses retain their original
shape. No session ID or experimental extension is required.

The HTTP service validates browser origins. Its defaults include the Patefona,
ChatGPT, Claude and Gemini web origins; native clients without `Origin` remain
supported. To add a browser client, set `MCP_ALLOWED_ORIGINS` to the full comma-separated
list of allowed origins. This setting replaces the defaults. Include any existing
origins that should retain access. Same-origin loopback access is supported for
local development.

## Why does the registry show a different address?

The [registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/com.patefona%2Fmcp/versions/latest)
for `com.patefona/mcp` uses `https://patefona.com/mcp`.
The registry and the running server can update at different times. Use
`server/discover` to check the deployed version and supported protocols.
Keep that address if a client already uses it. Both routes lead to the same
[stateless handler](../app/mixer/mcp_server.py) in the [deployment configuration](../app/deploy/patefona.caddy).
Configure only one connection per client.

The root of the MCP subdomain is a web page. The transport accepts JSON-RPC
requests by POST on `/mcp`. Opening that path in a browser can return HTTP 405.
Use the [server card](https://patefona.com/.well-known/mcp.json) for discovery.

## Find a 78 rpm side

Call `search_archive` with `{"query":"A0017B"}` to look for a complete catalogue
or matrix number in local recording credits. If neither field matches, the usual
text search runs. Use `{"query":"catalogue: A 0017 (B)"}` (also `catalog:`) or
`{"query":"matrix: MC-9752-1"}` for an exact lookup in one field with no fallback.

A number needs at least one digit. Case, spaces, stops, parentheses and dashes
are ignored. Leading zeros and side or take suffixes count. Different sides can
share a number, so check the returned label, catalogue number, matrix and source
page. The existing programme, decade and limit filters still apply. A match
describes an archived credit and grants no playback rights.
