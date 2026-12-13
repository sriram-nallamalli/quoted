// GET /api/cg?path=exchange_rates
// GET /api/cg?path=onchain/networks/solana/tokens/multi/<mints>
// GET /api/cg?path=onchain/networks/solana/tokens/<mint>/info
// Adds the Coingecko key on the server.
import { buildCoingeckoRequest, relay, fail } from "./_lib.js";

export default async function handler(req, res) {
  try {
    const { path, ...query } = req.query ?? {};
    const { url, headers, cacheSeconds } = buildCoingeckoRequest(path, query, process.env);
    await relay(res, await fetch(url, { headers }), cacheSeconds);
  } catch (err) {
    fail(res, err);
  }
}
