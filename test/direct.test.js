import test from "node:test";
import assert from "node:assert/strict";
import { directRequest, tokenToSupply, holdingsToTokenAccounts, withDirectFallback, gtFetch } from "../src/direct.js";

test("on-chain Coingecko calls map to GeckoTerminal", () => {
  const [url] = directRequest("/api/cg?path=onchain%2Fnetworks%2Fsolana%2Ftokens%2Fmulti%2FA%2CB&include=top_pools");
  assert.equal(url, "https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/A,B?include=top_pools");
});

test("plain Coingecko calls map to api.coingecko.com", () => {
  const [url] = directRequest("/api/cg?path=exchange_rates");
  assert.equal(url, "https://api.coingecko.com/api/v3/exchange_rates");
});

test("RPC calls become JSON-RPC to the public endpoint", () => {
  const [url, opts] = directRequest("/api/rpc", { method: "POST", body: JSON.stringify({ method: "getBalance", params: ["x"] }) });
  assert.equal(url, "https://solana-rpc.publicnode.com");
  assert.deepEqual(JSON.parse(opts.body), { jsonrpc: "2.0", id: 1, method: "getBalance", params: ["x"] });
});

test("falls back to direct calls when the host has no API (404)", async () => {
  const seen = [];
  const fake = async (u) => { seen.push(u); return u.startsWith("/api") ? { status: 404, ok: false, headers: new Map() } : { status: 200, ok: true, headers: new Map(), url: u }; };
  const f = withDirectFallback(fake);
  const r = await f("/api/cg?path=exchange_rates");
  assert.equal(r.url, "https://api.coingecko.com/api/v3/exchange_rates");
  await f("/api/cg?path=exchange_rates");
  assert.equal(seen.filter((u) => u.startsWith("/api")).length, 1, "only probes the server once");
});

test("uses the server when it answers", async () => {
  const fake = async (u) => ({ status: 200, ok: true, headers: new Map([["content-type", "application/json"]]), url: u });
  const r = await withDirectFallback(fake)("/api/cg?path=exchange_rates");
  assert.equal(r.url, "/api/cg?path=exchange_rates");
});
test("gtFetch retries a 429 and returns the next answer", async () => {
  const { gtFetch } = await import("../src/direct.js");
  let calls = 0;
  const fake = async () => ({ status: ++calls < 3 ? 429 : 200 });
  const r = await gtFetch(fake, "https://api.geckoterminal.com/api/v2/x", {}, { retryMs: [1, 1, 1], wait: async () => {}, gapMs: 0 });
  assert.equal(r.status, 200);
  assert.equal(calls, 3);
});

test("gtFetch gives up after its retries", async () => {
  const { gtFetch } = await import("../src/direct.js");
  let calls = 0;
  const fake = async () => { calls++; return { status: 429 }; };
  const r = await gtFetch(fake, "https://api.geckoterminal.com/api/v2/x", {}, { retryMs: [1, 1], wait: async () => {}, gapMs: 0 });
  assert.equal(r.status, 429);
  assert.equal(calls, 3);
});
test("gtFetch retries a fetch that throws, as a 429 without CORS does", async () => {
  const { gtFetch } = await import("../src/direct.js");
  let calls = 0;
  const fake = async () => { if (++calls < 2) throw new TypeError("Failed to fetch"); return { status: 200 }; };
  const r = await gtFetch(fake, "https://api.geckoterminal.com/api/v2/x", {}, { retryMs: [1, 1], wait: async () => {}, gapMs: 0 });
  assert.equal(r.status, 200);
  assert.equal(calls, 2);
});
test("gtFetch serves a repeat call from this browser's session cache", async () => {
  const { gtFetch } = await import("../src/direct.js");
  const mem = new Map();
  globalThis.sessionStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  let calls = 0;
  const fake = async () => { calls++; return new Response('{"ok":1}', { status: 200 }); };
  const url = "https://api.geckoterminal.com/api/v2/cache-test";
  await gtFetch(fake, url, {}, { gapMs: 0 });
  const r = await gtFetch(fake, url, {}, { gapMs: 0 });
  assert.equal(calls, 1);
  assert.deepEqual(await r.json(), { ok: 1 });
  delete globalThis.sessionStorage;
});

test("getTransaction asks for parsed, versioned transactions", () => {
  const [url, opts] = directRequest("/api/rpc", { method: "POST", body: JSON.stringify({ method: "getTransaction", params: ["sig"] }) });
  assert.equal(url, "https://solana-rpc.publicnode.com");
  assert.deepEqual(JSON.parse(opts.body).params, ["sig", { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
});

test("wallet token accounts come from Jupiter and keep the RPC shape", async () => {
  const holdings = { amount: "5", tokens: {
    MintA: [{ account: "AccA", amount: "700", decimals: 6, programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }],
    MintB: [{ account: "AccB", amount: "3", decimals: 9, programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" }],
  } };
  const calls = [];
  const realFetch = async (u) => {
    calls.push(u);
    if (u.startsWith("/api")) return new Response("no", { status: 404 });
    return new Response(JSON.stringify(holdings), { status: 200 });
  };
  const f = withDirectFallback(realFetch);
  const r = await f("/api/rpc", { method: "POST", body: JSON.stringify({ method: "getTokenAccountsByOwner", params: ["Owner1", { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }] }) });
  const j = await r.json();
  assert.equal(calls[1], "https://lite-api.jup.ag/ultra/v1/holdings/Owner1");
  assert.equal(j.result.value.length, 1);
  assert.deepEqual(j.result.value[0].account.data.parsed.info, { mint: "MintA", tokenAmount: { amount: "700", decimals: 6 } });
});

test("token supply comes from Jupiter's token search", () => {
  const ok = tokenToSupply([{ id: "M", totalSupply: 1234.5, decimals: 6 }], "M");
  assert.equal(ok.result.value.uiAmountString, "1234.5");
  assert.ok(tokenToSupply([{ id: "Other", totalSupply: 1 }], "M").error);
  assert.ok(holdingsToTokenAccounts({}, null).result.value.length === 0);
});

test("GeckoTerminal calls are spaced out", async () => {
  const waits = [];
  const fake = async () => new Response("{}", { status: 200 });
  const opts = { wait: async (ms) => { waits.push(ms); }, gapMs: 5000 };
  await gtFetch(fake, "https://api.geckoterminal.com/api/v2/space-a", {}, opts);
  await gtFetch(fake, "https://api.geckoterminal.com/api/v2/space-b", {}, opts);
  assert.ok(waits.some((ms) => ms > 4000), `expected a wait near 5000ms, got ${waits}`);
});
