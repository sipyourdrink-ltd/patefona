// Resolves links from a patefona.broadcast-receipts/1 index.

const VERIFY_URL_RE = /^https:\/\/mcp\.bernstein\.run\/verify\/[0-9a-f]{64}(?:\?[^\s]*)?$/;
const RECEIPT_HOST_ORIGIN = "https://patefona.com";
const RECEIPT_URL_RE = /^(?:https:\/\/patefona\.com)?\/data\/schedule\/receipts\/(?:(?:eu|world|kids)\/)?[0-9]{4}-[0-9]{2}-[0-9]{2}\.receipt\.json$/;
const INDEX_URL_RE = /(?:^|\/)latest\.json(?:[?#]|$)/i;
const UNSAFE_URL_CHAR_RE = /[\s\x00-\x1f\x7f"'`<>\\#]/;

export interface BroadcastReceiptLinks {
  ok: boolean;
  href: string;
  verifyUrl: string;
  receiptUrl: string;
  receiptFetchPath: string;
  date: string;
  scope: string;
}

const EMPTY_LINKS: BroadcastReceiptLinks = {
  ok: false,
  href: "",
  verifyUrl: "",
  receiptUrl: "",
  receiptFetchPath: "",
  date: "",
  scope: "",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanVerify(value: unknown): string {
  if (typeof value !== "string" || UNSAFE_URL_CHAR_RE.test(value)
    || !VERIFY_URL_RE.test(value) || INDEX_URL_RE.test(value)) return "";

  const sources = new URL(value).searchParams.getAll("from");
  if (sources.length > 1) return "";
  const source = sources[0];
  if (source !== undefined && (!source.startsWith(`${RECEIPT_HOST_ORIGIN}/`) || !cleanReceipt(source))) return "";
  return value;
}

function cleanReceipt(value: unknown): string {
  if (typeof value !== "string" || UNSAFE_URL_CHAR_RE.test(value)) return "";
  return RECEIPT_URL_RE.test(value) ? value : "";
}

function cleanReceiptPath(value: unknown): string {
  const receipt = cleanReceipt(value);
  return receipt.startsWith(RECEIPT_HOST_ORIGIN) ? receipt.slice(RECEIPT_HOST_ORIGIN.length) : receipt;
}

export function resolveBroadcastReceiptLinks(doc: unknown, scope = "eu"): BroadcastReceiptLinks {
  if (!isRecord(doc)) return { ...EMPTY_LINKS };

  const normScope = scope === "world" || scope === "kids" ? scope : "eu";
  const entry = isRecord(doc.scopes) ? doc.scopes[normScope] : undefined;
  const scoped = isRecord(entry) ? entry : undefined;
  const latest = isRecord(doc.latest) ? doc.latest : doc;

  const scopedVerify = cleanVerify(scoped?.verify_url);
  const scopedReceipt = cleanReceipt(scoped?.receipt_url || scoped?.receipt_path);
  const verifyUrl = scopedVerify || cleanVerify(latest.verify_url);
  const receiptUrl = scopedReceipt || cleanReceipt(latest.receipt_url || latest.receipt_path);
  const href = verifyUrl || receiptUrl;
  if (!href) return { ...EMPTY_LINKS };

  const active = scoped && (scopedVerify || scopedReceipt) ? scoped : latest;
  return {
    ok: true,
    href,
    verifyUrl,
    receiptUrl,
    receiptFetchPath: cleanReceiptPath(scoped?.receipt_path || scoped?.receipt_url)
      || cleanReceiptPath(latest.receipt_path || latest.receipt_url),
    date: typeof active.date === "string" ? active.date : "",
    scope: typeof active.scope === "string" ? active.scope : "",
  };
}
