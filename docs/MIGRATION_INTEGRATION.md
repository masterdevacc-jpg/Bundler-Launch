# Migration integration

1. Replace the current external-only detector with `src/detector.ts` from this pack.
   - Configure `SOLANA_TRACKER_API_KEY` and `DEFADE_API_KEY` in the runtime environment.
   - Keep the legacy trench/isitbundled path as a fallback only.
   - Call `assertDetectorReadable()` before any launch or migration decision.

2. Replace the paired sell/buy loop in `src/migrate.ts` with the full state machine in this pack:
   - Default to `hold`: report current positions and make no transaction.
   - In `staggered` mode, sell only one small, randomized tranche from one source wallet.
   - Wait for that sell to land and read the detector.
   - Wait the randomized block delay before any replacement buy.
   - Submit the replacement buy in a later block, then read the detector again.
   - Never package two sell/buy pairs plus a tip into one Jito bundle.

3. Preserve the existing launch-core behavior:
   - Supply-band sizing.
   - Funding-graph preflight.
   - Fresh blockhash construction after the audit.
   - Pump.fun account derivation and fee-recipient reads.

Acceptance tests:
- Hold mode makes no transaction.
- Same-block and direct-transfer configurations throw before any transaction.
- Delay values remain between 60 and 240 blocks.
- Missing detector percentages halt execution.
- Insider, rotation, launch-tool, and top-holder signals halt execution.
- A successful migration contains no block with both a source sell and its replacement buy.
