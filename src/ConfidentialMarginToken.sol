// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "./interfaces/IERC7984.sol";

/// @title ConfidentialMarginToken (cUSDC)
/// @notice ERC-7984 confidential stablecoin margin token for CipherPerp on BNB Smart Chain Testnet.
/// @dev Balances, total supply, and transfer amounts are stored as FHE euint64 ciphertexts.
///      Transfers exceeding balance silently clamp to encrypted 0 (zero-leakage ERC-7984 semantics).
contract ConfidentialMarginToken is ZamaMultiChainConfig, IERC7984 {
    string public constant name = "CipherPerp Confidential USDC";
    string public constant symbol = "cUSDC";
    uint8 public constant decimals = 6;

    /// @notice Testnet faucet amount: 100,000 cUSDC (6 decimals).
    uint64 public constant FAUCET_AMOUNT = 100_000 * 1_000_000;

    euint64 private _totalSupply;
    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) private _operators;
    mapping(address => bool) public faucetClaimed;

    event ConfidentialTransfer(address indexed from, address indexed to);
    event OperatorSet(address indexed holder, address indexed operator, uint48 until);
    event FaucetClaimed(address indexed account);

    error ZeroAddress();
    error NotOperator();
    error SenderNotAllowedForHandle();

    constructor() {
        _totalSupply = FHE.asEuint64(0);
        FHE.allowThis(_totalSupply);
    }

    function confidentialTotalSupply() external view override returns (euint64) {
        return _totalSupply;
    }

    function confidentialBalanceOf(address account) external view override returns (euint64) {
        return _balances[account];
    }

    function isOperator(address holder, address spender) public view override returns (bool) {
        return holder == spender || _operators[holder][spender] >= block.timestamp;
    }

    function setOperator(address operator, uint48 until) public override {
        if (operator == address(0)) revert ZeroAddress();
        _operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    /// @notice 1-click testnet onboarding: mints 100,000 encrypted cUSDC (once per wallet) and authorizes vault operator.
    function faucetAndAuthorize(address operator, uint48 until) external {
        if (!faucetClaimed[msg.sender]) {
            faucetClaimed[msg.sender] = true;
            _mint(msg.sender, FHE.asEuint64(FAUCET_AMOUNT));
            emit FaucetClaimed(msg.sender);
        }
        setOperator(operator, until);
    }

    function confidentialTransfer(address to, euint64 amount) external override returns (euint64 transferred) {
        if (to == address(0)) revert ZeroAddress();
        if (!FHE.isSenderAllowed(amount)) revert SenderNotAllowedForHandle();
        return _transfer(msg.sender, to, amount);
    }

    function confidentialTransferFrom(address from, address to, euint64 amount)
        external
        override
        returns (euint64 transferred)
    {
        if (from == address(0) || to == address(0)) revert ZeroAddress();
        if (!isOperator(from, msg.sender)) revert NotOperator();
        if (!FHE.isSenderAllowed(amount)) revert SenderNotAllowedForHandle();
        return _transfer(from, to, amount);
    }

    function _mint(address to, euint64 amount) internal {
        _totalSupply = FHE.add(_totalSupply, amount);
        FHE.allowThis(_totalSupply);

        euint64 nextBal = FHE.add(_balances[to], amount);
        _balances[to] = nextBal;
        FHE.allowThis(nextBal);
        FHE.allow(nextBal, to);

        emit ConfidentialTransfer(address(0), to);
    }

    function _transfer(address from, address to, euint64 amount) internal returns (euint64 transferred) {
        euint64 fromBal = _balances[from];
        ebool canTransfer = FHE.le(amount, fromBal);
        transferred = FHE.select(canTransfer, amount, FHE.asEuint64(0));

        euint64 nextFrom = FHE.sub(fromBal, transferred);
        _balances[from] = nextFrom;
        FHE.allowThis(nextFrom);
        FHE.allow(nextFrom, from);

        euint64 nextTo = FHE.add(_balances[to], transferred);
        _balances[to] = nextTo;
        FHE.allowThis(nextTo);
        FHE.allow(nextTo, to);

        FHE.allowTransient(transferred, msg.sender);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);

        emit ConfidentialTransfer(from, to);
    }
}
