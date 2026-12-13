// Lets the page run on a static host (GitHub Pages, any file server) with no
// server functions. Calls to /api/* go to the server when there is one. If the
// host answers 404 or 405 (no functions), the page calls the public, keyless
// APIs straight from the browser instead:
//   /api/cg  -> GeckoTerminal (Coingecko's on-chain API) or api.coingecko.com
//   /api/rpc -> Solana's public mainnet RPC
//   /api/jup -> Jupiter's keyless quote API
// Nothing is signed or sent; every call is a read.

const GT = "https://api.geckoterminal.com/api/v2/";
const CG = "https://api.coingecko.com/api/v3/";
const RPC = "https://api.mainnet-beta.solana.com";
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
  if (u.pathname.endsWith("/api/rpc")) {
    const { method, params } = JSON.parse(init.body ?? "{}");
    return [RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }];
  }
  if (u.pathname.endsWith("/api/jup")) {
    const q = new URLSearchParams(u.search);
    q.set("swapMode", "ExactIn");
    q.set("restrictIntermediateTokens", "true");
    return [`${JUP}?${q}`, { headers: { accept: "application/json" } }];
  }
  return null;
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
    const [target, opts] = directRequest(url, init);
    return target.startsWith(GT) ? gtFetch(realFetch, target, opts) : realFetch(target, opts);
  };
}

// GeckoTerminal's free API allows about 30 calls a minute per visitor. Keep at
// most two calls in flight, and wait and retry when it answers 429. Its 429
// answer carries no CORS header, so in a browser it shows up as a failed
// fetch rather than a 429: both are retried.
const GT_SLOTS = 2;
const RETRY_MS = [3000, 8000, 15000];
let gtActive = 0;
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

export async function gtFetch(realFetch, target, opts, { retryMs = RETRY_MS, wait = sleep } = {}) {
  const hit = cached(target);
  if (hit) return hit;
  if (gtActive >= GT_SLOTS) await new Promise((r) => gtQueue.push(r));
  gtActive++;
  try {
    for (let i = 0; ; i++) {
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
