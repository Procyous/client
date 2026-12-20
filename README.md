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

Serve `dist/` from a static host. No API keys, proxy service, or wallet connection is required. The site’s footer links to this source repository and its [AGPL-3.0 license](./LICENSE).

## Trading desk

- **Demo:** synthetic depth and trades, limit-order entry, price-time matching against finite simulated liquidity, partial fills, cancellation, and a session-only blotter. Select **Advance demo market** to release the next snapshot. This does not simulate account buying power, fees, or real execution.
- **Mainnet and Testnet:** read-only books and recent trades from public Stellar Horizon. Testnet starts without a selected market; add a pair with its Testnet issuer address. Mainnet includes the native XLM / Circle-issued USDC market.
- **Portfolio:** look up public account balances, trustlines, pool shares, offers, transaction history, and recent trade fills on an explicitly selected network. Accounts are queried directly through Horizon and are not saved. Open offers and history support paging. Fills use the account’s sent and received amounts, and identify liquidity-pool trades without assigning cost basis or calculating P&L. This is not a wallet or a valuation service.
- **Testnet drafts:** prepare unsigned Stellar SDK XDR for a buy limit, sell limit, or a verified open offer cancellation. Drafts expire after 90 seconds and are never signed or submitted here. Unsigned XDR does not encode a network: select Testnet separately in any external signer.
- **Watchlists:** save market pairs in this browser separately for each mode. A credit asset is identified by its code and issuer, not just its ticker. Paper orders are kept only in memory.
- **Price history:** shows recent fills, not historical OHLC candles. Book quantities are in base units and prices are quote per base. Live markets are snapshots; **Refresh** requests a fresh one.

No transaction signing, submission, seed phrase handling, or Mainnet order drafts are present in this version.

## Full-suite roadmap

| Area | Covered | Follow-up |
| --- | --- | --- |
| Markets | Watchlists, depth, trade tape, recent-fill plot | Subscription updates, OHLC, indicators, drawing tools, screeners, alerts |
| Orders | Paper limit, partial fills, cancel, blotter | Paper balances, order amendments, saved/exported blotter, wallet-mediated Testnet review |
| Portfolio | Read-only balances, trustlines, open offers, transaction history, and recent trade fills | Reconciliation and P&L methodology |
| Wallet | None | Explicit network and wallet identity, externally signed Testnet order review, user-controlled submission |
| Workspace | Per-network watchlists, narrow layouts | Saved workspaces, keyboard navigation and shortcuts, accessibility verification, offline state and failure recovery |
| Brokerage-only tools | Not offered | Identify any Stellar-native equivalent before promising options, margin, research, or conditional broker orders |

Do not send real trades from tests. Keep mock data labeled and segregated from wallet and production workflows.
