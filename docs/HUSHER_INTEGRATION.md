# Husher integration

Validated against Husher's public documentation and Swagger reference on 2026-12-21.

## Available adapters

- Private funding: `POST /api/v1/exchange/private/create` and `GET /api/v1/exchange/private/order/{orderId}`.
- Multi-wallet distribution: `POST /api/v1/multi-exchange` and `GET /api/v1/multi-exchange/{orderId}`.
- Batch & Collect: `POST /api/v1/batch-order/create`, status, and execute endpoints. The adapter uses manual mode (`autoProcess: false`) so launch-wallet private keys are never handed to Husher.

## Required runtime configuration

- `HUSHER_API_KEY`: server-side API key from Husher Account → API Management.
- `HUSHER_PARTNER_APPROVED=true`: set only after Commercial/Partner approval is granted for this application.
- `HUSHER_BASE_URL`: optional test override; production defaults to `https://api.husher.net`.

Requests fail closed when either the key or explicit partner approval is absent. No key is sent to the browser. On 2026-12-29 an active key and a successfully created external user still received HTTP 403 `API_KEY_INVALID` on standard/private/multi order creation, confirming that Commercial/Partner order access is a separate requirement from key activation and external-user creation.

## Marketplace limitation

Husher's aged-wallet marketplace is not present in its public Swagger API. `listAgedWallets()` therefore reports the integration as unavailable rather than inventing an endpoint or inventory. This is the remaining external connection needed for aged-wallet purchases.

## Commercial terms

Husher documents Personal keys for non-commercial use and Commercial/Partner access for apps and platforms. API use is also governed by https://www.husher.io/api-terms. Pro features such as custom fees, fee collection, webhooks, IP allowlists, higher limits, and white-label branding require separate enablement.
