// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @title IERC7984
/// @notice Minimal ERC-7984 Confidential Fungible Token interface compatible with Zama FHEVM on BNB Chain.
interface IERC7984 {
    function confidentialBalanceOf(address account) external view returns (euint64);
    function confidentialTotalSupply() external view returns (euint64);
    function isOperator(address holder, address spender) external view returns (bool);
    function setOperator(address operator, uint48 until) external;

    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred);
    function confidentialTransferFrom(address from, address to, euint64 amount)
        external
        returns (euint64 transferred);
}
