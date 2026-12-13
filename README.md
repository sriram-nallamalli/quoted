# Quoted

**Invoices in your own currency, paid in any Solana token.**

A seller types "₹1,500" and gets a link. The customer opens it, picks a token they already hold (SOL, USDC, JUP, BONK, or any token the seller adds), and sees exactly how much of it to send at today's price. They scan a Solana Pay QR code, and the page turns green when the money lands.

Before the link goes out, the seller also sees, in plain words, how easy each token would be to turn into dollars. So nobody gets paid in a token they can't sell.

- **Live app:** https://sriram-nallamalli.github.io/quoted/
- **Demo video (80 seconds):** https://sriram-nallamalli.github.io/quoted/docs/demo.mp4
- Built for the Coingecko x Superteam "Long Tail" hackathon, Consumer track.

| Seller makes an invoice | Customer pays |
| --- | --- |
| ![Seller view](docs/screenshot-create.png) | ![Payer view](docs/screenshot-pay.png) |

## Why it's useful

Someone new to crypto shouldn't have to know what a token is worth or how to convert it. A tutor in Pune, a designer in Lagos and a café in Manila all think in rupees, naira or pesos. Quoted lets them ask in that currency and still accept whatever their customer holds, without a payment processor or a custodian. The money goes straight from the customer's wallet to theirs.

What the seller and customer see:

1. **Seller:** wallet address, amount, currency (any of the 60 or so fiat currencies Coingecko lists), and which tokens to accept.
2. **Seller, before sharing:** a table of what the customer would send in each token, and how costly each would be to turn into dollars ("Easy to convert", "Thin market", "Hard to convert"). Tokens with no live price are left off automatically.
3. **Customer:** the amount in the seller's currency, a token picker, the exact token amount, the live rate, and a price held for 5 minutes before it refreshes.
4. **Customer:** a warning if the chosen token's creator can still print more of it or freeze balances.
5. **Both:** "Paid" as soon as the transaction confirms, valued at today's price, with a link to the transaction. If the customer sends too little, the page says "Part paid", and a top-up counts towards the total.

## How the Coingecko API is used

Coingecko data is the core of every number on screen. Three endpoints, called through a small server-side proxy so the key never reaches the browser:

| Endpoint | What Quoted does with it |
| --- | --- |
| `GET /exchange_rates` | Converts the seller's currency to USD. Every rate is given against 1 BTC, so units per USD = `rates[cur].value / rates.usd.value`. Also fills the currency picker with every fiat currency Coingecko lists. Cached 5 minutes. |
| `GET /onchain/networks/solana/tokens/multi/{mints}` | One call for all accepted tokens: `price_usd` sets the token amount, `decimals` sets the rounding, `total_reserve_in_usd` sets the liquidity grade, `image_url` shows the token logo. Cached 15 seconds. |
| `GET /onchain/networks/solana/tokens/{mint}/info` | `mint_authority`, `freeze_authority` and `is_honeypot` become plain-language warnings for the customer. Cached 1 hour. |

The liquidity grade: swapping V dollars of a token into a pool that holds R dollars of it costs about `V / (R + V)` in a constant-product pool. Under 0.5% is "Easy", under 2% "Fine", under 5% "Thin", and above that "Hard". This is an estimate from total reserves, not a routed quote; it errs on the side of warning.

Prices shown carry the "from CoinGecko" credit in the footer of every page.

## How Solana is used

- **Payments use the Solana Pay transfer request standard.** The QR code and "Open in wallet" button carry `solana:<seller>?amount=…&spl-token=…&reference=…&label=…&message=…`, which Phantom, Solflare and other wallets read directly. SOL payments leave out `spl-token`.
- **Each invoice gets a unique reference key** (32 random bytes from the browser's crypto, base58-encoded). The wallet adds it to the transaction as a read-only account.
- **Confirming payment:** the page polls `getSignaturesForAddress(reference)`, then reads each match with `getTransaction` (jsonParsed). It checks the transaction succeeded and measures what the seller's wallet actually gained: lamports for SOL, and `preTokenBalances`/`postTokenBalances` by owner and mint for tokens. It never trusts the amount in the URL.
- **No custody, no backend database.** The invoice lives entirely in its link. Money moves wallet to wallet. The server only proxies two read-only RPC methods and three Coingecko paths.

## Run it yourself

Needs Node 20 or newer. No dependencies to install.

```bash
cp .env.example .env    # then paste your Coingecko key into .env
npm run dev             # http://localhost:3000
npm test                # 17 unit tests, no network needed
```

`.env` settings:

| Variable | What it's for |
| --- | --- |
| `COINGECKO_API_KEY` | Optional Coingecko key. Without one, the app uses Coingecko's keyless endpoints (on-chain data through the public GeckoTerminal API, lower rate limit). |
| `COINGECKO_PLAN` | `pro` for a paid or Analyst key, `demo` for a free Demo key. |
| `SOLANA_RPC_URL` | Optional. A private RPC URL (Helius, QuickNode, Triton). The public one is rate limited. |

Optional page test in a simulated browser: `npm i --no-save jsdom && node test/ui.jsdom.mjs .` (24 checks across both views and a payment landing).

### Deploy on Vercel

Import the repo, framework preset "Other", no build command, and add the three variables above. The `api/` folder becomes two serverless functions.

## Project layout

```
index.html, styles.css   the page (seller and customer views)
src/quote.js             pricing, liquidity, Solana Pay URL, payment checking (pure, tested)
src/invoice.js           invoice link encoding and validation
src/app.js               browser UI
api/cg.js, api/rpc.js    proxies that add keys and allow only listed calls
api/_lib.js              request builders for the proxies (tested)
server.js                local dev server, same routes as Vercel
vendor/qrcode.js         QR code generator by Kazuhiko Arase (MIT)
test/                    unit tests, fixtures, page test
```

## Safety choices

- API keys stay on the server. The proxies accept only allowlisted paths and rebuild every parameter.
- The RPC proxy forwards two read-only methods. It cannot send transactions.
- The amount owed is rounded up to the token's smallest unit, so the seller is never short by rounding.
- Text from the invoice link (seller name, memo) is shown with `textContent`, never as HTML.

## Licence

MIT. Market data from [CoinGecko](https://www.coingecko.com).

## Run it on a static host (no server, no keys)

The page also works as plain files, for example on GitHub Pages. When the host has no `/api` functions, `src/direct.js` sends the same read-only calls straight from the browser to Coingecko's public on-chain API (GeckoTerminal), api.coingecko.com, Solana's public RPC. No key is needed, and nothing is signed or sent. To try it locally: `npx serve .` and open the printed address.
