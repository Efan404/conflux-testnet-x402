#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const solc = require("solc");
const { ethers } = require("ethers");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const CONTRACT_FILES = [
  "SimpleTagRegistry.sol",
  "MockUSDC.sol",
  "IdentityRegistry.sol",
  "ZKVerifier.sol",
];

function loadSources() {
  const sources = {};
  for (const file of CONTRACT_FILES) {
    const fullPath = path.join(__dirname, "..", "contracts", file);
    sources[file] = { content: fs.readFileSync(fullPath, "utf8") };
  }
  return sources;
}

function compileContracts() {
  const input = {
    language: "Solidity",
    sources: loadSources(),
    settings: {
      outputSelection: {
        "*": {
          "*": ["abi", "evm.bytecode.object"],
        },
      },
    },
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  if (output.errors && output.errors.length > 0) {
    const errors = output.errors.filter((item) => item.severity === "error");
    if (errors.length > 0) {
      throw new Error(errors.map((item) => item.formattedMessage).join("\n"));
    }
  }

  return output.contracts;
}

function getCompiled(contracts, fileName, contractName) {
  const contract = contracts[fileName]?.[contractName];
  if (!contract) {
    throw new Error(`Missing compiled contract ${fileName}:${contractName}`);
  }
  return {
    abi: contract.abi,
    bytecode: contract.evm.bytecode.object,
  };
}

function saveJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

async function deployWithFactory(abi, bytecode, signer, args) {
  const factory = new ethers.ContractFactory(abi, bytecode, signer);
  const contract = await factory.deploy(...args);
  await contract.waitForDeployment();
  return contract;
}

async function main() {
  const rpcUrl = process.env.CONFLUX_RPC_URL;
  const chainId = Number(process.env.CONFLUX_CHAIN_ID || "71");
  const privateKey = process.env.DEPLOYER_PRIVATE_KEY;
  const explorerUrl = process.env.CONFLUX_EXPLORER_URL || "https://evmtestnet.confluxscan.org";

  if (!rpcUrl || !privateKey) {
    throw new Error("Missing CONFLUX_RPC_URL or DEPLOYER_PRIVATE_KEY in .env");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl, chainId);
  const deployer = new ethers.Wallet(privateKey, provider);
  const contracts = compileContracts();

  const tagOwner = process.env.TAG_REGISTRY_OWNER || deployer.address;
  const tokenOwner = process.env.TOKEN_OWNER || deployer.address;

  const attestorPrivateKey = process.env.ATTESTOR_PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY;
  const attestorWallet = new ethers.Wallet(attestorPrivateKey);
  const attestorAddress = attestorWallet.address;

  let initialMintTo = process.env.MOCK_USDC_INITIAL_MINT_TO;
  if (!initialMintTo && process.env.PAYER_PRIVATE_KEY) {
    initialMintTo = new ethers.Wallet(process.env.PAYER_PRIVATE_KEY).address;
  }
  if (!initialMintTo) {
    initialMintTo = deployer.address;
  }

  const mintTokens = process.env.MOCK_USDC_INITIAL_MINT_TOKENS || "1000";
  const mintAmount = ethers.parseUnits(mintTokens, 6);

  console.log("Deploying contracts to Conflux eSpace Testnet...");
  console.log("chainId:", chainId);
  console.log("deployer:", deployer.address);
  console.log("tokenOwner:", tokenOwner);
  console.log("tagOwner:", tagOwner);
  console.log("attestor:", attestorAddress);
  console.log("initialMintTo:", initialMintTo);
  console.log("initialMintTokens:", mintTokens);

  const mockUsdcCompiled = getCompiled(contracts, "MockUSDC.sol", "MockUSDC");
  const mockUsdc = await deployWithFactory(mockUsdcCompiled.abi, mockUsdcCompiled.bytecode, deployer, [
    tokenOwner,
    initialMintTo,
    mintAmount,
  ]);
  const mockUsdcAddress = await mockUsdc.getAddress();
  const mockUsdcTx = mockUsdc.deploymentTransaction();

  const tagCompiled = getCompiled(contracts, "SimpleTagRegistry.sol", "SimpleTagRegistry");
  const tagRegistry = await deployWithFactory(tagCompiled.abi, tagCompiled.bytecode, deployer, [tagOwner]);
  const tagRegistryAddress = await tagRegistry.getAddress();
  const tagTx = tagRegistry.deploymentTransaction();

  const identityCompiled = getCompiled(contracts, "IdentityRegistry.sol", "IdentityRegistry");
  const identityRegistry = await deployWithFactory(identityCompiled.abi, identityCompiled.bytecode, deployer, [
    deployer.address,
  ]);
  const identityRegistryAddress = await identityRegistry.getAddress();
  const identityTx = identityRegistry.deploymentTransaction();

  const verifierCompiled = getCompiled(contracts, "ZKVerifier.sol", "ZKVerifier");
  const zkVerifier = await deployWithFactory(verifierCompiled.abi, verifierCompiled.bytecode, deployer, [
    identityRegistryAddress,
    attestorAddress,
    deployer.address,
  ]);
  const zkVerifierAddress = await zkVerifier.getAddress();
  const verifierTx = zkVerifier.deploymentTransaction();

  const setVerifierTx = await identityRegistry.setVerifier(zkVerifierAddress);
  await setVerifierTx.wait(1);

  console.log("\n=== Deployment Result ===");
  console.log("MockUSDC:", mockUsdcAddress);
  console.log("MockUSDC tx:", mockUsdcTx ? mockUsdcTx.hash : "N/A");
  console.log("MockUSDC explorer:", `${explorerUrl}/address/${mockUsdcAddress}`);

  console.log("TagRegistry:", tagRegistryAddress);
  console.log("TagRegistry tx:", tagTx ? tagTx.hash : "N/A");
  console.log("TagRegistry explorer:", `${explorerUrl}/address/${tagRegistryAddress}`);

  console.log("IdentityRegistry:", identityRegistryAddress);
  console.log("IdentityRegistry tx:", identityTx ? identityTx.hash : "N/A");
  console.log("IdentityRegistry explorer:", `${explorerUrl}/address/${identityRegistryAddress}`);

  console.log("ZKVerifier:", zkVerifierAddress);
  console.log("ZKVerifier tx:", verifierTx ? verifierTx.hash : "N/A");
  console.log("ZKVerifier explorer:", `${explorerUrl}/address/${zkVerifierAddress}`);
  console.log("setVerifier tx:", setVerifierTx.hash);

  const deploymentData = {
    chainId,
    rpcUrl,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    attestor: attestorAddress,
    mockUsdc: mockUsdcAddress,
    tagRegistry: tagRegistryAddress,
    identityRegistry: identityRegistryAddress,
    zkVerifier: zkVerifierAddress,
    tokenAddress: mockUsdcAddress,
    tokenSymbol: "mUSDC",
    tokenDecimals: 6,
    tokenDomainName: "Mock USDC",
    tokenDomainVersion: "2",
    initialMintTo,
    initialMintTokens: mintTokens,
    tx: {
      mockUsdc: mockUsdcTx ? mockUsdcTx.hash : null,
      tagRegistry: tagTx ? tagTx.hash : null,
      identityRegistry: identityTx ? identityTx.hash : null,
      zkVerifier: verifierTx ? verifierTx.hash : null,
      setVerifier: setVerifierTx.hash,
    },
  };

  saveJson(path.join(__dirname, "..", "deployments", "testnet.json"), deploymentData);
  saveJson(path.join(__dirname, "..", "deployments", "artifacts", "MockUSDC.json"), {
    abi: mockUsdcCompiled.abi,
  });
  saveJson(path.join(__dirname, "..", "deployments", "artifacts", "SimpleTagRegistry.json"), {
    abi: tagCompiled.abi,
  });
  saveJson(path.join(__dirname, "..", "deployments", "artifacts", "IdentityRegistry.json"), {
    abi: identityCompiled.abi,
  });
  saveJson(path.join(__dirname, "..", "deployments", "artifacts", "ZKVerifier.json"), {
    abi: verifierCompiled.abi,
  });

  console.log("Saved deployment metadata to deployments/testnet.json");
  console.log("Saved ABI files under deployments/artifacts/");
  console.log("\nAdd these to .env:");
  console.log(`TOKEN_ADDRESS=${mockUsdcAddress}`);
  console.log(`TAG_REGISTRY_ADDRESS=${tagRegistryAddress}`);
  console.log(`IDENTITY_REGISTRY_ADDRESS=${identityRegistryAddress}`);
  console.log(`ZK_VERIFIER_ADDRESS=${zkVerifierAddress}`);
  console.log(`ATTESTOR_ADDRESS=${attestorAddress}`);
  console.log("TOKEN_SYMBOL=mUSDC");
  console.log("TOKEN_DECIMALS=6");
  console.log("TOKEN_DOMAIN_NAME=Mock USDC");
  console.log("TOKEN_DOMAIN_VERSION=2");
  console.log("AUTH_MODE=domain_gate");
  console.log("AUTH_ENABLED=true");
}

main().catch((error) => {
  console.error("Deployment failed:", error.message || error);
  process.exit(1);
});
