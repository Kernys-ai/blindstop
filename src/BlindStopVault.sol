// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEbool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "./interfaces/IERC7984.sol";
import {IAggregatorV3} from "./interfaces/IAggregatorV3.sol";

/// @title BlindStopVault
/// @notice Stop-Hunt-Proof Multi-Market Confidential Perpetual Vault on BNB Smart Chain.
/// @dev Powered by Zama FHEVM + ERC-7984 confidential collateral + live Chainlink price feeds (BNB, BTC, ETH).
///      All sensitive position parameters (direction, margin, leverage, stop-loss, take-profit, active status,
///      payout, and protocol-wide locked margin) remain encrypted on-chain.
///      - Zero-Leakage Keeper Probes: `checkAndSettlePosition` and `checkAndSettleBatch` never revert when a
///        stop-loss/take-profit is not hit; they execute an encrypted-0 ERC-7984 transfer instead.
///      - Silent Order Modification & Margin Top-Up: Traders can move SL/TP (e.g., stop to breakeven) or top up
///        margin without telegraphing intent or leaking whether the position is still active.
///      - Institutional Solvency Compliance: Designated auditor can decrypt aggregate `_vaultLiquidity` and
///        `_totalLockedMargin` without inspecting individual positions unless explicitly granted per-position ACL.
contract BlindStopVault is ZamaMultiChainConfig {
    uint64 public constant MAX_LEVERAGE = 20;
    uint64 public constant MIN_LEVERAGE = 1;
    uint256 public constant MAX_BATCH_SIZE = 12;

    address public admin;
    address public auditor;
    address public immutable collateralToken;

    uint8 public marketCount;
    uint256 public nextPositionId = 1;

    /// @notice Encrypted LP liquidity backing trader profits (6 decimals cUSDC).
    euint64 private _vaultLiquidity;

    /// @notice Encrypted aggregate margin locked across all active positions (6 decimals cUSDC).
    euint64 private _totalLockedMargin;

    struct Market {
        string symbol;
        address priceFeed;
        bool active;
    }

    struct Position {
        address trader;
        uint8 marketId;
        uint64 entryPriceCents; // Public Chainlink price in USD cents at open
        uint64 openedAt;
        string label;
        bool auditorAuthorized;
        ebool isLong; // Encrypted direction: true = Long, false = Short
        euint64 margin; // Encrypted ERC-7984 collateral locked (6 decimals)
        euint64 leverage; // Encrypted leverage clamped to [1, 20]
        euint64 stopLossPriceCents; // Encrypted stop-loss trigger in USD cents (0 = disabled)
        euint64 takeProfitPriceCents; // Encrypted take-profit trigger in USD cents (0 = disabled)
        ebool isActive; // Encrypted active flag
        euint64 settledPayout; // Encrypted cumulative payout settled to trader
        ebool lastTriggerStatus; // Encrypted bool: whether latest settlement check fired
    }

    mapping(uint8 => Market) public markets;
    mapping(uint256 => Position) private _positions;
    mapping(address => uint256[]) private _traderPositions;

    event MarketAdded(uint8 indexed marketId, string symbol, address indexed priceFeed);
    event LiquidityDeposited(address indexed provider);
    event PositionOpened(
        uint256 indexed positionId,
        address indexed trader,
        uint8 indexed marketId,
        uint64 entryPriceCents,
        string label
    );
    event ShieldedOrdersUpdated(uint256 indexed positionId, address indexed trader);
    event ConfidentialMarginAdded(uint256 indexed positionId, address indexed trader);
    event KeeperSettlementChecked(
        uint256 indexed positionId, address indexed keeper, uint8 indexed marketId, uint64 oraclePriceCents
    );
    event BatchKeeperSettlementChecked(address indexed keeper, uint256 count);
    event PositionClosedByTrader(
        uint256 indexed positionId, address indexed trader, uint8 indexed marketId, uint64 oraclePriceCents
    );
    event AuditorUpdated(address indexed previousAuditor, address indexed newAuditor);
    event AuditorAccessGranted(uint256 indexed positionId, address indexed auditor);
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);

    error OnlyAdmin();
    error OnlyTrader();
    error ZeroAddress();
    error InvalidMarket();
    error InvalidOraclePrice();
    error PositionNotFound();
    error AuditorNotSet();
    error BatchTooLarge();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert OnlyAdmin();
        _;
    }

    constructor(
        address initialAdmin,
        address collateralTokenAddress,
        address bnbFeed,
        address btcFeed,
        address ethFeed
    ) {
        if (collateralTokenAddress == address(0) || bnbFeed == address(0)) revert ZeroAddress();
        admin = initialAdmin == address(0) ? msg.sender : initialAdmin;
        collateralToken = collateralTokenAddress;

        _vaultLiquidity = FHE.asEuint64(0);
        _totalLockedMargin = FHE.asEuint64(0);
        _syncAggregatePermissions();

        _addMarket("BNB-PERP", bnbFeed);
        if (btcFeed != address(0)) {
            _addMarket("BTC-PERP", btcFeed);
        }
        if (ethFeed != address(0)) {
            _addMarket("ETH-PERP", ethFeed);
        }
    }

    /// @notice Registers a new perpetual market backed by a Chainlink AggregatorV3 feed.
    function addMarket(string calldata symbol, address priceFeedAddress) external onlyAdmin returns (uint8 marketId) {
        if (priceFeedAddress == address(0)) revert ZeroAddress();
        return _addMarket(symbol, priceFeedAddress);
    }

    /// @notice Reads live Chainlink price for `marketId` normalized to USD cents (2 decimals).
    function getOraclePriceCents(uint8 marketId) public view returns (uint64) {
        Market storage m = markets[marketId];
        if (!m.active || m.priceFeed == address(0)) revert InvalidMarket();

        (, int256 answer,,,) = IAggregatorV3(m.priceFeed).latestRoundData();
        if (answer <= 0) revert InvalidOraclePrice();
        uint8 feedDecimals = IAggregatorV3(m.priceFeed).decimals();
        uint256 raw = uint256(answer);
        uint256 scaled = feedDecimals >= 2 ? raw / (10 ** (feedDecimals - 2)) : raw * (10 ** (2 - feedDecimals));
        if (scaled == 0 || scaled > type(uint64).max) revert InvalidOraclePrice();
        return uint64(scaled);
    }

    /// @notice LP / Admin deposits real ERC-7984 confidential cUSDC into the vault liquidity pool.
    function depositLiquidity(externalEuint64 encAmount, bytes calldata inputProof) external {
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(requested, collateralToken);

        euint64 actual = IERC7984(collateralToken).confidentialTransferFrom(msg.sender, address(this), requested);
        _vaultLiquidity = FHE.add(_vaultLiquidity, actual);
        _syncAggregatePermissions();

        emit LiquidityDeposited(msg.sender);
    }

    /// @notice Opens a stop-hunt-proof confidential perp position on `marketId` with encrypted direction,
    ///         margin, leverage, stop-loss, and take-profit.
    function openPosition(
        uint8 marketId,
        string calldata label,
        externalEbool encIsLong,
        externalEuint64 encMargin,
        externalEuint64 encLeverage,
        externalEuint64 encStopLossCents,
        externalEuint64 encTakeProfitCents,
        bytes calldata inputProof
    ) external returns (uint256 positionId) {
        uint64 entryPrice = getOraclePriceCents(marketId);

        ebool isLong = FHE.fromExternal(encIsLong, inputProof);
        euint64 requestedMargin = FHE.fromExternal(encMargin, inputProof);
        euint64 rawLeverage = FHE.fromExternal(encLeverage, inputProof);
        euint64 stopLoss = FHE.fromExternal(encStopLossCents, inputProof);
        euint64 takeProfit = FHE.fromExternal(encTakeProfitCents, inputProof);

        euint64 leverage = FHE.min(FHE.max(rawLeverage, FHE.asEuint64(MIN_LEVERAGE)), FHE.asEuint64(MAX_LEVERAGE));

        FHE.allowTransient(requestedMargin, collateralToken);
        euint64 actualMargin =
            IERC7984(collateralToken).confidentialTransferFrom(msg.sender, address(this), requestedMargin);

        ebool hasMargin = FHE.gt(actualMargin, FHE.asEuint64(0));
        _totalLockedMargin = FHE.add(_totalLockedMargin, actualMargin);
        _syncAggregatePermissions();

        positionId = nextPositionId++;
        Position storage pos = _positions[positionId];
        pos.trader = msg.sender;
        pos.marketId = marketId;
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

        emit PositionOpened(positionId, msg.sender, marketId, entryPrice, label);
    }

    /// @notice Silently updates encrypted stop-loss and take-profit prices (e.g., move SL to breakeven).
    /// @dev If the position was already settled by a keeper, silently no-ops via FHE.select without reverting.
    function updateShieldedOrders(
        uint256 positionId,
        externalEuint64 encNewStopLossCents,
        externalEuint64 encNewTakeProfitCents,
        bytes calldata inputProof
    ) external {
        Position storage pos = _positions[positionId];
        if (pos.trader == address(0)) revert PositionNotFound();
        if (pos.trader != msg.sender) revert OnlyTrader();

        euint64 newSL = FHE.fromExternal(encNewStopLossCents, inputProof);
        euint64 newTP = FHE.fromExternal(encNewTakeProfitCents, inputProof);

        pos.stopLossPriceCents = FHE.select(pos.isActive, newSL, pos.stopLossPriceCents);
        pos.takeProfitPriceCents = FHE.select(pos.isActive, newTP, pos.takeProfitPriceCents);

        _syncPositionPermissions(pos);
        emit ShieldedOrdersUpdated(positionId, msg.sender);
    }

    /// @notice Silently tops up ERC-7984 margin on a position to widen liquidation distance without MEV signaling.
    /// @dev If the position was already settled, silently refunds the pulled amount without reverting or leaking state.
    function addConfidentialMargin(uint256 positionId, externalEuint64 encExtraMargin, bytes calldata inputProof)
        external
    {
        Position storage pos = _positions[positionId];
        if (pos.trader == address(0)) revert PositionNotFound();
        if (pos.trader != msg.sender) revert OnlyTrader();

        euint64 requestedExtra = FHE.fromExternal(encExtraMargin, inputProof);
        FHE.allowTransient(requestedExtra, collateralToken);
        euint64 actualExtra =
            IERC7984(collateralToken).confidentialTransferFrom(msg.sender, address(this), requestedExtra);

        euint64 accepted = FHE.select(pos.isActive, actualExtra, FHE.asEuint64(0));
        euint64 refund = FHE.sub(actualExtra, accepted);

        pos.margin = FHE.add(pos.margin, accepted);
        _totalLockedMargin = FHE.add(_totalLockedMargin, accepted);

        FHE.allowTransient(refund, collateralToken);
        IERC7984(collateralToken).confidentialTransfer(pos.trader, refund);

        _syncAggregatePermissions();
        _syncPositionPermissions(pos);
        emit ConfidentialMarginAdded(positionId, msg.sender);
    }

    /// @notice Permissionless zero-leakage keeper settlement for a single position against its Chainlink feed.
    function checkAndSettlePosition(uint256 positionId) external {
        _checkAndSettleSingle(positionId);
    }

    /// @notice Permissionless batch zero-leakage keeper settlement across multiple positions/markets.
    /// @dev Helps amortize keeper calls and obscures per-position timing/gas correlation.
    function checkAndSettleBatch(uint256[] calldata positionIds) external {
        uint256 len = positionIds.length;
        if (len > MAX_BATCH_SIZE) revert BatchTooLarge();
        for (uint256 i = 0; i < len; i++) {
            _checkAndSettleSingle(positionIds[i]);
        }
        emit BatchKeeperSettlementChecked(msg.sender, len);
    }

    /// @notice Voluntary position close by the trader at live Chainlink price.
    function closePosition(uint256 positionId) external {
        Position storage pos = _positions[positionId];
        if (pos.trader == address(0)) revert PositionNotFound();
        if (pos.trader != msg.sender) revert OnlyTrader();

        uint64 currentPrice = getOraclePriceCents(pos.marketId);
        (euint64 rawPayout,,) = _computePayout(pos, currentPrice);

        _executeConfidentialSettlement(pos, pos.isActive, rawPayout);
        emit PositionClosedByTrader(positionId, msg.sender, pos.marketId, currentPrice);
    }

    /// @notice Sets the designated compliance/risk auditor and grants aggregate solvency ACL.
    function setAuditor(address newAuditor) external onlyAdmin {
        address prev = auditor;
        auditor = newAuditor;
        _syncAggregatePermissions();
        emit AuditorUpdated(prev, newAuditor);
    }

    /// @notice Selective disclosure: trader or admin grants auditor read-only FHE ACL for a specific position.
    function grantAuditorAccess(uint256 positionId) external {
        Position storage pos = _positions[positionId];
        if (pos.trader == address(0)) revert PositionNotFound();
        if (msg.sender != pos.trader && msg.sender != admin) revert OnlyTrader();
        if (auditor == address(0)) revert AuditorNotSet();

        pos.auditorAuthorized = true;
        _syncPositionPermissions(pos);
        emit AuditorAccessGranted(positionId, auditor);
    }

    /// @notice Transfers admin ownership and hands over aggregate solvency FHE ACL.
    function transferAdmin(address newAdmin) external onlyAdmin {
        if (newAdmin == address(0)) revert ZeroAddress();
        address prev = admin;
        admin = newAdmin;
        _syncAggregatePermissions();
        emit AdminTransferred(prev, newAdmin);
    }

    // -------------------------------------------------------------------------
    // View helpers
    // -------------------------------------------------------------------------

    function getVaultLiquidity() external view returns (euint64) {
        return _vaultLiquidity;
    }

    function getTotalLockedMargin() external view returns (euint64) {
        return _totalLockedMargin;
    }

    /// @notice Returns encrypted vault solvency handles (LP liquidity + aggregate locked trader margin).
    function getProtocolSolvencyHandles() external view returns (euint64 vaultLiquidity, euint64 totalLockedMargin) {
        return (_vaultLiquidity, _totalLockedMargin);
    }

    function getTraderPositions(address trader) external view returns (uint256[] memory) {
        return _traderPositions[trader];
    }

    function getPositionMetadata(uint256 positionId)
        external
        view
        returns (
            address trader,
            uint8 marketId,
            uint64 entryPriceCents,
            uint64 openedAt,
            string memory label,
            bool auditorAuthorized
        )
    {
        Position storage pos = _positions[positionId];
        return (pos.trader, pos.marketId, pos.entryPriceCents, pos.openedAt, pos.label, pos.auditorAuthorized);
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
    // Internal encrypted math, settlement & ACL
    // -------------------------------------------------------------------------

    function _addMarket(string memory symbol, address priceFeedAddress) internal returns (uint8 marketId) {
        marketId = marketCount++;
        markets[marketId] = Market({symbol: symbol, priceFeed: priceFeedAddress, active: true});
        emit MarketAdded(marketId, symbol, priceFeedAddress);
    }

    function _checkAndSettleSingle(uint256 positionId) internal {
        Position storage pos = _positions[positionId];
        if (pos.trader == address(0)) revert PositionNotFound();

        uint64 currentPrice = getOraclePriceCents(pos.marketId);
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

        emit KeeperSettlementChecked(positionId, msg.sender, pos.marketId, currentPrice);
    }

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

        _vaultLiquidity = FHE.sub(FHE.add(_vaultLiquidity, releasedMargin), actualPayout);
        _totalLockedMargin = FHE.sub(_totalLockedMargin, releasedMargin);
        _syncAggregatePermissions();

        pos.isActive = FHE.and(pos.isActive, FHE.not(shouldSettle));
        pos.settledPayout = FHE.add(pos.settledPayout, actualPayout);
        pos.lastTriggerStatus = shouldSettle;

        FHE.allowTransient(actualPayout, collateralToken);
        IERC7984(collateralToken).confidentialTransfer(pos.trader, actualPayout);

        _syncPositionPermissions(pos);
    }

    function _syncAggregatePermissions() internal {
        FHE.allowThis(_vaultLiquidity);
        FHE.allowThis(_totalLockedMargin);
        FHE.allow(_vaultLiquidity, admin);
        FHE.allow(_totalLockedMargin, admin);
        if (auditor != address(0)) {
            FHE.allow(_vaultLiquidity, auditor);
            FHE.allow(_totalLockedMargin, auditor);
        }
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

        if (pos.auditorAuthorized && auditor != address(0)) {
            FHE.allow(pos.isLong, auditor);
            FHE.allow(pos.margin, auditor);
            FHE.allow(pos.leverage, auditor);
            FHE.allow(pos.stopLossPriceCents, auditor);
            FHE.allow(pos.takeProfitPriceCents, auditor);
            FHE.allow(pos.isActive, auditor);
            FHE.allow(pos.settledPayout, auditor);
            FHE.allow(pos.lastTriggerStatus, auditor);
        }
    }
}
