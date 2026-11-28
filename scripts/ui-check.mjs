// Headless Chrome smoke test of the page (no screenshots): loads it, checks the oracle cards and the rounds
// list, optionally places a bet with a pre-funded local wallet (.local/wallet.txt).
//   BASE=http://127.0.0.1:8787 node scripts/ui-check.mjs [--bet]
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const bet = process.argv.includes("--bet");
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "chr-"))}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(200); } }
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const logs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 300));
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") logs.push("console.error " + d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send("Runtime.enable"); await send("Page.enable");
if (existsSync(".local/wallet.txt")) {
  const key = readFileSync(".local/wallet.txt", "utf8").trim();
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("referee-burner", ${JSON.stringify(key)})` });
}
await send("Page.navigate", { url: BASE });
await sleep(9000);
const text = (sel) => ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(e=>e.innerText.replace(/\\s+/g," ")).join(" || ")`);
console.log("STATUS :", await text("#status"));
console.log("ORACLE :", await text("#oracle-cards .card"));
console.log("LIVE   :", await text("#live .round"));
console.log("DONE   :", await text("#done .round"));
console.log("WALLET :", await text("#wallet-box .card p:first-of-type"));
if (bet) {
  await ev(`document.querySelector('[data-buy="usdcToYes"]').click()`);
  await sleep(8000);
  console.log("BET    :", await text("#live .round .acts"));
  console.log("WALLET :", await text("#wallet-box .card p:first-of-type"));
}
console.log("ERRORS :", logs.length ? logs.join("\n") : "none");
ws.close(); chrome.kill();
process.exit(0);
