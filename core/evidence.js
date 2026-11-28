// Evidence written next to every resolution, in the same transaction, in a Memo instruction.
// Anyone can rebuild it from public candle data and compare.
import { formatScaled, parseScaled } from "./dec.js";
import { VENUES } from "./venues.js";

export const MEMO_TAG = "referee/1";

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256Hex(text) {
  return hex(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** venue answers in a fixed order: kraken:59217.4,coinbase:59217.47,... (missing venues are "-"). */
export function venueString(answers) {
  return VENUES.map((v) => `${v.id}:${answers[v.id] == null ? "-" : formatScaled(answers[v.id], 8).replace(/\.?0+$/, "")}`).join(",");
}

/**
 * @param {{asset:string, strikeTs:number, strike:bigint, endTs:number, endOracleTs:number, price:bigint, answers:Record<string,bigint|null>, outcome:"yes"|"no"}} e
 * @returns {Promise<string>} memo text, well under the 566-byte Memo limit
 */
export async function buildMemo(e) {
  const venues = venueString(e.answers);
  const body = [MEMO_TAG, e.asset, `s=${e.strikeTs}`, `k=${formatScaled(e.strike, 4)}`, `e=${e.endOracleTs}`, `p=${formatScaled(e.price, 4)}`, `o=${e.outcome === "yes" ? "UP" : "DOWN"}`, `v=${venues}`].join("|");
  const h = (await sha256Hex(body)).slice(0, 16);
  return `${body}|h=${h}`;
}

/** Parse a memo back. Returns null when it is not a Referee memo or its hash does not match. */
export async function parseMemo(text) {
  const parts = String(text).split("|");
  if (parts[0] !== MEMO_TAG || parts.length < 8) return null;
  const hPart = parts[parts.length - 1];
  if (!hPart.startsWith("h=")) return null;
  const body = parts.slice(0, -1).join("|");
  if ((await sha256Hex(body)).slice(0, 16) !== hPart.slice(2)) return null;
  const f = Object.fromEntries(parts.slice(2, -1).map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]));
  const venues = {};
  for (const item of (f.v ?? "").split(",")) {
    const [id, val] = item.split(":");
    venues[id] = val === "-" ? null : parseScaled(val);
  }
  return {
    asset: parts[1],
    strikeTs: Number(f.s),
    strike: parseScaled(f.k),
    endOracleTs: Number(f.e),
    price: parseScaled(f.p),
    outcome: f.o === "UP" ? "yes" : "no",
    venues,
    hash: hPart.slice(2),
  };
}
