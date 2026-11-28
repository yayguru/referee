// Five public, key-less exchange candle APIs. Each gives the OPEN of the one-minute candle
// that starts at `t` (a unix second divisible by 60). Open = the price at the start of that minute.
import { parseScaled } from "./dec.js";

export const ASSETS = {
  SOL: { name: "Solana", kraken: "SOLUSD", coinbase: "SOL-USD", bitstamp: "solusd", okx: "SOL-USDT", binance: "SOLUSDT" },
  BTC: { name: "Bitcoin", kraken: "XBTUSD", coinbase: "BTC-USD", bitstamp: "btcusd", okx: "BTC-USDT", binance: "BTCUSDT" },
  ETH: { name: "Ethereum", kraken: "ETHUSD", coinbase: "ETH-USD", bitstamp: "ethusd", okx: "ETH-USDT", binance: "ETHUSDT" },
};

const iso = (t) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

/** @type {{id:string, host:string, url:(asset:string,t:number)=>string, open:(json:any,t:number)=>(string|null)}[]} */
export const VENUES = [
  {
    id: "kraken",
    host: "api.kraken.com",
    url: (a, t) => `https://api.kraken.com/0/public/OHLC?pair=${ASSETS[a].kraken}&interval=1&since=${t - 60}`,
    open(json, t) {
      const rows = Object.values(json?.result ?? {}).find(Array.isArray);
      const row = rows?.find((r) => Number(r[0]) === t);
      return row ? String(row[1]) : null;
    },
  },
  {
    id: "coinbase",
    host: "api.exchange.coinbase.com",
    url: (a, t) => `https://api.exchange.coinbase.com/products/${ASSETS[a].coinbase}/candles?granularity=60&start=${iso(t)}&end=${iso(t + 60)}`,
    open(json, t) {
      // [time, low, high, open, close, volume]
      const row = Array.isArray(json) ? json.find((r) => Number(r[0]) === t) : null;
      return row ? String(row[3]) : null;
    },
  },
  {
    id: "bitstamp",
    host: "www.bitstamp.net",
    url: (a, t) => `https://www.bitstamp.net/api/v2/ohlc/${ASSETS[a].bitstamp}/?step=60&limit=3&start=${t}`,
    open(json, t) {
      const row = json?.data?.ohlc?.find((r) => Number(r.timestamp) === t);
      return row ? String(row.open) : null;
    },
  },
  {
    id: "okx",
    host: "www.okx.com",
    url: (a, t) => `https://www.okx.com/api/v5/market/history-candles?instId=${ASSETS[a].okx}&bar=1m&after=${(t + 60) * 1000}&limit=3`,
    open(json, t) {
      const row = json?.data?.find((r) => Number(r[0]) === t * 1000);
      return row ? String(row[1]) : null;
    },
  },
  {
    id: "binance",
    host: "api.binance.com",
    url: (a, t) => `https://api.binance.com/api/v3/klines?symbol=${ASSETS[a].binance}&interval=1m&startTime=${t * 1000}&limit=1`,
    open(json, t) {
      const row = Array.isArray(json) ? json.find((r) => Number(r[0]) === t * 1000) : null;
      return row ? String(row[1]) : null;
    },
  },
];

export const VENUE_HOSTS = new Set(VENUES.map((v) => v.host));

/** Turn a venue response into a scaled BigInt open price, or null when absent or malformed. */
export function venueOpen(venue, json, t) {
  const raw = venue.open(json, t);
  if (raw === null) return null;
  const v = parseScaled(raw);
  return v !== null && v > 0n ? v : null;
}
