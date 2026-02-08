const { ethers } = require("ethers");

const TOKEN_ABI = [
  "function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)",
];

async function settlePayment({ relayerSigner, domain, authorization, signature, waitForConfirmation = false }) {
  if (!relayerSigner) {
    throw new Error("Missing relayer signer");
  }

  const token = new ethers.Contract(domain.verifyingContract, TOKEN_ABI, relayerSigner);
  const sig = ethers.Signature.from(signature);

  const tx = await token.transferWithAuthorization(
    authorization.from,
    authorization.to,
    authorization.value,
    authorization.validAfter,
    authorization.validBefore,
    authorization.nonce,
    sig.v,
    sig.r,
    sig.s,
    { gasLimit: 300000n }
  );

  if (!waitForConfirmation) {
    return {
      ok: true,
      status: "submitted",
      txHash: tx.hash,
    };
  }

  const receipt = await tx.wait(1);
  return {
    ok: true,
    status: "confirmed",
    txHash: tx.hash,
    blockNumber: receipt.blockNumber,
  };
}

module.exports = {
  settlePayment,
};
