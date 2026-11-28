// Six public, key-less exchange candle APIs. They were chosen because each answers from Cloudflare Workers and from
// most regions (Binance and OKX geo-block, which would make the venue set depend on who is asking).
// Each gives the OPEN of the one-minute candle that starts at `t` (a unix second divisible by 60).
import { parseScaled } from "./dec.js";

export const ASSETS = {
  SOL: { name: "Solana", kraken: "SOLUSD", coinbase: "SOL-USD", bitstamp: "solusd", kucoin: "SOL-USDT", gate: "SOL_USDT", cryptocom: "SOL_USDT" },
  BTC: { name: "Bitcoin", kraken: "XBTUSD", coinbase: "BTC-USD", bitstamp: "btcusd", kucoin: "BTC-USDT", gate: "BTC_USDT", cryptocom: "BTC_USDT" },
  ETH: { name: "Ethereum", kraken: "ETHUSD", coinbase: "ETH-USD", bitstamp: "ethusd", kucoin: "ETH-USDT", gate: "ETH_USDT", cryptocom: "ETH_USDT" },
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
    id: "kucoin",
    host: "api.kucoin.com",
    url: (a, t) => `https://api.kucoin.com/api/v1/market/candles?type=1min&symbol=${ASSETS[a].kucoin}&startAt=${t}&endAt=${t + 60}`,
    open(json, t) {
      // [time, open, close, high, low, volume, turnover]
      const row = json?.data?.find((r) => Number(r[0]) === t);
      return row ? String(row[1]) : null;
    },
  },
  {
    id: "gate",
    host: "api.gateio.ws",
    url: (a, t) => `https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${ASSETS[a].gate}&interval=1m&from=${t}&to=${t + 60}`,
    open(json, t) {
      // [time, quote volume, close, high, low, open, base volume, closed]
      const row = Array.isArray(json) ? json.find((r) => Number(r[0]) === t) : null;
      return row ? String(row[5]) : null;
    },
  },
  {
    id: "cryptocom",
    host: "api.crypto.com",
    url: (a, t) => `https://api.crypto.com/exchange/v1/public/get-candlestick?instrument_name=${ASSETS[a].cryptocom}&timeframe=1m&start_ts=${t * 1000}&end_ts=${(t + 60) * 1000}&count=2`,
    open(json, t) {
      const row = json?.result?.data?.find((r) => Number(r.t) === t * 1000);
      return row ? String(row.o) : null;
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
