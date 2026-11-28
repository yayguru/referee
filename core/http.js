import { VENUE_HOSTS } from "./venues.js";

/** getJson for Node and Workers: only talks to the five venue hosts, with a timeout. */
export function makeGetJson(fetchImpl = globalThis.fetch, { timeoutMs = 8000 } = {}) {
  return async function getJson(url) {
    const host = new URL(url).host;
    if (!VENUE_HOSTS.has(host)) throw new Error(`refusing to fetch ${host}`);
    const res = await fetchImpl(url, { headers: { "user-agent": "referee-oracle/0.1 (+https://github.com/yayguru/referee)", accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`${host} ${res.status}`);
    return res.json();
  };
}

/** getJson for browsers: goes through the app's own allow-listed proxy because most exchanges send no CORS headers. */
export function makeProxyGetJson(base = "", fetchImpl = globalThis.fetch) {
  return async function getJson(url) {
    const res = await fetchImpl(`${base}/api/venue?u=${encodeURIComponent(url)}`);
    if (!res.ok) throw new Error(`proxy ${res.status}`);
    return res.json();
  };
}
