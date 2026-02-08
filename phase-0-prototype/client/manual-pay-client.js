#!/usr/bin/env node
const path = require("path");
const crypto = require("crypto");
const axios = require("axios");
const { ethers } = require("ethers");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const API_BASE_URL = process.env.API_BASE_URL || "http://127.0.0.1:8080";
const PAYER_PRIVATE_KEY = process.env.PAYER_PRIVATE_KEY;
const AUTH_ENABLED = String(process.env.AUTH_ENABLED || "false").toLowerCase() === "true";
const AUTH_CHAIN_ID = Number(process.env.CONFLUX_CHAIN_ID || "71");
const AUTH_EXPIRY_SECONDS = Number(process.env.AUTH_EXPIRY_SECONDS || "30");
const ZERO_BODY_HASH = "0x0000000000000000000000000000000000000000000000000000000000000000";

if (!PAYER_PRIVATE_KEY) {
  console.error("Missing PAYER_PRIVATE_KEY in .env");
  process.exit(1);
}

function buildCanonicalMessage(params) {
  return ethers.solidityPackedKeccak256(
    ["string", "uint256", "string", "string", "string", "bytes32", "string", "string"],
    [
      "X402-AUTH",
      BigInt(params.chainId),
      params.host,
      params.method,
      params.path,
      params.bodyHash,
      params.nonce,
      params.expiry,
    ]
  );
}

async function signRequestAuth(wallet, method, rawUrl, body) {
  const parsed = new URL(rawUrl);
  const normalizedMethod = method.toUpperCase();

  let bodyHash = ZERO_BODY_HASH;
  if (normalizedMethod !== "GET" && normalizedMethod !== "HEAD" && body) {
    const rawBody = typeof body === "string" ? body : JSON.stringify(body);
    bodyHash = ethers.keccak256(ethers.toUtf8Bytes(rawBody));
  }

  const nonce = crypto.randomUUID();
  const expiry = String(Math.floor(Date.now() / 1000) + AUTH_EXPIRY_SECONDS);

  const message = buildCanonicalMessage({
    chainId: AUTH_CHAIN_ID,
    host: parsed.host,
    method: normalizedMethod,
    path: parsed.pathname,
    bodyHash,
    nonce,
    expiry,
  });

  const signature = await wallet.signMessage(ethers.getBytes(message));

  return {
    "X-Payer": wallet.address,
    "X-Auth-Signature": signature,
    "X-Auth-Nonce": nonce,
    "X-Auth-Expiry": expiry,
  };
}

async function maybeAuthHeaders(wallet, method, rawUrl, body) {
  if (!AUTH_ENABLED) {
    return {};
  }
  return signRequestAuth(wallet, method, rawUrl, body);
}

async function main() {
  const wallet = new ethers.Wallet(PAYER_PRIVATE_KEY);
  const premiumUrl = `${API_BASE_URL}/premium/test`;

  console.log("[1/7] Requesting premium endpoint...");
  const firstAuthHeaders = await maybeAuthHeaders(wallet, "GET", premiumUrl);
  const firstResp = await axios.get(premiumUrl, {
    headers: firstAuthHeaders,
    validateStatus: () => true,
    timeout: 5000,
  });

  if (firstResp.status === 403) {
    throw new Error(`Auth denied: ${JSON.stringify(firstResp.data)}`);
  }

  if (firstResp.status !== 402) {
    console.log("Expected 402, got:", firstResp.status);
    console.log(firstResp.data);
    process.exit(1);
  }

  const invoice = firstResp.data?.invoice;
  if (!invoice) {
    throw new Error("402 response missing invoice");
  }

  console.log("[2/7] Received invoice:", {
    invoiceId: invoice.invoiceId,
    amount: invoice.amount,
    token: invoice.token?.address,
    payee: invoice.payee,
  });

  console.log("[3/7] Signing EIP-3009 payload...");
  const authorization = {
    from: wallet.address,
    to: invoice.authorization.to,
    value: String(invoice.authorization.value),
    validAfter: String(invoice.authorization.validAfter),
    validBefore: String(invoice.authorization.validBefore),
    nonce: invoice.authorization.nonce,
  };

  const domain = {
    name: String(invoice.domain.name),
    version: String(invoice.domain.version),
    chainId: Number(invoice.domain.chainId),
    verifyingContract: invoice.domain.verifyingContract,
  };

  const types = {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  };

  const signature = await wallet.signTypedData(domain, types, authorization);

  const envelope = {
    invoice,
    payment: {
      authorization,
      signature,
    },
  };

  const paymentHeader = Buffer.from(JSON.stringify(envelope), "utf8").toString("base64");

  console.log("[4/7] Preparing auth header for paid retry...");
  const retryAuthHeaders = await maybeAuthHeaders(wallet, "GET", premiumUrl);

  console.log("[5/7] Retrying request with PAYMENT-SIGNATURE...");
  const t0 = Date.now();
  const paidResp = await axios.get(premiumUrl, {
    headers: {
      "PAYMENT-SIGNATURE": paymentHeader,
      ...retryAuthHeaders,
    },
    validateStatus: () => true,
    timeout: 20000,
  });
  const durationMs = Date.now() - t0;

  console.log("[6/7] Response status:", paidResp.status);
  console.log("[7/7] Response body:", paidResp.data);

  if (paidResp.status !== 200) {
    throw new Error(`Expected 200 after payment, got ${paidResp.status}`);
  }

  console.log(`✅ Payment successful in ${durationMs}ms`);
}

main().catch((error) => {
  console.error("Client failed:", error.response?.data || error.message || error);
  process.exit(1);
});
