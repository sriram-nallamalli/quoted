import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeInvoice, decodeInvoice, DEFAULT_TOKENS } from "../src/invoice.js";
import { isAddress } from "../src/quote.js";

const base = {
  to: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", currency: "inr", amount: 1500,
  label: "Asha's Bakery", memo: "Order #42", tokens: DEFAULT_TOKENS.slice(0, 2).map((t) => t.mint),
  reference: "GDFRm8xpGYDtnHNkpkN7ukqhsWxsMxNqLmzt5VpYbUCE",
};

test("default token mints are valid addresses", () => {
  for (const t of DEFAULT_TOKENS) assert.ok(isAddress(t.mint), t.symbol);
});

test("invoice round-trips through its link", () => {
  const inv = decodeInvoice("?" + encodeInvoice(base));
  assert.deepEqual(inv, { ...base, currency: "INR" });
});

test("bad links give readable errors", () => {
  const qs = (patch) => "?" + new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(encodeInvoice(base))), ...patch });
  assert.throws(() => decodeInvoice(qs({ to: "bob" })), /wallet address/);
  assert.throws(() => decodeInvoice(qs({ amt: "-3" })), /amount/);
  assert.throws(() => decodeInvoice(qs({ cur: "<b>" })), /currency/);
  assert.throws(() => decodeInvoice(qs({ tok: "x,y" })), /no tokens/);
  assert.throws(() => decodeInvoice(qs({ ref: "" })), /reference/);
});

test("label and memo are trimmed and stripped of control characters", () => {
  const inv = decodeInvoice("?" + encodeInvoice({ ...base, label: " A\u0007B ".padEnd(60, "x"), memo: "m\n" }));
  assert.equal(inv.label.length, 40);
  assert.ok(!inv.label.includes("\u0007"));
  assert.equal(inv.memo, "m");
});
