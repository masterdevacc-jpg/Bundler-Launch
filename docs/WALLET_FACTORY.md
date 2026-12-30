# Proprietary wallet factory

## User-selected production profile

- Initial batch: **20 Solana wallets**.
- Warm-up schedules complete within three days; separate age cohorts remain ready-soon, established, and 30-day vintage.
- Funding: minimum viable amount calculated from each wallet's planned activity plus a small launch reserve, not a flat 0.02–0.05 SOL.
- Storage: AES-256-GCM encrypted internal inventory with controlled export.
- Usage: reusable wallets, with usage history rather than one-time removal on export.
- Execution: limited workers and a 30-minute funding gap to reduce time-node clustering.

## Husher marketplace research

Public Husher documentation does not disclose an exact transaction recipe. Current marketplace material and partner documentation do disclose:

- Tier 0: funding only.
- Tier 1: funding plus on-chain activity.
- Tier 2: activity plus token holdings.
- Funding age, balance, transaction count, activity region, and trader-persona metadata.
- CEX/exchange funding and one-time key delivery.
- A recommended 30-minute funding gap to reduce time-node clustering.
- Bulk purchase, naming/grouping, optional top-up, and randomized/custom splits with delays.

Sources checked:

- https://marketplace.husher.io/
- https://axiompro.app/guide/deposits-withdrawals/multiple-wallets/
- https://axiompro.app/guide/deposits-withdrawals/husher/
- https://docs.proxima.tools/wallets/marketplace
- https://docs.sumo.trade/wallets/wallet-marketplace

## Implementation mapping

- `fundingOnly`: legacy Tier 0 inventory, eligible only after its funding-age requirement. New factory batches assign every wallet an active or holder trading profile instead.
- `active`: Tier 1 inventory, using 3–10 varied transfer/dust actions plus the wallet's Jupiter persona swaps.
- `holder`: Tier 2 inventory; the final Jupiter token purchase is retained rather than immediately sold.
- Age cohorts use different schedule offsets and readiness requirements. The existing immediate first batch is preserved for active/holder profiles.
- Funding defaults to scheduled, locked-rate ChangeNOW SOL→SOL orders with per-recipient status. Each wallet gets a unique deposit address; direct treasury-to-wallet hops are not used. The gross 0.088 SOL order covers the wallet's warm-up plan after the exchange fee. Husher multi-exchange remains available by setting `FUNDING_PROVIDER=multi`.
- Activity recipes use trader personas: Organic Trader (one retained USDC/USDT purchase), Memecoin Degen (four mixed BONK/WIF swaps), and DeFi Farmer (two JUP/RAY swaps ending in a retained purchase). Token selection is deterministic per wallet, and sales draw from that wallet's retained token balance.
- Funding timestamps are staggered by at least 30 minutes.
- Inventory exports do not delete wallets. Every controlled export records usage so wallets can be reused.
- No real transactions are sent by planning or tests.

## Key files

- `src/funding/factory.ts`: batch profiles, encrypted inventory, readiness, reusable export, usage history.
- `src/funding/factoryFunding.ts`: scheduled ChangeNOW funding with per-recipient resume and no linked treasury-to-wallet hops.
- `src/integrations/changenow.ts`: anonymous SOL→SOL quote/create/status adapter.
- `src/funding/warmPlanning.ts`: shared action planning/state for factory and launch wallets.
- `src/funding/warm.ts`: existing worker now includes factory wallets and actions.
- `src/wallet/marketplace.ts`: combines product and factory inventory without deleting reusable wallets.
- `src/web/server.ts`: `/api/factory`, `/api/factory/fund`, `/api/factory` status, and marketplace routes.
- `simple-launch.html`: factory creation, funding, inventory/readiness, and export UI.
