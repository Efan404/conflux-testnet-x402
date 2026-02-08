#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const DEPLOYMENT_PATH = path.join(__dirname, "..", "deployments", "testnet.json");

function loadDeploymentJson() {
  if (!fs.existsSync(DEPLOYMENT_PATH)) {
    return {};
  }
  return JSON.parse(fs.readFileSync(DEPLOYMENT_PATH, "utf8"));
}

async function main() {
  const deployment = loadDeploymentJson();
  const rpcUrl = process.env.CONFLUX_RPC_URL;
  const chainId = Number(process.env.CONFLUX_CHAIN_ID || "71");
  const registryAddress = process.env.IDENTITY_REGISTRY_ADDRESS || deployment.identityRegistry;
  const userAddress = process.argv[2] || process.env.AUTH_TEST_USER;

  if (!rpcUrl || !registryAddress || !userAddress) {
    throw new Error("Usage: node scripts/check-identity.js <userAddress>");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl, chainId);
  const registryAbi = [
    "function isValid(address user) view returns (bool)",
    "function getIdentity(address user) view returns (bytes32 domainHash, uint64 issuedAt, uint64 expiresAt, bool valid)",
  ];
  const registry = new ethers.Contract(registryAddress, registryAbi, provider);
  const normalizedUser = ethers.getAddress(userAddress);

  const [valid, identity] = await Promise.all([
    registry.isValid(normalizedUser),
    registry.getIdentity(normalizedUser),
  ]);

  console.log("registry:", registryAddress);
  console.log("user:", normalizedUser);
  console.log("isValid:", valid);
  console.log("identity:", {
    domainHash: identity.domainHash,
    issuedAt: identity.issuedAt.toString(),
    expiresAt: identity.expiresAt.toString(),
    valid: identity.valid,
  });
}

main().catch((error) => {
  console.error("check-identity failed:", error.message || error);
  process.exit(1);
});
