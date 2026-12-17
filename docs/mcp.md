# Connect to Patefona over MCP

For a new connection, select Streamable HTTP and use `https://mcp.patefona.com/mcp`.
We recommend Claude Code for local setup. Other Streamable HTTP clients can use the same endpoint.

Для локальной настройки рекомендуем Claude Code. Другие клиенты с поддержкой Streamable HTTP могут использовать тот же адрес.

The [setup guide](https://mcp.patefona.com/) has client examples.
Check the connection with `initialize` and `tools/list` before requesting any content.

## Why does the registry show a different address?

The [registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/com.patefona%2Fmcp/versions/latest)
for `com.patefona/mcp` version 1.0.0 uses `https://patefona.com/mcp`.
Keep that address if a client already uses it. Both routes lead to the same
[stateless handler](../app/mixer/mcp_server.py) in the [deployment configuration](../app/deploy/patefona.caddy).
Configure only one connection per client.

The root of the MCP subdomain is a web page. The transport accepts JSON-RPC
requests by POST on `/mcp`. Opening that path in a browser can return HTTP 405.
Use the [server card](https://patefona.com/.well-known/mcp.json) for discovery.
