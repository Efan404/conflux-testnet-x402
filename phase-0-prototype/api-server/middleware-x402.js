const axios = require("axios");
const crypto = require("crypto");
const { ethers } = require("ethers");

function toBase64Json(value) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

function fromBase64Json(value) {
  return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
}

function normalizeAddress(address, label) {
  try {
    return ethers.getAddress(address);
  } catch {
    throw new Error(`Invalid ${label}`);
  }
}

function createInvoice(req, options) {
  const now = Math.floor(Date.now() / 1000);
  const validAfter = now;
  const validBefore = now + options.paymentTtlSeconds;

  return {
    invoiceId: crypto.randomUUID(),
    scheme: "x402-eip3009",
    createdAt: now,
    expiresAt: validBefore,
    chain: {
      id: options.chainId,
      name: "Conflux eSpace Testnet",
      rpcUrl: options.rpcUrl,
    },
    token: {
      address: options.tokenAddress,
      symbol: options.tokenSymbol,
      decimals: options.tokenDecimals,
    },
    payee: options.payee,
    amount: String(options.amount),
    resource: {
      method: req.method,
      path: req.path,
    },
    domain: {
      name: options.domainName,
      version: options.domainVersion,
      chainId: options.chainId,
      verifyingContract: options.tokenAddress,
    },
    authorization: {
      to: options.payee,
      value: String(options.amount),
      validAfter: String(validAfter),
      validBefore: String(validBefore),
      nonce: ethers.hexlify(ethers.randomBytes(32)),
    },
    facilitatorUrl: options.facilitatorUrl,
  };
}

function validateInvoiceForRequest(invoice, req, options) {
  if (!invoice || typeof invoice !== "object") {
    throw new Error("Invoice is missing");
  }

  const tokenAddress = normalizeAddress(invoice.token?.address, "invoice token");
  const payee = normalizeAddress(invoice.payee, "invoice payee");

  if (tokenAddress !== normalizeAddress(options.tokenAddress, "expected token")) {
    throw new Error("Unexpected token address in invoice");
  }
  if (payee !== normalizeAddress(options.payee, "expected payee")) {
    throw new Error("Unexpected payee in invoice");
  }
  if (Number(invoice.chain?.id) !== Number(options.chainId)) {
    throw new Error("Unexpected chainId in invoice");
  }
  if (invoice.resource?.method !== req.method || invoice.resource?.path !== req.path) {
    throw new Error("Invoice resource mismatch");
  }
  if (String(invoice.amount) !== String(options.amount)) {
    throw new Error("Invoice amount mismatch");
  }
  if (Number(invoice.expiresAt) <= Math.floor(Date.now() / 1000)) {
    throw new Error("Invoice expired");
  }
}

function requirePayment(options) {
  const facilitatorHeaders = {};
  if (options.facilitatorApiKey) {
    facilitatorHeaders["X-API-Key"] = options.facilitatorApiKey;
  }
  const verifyTimeoutMs = Number(options.verifyTimeoutMs || 15000);
  const settleTimeoutMs = Number(options.settleTimeoutMs || 30000);

  return async (req, res, next) => {
    const paymentHeader = req.get("PAYMENT-SIGNATURE");

    if (!paymentHeader) {
      const invoice = createInvoice(req, options);
      res.setHeader("PAYMENT-REQUIRED", "x402");
      return res.status(402).json({
        error: "PAYMENT_REQUIRED",
        invoice,
      });
    }

    let envelope;
    try {
      envelope = fromBase64Json(paymentHeader);
    } catch {
      return res.status(400).json({ ok: false, error: "Invalid PAYMENT-SIGNATURE header format" });
    }

    const { invoice, payment } = envelope || {};

    try {
      validateInvoiceForRequest(invoice, req, options);

      const verifyResp = await axios.post(
        `${options.facilitatorUrl}/verify`,
        { invoice, payment },
        { timeout: verifyTimeoutMs, headers: facilitatorHeaders }
      );

      if (!verifyResp.data?.ok) {
        throw new Error("Facilitator verify failed");
      }

      const settleResp = await axios.post(
        `${options.facilitatorUrl}/settle`,
        { invoice, payment },
        { timeout: settleTimeoutMs, headers: facilitatorHeaders }
      );

      if (!settleResp.data?.ok) {
        throw new Error("Facilitator settle failed");
      }

      req.paymentReceipt = settleResp.data;
      req.invoice = invoice;
      req.payment = payment;
      return next();
    } catch (error) {
      const invoiceForRetry = createInvoice(req, options);
      res.setHeader("PAYMENT-REQUIRED", "x402");
      return res.status(402).json({
        ok: false,
        error: error.response?.data?.error || error.message || "Payment verification failed",
        invoice: invoiceForRetry,
      });
    }
  };
}

module.exports = {
  requirePayment,
  toBase64Json,
};
