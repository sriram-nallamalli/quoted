// POST /api/rpc { method: "getSignaturesForAddress" | "getTransaction", params }
// Read-only. Forwards to SOLANA_RPC_URL so a private RPC key stays on the server.
import { buildRpcRequest, relay, fail, BadRequest } from "./_lib.js";

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") throw new BadRequest("Use POST");
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const { url, body: payload } = buildRpcRequest(body, process.env);
    await relay(res, await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: payload }), 0);
  } catch (err) {
    fail(res, err instanceof SyntaxError ? new BadRequest("Bad JSON") : err);
  }
}
