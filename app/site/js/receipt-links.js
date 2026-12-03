// Pure URL resolver for `/data/schedule/receipts/latest.json` (`schema: "patefona.broadcast-receipts/1"`).
// Order: `scopes[scope].verify_url` -> `latest.verify_url` -> `scopes[scope].receipt_url` -> `latest.receipt_url`.
// Guarantees UI surfaces NEVER link to `/data/schedule/receipts/latest.json` (the index itself).

const VERIFY_URL_RE = /^https:\/\/mcp\.bernstein\.run\/verify\/[0-9a-f]{64}(?:\?[^\s]*)?$/;
const RECEIPT_URL_RE = /^(?:https?:\/\/[^/\s]+)?\/[^\s]*\.receipt\.json(?:[?#][^\s]*)?$/i;
const INDEX_URL_RE = /(?:^|\/)latest\.json(?:[?#]|$)/i;

const cleanVerify = (u) => {
  const s = typeof u === "string" ? u.trim() : "";
  return VERIFY_URL_RE.test(s) && !INDEX_URL_RE.test(s) ? s : "";
};

const cleanReceipt = (u) => {
  const s = typeof u === "string" ? u.trim() : "";
  return RECEIPT_URL_RE.test(s) && !INDEX_URL_RE.test(s) ? s : "";
};

export function resolveBroadcastReceiptLinks(doc, scope = "eu") {
  if (!doc || typeof doc !== "object") {
    return { ok: false, href: "", verifyUrl: "", receiptUrl: "", receiptFetchPath: "", date: "", scope: "" };
  }
  const normScope = scope === "world" || scope === "kids" ? scope : "eu";
  const scoped = doc.scopes && typeof doc.scopes === "object" && doc.scopes[normScope] && typeof doc.scopes[normScope] === "object"
    ? doc.scopes[normScope]
    : null;
  const latest = doc.latest && typeof doc.latest === "object" ? doc.latest : doc;

  const verifyUrl = cleanVerify(scoped?.verify_url) || cleanVerify(latest?.verify_url);
  const receiptUrl =
    cleanReceipt(scoped?.receipt_url || scoped?.receipt_path)
    || cleanReceipt(latest?.receipt_url || latest?.receipt_path);
  const receiptFetchPath =
    cleanReceipt(scoped?.receipt_path || scoped?.receipt_url)
    || cleanReceipt(latest?.receipt_path || latest?.receipt_url);
  const href = verifyUrl || receiptUrl;
  const active = (scoped && (cleanVerify(scoped.verify_url) || cleanReceipt(scoped.receipt_url || scoped.receipt_path))) ? scoped : latest;

  if (!href) {
    return { ok: false, href: "", verifyUrl: "", receiptUrl: "", receiptFetchPath: "", date: "", scope: "" };
  }
  return {
    ok: true,
    href,
    verifyUrl,
    receiptUrl,
    receiptFetchPath,
    date: typeof active?.date === "string" ? active.date : "",
    scope: typeof active?.scope === "string" ? active.scope : "",
  };
}
