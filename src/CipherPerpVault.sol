// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEbool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "./interfaces/IERC7984.sol";
import {IAggregatorV3} from "./interfaces/IAggregatorV3.sol";

/// @title CipherPerpVault
/// @notice Stop-Hunt-Proof Confidential Perpetual & Automated Stop-Loss/Take-Profit Vault on BNB Smart Chain.
/// @dev Powered by Zama FHEVM + ERC-7984 confidential collateral + Chainlink BNB/USD price feed.
///      Position direction (isLong), margin, leverage, stop-loss price, take-profit price, active status,
///      and settlement payout remain encrypted on-chain. Anyone can invoke `checkAndSettlePosition` against
///      live Chainlink prices without ever learning whether a stop-loss was triggered or where it sits.
contract CipherPerpVault is ZamaMultiChainConfig {
    uint64 public constant MAX_LEVERAGE = 20;
    uint64 public constant MIN_LEVERAGE = 1;

    address public admin;
    address public auditor;
    address public immutable collateralToken;
    address public immutable priceFeed;

    uint256 public nextPositionId = 1;

    /// @notice Encrypted LP liquidity backing trader profits (6 decimals cUSDC).
    euint64 private _vaultLiquidity;

    struct Position {
        address trader;
        uint64 entryPriceCents; // Public Chainlink BNB/USD price in USD cents at open (e.g. 65000 = $650.00)
        uint64 openedAt;
        string label;
        ebool isLong; // Encrypted direction: true = Long, false = Short
        euint64 margin; // Encrypted ERC-7984 collateral locked (6 decimals)
        euint64 leverage; // Encrypted leverage clamped to [1, 20]
        euint64 stopLossPriceCents; // Encrypted stop-loss trigger in USD cents (0 = disabled)
        euint64 takeProfitPriceCents; // Encrypted take-profit trigger in USD cents (0 = disabled)
        ebool isActive; // Encrypted active flag (prevents observers from seeing if SL/TP fired)
        euint64 settledPayout; // Encrypted cumulative payout settled to trader
        ebool lastTriggerStatus; // Encrypted bool: whether latest checkAndSettlePosition fired
    }

    mapping(uint256 => Position) private _positions;
    mapping(address => uint256[]) private _traderPositions;

    event LiquidityDeposited(address indexed provider);
    event PositionOpened(uint256 indexed positionId, address indexed trader, uint64 entryPriceCents, string label);
    event KeeperSettlementChecked(uint256 indexed positionId, address indexed keeper, uint64 oraclePriceCents);
    event PositionClosedByTrader(uint256 indexed positionId, address indexed trader, uint64 oraclePriceCents);
    event AuditorUpdated(address indexed previousAuditor, address indexed newAuditor);
    event AuditorAccessGranted(uint256 indexed positionId, address indexed auditor);
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);

    error OnlyAdmin();
    error OnlyTrader();
    error ZeroAddress();
    error InvalidOraclePrice();
    error PositionNotFound();
    error AuditorNotSet();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert OnlyAdmin();
        _;
    }

    constructor(address initialAdmin, address collateralTokenAddress, address priceFeedAddress) {
        if (collateralTokenAddress == address(0) || priceFeedAddress == address(0)) revert ZeroAddress();
        admin = initialAdmin == address(0) ? msg.sender : initialAdmin;
        collateralToken = collateralTokenAddress;
        priceFeed = priceFeedAddress;

        _vaultLiquidity = FHE.asEuint64(0);
        FHE.allowThis(_vaultLiquidity);
        FHE.allow(_vaultLiquidity, admin);
    }

    /// @notice Reads live BNB/USD price from Chainlink feed normalized to USD cents (2 decimals).
    function getOraclePriceCents() public view returns (uint64) {
        (, int256 answer,,,) = IAggregatorV3(priceFeed).latestRoundData();
        if (answer <= 0) revert InvalidOraclePrice();
        uint8 feedDecimals = IAggregatorV3(priceFeed).decimals();
        uint256 raw = uint256(answer);
        uint256 scaled;
        if (feedDecimals >= 2) {
            scaled = raw / (10 ** (feedDecimals - 2));
        } else {
            scaled = raw * (10 ** (2 - feedDecimals));
        }
        if (scaled == 0 || scaled > type(uint64).max) revert InvalidOraclePrice();
        return uint64(scaled);
    }

    /// @notice LP / Admin deposits real ERC-7984 confidential cUSDC into the vault liquidity pool.
    function depositLiquidity(externalEuint64 encAmount, bytes calldata inputProof) external {
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(requested, collateralToken);

        euint64 actual = IERC7984(collateralToken).confidentialTransferFrom(msg.sender, address(this), requested);
        _vaultLiquidity = FHE.add(_vaultLiquidity, actual);

        FHE.allowThis(_vaultLiquidity);
        FHE.allow(_vaultLiquidity, admin);
        if (auditor != address(0)) {
            FHE.allow(_vaultLiquidity, auditor);
        }

        emit LiquidityDeposited(msg.sender);
    }

    /// @notice Opens a stop-hunt-proof confidential perp position with encrypted direction, margin, leverage, SL & TP.
    /// @dev Transfers real ERC-7984 margin from trader to vault via `confidentialTransferFrom`.
    function openPosition(
        string calldata label,
        externalEbool encIsLong,
        externalEuint64 encMargin,
        externalEuint64 encLeverage,
        externalEuint64 encStopLossCents,
        externalEuint64 encTakeProfitCents,
        bytes calldata inputProof
    ) external returns (uint256 positionId) {
        uint64 entryPrice = getOraclePriceCents();

        ebool isLong = FHE.fromExternal(encIsLong, inputProof);
        euint64 requestedMargin = FHE.fromExternal(encMargin, inputProof);
        euint64 rawLeverage = FHE.fromExternal(encLeverage, inputProof);
        euint64 stopLoss = FHE.fromExternal(encStopLossCents, inputProof);
        euint64 takeProfit = FHE.fromExternal(encTakeProfitCents, inputProof);

        // Clamp leverage into [1, MAX_LEVERAGE] on ciphertext
        euint64 leverage = FHE.min(FHE.max(rawLeverage, FHE.asEuint64(MIN_LEVERAGE)), FHE.asEuint64(MAX_LEVERAGE));

        // Pull actual ERC-7984 collateral (clamps to 0 silently if insufficient balance)
        FHE.allowTransient(requestedMargin, collateralToken);
        euint64 actualMargin =
            IERC7984(collateralToken).confidentialTransferFrom(msg.sender, address(this), requestedMargin);

        ebool hasMargin = FHE.gt(actualMargin, FHE.asEuint64(0));

        positionId = nextPositionId++;
        Position storage pos = _positions[positionId];
        pos.trader = msg.sender;
        pos.entryPriceCents = entryPrice;
        pos.openedAt = uint64(block.timestamp);
        pos.label = label;
        pos.isLong = isLong;
        pos.margin = actualMargin;
        pos.leverage = leverage;
        pos.stopLossPriceCents = stopLoss;
        pos.takeProfitPriceCents = takeProfit;
        pos.isActive = hasMargin;
        pos.settledPayout = FHE.asEuint64(0);
        pos.lastTriggerStatus = FHE.asEbool(false);

        _traderPositions[msg.sender].push(positionId);
        _syncPositionPermissions(pos);

        emit PositionOpened(positionId, msg.sender, entryPrice, label);
    }

    /// @notice Permissionless zero-leakage keeper settlement against live Chainlink BNB/USD price.
    /// @dev Evaluates encrypted SL, TP, and liquidation conditions on ciphertext.
    ///      If conditions are NOT met (or position is already settled), transfers encrypted 0 with NO revert,
    ///      preventing attackers from probing stop-loss levels via keeper calls.
    function checkAndSettlePosition(uint256 positionId) external {
        Position storage pos = _positions[positionId];
        if (pos.trader == address(0)) revert PositionNotFound();

        uint64 currentPrice = getOraclePriceCents();
        (euint64 rawPayout, ebool isProfit, ebool wipedOut) = _computePayout(pos, currentPrice);

        euint64 encPrice = FHE.asEuint64(currentPrice);
        ebool slEnabled = FHE.gt(pos.stopLossPriceCents, FHE.asEuint64(0));
        ebool tpEnabled = FHE.gt(pos.takeProfitPriceCents, FHE.asEuint64(0));

        ebool slCond = FHE.select(
            pos.isLong, FHE.le(encPrice, pos.stopLossPriceCents), FHE.ge(encPrice, pos.stopLossPriceCents)
        );
        ebool tpCond = FHE.select(
            pos.isLong, FHE.ge(encPrice, pos.takeProfitPriceCents), FHE.le(encPrice, pos.takeProfitPriceCents)
        );

        ebool hitSL = FHE.and(slEnabled, slCond);
        ebool hitTP = FHE.and(tpEnabled, tpCond);
        ebool isLiquidated = FHE.and(FHE.not(isProfit), wipedOut);

        ebool shouldSettle = FHE.and(pos.isActive, FHE.or(FHE.or(hitSL, hitTP), isLiquidated));
        _executeConfidentialSettlement(pos, shouldSettle, rawPayout);

        emit KeeperSettlementChecked(positionId, msg.sender, currentPrice);
    }

    /// @notice Voluntary position close by the trader at live Chainlink BNB/USD price.
    /// @dev If already settled via keeper, silently transfers encrypted 0 without leaking prior trigger timing.
    function closePosition(uint256 positionId) external {
        Position storage pos = _positions[positionId];
        if (pos.trader == address(0)) revert PositionNotFound();
        if (pos.trader != msg.sender) revert OnlyTrader();

        uint64 currentPrice = getOraclePriceCents();
        (euint64 rawPayout,,) = _computePayout(pos, currentPrice);

        _executeConfidentialSettlement(pos, pos.isActive, rawPayout);

        emit PositionClosedByTrader(positionId, msg.sender, currentPrice);
    }

    /// @notice Sets the designated compliance/risk auditor address.
    function setAuditor(address newAuditor) external onlyAdmin {
        address prev = auditor;
        auditor = newAuditor;
        if (newAuditor != address(0)) {
            FHE.allow(_vaultLiquidity, newAuditor);
        }
        emit AuditorUpdated(prev, newAuditor);
    }

    /// @notice Selective compliance disclosure: trader or admin grants auditor read-only FHE ACL for a position.
    function grantAuditorAccess(uint256 positionId) external {
        Position storage pos = _positions[positionId];
        if (pos.trader == address(0)) revert PositionNotFound();
        if (msg.sender != pos.trader && msg.sender != admin) revert OnlyTrader();
        if (auditor == address(0)) revert AuditorNotSet();

        FHE.allow(pos.isLong, auditor);
        FHE.allow(pos.margin, auditor);
        FHE.allow(pos.leverage, auditor);
        FHE.allow(pos.stopLossPriceCents, auditor);
        FHE.allow(pos.takeProfitPriceCents, auditor);
        FHE.allow(pos.isActive, auditor);
        FHE.allow(pos.settledPayout, auditor);
        FHE.allow(pos.lastTriggerStatus, auditor);

        emit AuditorAccessGranted(positionId, auditor);
    }

    /// @notice Transfers admin ownership and hands over vault liquidity FHE ACL.
    function transferAdmin(address newAdmin) external onlyAdmin {
        if (newAdmin == address(0)) revert ZeroAddress();
        address prev = admin;
        admin = newAdmin;
        FHE.allow(_vaultLiquidity, newAdmin);
        emit AdminTransferred(prev, newAdmin);
    }

    // -------------------------------------------------------------------------
    // View helpers (return encrypted handles; only ACL-authorized wallets decrypt)
    // -------------------------------------------------------------------------

    function getVaultLiquidity() external view returns (euint64) {
        return _vaultLiquidity;
    }

    function getTraderPositions(address trader) external view returns (uint256[] memory) {
        return _traderPositions[trader];
    }

    function getPositionMetadata(uint256 positionId)
        external
        view
        returns (address trader, uint64 entryPriceCents, uint64 openedAt, string memory label)
    {
        Position storage pos = _positions[positionId];
        return (pos.trader, pos.entryPriceCents, pos.openedAt, pos.label);
    }

    function getPositionHandles(uint256 positionId)
        external
        view
        returns (
            ebool isLong,
            euint64 margin,
            euint64 leverage,
            euint64 stopLossPriceCents,
            euint64 takeProfitPriceCents,
            ebool isActive,
            euint64 settledPayout,
            ebool lastTriggerStatus
        )
    {
        Position storage pos = _positions[positionId];
        return (
            pos.isLong,
            pos.margin,
            pos.leverage,
            pos.stopLossPriceCents,
            pos.takeProfitPriceCents,
            pos.isActive,
            pos.settledPayout,
            pos.lastTriggerStatus
        );
    }

    // -------------------------------------------------------------------------
    // Internal encrypted math & settlement
    // -------------------------------------------------------------------------

    function _computePayout(Position storage pos, uint64 currentPrice)
        internal
        returns (euint64 rawPayout, ebool isProfit, ebool wipedOut)
    {
        bool priceUp = currentPrice >= pos.entryPriceCents;
        uint64 absDiff = priceUp ? (currentPrice - pos.entryPriceCents) : (pos.entryPriceCents - currentPrice);

        euint64 notional = FHE.mul(pos.margin, pos.leverage);
        euint64 rawPnl = FHE.div(FHE.mul(notional, absDiff), pos.entryPriceCents);

        isProfit = priceUp ? pos.isLong : FHE.not(pos.isLong);

        euint64 maxPayout = FHE.add(pos.margin, _vaultLiquidity);
        euint64 profitPayout = FHE.min(FHE.add(pos.margin, rawPnl), maxPayout);

        wipedOut = FHE.ge(rawPnl, pos.margin);
        euint64 lossPayout = FHE.select(wipedOut, FHE.asEuint64(0), FHE.sub(pos.margin, rawPnl));

        rawPayout = FHE.select(isProfit, profitPayout, lossPayout);
    }

    function _executeConfidentialSettlement(Position storage pos, ebool shouldSettle, euint64 rawPayout) internal {
        euint64 actualPayout = FHE.select(shouldSettle, rawPayout, FHE.asEuint64(0));
        euint64 releasedMargin = FHE.select(shouldSettle, pos.margin, FHE.asEuint64(0));

        // Vault absorbs trader's locked margin and disburses actualPayout (invariant: _vaultLiquidity + margin >= payout)
        _vaultLiquidity = FHE.sub(FHE.add(_vaultLiquidity, releasedMargin), actualPayout);
        FHE.allowThis(_vaultLiquidity);
        FHE.allow(_vaultLiquidity, admin);
        if (auditor != address(0)) {
            FHE.allow(_vaultLiquidity, auditor);
        }

        pos.isActive = FHE.and(pos.isActive, FHE.not(shouldSettle));
        pos.settledPayout = FHE.add(pos.settledPayout, actualPayout);
        pos.lastTriggerStatus = shouldSettle;

        // Real ERC-7984 transfer (transfers encrypted 0 when shouldSettle == false)
        FHE.allowTransient(actualPayout, collateralToken);
        IERC7984(collateralToken).confidentialTransfer(pos.trader, actualPayout);

        _syncPositionPermissions(pos);
    }

    function _syncPositionPermissions(Position storage pos) internal {
        address trader = pos.trader;

        FHE.allowThis(pos.isLong);
        FHE.allowThis(pos.margin);
        FHE.allowThis(pos.leverage);
        FHE.allowThis(pos.stopLossPriceCents);
        FHE.allowThis(pos.takeProfitPriceCents);
        FHE.allowThis(pos.isActive);
        FHE.allowThis(pos.settledPayout);
        FHE.allowThis(pos.lastTriggerStatus);

        FHE.allow(pos.isLong, trader);
        FHE.allow(pos.margin, trader);
        FHE.allow(pos.leverage, trader);
        FHE.allow(pos.stopLossPriceCents, trader);
        FHE.allow(pos.takeProfitPriceCents, trader);
        FHE.allow(pos.isActive, trader);
        FHE.allow(pos.settledPayout, trader);
        FHE.allow(pos.lastTriggerStatus, trader);
    }
}
