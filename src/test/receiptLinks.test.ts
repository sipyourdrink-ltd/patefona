import { describe, expect, it } from "vitest";
import { resolveBroadcastReceiptLinks } from "../lib/receiptLinks.ts";

const digest = "7de6dfec6b0af19fc9750564ae0d3e417d62e225bf9ba0cfc9679bc18a1fca33";
const receipt = "https://patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json";
const verify = `https://mcp.bernstein.run/verify/${digest}?from=${encodeURIComponent(receipt)}`;

describe("broadcast receipt links (ported legacy security contract)", () => {
  it("selects a matching scope, falls back to latest, then to a pinned receipt", () => {
    const worldReceipt = receipt.replace("/eu/", "/world/");
    const scoped = resolveBroadcastReceiptLinks({
      latest: { verify_url: verify, receipt_url: receipt },
      scopes: { world: { receipt_url: worldReceipt } },
    }, "world");
    expect(scoped.receiptUrl).toBe(worldReceipt);
    expect(scoped.receiptFetchPath).toBe("/data/schedule/receipts/world/2026-12-01.receipt.json");
    expect(resolveBroadcastReceiptLinks({ latest: { verify_url: verify, receipt_url: receipt } }, "world").verifyUrl).toBe(verify);
    expect(resolveBroadcastReceiptLinks({ latest: { receipt_url: receipt } }).href).toBe(receipt);
  });

  it.each([
    "javascript:alert(1)", "/data/schedule/receipts/latest.json",
    `http://mcp.bernstein.run/verify/${digest}`,
    `https://evil.example/verify/${digest}`,
    `https://mcp.bernstein.run.evil.com/verify/${digest}`,
    `https://user@mcp.bernstein.run/verify/${digest}`,
    `https://mcp.bernstein.run:8443/verify/${digest}`,
    `https://MCP.BERNSTEIN.RUN/verify/${digest}`,
    `https://mcp.bernstein.run/verify/${digest}/extra`,
    `https://mcp.bernstein.run/verify/${digest.slice(1)}`,
    `https://mcp.bernstein.run/verify/${digest.toUpperCase()}`,
    `https://mcp.bernstein.run/verify/${digest}#frag`,
    `https://mcp.bernstein.run/verify/${digest}?from=a b`,
    `https://mcp.bernstein.run/verify/${digest}?from=https%3A%2F%2Fevil.example%2Fx.receipt.json`,
    `https://mcp.bernstein.run/verify/${digest}?from=${encodeURIComponent(receipt)}&from=${encodeURIComponent(receipt)}`,
  ])("fails closed for untrusted verifier URL %s", (url) => {
    const result = resolveBroadcastReceiptLinks({ latest: { verify_url: url } });
    expect(result).toMatchObject({ ok: false, href: "", verifyUrl: "", receiptUrl: "", receiptFetchPath: "" });
  });

  it.each([
    "http://patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json",
    "https://patefona.com.evil.com/data/schedule/receipts/eu/2026-12-01.receipt.json",
    "https://user@patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json",
    "/data/schedule/receipts/latest.json", "/data/schedule/receipts/eu/../2026-12-01.receipt.json",
    "/data/schedule/receipts/other/2026-12-01.receipt.json",
    "/data/schedule/receipts/eu/2026-12-01.receipt.json?x=1",
    "/data/schedule/receipts/eu/2026-12-01.receipt.json#frag",
    "/data/schedule/receipts/eu/2026-12-01.receipt.json\n",
  ])("fails closed for untrusted receipt URL %s", (url) => {
    expect(resolveBroadcastReceiptLinks({ latest: { receipt_url: url } }).ok).toBe(false);
  });
});
