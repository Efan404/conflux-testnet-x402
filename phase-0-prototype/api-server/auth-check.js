const { ethers } = require("ethers");

const IDENTITY_REGISTRY_ABI = [
  "function isValid(address user) view returns (bool)",
];

const ZERO_BODY_HASH = "0x0000000000000000000000000000000000000000000000000000000000000000";

class NonceStore {
  constructor(cleanupIntervalMs = 60_000) {
    this.seen = new Map();
    this.cleanupTimer = setInterval(() => this.cleanup(), cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  has(nonce) {
    const expiresAt = this.seen.get(nonce);
    if (expiresAt === undefined) return false;

    if (Date.now() >= expiresAt) {
      this.seen.delete(nonce);
      return false;
    }
    return true;
  }

  add(nonce, ttlMs) {
    this.seen.set(nonce, Date.now() + ttlMs);
  }

  cleanup() {
    const now = Date.now();
    for (const [nonce, expiresAt] of this.seen) {
      if (now >= expiresAt) {
        this.seen.delete(nonce);
      }
    }
  }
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

function createAuthCheckMiddleware(options) {
  const mode = options.authMode || "none";
  const chainId = Number(options.chainId);
  const routePrefix = options.routePrefix || "/premium";
  const maxExpiryWindowSeconds = Number(options.maxExpiryWindowSeconds || 60);

  const nonceStore = new NonceStore();
  const provider = options.provider;

  if (!provider) {
    throw new Error("createAuthCheckMiddleware requires provider");
  }

  let registry = null;
  if (mode === "domain_gate") {
    if (!options.identityRegistryAddress) {
      throw new Error("IDENTITY_REGISTRY_ADDRESS is required when AUTH_MODE=domain_gate");
    }
    registry = new ethers.Contract(options.identityRegistryAddress, IDENTITY_REGISTRY_ABI, provider);
  }

  return async (req, res, next) => {
    if (!req.path.startsWith(routePrefix)) {
      return next();
    }

    if (mode === "none") {
      return next();
    }

    const signature = req.get("X-Auth-Signature");
    const nonce = req.get("X-Auth-Nonce");
    const expiry = req.get("X-Auth-Expiry");

    if (!signature || !nonce || !expiry) {
      return res.status(403).json({
        error: "Forbidden",
        message: "Authentication required: missing X-Auth-Signature, X-Auth-Nonce, or X-Auth-Expiry headers",
      });
    }

    const expiryS = Number(expiry);
    const nowS = Math.floor(Date.now() / 1000);

    if (Number.isNaN(expiryS)) {
      return res.status(403).json({ error: "Forbidden", message: "Invalid X-Auth-Expiry" });
    }

    if (expiryS <= nowS) {
      return res.status(403).json({ error: "Forbidden", message: "Signature expired" });
    }

    if (expiryS - nowS > maxExpiryWindowSeconds) {
      return res.status(403).json({ error: "Forbidden", message: "Expiry too far in future" });
    }

    if (nonceStore.has(nonce)) {
      return res.status(403).json({ error: "Forbidden", message: "Nonce already used" });
    }

    const method = req.method.toUpperCase();
    const path = req.path;
    let bodyHash = ZERO_BODY_HASH;

    if (method !== "GET" && method !== "HEAD" && req.body) {
      const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
      bodyHash = ethers.keccak256(ethers.toUtf8Bytes(rawBody));
    }

    const host = req.get("host") || "localhost";
    const message = buildCanonicalMessage({
      chainId,
      host,
      method,
      path,
      bodyHash,
      nonce,
      expiry,
    });

    let payer;
    try {
      payer = ethers.verifyMessage(ethers.getBytes(message), signature);
    } catch {
      return res.status(403).json({ error: "Forbidden", message: "Invalid signature" });
    }

    const ttlMs = (expiryS - nowS) * 1000;
    nonceStore.add(nonce, ttlMs);

    try {
      const isValid = await registry.isValid(payer);
      if (!isValid) {
        return res.status(403).json({
          error: "Forbidden",
          message: "Identity not registered or expired",
          payer,
        });
      }
    } catch (error) {
      return res.status(403).json({
        error: "Forbidden",
        message: "Identity verification failed",
        details: error.message || String(error),
      });
    }

    req.payer = payer;
    return next();
  };
}

module.exports = {
  createAuthCheckMiddleware,
  buildCanonicalMessage,
  ZERO_BODY_HASH,
};
