// Request builders for the two serverless proxies. Pure, so they are tested
// without network. Keys only ever come from env and never reach the browser.
// Vercel skips files in /api whose names start with "_".

const B58 = "[1-9A-HJ-NP-Za-km-z]{32,44}";
const ADDR = new RegExp(`^${B58}$`);
const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

const CG_PATHS = [
  /^exchange_rates$/,
  new RegExp(`^onchain/networks/solana/tokens/multi/${B58}(,${B58}){0,29}$`),
  new RegExp(`^onchain/networks/solana/tokens/${B58}/info$`),
];
const CG_QUERY = new Set(["include"]);

export class BadRequest extends Error {}

/**
 * Where a Coingecko request goes. With COINGECKO_API_KEY set: the Pro or Demo API.
 * Without a key: Coingecko's keyless endpoints. On-chain paths go to GeckoTerminal's
 * public API (Coingecko's on-chain data, same JSON, 30 calls a minute), because
 * api.coingecko.com refuses on-chain calls without a key.
 */
export function cgUpstream(clean, env) {
  const key = env.COINGECKO_API_KEY;
  if (!key) {
    if (clean.startsWith("onchain/")) return { url: `https://api.geckoterminal.com/api/v2/${clean.slice(8)}`, headers: { accept: "application/json" } };
    return { url: `https://api.coingecko.com/api/v3/${clean}`, headers: { accept: "application/json" } };
  }
  const demo = (env.COINGECKO_PLAN ?? "pro").toLowerCase() === "demo";
  const base = demo ? "https://api.coingecko.com/api/v3" : "https://pro-api.coingecko.com/api/v3";
  return { url: `${base}/${clean}`, headers: { accept: "application/json", [demo ? "x-cg-demo-api-key" : "x-cg-pro-api-key"]: key } };
}

export function buildCoingeckoRequest(path, query, env) {
  const clean = String(path ?? "").replace(/^\/+/, "");
  if (!CG_PATHS.some((re) => re.test(clean))) throw new BadRequest("Path not allowed");
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (!CG_QUERY.has(k)) throw new BadRequest(`Query parameter not allowed: ${k}`);
    if (!/^[a-z_]{1,20}$/.test(String(v))) throw new BadRequest(`Bad value for ${k}`);
    params.set(k, String(v));
  }
  const qs = params.toString();
  const up = cgUpstream(clean, env);
  return {
    url: `${up.url}${qs ? `?${qs}` : ""}`,
    headers: up.headers,
    cacheSeconds: clean === "exchange_rates" ? 300 : clean.endsWith("/info") ? 3600 : 15,
  };
}

/** Only two read-only RPC calls are forwarded, and their params are rebuilt. */
export function buildRpcRequest(body, env) {
  const { method, params } = body ?? {};
  let clean;
  if (method === "getSignaturesForAddress") {
    if (!Array.isArray(params) || !ADDR.test(params[0])) throw new BadRequest("Bad address");
    const limit = Math.min(Math.max(Number(params[1]?.limit ?? 5) | 0, 1), 10);
    clean = [params[0], { limit, commitment: "confirmed" }];
  } else if (method === "getTransaction") {
    if (!Array.isArray(params) || !SIG.test(params[0])) throw new BadRequest("Bad signature");
    clean = [params[0], { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }];
  } else {
    throw new BadRequest("Method not allowed");
  }
  return {
    url: env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: clean }),
  };
}

/** Send an upstream response back without the key or upstream URL. */
export async function relay(res, upstream, cacheSeconds) {
  const text = await upstream.text();
  res.statusCode = upstream.status;
  res.setHeader("content-type", "application/json");
  if (upstream.ok && cacheSeconds) res.setHeader("cache-control", `s-maxage=${cacheSeconds}, stale-while-revalidate=${cacheSeconds}`);
  res.end(text);
}

export function fail(res, err) {
  const bad = err instanceof BadRequest;
  res.statusCode = bad ? 400 : 500;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ error: bad ? err.message : "Server error. Check the function logs and env vars." }));
  if (!bad) console.error(err);
}
