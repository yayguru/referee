import test from "node:test";
import assert from "node:assert/strict";
import { aggregate, priceAt, MIN_VENUES } from "../core/oracle.js";
import { formatScaled, medianScaled, parseScaled, roundScaled } from "../core/dec.js";
import { VENUES, venueOpen } from "../core/venues.js";
import { T, fixture, fixtureFetcher } from "./helpers.js";

test("decimals are exact", () => {
  assert.equal(parseScaled("70.62"), 7062000000n);
  assert.equal(parseScaled("59217.4"), 5921740000000n);
  assert.equal(parseScaled("abc"), null);
  assert.equal(parseScaled("-1"), null);
  assert.equal(formatScaled(parseScaled("70.625"), 2), "70.63"); // half-up
  assert.equal(formatScaled(parseScaled("70.62"), 4), "70.6200");
  assert.equal(roundScaled(parseScaled("0.00005"), 4), parseScaled("0.0001"));
  assert.equal(medianScaled([3n, 1n, 2n]), 2n);
  assert.equal(medianScaled([1n, 2n, 3n, 4n]), 2n); // floor of 2.5
});

test("each venue parser reads the open of the right minute from a real recorded response", () => {
  for (const asset of ["SOL", "BTC", "ETH"]) {
    for (const venue of VENUES) {
      const open = venueOpen(venue, fixture(venue.id, asset), T);
      assert.ok(open && open > 0n, `${venue.id} ${asset}`);
      assert.equal(venueOpen(venue, fixture(venue.id, asset), T + 600_000), null, "missing minute -> null");
    }
  }
  // Spot check against the raw files: Kraken BTC open of minute T.
  const k = Object.values(fixture("kraken", "BTC").result).find(Array.isArray).find((r) => r[0] === T);
  assert.equal(venueOpen(VENUES[0], fixture("kraken", "BTC"), T), parseScaled(k[1]));
});

test("price is the median of agreeing venues, from real recorded data", async () => {
  for (const asset of ["SOL", "BTC", "ETH"]) {
    const q = await priceAt(fixtureFetcher(), asset, T);
    assert.equal(q.ok, true, asset);
    assert.ok(Object.keys(q.venues).length >= MIN_VENUES);
    const vals = Object.values(q.venues);
    assert.ok(q.price >= vals.reduce((a, b) => (a < b ? a : b)) && q.price <= vals.reduce((a, b) => (a > b ? a : b)));
  }
});

test("one venue down or garbage does not stop a price", async () => {
  const a = await priceAt(fixtureFetcher({ gate: null, cryptocom: { nope: 1 } }), "BTC", T);
  assert.equal(a.ok, true);
  assert.equal(Object.keys(a.venues).length, 4);
  assert.equal(a.answers.gate, null);
  assert.equal(a.answers.cryptocom, null);
});

test("fewer than three venues means no price, never a guess", async () => {
  const q = await priceAt(fixtureFetcher({ gate: null, cryptocom: null, bitstamp: null, kucoin: null }), "SOL", T);
  assert.equal(q.ok, false);
  assert.match(q.reason, /only 2 venues answered/);
});

test("an outlier venue is dropped, but cannot move the price", () => {
  const p = (s) => parseScaled(s);
  const r = aggregate({ kraken: p("100"), coinbase: p("100.1"), bitstamp: p("99.9"), kucoin: p("100.05"), gate: p("140"), cryptocom: null });
  assert.equal(r.ok, true);
  assert.deepEqual(r.dropped, ["gate"]);
  assert.equal(r.price, medianScaled([p("100"), p("100.1"), p("99.9"), p("100.05")]));
});

test("disagreement with no majority means no price", () => {
  const p = (s) => parseScaled(s);
  const r = aggregate({ kraken: p("100"), coinbase: p("120"), bitstamp: p("140"), kucoin: null, gate: null, cryptocom: null });
  assert.equal(r.ok, false);
});

test("oracle time must be a minute boundary", async () => {
  await assert.rejects(() => priceAt(fixtureFetcher(), "SOL", T + 1));
});
