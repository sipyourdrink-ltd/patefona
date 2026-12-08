import { useState, useCallback } from "react";

export interface VerifyResult {
  ok: boolean;
  scope?: string;
  date?: string;
  signatureValid?: boolean;
  hashChainValid?: boolean;
  error?: string;
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyEd25519(publicKeyB64: string, message: string, signatureB64: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      Uint8Array.from(atob(publicKeyB64), (c) => c.charCodeAt(0)),
      { name: "Ed25519" },
      false,
      ["verify"]
    );
    const sig = Uint8Array.from(atob(signatureB64), (c) => c.charCodeAt(0));
    return await crypto.subtle.verify("Ed25519", key, sig, new TextEncoder().encode(message));
  } catch {
    return false;
  }
}

export function useReceiptVerifier() {
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [loading, setLoading] = useState(false);

  const verify = useCallback(async (date?: string, scope?: string) => {
    setLoading(true);
    setResult(null);
    try {
      const url = scope ? `/receipts/${date || "latest"}.${scope}.json` : `/receipts/${date || "latest"}.json`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const receipt = await res.json();

      const keysRes = await fetch("/.well-known/bernstein-keys.json");
      const keys = await keysRes.json();
      const keyId = receipt.key_id || receipt.kid;
      const pub = keys[keyId];
      if (!pub) throw new Error(`Unknown key id ${keyId}`);

      const canonical = JSON.stringify(receipt.payload || receipt);
      const hash = await sha256Hex(canonical);
      const hashChainValid = receipt.payload_hash ? receipt.payload_hash === hash : true;
      const signatureValid = await verifyEd25519(pub, canonical, receipt.signature || "");

      setResult({
        ok: hashChainValid && signatureValid,
        scope,
        date,
        hashChainValid,
        signatureValid,
      });
    } catch (e) {
      setResult({ ok: false, error: String(e), scope, date });
    } finally {
      setLoading(false);
    }
  }, []);

  return { result, loading, verify };
}
