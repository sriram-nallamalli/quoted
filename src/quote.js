// Pure functions for pricing an invoice and checking a payment.
// No network and no DOM here, so everything is unit-tested.

export const SOL_MINT = "So11111111111111111111111111111111111111112"; // wrapped SOL, used for its price
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export const isAddress = (s) => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

export function base58(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}

/** A Solana Pay reference: 32 random bytes as a base58 public key. */
export function newReference(randomBytes) {
  const bytes = randomBytes(32);
  if (bytes.length !== 32) throw new Error("Need 32 random bytes");
  return base58(bytes);
}

/**
 * Coingecko /exchange_rates gives every rate against 1 BTC, so
 * units of `code` per 1 USD = rates[code].value / rates.usd.value.
 */
export function fiatPerUsd(rates, code) {
  const r = rates?.rates ?? {};
  const c = r[String(code).toLowerCase()];
  if (!c || c.type !== "fiat" || !(c.value > 0) || !(r.usd?.value > 0)) throw new Error(`No exchange rate for ${code}`);
  return c.value / r.usd.value;
}

export function fiatList(rates) {
  return Object.entries(rates?.rates ?? {})
    .filter(([, v]) => v.type === "fiat")
    .map(([code, v]) => ({ code: code.toUpperCase(), name: v.name, unit: v.unit }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

export const toUsd = (amount, code, rates) => amount / fiatPerUsd(rates, code);

/** Read the Coingecko onchain tokens/multi response into a map by mint. */
export function readTokens(json) {
  const out = {};
  for (const t of json?.data ?? []) {
    const a = t.attributes ?? {};
    if (!isAddress(a.address)) continue;
    out[a.address] = {
      mint: a.address,
      symbol: a.symbol ?? "?",
      name: a.name ?? a.symbol ?? "Unknown token",
      decimals: Number(a.decimals ?? 0),
      priceUsd: Number(a.price_usd),
      reserveUsd: Number(a.total_reserve_in_usd ?? 0),
      volume24h: Number(a.volume_usd?.h24 ?? 0),
      image: typeof a.image_url === "string" && a.image_url.startsWith("https://") ? a.image_url : null,
    };
  }
  return out;
}

/**
 * Smallest-unit amount the payer must send. Rounded up so the merchant is
 * never short by a rounding step. Returns a BigInt.
 */
export function tokenUnits(usd, priceUsd, decimals) {
  if (!(usd > 0)) throw new Error("Amount must be above zero");
  if (!(priceUsd > 0)) throw new Error("No live price for this token");
  const whole = usd / priceUsd;
  // Work in a fixed 12-place decimal string to avoid float drift, then round up.
  const [i, f = ""] = whole.toFixed(12).split(".");
  const frac = f.padEnd(12, "0");
  let units = BigInt(i) * 10n ** BigInt(decimals) + BigInt((frac.slice(0, decimals) || "0"));
  if (decimals < 12 && /[1-9]/.test(frac.slice(decimals))) units += 1n;
  return units > 0n ? units : 1n;
}

/** BigInt smallest units to a plain decimal string with no trailing zeros. */
export function formatUnits(units, decimals) {
  const neg = units < 0n;
  const s = (neg ? -units : units).toString().padStart(decimals + 1, "0");
  const i = s.slice(0, s.length - decimals);
  const f = decimals ? s.slice(-decimals).replace(/0+$/, "") : "";
  return (neg ? "-" : "") + i + (f ? "." + f : "");
}

/**
 * How easy it is for the merchant to turn this token into dollars.
 * Cost of selling V dollars into a pool holding R dollars of the token,
 * constant product: about V / (R + V).
 */
export function liquidity(reserveUsd, usd) {
  const cost = reserveUsd > 0 ? usd / (reserveUsd + usd) : 1;
  let grade, words;
  if (cost < 0.005) { grade = "easy"; words = "Easy to convert. Swapping this into dollars costs under 0.5%."; }
  else if (cost < 0.02) { grade = "ok"; words = `Fine. Swapping this into dollars costs about ${pct(cost)}.`; }
  else if (cost < 0.05) { grade = "thin"; words = `Thin market. Swapping this into dollars costs about ${pct(cost)}.`; }
  else { grade = "hard"; words = "Hard to convert. There isn't enough trading to swap this amount without a big loss."; }
  return { grade, cost, words };
}
const pct = (x) => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`;

/** Plain-language warnings from Coingecko's token info endpoint. */
export function safetyNotes(info) {
  const a = info?.data?.attributes ?? {};
  const notes = [];
  if (a.mint_authority === "yes") notes.push("Its creator can still make more of it, which can push the price down.");
  if (a.freeze_authority === "yes") notes.push("Its creator can freeze balances, so you might not be able to move it.");
  if (a.is_honeypot === "yes") notes.push("It is flagged as a token that can be bought but not sold.");
  return notes;
}

/** Solana Pay transfer request URL (spec: docs.solanapay.com/spec). */
export function payUrl({ recipient, amount, splToken, reference, label, message }) {
  if (!isAddress(recipient)) throw new Error("Bad recipient");
  const q = [`amount=${encodeURIComponent(amount)}`];
  if (splToken && splToken !== SOL_MINT) q.push(`spl-token=${splToken}`);
  if (reference) q.push(`reference=${reference}`);
  if (label) q.push(`label=${encodeURIComponent(label)}`);
  if (message) q.push(`message=${encodeURIComponent(message)}`);
  return `solana:${recipient}?${q.join("&")}`;
}

/**
 * From a jsonParsed getTransaction result, how much the recipient gained of
 * each mint (SOL under SOL_MINT, in lamports). Returns { ok, received }.
 */
export function receivedBy(tx, recipient) {
  const meta = tx?.meta;
  if (!meta) return { ok: false, received: {} };
  const received = {};
  const keys = (tx.transaction?.message?.accountKeys ?? []).map((k) => (typeof k === "string" ? k : k.pubkey));
  const idx = keys.indexOf(recipient);
  if (idx >= 0) {
    const d = BigInt(meta.postBalances?.[idx] ?? 0) - BigInt(meta.preBalances?.[idx] ?? 0);
    if (d > 0n) received[SOL_MINT] = d;
  }
  const sum = (list) => {
    const m = {};
    for (const b of list ?? []) if (b.owner === recipient) m[b.mint] = (m[b.mint] ?? 0n) + BigInt(b.uiTokenAmount?.amount ?? 0);
    return m;
  };
  const pre = sum(meta.preTokenBalances), post = sum(meta.postTokenBalances);
  for (const mint of Object.keys(post)) {
    const d = post[mint] - (pre[mint] ?? 0n);
    if (d > 0n) received[mint] = (received[mint] ?? 0n) + d;
  }
  return { ok: meta.err == null, received };
}

/** Value what arrived at today's prices and compare it with the invoice. */
export function judge(received, tokens, invoiceUsd, tolerance = 0.03) {
  let usd = 0;
  const parts = [];
  for (const [mint, units] of Object.entries(received)) {
    const t = tokens[mint];
    if (!t) continue;
    const amount = Number(formatUnits(units, t.decimals));
    usd += amount * t.priceUsd;
    parts.push({ mint, symbol: t.symbol, amount: formatUnits(units, t.decimals) });
  }
  const status = parts.length === 0 ? "none" : usd >= invoiceUsd * (1 - tolerance) ? "paid" : "short";
  return { status, usd, parts };
}
