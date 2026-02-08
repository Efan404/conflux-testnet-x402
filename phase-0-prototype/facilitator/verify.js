const { ethers } = require("ethers");

const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

const TOKEN_ABI = [
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
];

function normalizeAddress(value, label) {
  try {
    return ethers.getAddress(value);
  } catch {
    throw new Error(`Invalid ${label} address`);
  }
}

function normalizeUint(value, label) {
  try {
    return BigInt(value).toString();
  } catch {
    throw new Error(`Invalid ${label}`);
  }
}

function normalizeBytes32(value, label) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`Invalid ${label}`);
  }
  return value;
}

function validateInvoiceAgainstConfig(invoice, config) {
  if (!invoice || typeof invoice !== "object") {
    throw new Error("Missing invoice");
  }

  if (!invoice.token || !invoice.authorization || !invoice.domain) {
    throw new Error("Invoice missing token/authorization/domain");
  }

  const tokenAddress = normalizeAddress(invoice.token.address, "invoice.token.address");
  const payee = normalizeAddress(invoice.payee, "invoice.payee");
  const chainId = Number(invoice.chain?.id);

  if (config.expectedTokenAddress && tokenAddress !== normalizeAddress(config.expectedTokenAddress, "expectedTokenAddress")) {
    throw new Error("Invoice token does not match expected token");
  }

  if (config.expectedPayee && payee !== normalizeAddress(config.expectedPayee, "expectedPayee")) {
    throw new Error("Invoice payee does not match expected payee");
  }

  if (config.expectedChainId && chainId !== Number(config.expectedChainId)) {
    throw new Error("Invoice chainId does not match expected chainId");
  }

  if (invoice.expiresAt && Number(invoice.expiresAt) <= Math.floor(Date.now() / 1000)) {
    throw new Error("Invoice expired");
  }
}

async function verifyPayment({ provider, invoice, payment, config }) {
  validateInvoiceAgainstConfig(invoice, config || {});

  if (!payment || typeof payment !== "object") {
    throw new Error("Missing payment payload");
  }

  const auth = payment.authorization;
  if (!auth) {
    throw new Error("Missing payment.authorization");
  }

  const normalizedAuth = {
    from: normalizeAddress(auth.from, "authorization.from"),
    to: normalizeAddress(auth.to, "authorization.to"),
    value: normalizeUint(auth.value, "authorization.value"),
    validAfter: normalizeUint(auth.validAfter, "authorization.validAfter"),
    validBefore: normalizeUint(auth.validBefore, "authorization.validBefore"),
    nonce: normalizeBytes32(auth.nonce, "authorization.nonce"),
  };

  const invoiceAuth = invoice.authorization;
  if (normalizedAuth.to !== normalizeAddress(invoiceAuth.to, "invoice.authorization.to")) {
    throw new Error("authorization.to does not match invoice");
  }
  if (normalizedAuth.value !== normalizeUint(invoiceAuth.value, "invoice.authorization.value")) {
    throw new Error("authorization.value does not match invoice");
  }
  if (normalizedAuth.validAfter !== normalizeUint(invoiceAuth.validAfter, "invoice.authorization.validAfter")) {
    throw new Error("authorization.validAfter does not match invoice");
  }
  if (normalizedAuth.validBefore !== normalizeUint(invoiceAuth.validBefore, "invoice.authorization.validBefore")) {
    throw new Error("authorization.validBefore does not match invoice");
  }
  if (normalizedAuth.nonce !== normalizeBytes32(invoiceAuth.nonce, "invoice.authorization.nonce")) {
    throw new Error("authorization.nonce does not match invoice");
  }

  if (!payment.signature || typeof payment.signature !== "string") {
    throw new Error("Missing payment.signature");
  }

  const domain = {
    name: String(invoice.domain.name),
    version: String(invoice.domain.version),
    chainId: Number(invoice.domain.chainId),
    verifyingContract: normalizeAddress(invoice.domain.verifyingContract, "invoice.domain.verifyingContract"),
  };

  const recovered = ethers.verifyTypedData(domain, TRANSFER_WITH_AUTHORIZATION_TYPES, normalizedAuth, payment.signature);
  const recoveredAddress = normalizeAddress(recovered, "recovered signer");

  if (recoveredAddress !== normalizedAuth.from) {
    throw new Error("Recovered signer does not match authorization.from");
  }

  const now = BigInt(Math.floor(Date.now() / 1000));
  if (BigInt(normalizedAuth.validAfter) > now) {
    throw new Error("Authorization is not active yet (validAfter not reached)");
  }
  if (BigInt(normalizedAuth.validBefore) <= now) {
    throw new Error("Authorization expired (validBefore passed)");
  }

  const token = new ethers.Contract(domain.verifyingContract, TOKEN_ABI, provider);
  const [used, balance] = await Promise.all([
    token.authorizationState(normalizedAuth.from, normalizedAuth.nonce),
    token.balanceOf(normalizedAuth.from),
  ]);

  if (used) {
    throw new Error("Authorization nonce already used");
  }

  if (BigInt(balance) < BigInt(normalizedAuth.value)) {
    throw new Error("Insufficient token balance for transferWithAuthorization");
  }

  return {
    ok: true,
    signer: recoveredAddress,
    authorization: normalizedAuth,
    domain,
  };
}

module.exports = {
  verifyPayment,
  TRANSFER_WITH_AUTHORIZATION_TYPES,
};
