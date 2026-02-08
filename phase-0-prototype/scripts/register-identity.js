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
  const deployerPrivateKey = process.env.DEPLOYER_PRIVATE_KEY;
  const attestorPrivateKey = process.env.ATTESTOR_PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY;

  if (!rpcUrl || !deployerPrivateKey || !attestorPrivateKey) {
    throw new Error("Missing CONFLUX_RPC_URL / DEPLOYER_PRIVATE_KEY / ATTESTOR_PRIVATE_KEY");
  }

  const verifierAddress = process.env.ZK_VERIFIER_ADDRESS || deployment.zkVerifier;
  const registryAddress = process.env.IDENTITY_REGISTRY_ADDRESS || deployment.identityRegistry;

  if (!verifierAddress || !registryAddress) {
    throw new Error("Missing ZK_VERIFIER_ADDRESS or IDENTITY_REGISTRY_ADDRESS");
  }

  const userAddress = process.argv[2] || process.env.AUTH_TEST_USER;
  const domain = process.argv[3] || process.env.AUTH_DOMAIN || "test.local";
  const expiryDays = Number(process.argv[4] || process.env.AUTH_EXPIRY_DAYS || "7");

  if (!userAddress) {
    throw new Error("Usage: node scripts/register-identity.js <userAddress> [domain] [expiryDays]");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl, chainId);
  const deployer = new ethers.Wallet(deployerPrivateKey, provider);
  const attestor = new ethers.Wallet(attestorPrivateKey);

  const verifierAbi = [
    "function verifyAndRegister(address userAddress, bytes32 domainHash, uint64 expiry, bytes signature)",
  ];
  const registryAbi = [
    "function isValid(address user) view returns (bool)",
    "function getIdentity(address user) view returns (bytes32 domainHash, uint64 issuedAt, uint64 expiresAt, bool valid)",
  ];

  const verifier = new ethers.Contract(verifierAddress, verifierAbi, deployer);
  const registry = new ethers.Contract(registryAddress, registryAbi, provider);

  const normalizedUser = ethers.getAddress(userAddress);
  const domainHash = ethers.keccak256(ethers.toUtf8Bytes(domain));
  const expiry = BigInt(Math.floor(Date.now() / 1000) + Math.max(1, expiryDays) * 86400);

  const messageHash = ethers.solidityPackedKeccak256(
    ["address", "bytes32", "uint64"],
    [normalizedUser, domainHash, expiry]
  );
  const signature = await attestor.signMessage(ethers.getBytes(messageHash));

  console.log("Registering identity...");
  console.log("user:", normalizedUser);
  console.log("domain:", domain);
  console.log("domainHash:", domainHash);
  console.log("expiry:", expiry.toString());
  console.log("verifier:", verifierAddress);
  console.log("registry:", registryAddress);
  console.log("attestor:", attestor.address);

  const tx = await verifier.verifyAndRegister(normalizedUser, domainHash, expiry, signature);
  console.log("txHash:", tx.hash);
  await tx.wait(1);

  const [valid, identity] = await Promise.all([
    registry.isValid(normalizedUser),
    registry.getIdentity(normalizedUser),
  ]);

  console.log("isValid:", valid);
  console.log("identity:", {
    domainHash: identity.domainHash,
    issuedAt: identity.issuedAt.toString(),
    expiresAt: identity.expiresAt.toString(),
    valid: identity.valid,
  });

  if (!valid) {
    throw new Error("Identity registration transaction mined but isValid=false");
  }

  console.log("Done: identity registered and verified");
}

main().catch((error) => {
  console.error("register-identity failed:", error.message || error);
  process.exit(1);
});
