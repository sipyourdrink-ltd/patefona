import { canonJson, buildDssePae } from "../../app/site/js/studio.js";

// Generated per test run with a real Ed25519 key; never a production key.
export async function createReceiptFixture() {
  const kp = await globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pubJwk = await globalThis.crypto.subtle.exportKey("jwk", kp.publicKey);
  const kid = "test-ed25519-2026";
  const jwksDoc = { keys: [{ kty: "OKP", crv: "Ed25519", alg: "EdDSA", use: "sig", kid, x: pubJwk.x }] };
  
  const enc = new TextEncoder();
  const shaHex = async (bytes: BufferSource) =>
    Buffer.from(await globalThis.crypto.subtle.digest("SHA-256", bytes)).toString("hex");
  
  // Build 2-event journal chain matching the published run-receipt/v1 format
  const ev0Payload = { event: "loaded_extension_set", extension_set_digest: "sha256:ext001" };
  const ev0Ph = await shaHex(enc.encode(canonJson(ev0Payload, { ascii: true })));
  const ev0Eh = await shaHex(
    enc.encode(canonJson({ event_type: "loaded_extension_set", index: 0, payload_hash: ev0Ph, prev_hash: "" }, { ascii: true })),
  );
  const ev1Payload = { event: "broadcast_day_opened", date: "2026-12-02", scope: "eu", title: "\u041c\u0438\u0445\u0430\u0438\u043b \u0411\u0443\u043b\u0433\u0430\u043a\u043e\u0432" };
  const ev1Ph = await shaHex(enc.encode(canonJson(ev1Payload, { ascii: true })));
  const ev1Eh = await shaHex(
    enc.encode(canonJson({ event_type: "broadcast_day_opened", index: 1, payload_hash: ev1Ph, prev_hash: ev0Eh }, { ascii: true })),
  );
  
  // Build LineageSpine v2 entry matching the published run-receipt/v1 format
  const spFields = {
    actor: "patefona-scheduler",
    artifact_path: "schedule/2026-12-02.json",
    content_hash: "sha256:1111",
    model: "deterministic",
    prev_hash: "",
    step_id: "step-0",
    timestamp: 1796169600,
  };
  const spDomain = enc.encode("bernstein:lineage:v2");
  const spBody = enc.encode(canonJson(spFields, { ascii: false }));
  const spConcat = new Uint8Array(spDomain.length + spBody.length);
  spConcat.set(spDomain, 0);
  spConcat.set(spBody, spDomain.length);
  const spHash = "sha256:" + (await shaHex(spConcat));
  
  const runId = "patefona-eu-2026-12-02";
  const binding = {
    extension_set_digest: "sha256:ext001",
    journal_event_count: 2,
    journal_head: ev1Eh,
    run_id: runId,
    spine_entry_count: 1,
    spine_head: spHash,
  };
  const bindingBytes = enc.encode(canonJson(binding, { ascii: true }));
  const bindingSha = await shaHex(bindingBytes);
  const pae = buildDssePae("application/vnd.bernstein.run-receipt+json", bindingBytes);
  const sigBuf = await globalThis.crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, pae);
  
  const validReceipt = {
    receipt_type: "https://bernstein.run/attestations/run-receipt/v1",
    run_id: runId,
    subject: { digest: { sha256: bindingSha } },
    journal: {
      event_count: 2,
      head_hash: ev1Eh,
      events: [
        { index: 0, prev_hash: "", ...ev0Payload, payload_hash: ev0Ph, event_hash: ev0Eh },
        { index: 1, prev_hash: ev0Eh, ...ev1Payload, payload_hash: ev1Ph, event_hash: ev1Eh },
      ],
    },
    spine: {
      entry_count: 1,
      head_hash: spHash,
      entries: [{ ...spFields, entry_hash: spHash, v: 2 }],
    },
    signing: {
      alg: "EdDSA",
      key_id: kid,
      payload_type: "application/vnd.bernstein.run-receipt+json",
      signature_b64: Buffer.from(sigBuf).toString("base64"),
    },
  };
  
  return { receipt: validReceipt, jwks: jwksDoc };
}
