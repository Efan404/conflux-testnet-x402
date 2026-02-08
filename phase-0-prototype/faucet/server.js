#!/usr/bin/env node
const path = require("path");
const express = require("express");
const { ethers } = require("ethers");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const TOKEN_ABI = [
  "function mint(address to, uint256 amount) returns (bool)",
  "function owner() view returns (address)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
];

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
}

function normalizeAddress(value, label) {
  try {
    return ethers.getAddress(value);
  } catch {
    throw new Error(`Invalid ${label}`);
  }
}

async function main() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  const port = Number(process.env.FAUCET_PORT || "8090");
  const rpcUrl = process.env.CONFLUX_RPC_URL;
  const chainId = Number(process.env.CONFLUX_CHAIN_ID || "71");
  const explorerUrl = process.env.CONFLUX_EXPLORER_URL || "https://evmtestnet.confluxscan.org";

  const faucetPrivateKey = process.env.FAUCET_PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY;
  const tokenAddress = process.env.FAUCET_TOKEN_ADDRESS || process.env.TOKEN_ADDRESS;
  const fallbackDecimals = Number(process.env.TOKEN_DECIMALS || "6");
  const defaultAmountTokens = process.env.FAUCET_AMOUNT_TOKENS || "10";
  const waitForConfirmation = parseBoolean(process.env.FAUCET_WAIT_CONFIRMATION, false);
  const confirmations = Number(process.env.FAUCET_CONFIRMATIONS || "1");

  if (!rpcUrl || !faucetPrivateKey || !tokenAddress) {
    throw new Error("Missing CONFLUX_RPC_URL / FAUCET_PRIVATE_KEY(or DEPLOYER_PRIVATE_KEY) / TOKEN_ADDRESS");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl, chainId);
  const faucetSigner = new ethers.Wallet(faucetPrivateKey, provider);
  const token = new ethers.Contract(tokenAddress, TOKEN_ABI, faucetSigner);

  let symbol = "TOKEN";
  let decimals = fallbackDecimals;
  try {
    [symbol, decimals] = await Promise.all([token.symbol(), token.decimals()]);
  } catch {
    console.warn("[faucet] failed to read token symbol/decimals, using fallback");
  }

  app.get("/health", async (req, res) => {
    try {
      const [network, owner] = await Promise.all([
        provider.getNetwork(),
        token.owner().catch(() => null),
      ]);

      return res.json({
        ok: true,
        service: "mock-usdc-faucet",
        chainId: Number(network.chainId),
        faucetAddress: faucetSigner.address,
        tokenAddress,
        tokenSymbol: symbol,
        tokenDecimals: Number(decimals),
        tokenOwner: owner,
      });
    } catch (error) {
      return res.status(500).json({ ok: false, error: error.message || String(error) });
    }
  });

  app.get("/faucet/info", async (req, res) => {
    try {
      const owner = await token.owner();
      const [totalSupply, faucetBalance] = await Promise.all([
        token.totalSupply(),
        token.balanceOf(faucetSigner.address),
      ]);

      return res.json({
        ok: true,
        chainId,
        tokenAddress,
        symbol,
        decimals: Number(decimals),
        owner,
        faucetAddress: faucetSigner.address,
        defaultAmountTokens,
        waitForConfirmation,
        confirmations,
        totalSupply: totalSupply.toString(),
        faucetBalance: faucetBalance.toString(),
      });
    } catch (error) {
      return res.status(500).json({ ok: false, error: error.message || String(error) });
    }
  });

  app.post("/faucet/claim", async (req, res) => {
    try {
      const to = normalizeAddress(req.body?.address, "address");
      const amountTokens = req.body?.amount ? String(req.body.amount) : defaultAmountTokens;
      const amountBaseUnits = ethers.parseUnits(amountTokens, Number(decimals));

      if (amountBaseUnits <= 0n) {
        return res.status(400).json({ ok: false, error: "Amount must be > 0" });
      }

      const tx = await token.mint(to, amountBaseUnits);

      if (!waitForConfirmation) {
        return res.json({
          ok: true,
          status: "submitted",
          to,
          amountTokens,
          amountBaseUnits: amountBaseUnits.toString(),
          txHash: tx.hash,
          explorerUrl: `${explorerUrl}/tx/${tx.hash}`,
        });
      }

      const receipt = await tx.wait(confirmations);
      return res.json({
        ok: true,
        status: "confirmed",
        to,
        amountTokens,
        amountBaseUnits: amountBaseUnits.toString(),
        txHash: tx.hash,
        blockNumber: receipt.blockNumber,
        explorerUrl: `${explorerUrl}/tx/${tx.hash}`,
      });
    } catch (error) {
      return res.status(400).json({
        ok: false,
        error: error.message || String(error),
      });
    }
  });

  app.listen(port, () => {
    console.log(`[faucet] listening on http://127.0.0.1:${port}`);
    console.log(`[faucet] chainId=${chainId} token=${tokenAddress} symbol=${symbol} decimals=${Number(decimals)}`);
    console.log(`[faucet] faucetAddress=${faucetSigner.address}`);
  });
}

main().catch((error) => {
  console.error("faucet failed to start:", error.message || error);
  process.exit(1);
});
