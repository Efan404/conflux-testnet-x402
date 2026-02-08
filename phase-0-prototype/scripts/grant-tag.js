#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const ARTIFACT_PATH = path.join(__dirname, "..", "deployments", "artifacts", "SimpleTagRegistry.json");
const DEPLOYMENT_PATH = path.join(__dirname, "..", "deployments", "testnet.json");

async function main() {
  const rpcUrl = process.env.CONFLUX_RPC_URL;
  const chainId = Number(process.env.CONFLUX_CHAIN_ID || "71");
  const privateKey = process.env.DEPLOYER_PRIVATE_KEY;
  const target = process.argv[2] || process.env.TAG_TARGET_ADDRESS;
  const tagText = process.argv[3] || process.env.TAG_TEXT || "PREMIUM_USER";

  if (!rpcUrl || !privateKey) {
    throw new Error("Missing CONFLUX_RPC_URL or DEPLOYER_PRIVATE_KEY in .env");
  }

  if (!target) {
    throw new Error("Target address required: node scripts/grant-tag.js <address> [tagText]");
  }

  let tagRegistryAddress = process.env.TAG_REGISTRY_ADDRESS;
  if (!tagRegistryAddress && fs.existsSync(DEPLOYMENT_PATH)) {
    const deployment = JSON.parse(fs.readFileSync(DEPLOYMENT_PATH, "utf8"));
    tagRegistryAddress = deployment.tagRegistry;
  }
  if (!tagRegistryAddress) {
    throw new Error("Missing TAG_REGISTRY_ADDRESS and deployments/testnet.json not found");
  }

  if (!fs.existsSync(ARTIFACT_PATH)) {
    throw new Error("Missing ABI file. Run deploy-contracts.js first.");
  }

  const abi = JSON.parse(fs.readFileSync(ARTIFACT_PATH, "utf8")).abi;

  const provider = new ethers.JsonRpcProvider(rpcUrl, chainId);
  const signer = new ethers.Wallet(privateKey, provider);
  const registry = new ethers.Contract(tagRegistryAddress, abi, signer);

  const tag = ethers.id(tagText);

  console.log("Granting tag...");
  console.log("Registry:", tagRegistryAddress);
  console.log("Target:", target);
  console.log("Tag text:", tagText);
  console.log("Tag hash:", tag);

  const tx = await registry.grantTag(target, tag);
  console.log("Tx hash:", tx.hash);
  await tx.wait(1);

  const hasTag = await registry.hasTag(target, tag);
  console.log("hasTag:", hasTag);

  if (!hasTag) {
    throw new Error("grantTag tx mined but hasTag returned false");
  }

  console.log("Done: grantTag + hasTag verified");
}

main().catch((error) => {
  console.error("grant-tag failed:", error.message || error);
  process.exit(1);
});
