# Phase 0 Prototype (Conflux eSpace Testnet)

A hand-written x402 demo with EIP-3009 payment flow:

- `contracts/MockUSDC.sol` (mock token with `transferWithAuthorization`)
- `contracts/SimpleTagRegistry.sol`
- `contracts/IdentityRegistry.sol`, `contracts/ZKVerifier.sol` (Conflux-x402 style auth contracts)
- `scripts/deploy-contracts.js`, `scripts/grant-tag.js`, `scripts/register-identity.js`, `scripts/check-identity.js`
- `facilitator/{server.js,verify.js,settle.js}`
- `api-server/{server.js,middleware-x402.js,auth-check.js}`
- `faucet/server.js` (MockUSDC faucet)
- `client/manual-pay-client.js`
- `test-flow.sh`

## 1) Install

```bash
cd phase-0-prototype
npm install
cp .env.example .env
```

Fill `.env` with valid values:

- `CONFLUX_RPC_URL`, `CONFLUX_CHAIN_ID=71`
- `DEPLOYER_PRIVATE_KEY`, `FACILITATOR_PRIVATE_KEY`, `PAYER_PRIVATE_KEY`, `ATTESTOR_PRIVATE_KEY`
- `TOKEN_ADDRESS` (set after deploy script output)
- `PAYEE_ADDRESS`
- `TOKEN_DOMAIN_NAME=Mock USDC`, `TOKEN_DOMAIN_VERSION=2`
- `AUTH_MODE` / `AUTH_ENABLED` (`domain_gate` + `true` to enable auth gate)
- `IDENTITY_REGISTRY_ADDRESS` / `ZK_VERIFIER_ADDRESS` (set after deploy script output)

## 2) Step 1 - Deploy payment + auth contracts

```bash
npm run deploy:contracts
# Optional: grant a test tag
npm run grant:tag -- <targetAddress> PREMIUM_USER
# Register auth identity for a payer
npm run register:identity -- <payerAddress> test.local 7
```

`deploy:contracts` will deploy:

- `MockUSDC` (EIP-3009 enabled)
- `SimpleTagRegistry`
- `IdentityRegistry`
- `ZKVerifier` (linked to IdentityRegistry)

and writes addresses to `deployments/testnet.json`.

## 3) Step 2 - Run facilitator

```bash
npm run facilitator
```

Postman collection: `facilitator/facilitator.postman_collection.json`

## 4) Step 3 - Run API server

```bash
npm run api
```

Quick check for 402 invoice:

```bash
curl -i http://127.0.0.1:8080/premium/test
```

If `AUTH_MODE=domain_gate`, requests without `X-Auth-*` headers get `403`.

## 5) Step 4 - Auto pay client

```bash
npm run client
```

## 6) Step 5 - End-to-end one-click flow

```bash
npm run test:flow
```

Expected success markers:

- Client prints `✅ Payment successful`
- Script prints `✅ All tests passed`

## Auth + Payment pipeline

1. Client signs request auth headers (`X-Auth-Signature`, `X-Auth-Nonce`, `X-Auth-Expiry`).
2. API `auth-check` validates expiry, nonce replay, signature, then checks `IdentityRegistry.isValid(payer)`.
3. If auth passes, x402 middleware returns `402` invoice (first call) or verifies payment (retry call).
4. API calls facilitator `/verify` then `/settle` (`X-API-Key` optional protection).
5. Facilitator submits `MockUSDC.transferWithAuthorization(...)`.

## MockUSDC Faucet

Start faucet:

```bash
npm run faucet
```

Health/info:

```bash
curl http://127.0.0.1:8090/health
curl http://127.0.0.1:8090/faucet/info
```

Claim tokens:

```bash
curl -X POST http://127.0.0.1:8090/faucet/claim \
  -H "Content-Type: application/json" \
  -d '{"address":"0xYourAddress","amount":"10"}'
```

Notes:

- `amount` is token amount (human-readable), not base units.
- Faucet uses `MockUSDC.mint(...)`, so faucet signer must be token `owner`.
- This implementation has no anti-abuse controls (by design for your current request).

### Faucet Deployment

1. Prepare server and code:
```bash
git clone <your-repo>
cd Conflux-testnet/phase-0-prototype
npm install --production
cp .env.example .env
```
2. Fill `.env`:
- `CONFLUX_RPC_URL`, `CONFLUX_CHAIN_ID`
- `FAUCET_PRIVATE_KEY` (must control `MockUSDC.owner()`)
- `FAUCET_TOKEN_ADDRESS`
- `FAUCET_PORT` (default `8090`)
3. Run service:
```bash
npm run faucet
```
4. Keep it alive in production (example with pm2):
```bash
npm install -g pm2
pm2 start faucet/server.js --name mock-usdc-faucet
pm2 save
pm2 startup
```
