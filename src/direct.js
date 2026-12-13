// Lets the page run on a static host (GitHub Pages, any file server) with no
// server functions. Calls to /api/* go to the server when there is one. If the
// host answers 404 or 405 (no functions), the page calls the public, keyless
// APIs straight from the browser instead:
//   /api/cg  -> GeckoTerminal (Coingecko's on-chain API) or api.coingecko.com
//   /api/rpc -> a public Solana RPC that answers browsers (PublicNode), or
//               Jupiter's keyless token APIs for the two reads PublicNode
//               refuses without a key (wallet token list, token supply)
//   /api/jup -> Jupiter's keyless quote API
// Nothing is signed or sent; every call is a read.

const GT = "https://api.geckoterminal.com/api/v2/";
const CG = "https://api.coingecko.com/api/v3/";
// Solana's own api.mainnet-beta endpoint refuses browser calls (403).
const RPC = "https://solana-rpc.publicnode.com";
const JUP_HOLDINGS = "https://lite-api.jup.ag/ultra/v1/holdings/";
const JUP_TOKENS = "https://lite-api.jup.ag/tokens/v2/search?query=";
const JUP = "https://lite-api.jup.ag/swap/v1/quote";

export function directRequest(url, init = {}) {
  const u = new URL(url, "http://local");
  if (u.pathname.endsWith("/api/cg")) {
    const q = new URLSearchParams(u.search);
    const path = (q.get("path") ?? "").replace(/^\/+/, "");
    q.delete("path");
    const qs = q.toString() ? `?${q}` : "";
    const target = path.startsWith("onchain/") ? `${GT}${path.slice(8)}` : `${CG}${path}`;
    return [target + qs, { headers: { accept: "application/json" } }];
  }
  if (u.pathname.endsWith("/api/rpc")) return rpcRequest(JSON.parse(init.body ?? "{}"));
  if (u.pathname.endsWith("/api/jup")) {
    const q = new URLSearchParams(u.search);
    q.set("swapMode", "ExactIn");
    q.set("restrictIntermediateTokens", "true");
    return [`${JUP}?${q}`, { headers: { accept: "application/json" } }];
  }
  return null;
}

const rpcOk = (result) => ({ jsonrpc: "2.0", id: 1, result });

/** Wallet token accounts from Jupiter, in getTokenAccountsByOwner's jsonParsed shape. */
export function holdingsToTokenAccounts(json, programId) {
  const value = [];
  for (const [mint, accs] of Object.entries(json?.tokens ?? {})) {
    for (const a of accs ?? []) {
      if (programId && a.programId !== programId) continue;
      value.push({
        pubkey: a.account,
        account: { data: { parsed: { info: { mint, tokenAmount: { amount: String(a.amount ?? "0"), decimals: a.decimals } } } } },
      });
    }
  }
  return rpcOk({ context: { slot: 0 }, value });
}

/** Token supply from Jupiter's token search, in getTokenSupply's shape. */
export function tokenToSupply(json, mint) {
  const t = (Array.isArray(json) ? json : []).find((x) => x?.id === mint);
  if (!t || !Number.isFinite(Number(t.totalSupply))) return { jsonrpc: "2.0", id: 1, error: { message: "Supply not found" } };
  return rpcOk({ context: { slot: 0 }, value: { uiAmountString: String(t.totalSupply), decimals: t.decimals } });
}

const post = (method, params) => [RPC, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
}];
const get = { headers: { accept: "application/json" } };

