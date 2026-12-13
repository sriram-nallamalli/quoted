// Page test of both views in jsdom, with fake API answers.
// Run from the project folder: npm i --no-save jsdom && node test/ui.jsdom.mjs .
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
import { resolve } from "node:path";
const dir = resolve(process.argv[2] ?? ".");
const qrcode = new Function(readFileSync(dir + "/vendor/qrcode.js", "utf8") + ";return qrcode;")();
const { start } = await import(pathToFileURL(dir + "/src/app.js"));
const { readTokens } = await import(pathToFileURL(dir + "/src/quote.js"));
const fx = (n) => JSON.parse(readFileSync(`${dir}/test/fixtures/${n}`));
const html = readFileSync(dir + "/index.html", "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const tick = () => new Promise((r) => setTimeout(r, 20));

const api = (sigs = []) => ({
  rates: async () => fx("exchange-rates.json"),
  tokens: async (m) => { const t = readTokens(fx("tokens.json")); return Object.fromEntries(m.filter((x) => t[x]).map((x) => [x, t[x]])); },
  info: async () => fx("token-info.json"),
  signatures: async () => sigs,
  transaction: async (s) => fx(s === "SOLSIG" ? "tx-sol.json" : "tx-usdc.json"),
});

// Seller view
{
  const dom = new JSDOM(html, { url: "https://quoted.example/", pretendToBeVisual: true });
  const { document: d, window: w } = dom.window;
  Object.defineProperty(w.navigator, "language", { value: "en-IN" });
  await start(d, w, { api: api(), crypto: { getRandomValues: (a) => a.fill(7) } });
  assert(!d.getElementById("create").hidden && d.getElementById("pay").hidden, "seller view shows by default");
  assert(d.getElementById("f-currency").value === "INR", "India locale defaults to INR");
  d.getElementById("f-to").value = "not-a-wallet";
  d.getElementById("f-amount").value = "1,500";
  d.getElementById("create-form").dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick();
  assert(/wallet address/.test(d.getElementById("create-error").textContent), "bad wallet is caught");
  d.getElementById("f-to").value = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
  d.getElementById("f-label").value = "Asha's Bakery";
  d.getElementById("f-extra").value = "8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump";
  d.getElementById("create-form").dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick();
  const rows = [...d.querySelectorAll("#preview-rows tr")].map((r) => r.textContent);
  assert(!d.getElementById("preview").hidden, "preview appears");
  assert(rows.length === 7, `7 preview rows (got ${rows.length})`);
  assert(rows.some((r) => r.startsWith("SOL") && /Easy/.test(r)), "SOL row says easy to convert");
  assert(rows.some((r) => r.startsWith("WOJAK") && /Hard/.test(r)), "thin token is flagged hard");
  assert(rows.some((r) => /No live price/.test(r)), "unpriced token is left off");
  const link = d.getElementById("share-link").value;
  assert(link.startsWith("https://quoted.example/?to=7xKX") && link.includes("cur=INR") && link.includes("ref="), "share link built");
  assert(!link.includes("Es9vMFrz"), "unpriced token not in link");
  globalThis.__link = link;
}

// Payer view, then a payment lands
{
  const link = globalThis.__link;
  const sigs = [];
  const dom = new JSDOM(html, { url: link, pretendToBeVisual: true });
  const { document: d, window: w } = dom.window;
  const state = await start(d, w, { api: api(sigs), qrcode });
  assert(!d.getElementById("pay").hidden, "payer view shows for an invoice link");
  assert(/1,500/.test(d.getElementById("p-fiat").textContent) && d.getElementById("p-label").textContent === "Asha's Bakery", "fiat amount and seller shown");
  assert(d.querySelector("#q-qr svg"), "QR code drawn");
  const href = d.getElementById("q-wallet").href;
  assert(href.startsWith("solana:7xKX") && !href.includes("spl-token") && href.includes("reference="), "SOL pay link has no spl-token and has the reference");
  const amt = Number(d.getElementById("q-amount").textContent);
  const usd = 1500 / (fx("exchange-rates.json").rates.inr.value / fx("exchange-rates.json").rates.usd.value);
  assert(Math.abs(amt * 150.25 - usd) < 0.000001, `SOL amount matches ₹1500 (${amt})`);
  const wojak = [...d.querySelectorAll("#p-tokens button")].find((b) => b.textContent.includes("WOJAK"));
  wojak.click();
  await tick();
  assert(/Hard to convert/.test(d.getElementById("q-liq").textContent), "seller sees liquidity warning on thin token");
  assert(d.querySelectorAll("#q-warn li").length === 1, "safety note shown for mintable token");
  assert(d.getElementById("q-wallet").href.includes("spl-token=8J69"), "token pay link has spl-token");
  assert(/Waiting for payment/.test(d.getElementById("p-status").textContent), "waiting status");
  // a short USDC payment (15 USDC vs ~15.67) then nothing else
  sigs.push({ signature: "USDCSIG", err: null });
  await new Promise((r) => setTimeout(r, 5200));
  assert(/Part paid/.test(d.getElementById("p-status").textContent), "short payment reported as part paid");
  sigs.push({ signature: "SOLSIG", err: null });
  await new Promise((r) => setTimeout(r, 5200));
  const st = d.getElementById("p-status").textContent;
  assert(/^Paid\./.test(st) && /0\.25 SOL/.test(st) && /15 USDC/.test(st), "top-up counts both payments and marks paid");
  assert(d.querySelector("#p-status a[href^='https://solscan.io/tx/SOLSIG']"), "Solscan link");
  assert(d.getElementById("p-quote").hidden && state.done, "quote hidden once paid");
  w.clearInterval(state.poll); w.clearInterval(state.timer);
}

// Broken link
{
  const dom = new JSDOM(html, { url: "https://quoted.example/?to=bad", pretendToBeVisual: true });
  await start(dom.window.document, dom.window, { api: api() });
  assert(/wallet address/.test(dom.window.document.getElementById("pay-error").textContent), "broken link explained");
}
setTimeout(() => process.exit(), 50);
