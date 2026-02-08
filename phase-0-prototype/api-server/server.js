#!/usr/bin/env node
const path = require("path");
const express = require("express");
const { ethers } = require("ethers");
const { requirePayment } = require("./middleware-x402");
const { createAuthCheckMiddleware } = require("./auth-check");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const app = express();
app.use(express.json({ limit: "1mb" }));

const port = Number(process.env.API_PORT || "8080");
const chainId = Number(process.env.CONFLUX_CHAIN_ID || "71");
const rpcUrl = process.env.CONFLUX_RPC_URL;

const paymentConfig = {
  facilitatorUrl: process.env.FACILITATOR_URL || "http://127.0.0.1:8081",
  facilitatorApiKey: process.env.FACILITATOR_API_KEY,
  chainId,
  rpcUrl,
  tokenAddress: process.env.TOKEN_ADDRESS,
  tokenSymbol: process.env.TOKEN_SYMBOL || "USDC",
  tokenDecimals: Number(process.env.TOKEN_DECIMALS || "6"),
  amount: process.env.PAYMENT_AMOUNT || "10000",
  payee: process.env.PAYEE_ADDRESS,
  domainName: process.env.TOKEN_DOMAIN_NAME || "USD Coin",
  domainVersion: process.env.TOKEN_DOMAIN_VERSION || "2",
  paymentTtlSeconds: Number(process.env.PAYMENT_TTL_SECONDS || "300"),
  verifyTimeoutMs: Number(process.env.FACILITATOR_VERIFY_TIMEOUT_MS || "15000"),
  settleTimeoutMs: Number(process.env.FACILITATOR_SETTLE_TIMEOUT_MS || "30000"),
};

for (const required of ["rpcUrl", "tokenAddress", "payee", "amount"]) {
  if (!paymentConfig[required]) {
    console.error(`Missing required .env value for ${required}`);
    process.exit(1);
  }
}

const authMode = process.env.AUTH_MODE || "none";
const identityRegistryAddress = process.env.IDENTITY_REGISTRY_ADDRESS;
const authMaxExpiryWindowSeconds = Number(process.env.AUTH_MAX_EXPIRY_WINDOW_SECONDS || "60");

if (authMode === "domain_gate" && !identityRegistryAddress) {
  console.error("Missing IDENTITY_REGISTRY_ADDRESS while AUTH_MODE=domain_gate");
  process.exit(1);
}

const provider = new ethers.JsonRpcProvider(rpcUrl, chainId);

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "api-server", authMode });
});

app.use(
  createAuthCheckMiddleware({
    authMode,
    chainId,
    identityRegistryAddress,
    maxExpiryWindowSeconds: authMaxExpiryWindowSeconds,
    routePrefix: "/premium",
    provider,
  })
);

app.get(
  "/premium/test",
  requirePayment(paymentConfig),
  (req, res) => {
    res.json({
      ok: true,
      message: "Premium resource unlocked",
      txHash: req.paymentReceipt?.txHash || null,
      status: req.paymentReceipt?.status || null,
      payer: req.payment?.authorization?.from || null,
      authenticatedPayer: req.payer || null,
    });
  }
);

app.listen(port, () => {
  console.log(`[api-server] listening on http://127.0.0.1:${port}`);
  console.log(`[api-server] authMode=${authMode} chainId=${chainId}`);
});
