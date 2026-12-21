# Procyous

A Stellar DEX workstation with a research desk and a paper-trading environment.

## Run locally

Use Node 24 or newer.

```sh
npm ci
npm run dev
npm test
npm run build
```

After a build, run `npx playwright-core install --only-shell chromium` and `npm run test:browser` for the offline browser fixture. Set `CHROMIUM_PATH` to use an existing Chromium executable. The fixture intercepts Horizon requests and never places live orders.

Serve `dist/` from a static host. No API keys, proxy service, or wallet connection is required. The site’s footer links to this source repository and its [AGPL-3.0-or-later license](./LICENSE).

## Trading desk

- **Desk layout:** choose Standard, Wide chart, or Stacked. The choice stays in this browser, and keyboard-accessible jump links focus the market, order ticket, or activity. Narrow screens still stack panels.
- **Demo:** synthetic depth and trades, limit-order entry, price-time matching against finite simulated liquidity, partial fills, cancellation, and a session-only blotter. The session begins with 1,000 simulated XLM and 1,000 simulated USDC. Buy orders reserve quote funds; sell orders reserve base funds. An amendment replaces the remaining quantity at the new price and loses priority. Select **Advance demo market** to release the next snapshot. Orders never execute on Stellar.
- **Mainnet and Testnet:** read-only books and recent trades from public Stellar Horizon. Testnet starts without a selected market; add a pair with its Testnet issuer address. Mainnet includes the native XLM / Circle-issued USDC market.
- **Portfolio:** look up public account balances, trustlines, pool shares, offers, transaction history, and recent trade fills on an explicitly selected network. Accounts are queried directly through Horizon and are not saved. Open offers and history support paging. Fills use the account’s sent and received amounts, and identify liquidity-pool trades without assigning cost basis or calculating P&L. This is not a wallet or a valuation service.
- **Testnet drafts:** prepare unsigned Stellar SDK XDR for a buy limit, sell limit, or a verified open offer cancellation. Drafts expire after 90 seconds and are never signed or submitted here. Unsigned XDR does not encode a network: select Testnet separately in any external signer.
- **Watchlists:** save market pairs in this browser separately for each mode. A credit asset is identified by its code and issuer, not just its ticker. Paper orders are kept only in memory.
- **Asset discovery:** search a case-sensitive issued code on the selected network, inspect each full issuer address, and insert a result as the base or quote. A Horizon listing is not an endorsement or evidence of liquidity. Native lumens are entered directly as `XLM`.
- **Price alerts:** set one-shot thresholds for last-trade prices. Refresh or use visible-tab polling on the selected market. The first valid trade is a baseline, repeated or older timestamps are ignored, and multiple trades between samples may be missed. Alerts remain in this tab only and send nothing outside it.
- **Price history:** use the recent-fill view or choose an OHLC timeframe on Mainnet or Testnet. Historical candles use completed trade buckets from Stellar Horizon, with real time gaps and no synthesized data. Book quantities are in base units and prices are quote per base. Refresh on demand or opt into 30-second polling while the tab is visible. The keyboard-accessible candle inspector shows individual completed buckets. An optional 20- or 50-period simple moving average uses consecutive closes and restarts after a missing bucket. Studies are for display only.

- **Paper session export:** Download the current demo orders, fills, and starting and current virtual balances as versioned JSON. Amounts are decimal strings, and the file stays local. Fee-free sessions use report v1. Optionally enable a simulated 0.10% quote-asset fill fee before the first paper order; these sessions use report v2 with the fee assumptions and fees charged per fill. The buy reserve includes the maximum remaining fee. Fees round up cumulatively per order at 14 decimal places; each partial fill pays only the increment. This is not a Stellar fee estimate. No market valuations or import are provided.

No transaction signing, submission, seed phrase handling, or Mainnet order drafts are present in this version.

## Full-suite roadmap

| Area | Covered | Follow-up |
| --- | --- | --- |
| Markets | Watchlists, depth, trade tape, OHLC history and moving-average studies, 30-second opt-in polling, exact-code asset discovery, session price alerts | Stream subscriptions, additional indicators, drawing tools, broader market filters |
| Orders | Funded paper limit, holds, amendments, partial fills, cancel, blotter, local export, optional fees | Saved blotter, wallet-mediated Testnet review |
| Portfolio | Read-only balances, trustlines, open offers, transaction history, and recent trade fills | Reconciliation and P&L methodology |
| Wallet | None | Explicit network and wallet identity, externally signed Testnet order review, user-controlled submission |
| Workspace | Per-network watchlists, narrow layouts | Saved workspaces, keyboard navigation and shortcuts, accessibility verification, offline state and failure recovery |
| Brokerage-only tools | Not offered | Identify any Stellar-native equivalent before promising options, margin, research, or conditional broker orders |

Do not send real trades from tests. Keep mock data labeled and segregated from wallet and production workflows.