export function rpcRequest({ method, params = [] }) {
  if (method === "getTokenAccountsByOwner") {
    return [`${JUP_HOLDINGS}${encodeURIComponent(params[0])}`, get, (j) => holdingsToTokenAccounts(j, params[1]?.programId)];
  }
  if (method === "getTokenSupply") {
    return [`${JUP_TOKENS}${encodeURIComponent(params[0])}`, get, (j) => tokenToSupply(j, params[0])];
  }
  if (method === "getTransaction") {
    return post(method, [params[0], { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  }
  if (method === "getSignaturesForAddress") {
    return post(method, [params[0], { limit: Math.min(Number(params[1]?.limit ?? 5) || 5, 10), commitment: "confirmed" }]);
  }
  return post(method, params);
}

const isApi = (url) => typeof url === "string" && /^\/?api\/(cg|rpc|jup)(\?|$)/.test(url.replace(/^\.\//, ""));

export function withDirectFallback(realFetch) {
  let direct = null; // null = unknown, true = static host, false = server present
  return async function apiFetch(url, init) {
    if (!isApi(url)) return realFetch(url, init);
    if (direct !== true) {
      try {
        const r = await realFetch(url, init);
        const html = (r.headers?.get?.("content-type") ?? "").includes("text/html");
        if (r.status !== 404 && r.status !== 405 && !html) { direct = false; return r; }
      } catch (e) {
        if (direct === false) throw e;
      }
      direct = true;
    }
    const [target, opts, reshape] = directRequest(url, init);
    if (target.startsWith(GT)) return gtFetch(realFetch, target, opts);
    const r = await realFetch(target, opts);
    if (!reshape || !r.ok) return r;
    return new Response(JSON.stringify(reshape(await r.json())), { status: 200, headers: { "content-type": "application/json" } });
  };
}

// GeckoTerminal's free API allows about 30 calls a minute per visitor. Keep at
// most two calls in flight, and wait and retry when it answers 429. Its 429
// answer carries no CORS header, so in a browser it shows up as a failed
// fetch rather than a 429: both are retried.
// Calls also start at least 6 seconds apart: in practice the free API refuses
// a visitor after about five quick calls, then lets them back in.
const GT_SLOTS = 2;
const GT_GAP_MS = 6100;
const RETRY_MS = [3000, 8000, 15000];
let gtActive = 0;
let gtNext = 0;
const gtQueue = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Answers are kept for 90 seconds in this browser, so a reload doesn't spend
// the visitor's rate limit again on the same data.
const CACHE_MS = 90 * 1000;
const store = () => {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
};
function cached(target) {
  const s = store();
  if (!s) return null;
  try {
    const hit = JSON.parse(s.getItem(`gt:${target}`) ?? "null");
    if (hit && Date.now() - hit.at < CACHE_MS) {
      return new Response(hit.body, { status: 200, headers: { "content-type": "application/json" } });
    }
  } catch {}
  return null;
}
async function remember(target, r) {
  const s = store();
  if (!s || r.status !== 200 || typeof r.clone !== "function") return;
  try { s.setItem(`gt:${target}`, JSON.stringify({ at: Date.now(), body: await r.clone().text() })); } catch {}
}

export async function gtFetch(realFetch, target, opts, { retryMs = RETRY_MS, wait = sleep, gapMs = GT_GAP_MS } = {}) {
  const hit = cached(target);
  if (hit) return hit;
  if (gtActive >= GT_SLOTS) await new Promise((r) => gtQueue.push(r));
  gtActive++;
  try {
    for (let i = 0; ; i++) {
      const at = Math.max(Date.now(), gtNext);
      gtNext = at + gapMs;
      if (at > Date.now()) await wait(at - Date.now());
      let r;
      try {
        r = await realFetch(target, opts);
      } catch (e) {
        if (i >= retryMs.length) throw e;
        await wait(retryMs[i]);
        continue;
      }
      if (r.status !== 429 || i >= retryMs.length) {
        await remember(target, r);
        return r;
      }
      await wait(retryMs[i]);
    }
  } finally {
    gtActive--;
    gtQueue.shift()?.();
  }
}

if (typeof window !== "undefined" && typeof window.fetch === "function" && !window.__directApi) {
  window.__directApi = true;
  window.fetch = withDirectFallback(window.fetch.bind(window));
}
