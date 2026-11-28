import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ASSETS, VENUES } from "../core/venues.js";

const dir = fileURLToPath(new URL("./fixtures/", import.meta.url));
export const T = Number(readFileSync(dir + "T.txt", "utf8").trim()); // a real minute captured from the venues
export const fixture = (venue, asset) => JSON.parse(readFileSync(`${dir}${venue}_${asset}.json`, "utf8"));

/** getJson that serves recorded venue responses; `override[venueId]` replaces or (null) removes one. */
export function fixtureFetcher(override = {}) {
  return async (url) => {
    const venue = VENUES.find((v) => url.startsWith(`https://${v.host}/`));
    if (!venue) throw new Error("unexpected host " + url);
    const asset = Object.keys(ASSETS).find((a) => url.includes(ASSETS[a][venue.id]));
    if (!asset) throw new Error("unexpected asset " + url);
    if (venue.id in override) {
      if (override[venue.id] === null) throw new Error("venue down");
      return override[venue.id];
    }
    return fixture(venue.id, asset);
  };
}
