# Local app

Start the complete UI and server:

```sh
npm install
npm run web
```

Open http://localhost:3000/simple-launch.html.

For a no-transaction local demonstration, set `WEB_SIMULATION=1` before starting. Launch, automation, detection, and market requests then use deterministic local results. No real token, trade, or funding transaction is sent.

## Included surfaces

- Guided Pump.fun launch with safe timing defaults and a required supply/cost preview.
- Live token workspace with market and scanner data, position exits, and automation status.
- Wallet create, import, name/group, and explicit export.
- AutoBuy, AutoSell, volume, Sniper Guard, staggered exits, and all-wallet nuke jobs.
- Detection simulator, holder analytics, Husher/warmer connections, Telegram status, and activity.
- Persistent local state, with optional PostgreSQL launch mirroring.

## Connections to add

Set these only in the server environment, never in `simple-launch.html`:

| Variable | Enables |
| --- | --- |
| `HELIUS_URL` | Primary Solana RPC for real launches/trades |
| `TRITON_URL` | Optional standby Solana RPC, used only when the primary request fails |
| `EVM_RPC_URL` | Ethereum RPC for Uniswap V4 transactions |
| `UNISWAP_V4_LAUNCH_ABI`, `UNISWAP_V4_LAUNCH_FUNCTION`, `UNISWAP_V4_LAUNCH_CONTRACT`, `EVM_WALLET_PRIVATE_KEY` | Approved Uniswap V4 token-launch contract and signing wallet |
| `SOLANA_TRACKER_API_KEY` | Scanner and live market data |
| `DEFADE_API_KEY` | Rotation and launch-tool fingerprints |
| `HUSHER_API_KEY` and `HUSHER_PARTNER_APPROVED=true` | Husher private funding, distribution, and Batch & Collect after Commercial/Partner approval |
| `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` | Launch/failure Telegram alerts |
| `DATABASE_URL` | PostgreSQL launch, wallet, funding-event, score, and PnL mirroring |
| `WALLET_MASTER_KEY` or `WALLET_KEY_FILE` | Optional external 32-byte wallet-encryption key or key-file path. A local server-only key is generated otherwise |
| `FACTORY_STATE`, `FACTORY_WALLETS`, `FACTORY_ACTIONS_STATE`, `FACTORY_USAGE_STATE` | Optional proprietary factory state paths; defaults live under `state/` |
| `FUNDING_PROVIDER` | `changenow` by default for private scheduled locked-rate SOL→SOL funding; set `multi` for Husher multi-exchange |

Meteora DBC uses the verified SDK config-and-pool transaction builder. Uniswap V4 needs `EVM_RPC_URL` plus the approved contract address, ABI, function, and arguments for each transaction. Husher's remote aged-wallet marketplace has no public Swagger endpoint. The app includes a proprietary fallback marketplace that lists warmed wallets after three completed actions and four days of history, then exports keys on purchase.

## Verification

```sh
npm test
npm run typecheck
```

The test suite uses mocks, temporary state, and simulation mode. It does not require service credentials and does not send transactions.
