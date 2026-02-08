// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./IdentityRegistry.sol";

/**
 * @title ZKVerifier
 * @notice PoC verifier that validates attestor signatures then registers identity.
 * @dev Keeps the same interface as the Conflux-x402 implementation.
 */
contract ZKVerifier {
    IdentityRegistry public registry;
    address public attestorPublicKey;
    address public owner;

    event ProofVerified(address indexed user, bytes32 indexed domainHash, uint64 expiry);
    event AttestorUpdated(address indexed oldAttestor, address indexed newAttestor);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error InvalidSignature();
    error NotOwner();
    error ZeroAddress();
    error ExpiredClaim();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address registryAddress, address attestorAddress, address initialOwner) {
        if (registryAddress == address(0) || attestorAddress == address(0) || initialOwner == address(0)) {
            revert ZeroAddress();
        }
        registry = IdentityRegistry(registryAddress);
        attestorPublicKey = attestorAddress;
        owner = initialOwner;
        emit OwnershipTransferred(address(0), initialOwner);
    }

    function setAttestor(address newAttestor) external onlyOwner {
        if (newAttestor == address(0)) revert ZeroAddress();
        emit AttestorUpdated(attestorPublicKey, newAttestor);
        attestorPublicKey = newAttestor;
    }

    function verifyAndRegister(
        address userAddress,
        bytes32 domainHash,
        uint64 expiry,
        bytes calldata signature
    ) external {
        if (expiry <= block.timestamp) revert ExpiredClaim();

        bytes32 messageHash = getMessageHash(userAddress, domainHash, expiry);
        bytes32 ethSignedMessageHash = getEthSignedMessageHash(messageHash);

        address recoveredSigner = recoverSigner(ethSignedMessageHash, signature);
        if (recoveredSigner != attestorPublicKey) revert InvalidSignature();

        registry.register(userAddress, domainHash, expiry);

        emit ProofVerified(userAddress, domainHash, expiry);
    }

    function getMessageHash(address userAddress, bytes32 domainHash, uint64 expiry)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(userAddress, domainHash, expiry));
    }

    function getEthSignedMessageHash(bytes32 messageHash) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", messageHash));
    }

    function recoverSigner(bytes32 ethSignedMessageHash, bytes memory signature)
        public
        pure
        returns (address)
    {
        require(signature.length == 65, "Invalid signature length");

        bytes32 r;
        bytes32 s;
        uint8 v;

        assembly {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
            v := byte(0, mload(add(signature, 96)))
        }

        return ecrecover(ethSignedMessageHash, v, r, s);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
}
