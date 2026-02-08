#!/usr/bin/env node
const path = require("path");
const express = require("express");
const { ethers } = require("ethers");
const { verifyPayment } = require("./verify");
const { settlePayment } = require("./settle");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const app = express();
app.use(express.json({ limit: "1mb" }));

const port = Number(process.env.FACILITATOR_PORT || "8081");
const rpcUrl = process.env.CONFLUX_RPC_URL;
const chainId = Number(process.env.CONFLUX_CHAIN_ID || "71");
const facilitatorPrivateKey = process.env.FACILITATOR_PRIVATE_KEY;
const expectedPayee = process.env.PAYEE_ADDRESS;
const expectedTokenAddress = process.env.TOKEN_ADDRESS;
const paymentAmount = process.env.PAYMENT_AMOUNT;
const waitForConfirmation = String(process.env.WAIT_FOR_CONFIRMATION || "false").toLowerCase() === "true";
const facilitatorApiKey = process.env.FACILITATOR_API_KEY;

if (!rpcUrl || !facilitatorPrivateKey || !expectedPayee || !expectedTokenAddress || !paymentAmount) {
  console.error("Missing required env vars. Check .env example.");
  process.exit(1);
}

const provider = new ethers.JsonRpcProvider(rpcUrl, chainId);
const relayerSigner = new ethers.Wallet(facilitatorPrivateKey, provider);

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    chainId,
    relayer: relayerSigner.address,
    hasApiKey: Boolean(facilitatorApiKey),
  });
});

if (facilitatorApiKey) {
  app.use((req, res, next) => {
    if (req.path === "/health") {
      return next();
    }

    const apiKey = req.get("X-API-Key");
    if (apiKey !== facilitatorApiKey) {
      return res.status(401).json({
        ok: false,
        error: "Unauthorized",
        message: "Invalid or missing X-API-Key",
      });
    }

    return next();
  });
}

app.post("/verify", async (req, res) => {
  try {
    const { invoice, payment } = req.body || {};
    const result = await verifyPayment({
      provider,
      invoice,
      payment,
      config: {
        expectedChainId: chainId,
        expectedPayee,
        expectedTokenAddress,
      },
    });

    if (BigInt(result.authorization.value) !== BigInt(paymentAmount)) {
      return res.status(400).json({ ok: false, error: "Unexpected payment amount" });
    }

    return res.json({
      ok: true,
      signer: result.signer,
      authorization: result.authorization,
      domain: result.domain,
    });
  } catch (error) {
    return res.status(400).json({
      ok: false,
      error: error.message || String(error),
    });
  }
});

app.post("/settle", async (req, res) => {
  try {
    const { invoice, payment } = req.body || {};
    const verified = await verifyPayment({
      provider,
      invoice,
      payment,
      config: {
        expectedChainId: chainId,
        expectedPayee,
        expectedTokenAddress,
      },
    });

    const settlement = await settlePayment({
      relayerSigner,
      domain: verified.domain,
      authorization: verified.authorization,
      signature: payment.signature,
      waitForConfirmation,
    });

    console.log("[settle] txHash=", settlement.txHash, "status=", settlement.status);

    return res.json({
      ok: true,
      ...settlement,
    });
  } catch (error) {
    return res.status(400).json({
      ok: false,
      error: error.message || String(error),
    });
  }
});

app.listen(port, () => {
  console.log(`[facilitator] listening on http://127.0.0.1:${port}`);
  console.log(`[facilitator] chainId=${chainId} relayer=${relayerSigner.address}`);
});
