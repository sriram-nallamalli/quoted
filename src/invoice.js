// An invoice lives entirely in its link, so there is no database to run.
import { isAddress } from "./quote.js";

export const DEFAULT_TOKENS = [
  { mint: "So11111111111111111111111111111111111111112", symbol: "SOL" },
  { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC" },
  { mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", symbol: "USDT" },
  { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP" },
  { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK" },
  { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF" },
];

const clip = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, n);

export function encodeInvoice({ to, currency, amount, label, memo, tokens, reference }) {
  const p = new URLSearchParams();
  p.set("to", to);
  p.set("cur", currency.toUpperCase());
  p.set("amt", String(amount));
  if (label) p.set("label", clip(label, 40));
  if (memo) p.set("memo", clip(memo, 80));
  p.set("tok", tokens.join(","));
  p.set("ref", reference);
  return p.toString();
}

/** Parse and check an invoice link's query string. Throws a readable error. */
export function decodeInvoice(search) {
  const p = new URLSearchParams(search);
  const to = p.get("to");
  if (!isAddress(to)) throw new Error("This invoice link has no valid wallet address.");
  const currency = (p.get("cur") ?? "").toUpperCase();
  if (!/^[A-Z]{3,4}$/.test(currency)) throw new Error("This invoice link has no valid currency.");
  const amount = Number(p.get("amt"));
  if (!(amount > 0) || amount > 1e9) throw new Error("This invoice link has no valid amount.");
  const tokens = (p.get("tok") ?? "").split(",").filter(isAddress).slice(0, 10);
  if (!tokens.length) throw new Error("This invoice link lists no tokens to pay with.");
  const reference = p.get("ref");
  if (!isAddress(reference)) throw new Error("This invoice link has no payment reference.");
  return { to, currency, amount, label: clip(p.get("label"), 40), memo: clip(p.get("memo"), 80), tokens, reference };
}
