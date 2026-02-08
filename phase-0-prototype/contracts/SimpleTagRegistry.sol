// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract SimpleTagRegistry {
    address public owner;
    mapping(address => mapping(bytes32 => bool)) private tags;

    event TagGranted(address indexed account, bytes32 indexed tag, address indexed operator);
    event TagRevoked(address indexed account, bytes32 indexed tag, address indexed operator);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == owner, "NOT_OWNER");
        _;
    }

    constructor(address initialOwner) {
        require(initialOwner != address(0), "ZERO_OWNER");
        owner = initialOwner;
        emit OwnershipTransferred(address(0), initialOwner);
    }

    function grantTag(address account, bytes32 tag) external onlyOwner {
        tags[account][tag] = true;
        emit TagGranted(account, tag, msg.sender);
    }

    function revokeTag(address account, bytes32 tag) external onlyOwner {
        tags[account][tag] = false;
        emit TagRevoked(account, tag, msg.sender);
    }

    function hasTag(address account, bytes32 tag) external view returns (bool) {
        return tags[account][tag];
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "ZERO_OWNER");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
}
