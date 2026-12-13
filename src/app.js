import "./direct.js";
// Browser UI. All maths lives in quote.js and invoice.js.
import {
  SOL_MINT, USDC_MINT, isAddress, newReference, fiatList, fiatPerUsd, toUsd, readTokens,
  tokenUnits, formatUnits, liquidity, safetyNotes, payUrl, receivedBy, judge,
} from "./quote.js";
import { DEFAULT_TOKENS, encodeInvoice, decodeInvoice } from "./invoice.js";

const QUOTE_SECONDS = 300;
const POLL_MS = 5000;

export function makeApi(fetchFn) {
  const get = async (path) => {
    const r = await fetchFn(`/api/cg?path=${path}`);
    if (!r.ok) throw new Error(`Price service error (${r.status})`);
    return r.json();
  };
  const rpc = async (method, params) => {
    const r = await fetchFn("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method, params }) });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error?.message ?? j.error ?? `Network error (${r.status})`);
    return j.result;
  };
  return {
    rates: () => get("exchange_rates"),
    tokens: async (mints) => readTokens(await get(`onchain/networks/solana/tokens/multi/${mints.join(",")}`)),
    info: (mint) => get(`onchain/networks/solana/tokens/${mint}/info`),
    signatures: (address) => rpc("getSignaturesForAddress", [address, { limit: 5 }]),
    transaction: (sig) => rpc("getTransaction", [sig]),
  };
}

export function money(amount, code) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: code, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${code}`;
  }
}

const el = (doc, tag, props = {}, text) => {
  const n = doc.createElement(tag);
  Object.assign(n, props);
  if (text != null) n.textContent = text;
  return n;
};

const shortAmount = (s) => {
  const [i, f = ""] = s.split(".");
  if (!f) return i;
  const keep = Number(i) >= 1 ? 4 : Math.max(6, f.search(/[1-9]/) + 4);
  return `${i}.${f.slice(0, keep)}`.replace(/\.?0+$/, "");
};

export async function start(doc, win, deps = {}) {
  const api = deps.api ?? makeApi(win.fetch.bind(win));
  const crypto = deps.crypto ?? win.crypto;
  const $ = (id) => doc.getElementById(id);
  const search = win.location.search;
  if (new URLSearchParams(search).has("to")) return payView(doc, win, api, $, search, deps);
  return createView(doc, win, api, $, crypto);
}

async function createView(doc, win, api, $, crypto) {
  $("create").hidden = false;
  const chips = $("f-tokens");
  const chosen = new Set(DEFAULT_TOKENS.map((t) => t.mint));
  for (const t of DEFAULT_TOKENS) {
    const b = el(doc, "button", { type: "button", className: "chip on" }, t.symbol);
    b.dataset.mint = t.mint;
    b.setAttribute("aria-pressed", "true");
    b.addEventListener("click", () => {
      const on = !chosen.has(t.mint);
      on ? chosen.add(t.mint) : chosen.delete(t.mint);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    chips.append(b);
  }

  let rates;
  const sel = $("f-currency");
  try {
    rates = await api.rates();
    const guess = (win.navigator?.language ?? "").toLowerCase().includes("-in") ? "INR" : "USD";
    for (const f of fiatList(rates)) {
      const o = el(doc, "option", { value: f.code }, `${f.code} (${f.name})`);
      if (f.code === guess) o.selected = true;
      sel.append(o);
    }
  } catch (e) {
    $("create-error").textContent = "Couldn't load exchange rates. Check the API key and refresh.";
    return;
  }

  $("create-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const err = $("create-error");
    err.textContent = "";
    const to = $("f-to").value.trim();
    const amount = Number($("f-amount").value.replace(/[, ]/g, ""));
    const extra = $("f-extra").value.trim();
    if (!isAddress(to)) return (err.textContent = "That doesn't look like a Solana wallet address.");
    if (!(amount > 0)) return (err.textContent = "Enter an amount above zero.");
    if (extra && !isAddress(extra)) return (err.textContent = "The extra token's mint address doesn't look right.");
    const mints = [...chosen, ...(extra ? [extra] : [])];
    if (!mints.length) return (err.textContent = "Pick at least one token.");
    const currency = sel.value;

    let tokens;
    try {
      tokens = await api.tokens(mints);
    } catch {
      return (err.textContent = "Couldn't load token prices. Try again in a moment.");
    }
    const usd = toUsd(amount, currency, rates);
    const rows = $("preview-rows");
    rows.replaceChildren();
    const usable = [];
    for (const mint of mints) {
      const t = tokens[mint];
      const tr = el(doc, "tr");
      if (!t || !(t.priceUsd > 0)) {
        tr.append(el(doc, "td", {}, t?.symbol ?? mint.slice(0, 6) + "…"), el(doc, "td", {}, "No live price"), el(doc, "td", {}, "Left off the invoice"));
      } else {
        usable.push(mint);
        const units = tokenUnits(usd, t.priceUsd, t.decimals);
        tr.append(el(doc, "td", {}, t.symbol), el(doc, "td", {}, shortAmount(formatUnits(units, t.decimals))), el(doc, "td", {}, liquidity(t.reserveUsd, usd).words));
      }
      rows.append(tr);
    }
    if (!usable.length) return (err.textContent = "None of these tokens has a live price right now.");

    const reference = newReference((n) => crypto.getRandomValues(new Uint8Array(n)));
    const qs = encodeInvoice({ to, currency, amount, label: $("f-label").value, memo: $("f-memo").value, tokens: usable, reference });
    const link = `${win.location.origin}${win.location.pathname}?${qs}`;
    $("share-link").value = link;
    $("open-link").href = link;
    $("preview").hidden = false;
    $("copy-link").onclick = () => win.navigator.clipboard?.writeText(link).then(() => ($("copy-link").textContent = "Copied"));
  });
}

async function payView(doc, win, api, $, search, deps) {
  $("pay").hidden = false;
  const showError = (m) => ($("pay-error").textContent = m);
  let inv;
  try {
    inv = decodeInvoice(search);
  } catch (e) {
    return showError(e.message);
  }
  $("p-label").textContent = inv.label || "Someone";
  $("p-fiat").textContent = money(inv.amount, inv.currency);
  $("p-memo").textContent = inv.memo;

  let rates, tokens, invoiceUsd;
  const load = async () => {
    [rates, tokens] = await Promise.all([api.rates(), api.tokens(inv.tokens)]);
    invoiceUsd = toUsd(inv.amount, inv.currency, rates);
  };
  try {
    await load();
  } catch {
    return showError("Couldn't load live prices. Refresh to try again.");
  }

  const state = { mint: null, timer: null, left: QUOTE_SECONDS, poll: null, done: false };
  const chips = $("p-tokens");
  const renderChips = () => {
    chips.replaceChildren();
    for (const mint of inv.tokens) {
      const t = tokens[mint];
      const ok = t && t.priceUsd > 0;
      const b = el(doc, "button", { type: "button", className: "chip", disabled: !ok });
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(state.mint === mint));
      if (t?.image) b.append(el(doc, "img", { src: t.image, alt: "" }));
      b.append(doc.createTextNode(ok ? t.symbol : `${t?.symbol ?? "Token"} (no price)`));
      b.addEventListener("click", () => choose(mint));
      chips.append(b);
    }
  };

  const choose = async (mint) => {
    state.mint = mint;
    renderChips();
    const t = tokens[mint];
    const units = tokenUnits(invoiceUsd, t.priceUsd, t.decimals);
    const amount = formatUnits(units, t.decimals);
    $("q-amount").textContent = amount;
    $("q-symbol").textContent = t.symbol;
    const perToken = t.priceUsd * fiatPerUsd(rates, inv.currency);
    $("q-rate").textContent = `1 ${t.symbol} = ${money(perToken, inv.currency)} right now`;
    const url = payUrl({ recipient: inv.to, amount, splToken: mint, reference: inv.reference, label: inv.label || "Quoted invoice", message: inv.memo || undefined });
    $("q-wallet").href = url;
    const qrLib = deps.qrcode ?? win.qrcode;
    if (qrLib) {
      const qr = qrLib(0, "M");
      qr.addData(url);
      qr.make();
      $("q-qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    }
    const liq = liquidity(t.reserveUsd, invoiceUsd);
    $("q-liq").textContent = `For ${inv.label || "the seller"}: ${liq.words}`;
    $("q-liq").dataset.grade = liq.grade;
    $("q-warn").replaceChildren();
    $("p-quote").hidden = false;
    startTimer();
    if (mint !== SOL_MINT && mint !== USDC_MINT) {
      try {
        const notes = safetyNotes(await api.info(mint));
        if (state.mint === mint) for (const n of notes) $("q-warn").append(el(doc, "li", {}, n));
      } catch { /* safety notes are a bonus; the quote still works */ }
    }
  };

  const startTimer = () => {
    win.clearInterval(state.timer);
    state.left = QUOTE_SECONDS;
    const tick = async () => {
      state.left -= 1;
      const m = Math.floor(state.left / 60), s = String(state.left % 60).padStart(2, "0");
      $("q-timer").textContent = `${m}:${s}`;
      if (state.left <= 0 && !state.done) {
        win.clearInterval(state.timer);
        try { await load(); } catch { /* keep the old prices if a refresh fails */ }
        choose(state.mint);
      }
    };
    state.timer = win.setInterval(tick, 1000);
  };

  const status = $("p-status");
  status.textContent = "Waiting for payment. This page updates by itself once it lands.";
  const seen = new Set();
  const total = {}; // everything received under this invoice's reference, so a top-up counts
    const check = async () => {
    if (state.done) return;
    try {
      const sigs = await api.signatures(inv.reference);
      for (const s of sigs ?? []) {
        if (seen.has(s.signature) || s.err) continue;
        seen.add(s.signature);
        const tx = await api.transaction(s.signature);
        const { ok, received } = receivedBy(tx, inv.to);
        if (!ok || !Object.keys(received).length) continue;
        for (const [m, u] of Object.entries(received)) total[m] = (total[m] ?? 0n) + u;
        const verdict = judge(total, tokens, invoiceUsd);
        if (verdict.status === "none") continue;
        showResult(verdict, s.signature);
        if (verdict.status === "paid") {
          state.done = true;
          win.clearInterval(state.poll);
          win.clearInterval(state.timer);
          $("p-quote").hidden = true;
        }
      }
    } catch { /* network blip: try again on the next tick */ }
  };

  const showResult = (v, sig) => {
    status.replaceChildren();
    const sent = v.parts.map((p) => `${shortAmount(p.amount)} ${p.symbol}`).join(" + ");
    const worth = money(v.usd * fiatPerUsd(rates, inv.currency), inv.currency);
    status.className = `status ${v.status}`;
    status.append(el(doc, "strong", {}, v.status === "paid" ? "Paid." : "Part paid."));
    status.append(doc.createTextNode(` Received ${sent}, worth about ${worth} at today's price.`));
    if (v.status === "short") status.append(doc.createTextNode(` The invoice is for ${money(inv.amount, inv.currency)}.`));
    const p = el(doc, "p", { className: "small" });
    p.append(el(doc, "a", { href: `https://solscan.io/tx/${sig}`, target: "_blank", rel: "noopener" }, "See the transaction"));
    const nonStable = v.parts.find((x) => x.mint !== USDC_MINT);
    if (nonStable) {
      p.append(doc.createTextNode(" · "));
      p.append(el(doc, "a", { href: `https://jup.ag/swap/${nonStable.mint}-${USDC_MINT}`, target: "_blank", rel: "noopener" }, "Seller: swap it to USDC"));
    }
    status.append(p);
  };

  renderChips();
  const first = inv.tokens.find((m) => tokens[m]?.priceUsd > 0);
  if (first) await choose(first);
  else showError("None of the tokens on this invoice has a live price right now.");
  state.poll = win.setInterval(check, POLL_MS);
  check();
  return state;
}
