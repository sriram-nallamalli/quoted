import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SOL_MINT, USDC_MINT, base58, newReference, fiatPerUsd, fiatList, toUsd, readTokens, tokenUnits,
  formatUnits, liquidity, safetyNotes, payUrl, receivedBy, judge, isAddress,
} from "../src/quote.js";

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const rates = fx("exchange-rates.json");
const tokens = readTokens(fx("tokens.json"));
const MERCHANT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const WOJAK = "8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump";

test("base58 matches known vectors", () => {
  assert.equal(base58(new Uint8Array(32)), "11111111111111111111111111111111");
  assert.equal(base58(Uint8Array.from([0, 0, 1])), "112");
  assert.equal(base58(new TextEncoder().encode("hello world")), "StV1DL6CwTryKyV");
});

test("reference is a 32-byte base58 key", () => {
  let calls = 0;
  const ref = newReference((n) => { calls++; return Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256); });
  assert.equal(calls, 1);
  assert.ok(isAddress(ref));
  assert.throws(() => newReference(() => new Uint8Array(16)));
});

test("fiat conversion uses BTC-based rates", () => {
  const inr = rates.rates.inr.value / rates.rates.usd.value;
  assert.equal(fiatPerUsd(rates, "INR"), inr);
  assert.equal(fiatPerUsd(rates, "usd"), 1);
  assert.ok(Math.abs(toUsd(inr * 10, "INR", rates) - 10) < 1e-9);
  assert.throws(() => fiatPerUsd(rates, "ETH"), /No exchange rate/);
  assert.throws(() => fiatPerUsd(rates, "XYZ"), /No exchange rate/);
  const list = fiatList(rates).map((f) => f.code);
  assert.ok(list.includes("INR") && list.includes("USD") && !list.includes("BTC"));
});

test("readTokens keeps what the app needs and drops bad images", () => {
  assert.equal(tokens[SOL_MINT].symbol, "SOL");
  assert.equal(tokens[SOL_MINT].decimals, 9);
  assert.equal(tokens[USDC_MINT].image, null);
  assert.equal(tokens[WOJAK].reserveUsd, 150);
});

test("token amounts round up to the token's smallest unit", () => {
  assert.equal(tokenUnits(15, 1.0001, 6), 14998501n); // 14.998500149... -> up
  assert.equal(tokenUnits(37.5625, 150.25, 9), 250000000n); // exact quarter SOL
  assert.equal(tokenUnits(1, 3, 0), 1n);
  assert.equal(tokenUnits(0.0000001, 1000, 2), 1n);
  assert.throws(() => tokenUnits(0, 1, 6));
  assert.throws(() => tokenUnits(5, 0, 6), /No live price/);
  assert.equal(formatUnits(250000000n, 9), "0.25");
  assert.equal(formatUnits(14998501n, 6), "14.998501");
  assert.equal(formatUnits(5n, 0), "5");
  assert.equal(formatUnits(1000000n, 6), "1");
});

test("liquidity grades in plain words", () => {
  assert.equal(liquidity(912345678, 20).grade, "easy");
  assert.equal(liquidity(2000, 20).grade, "ok");
  assert.equal(liquidity(600, 20).grade, "thin");
  assert.equal(liquidity(100, 20).grade, "hard");
  assert.equal(liquidity(0, 20).grade, "hard");
  assert.match(liquidity(2000, 20).words, /about 0\.99%/);
});

test("safety notes come from the token info endpoint", () => {
  const notes = safetyNotes(fx("token-info.json"));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /make more/);
  assert.deepEqual(safetyNotes({}), []);
});

test("Solana Pay URL follows the transfer spec", () => {
  const ref = "GDFRm8xpGYDtnHNkpkN7ukqhsWxsMxNqLmzt5VpYbUCE";
  assert.equal(
    payUrl({ recipient: MERCHANT, amount: "14.998501", splToken: USDC_MINT, reference: ref, label: "Asha's Bakery", message: "Order #42" }),
    `solana:${MERCHANT}?amount=14.998501&spl-token=${USDC_MINT}&reference=${ref}&label=Asha's%20Bakery&message=Order%20%2342`,
  );
  assert.equal(payUrl({ recipient: MERCHANT, amount: "0.25", splToken: SOL_MINT }), `solana:${MERCHANT}?amount=0.25`);
  assert.throws(() => payUrl({ recipient: "nope", amount: "1" }));
});

test("receivedBy reads SOL and token transfers to the recipient", () => {
  const sol = receivedBy(fx("tx-sol.json"), MERCHANT);
  assert.equal(sol.ok, true);
  assert.deepEqual(sol.received, { [SOL_MINT]: 250000000n });
  const usdc = receivedBy(fx("tx-usdc.json"), MERCHANT);
  assert.deepEqual(usdc.received, { [USDC_MINT]: 15000001n });
  const failed = fx("tx-sol.json");
  failed.meta.err = { InstructionError: [0, "Custom"] };
  assert.equal(receivedBy(failed, MERCHANT).ok, false);
  assert.deepEqual(receivedBy(fx("tx-sol.json"), "FdRkXQWdw6yFXqaUqq1kY5GHmSXJr6BCqDygc7Cm8PYB").received, {});
  assert.deepEqual(receivedBy(null, MERCHANT), { ok: false, received: {} });
});

test("judge values what arrived at today's price", () => {
  const paid = judge({ [SOL_MINT]: 250000000n }, tokens, 37.5);
  assert.equal(paid.status, "paid");
  assert.ok(Math.abs(paid.usd - 37.5625) < 1e-9);
  assert.equal(judge({ [SOL_MINT]: 245000000n }, tokens, 37.5).status, "paid"); // within 3%
  assert.equal(judge({ [SOL_MINT]: 200000000n }, tokens, 37.5).status, "short");
  assert.equal(judge({}, tokens, 37.5).status, "none");
  assert.equal(judge({ ["Unknown1111111111111111111111111111111"]: 5n }, tokens, 1).status, "none");
});
