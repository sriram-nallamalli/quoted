import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCoingeckoRequest, buildRpcRequest, BadRequest } from "../api/_lib.js";

const MINT = "So11111111111111111111111111111111111111112";
const SIG = "5h6xBEauJ3PK6SWCZ1PGjBvj8vDdWG3KpwATGy1ARAXFSDwt8GFXM7W5Ncn16wmqokgpiKRLuS83KUxyZyv2sUYv";
const env = { COINGECKO_API_KEY: "test-key" };

test("Coingecko proxy allows the three paths the app uses", () => {
  const a = buildCoingeckoRequest("exchange_rates", {}, env);
  assert.equal(a.url, "https://pro-api.coingecko.com/api/v3/exchange_rates");
  assert.equal(a.headers["x-cg-pro-api-key"], "test-key");
  assert.equal(a.cacheSeconds, 300);
  const b = buildCoingeckoRequest(`onchain/networks/solana/tokens/multi/${MINT},${MINT}`, {}, env);
  assert.equal(b.cacheSeconds, 15);
  const c = buildCoingeckoRequest(`/onchain/networks/solana/tokens/${MINT}/info`, {}, { ...env, COINGECKO_PLAN: "demo" });
  assert.equal(c.url, `https://api.coingecko.com/api/v3/onchain/networks/solana/tokens/${MINT}/info`);
  assert.equal(c.headers["x-cg-demo-api-key"], "test-key");
});

test("Coingecko proxy refuses anything else", () => {
  assert.throws(() => buildCoingeckoRequest("coins/markets", {}, env), BadRequest);
  assert.throws(() => buildCoingeckoRequest(`onchain/networks/solana/tokens/${MINT}/info/../../x`, {}, env), BadRequest);
  assert.throws(() => buildCoingeckoRequest("exchange_rates", { x_cg_pro_api_key: "steal" }, env), BadRequest);
  assert.throws(() => buildCoingeckoRequest("exchange_rates", { include: "a&b" }, env), BadRequest);
});

test("RPC proxy allows two read-only calls and rebuilds params", () => {
  const s = JSON.parse(buildRpcRequest({ method: "getSignaturesForAddress", params: [MINT, { limit: 999, before: "x" }] }, {}).body);
  assert.deepEqual(s.params, [MINT, { limit: 10, commitment: "confirmed" }]);
  const t = buildRpcRequest({ method: "getTransaction", params: [SIG, { encoding: "base64" }] }, { SOLANA_RPC_URL: "https://rpc.example" });
  assert.equal(t.url, "https://rpc.example");
  assert.deepEqual(JSON.parse(t.body).params, [SIG, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  assert.throws(() => buildRpcRequest({ method: "sendTransaction", params: [SIG] }, {}), BadRequest);
  assert.throws(() => buildRpcRequest({ method: "getTransaction", params: ["short"] }, {}), BadRequest);
  assert.throws(() => buildRpcRequest({ method: "getSignaturesForAddress", params: ["0OIl"] }, {}), BadRequest);
});

test("without a key, on-chain calls go to the keyless GeckoTerminal API", () => {
  const r = buildCoingeckoRequest(`onchain/networks/solana/tokens/multi/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`, {}, {});
  assert.equal(r.url, "https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.deepEqual(r.headers, { accept: "application/json" });
  assert.throws(() => buildCoingeckoRequest("coins/list", {}, {}), BadRequest);
});
