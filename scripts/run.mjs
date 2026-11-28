// Run a script that imports @pm-amm/sdk. The SDK's ESM build does not load in plain Node, so
// bundle the entry with esbuild first, then run it.  Usage: node scripts/run.mjs scripts/e2e-local.mjs [args]
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [entry, ...args] = process.argv.slice(2);
const out = join(mkdtempSync(join(tmpdir(), "referee-")), "run.mjs");
await build({
  entryPoints: [resolve(entry)],
  outfile: out,
  bundle: true,
  platform: "node",
  format: "esm",
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; import { dirname as __dn } from 'node:path'; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);" },
  logLevel: "error",
  sourcemap: "inline",
});
const r = spawnSync(process.execPath, ["--enable-source-maps", "--no-deprecation", out, ...args], { stdio: "inherit" });
process.exit(r.status ?? 1);
