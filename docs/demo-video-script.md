# Quoted: demo video script (about 2.5 minutes)

Record your screen with Loom or OBS. Use your phone for the scan in part 4 if you can; it makes the video.

## 1. The problem (0:00 to 0:20)
Show the seller page.
> "If you sell things in India, Nigeria or the Philippines, you think in rupees, naira or pesos. Your customer might hold SOL, BONK or JUP. Quoted lets you ask in your currency and get paid in whatever they have, straight to your wallet."

## 2. Make an invoice (0:20 to 0:55)
Paste your wallet address. Type "Asha's Bakery", 1500, INR, memo "Order 42". Leave the default tokens on and add a small memecoin's mint in the extra box. Press Make invoice link.
> "Before I share it, Quoted shows what my customer would send in each token, using live CoinGecko prices and exchange rates. It also tells me how easy each one is to turn into dollars, from CoinGecko's onchain liquidity data. This memecoin says 'Hard to convert', so I'd rather not take it."

## 3. Customer view (0:55 to 1:30)
Press Open payment page.
> "This is what my customer sees. The amount in rupees, a token picker, and the exact amount to send at today's price, held for five minutes."
Tap SOL, then USDC, then the memecoin.
> "If a token's creator can still print more of it, the customer gets a warning, from CoinGecko's token info endpoint."

## 4. Pay (1:30 to 2:10)
Pick SOL or USDC. Scan the QR with Phantom on your phone (or press Open in wallet). Approve a small real payment to yourself, a few rupees' worth is enough.
> "It's a standard Solana Pay request, so any wallet can read it. Each invoice has its own reference key, so the page can find the payment on-chain."
Wait for the green Paid box.
> "Paid. Quoted read the transaction from Solana and checked what actually reached my wallet, valued at today's price. Here's the transaction on Solscan."

## 5. Close (2:10 to 2:30)
> "No custody, no sign-up, no database. The invoice is the link. Built with CoinGecko's exchange rates, onchain token prices and liquidity, and Solana Pay."

Tip: if you don't want to send a real payment, end at part 3 and show the Paid state by describing it. A real payment is much more convincing, though, and a few rupees is enough.
