// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm, EncryptedInput, TypedValue} from "@fhevm/forge/TestFhevm.sol";
import {ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ConfidentialMarginToken} from "../src/ConfidentialMarginToken.sol";
import {BlindStopVault} from "../src/BlindStopVault.sol";
import {IAggregatorV3} from "../src/interfaces/IAggregatorV3.sol";

contract MockFeedV2 is IAggregatorV3 {
    uint8 public immutable override decimals = 8;
    string public override description;
    int256 public answer;

    constructor(string memory desc, int256 initialAnswer) {
        description = desc;
        answer = initialAnswer;
    }

    function setPrice(int256 newAnswer) external {
        answer = newAnswer;
    }

    function latestRoundData()
        external
        view
        override
        returns (uint80 roundId, int256 ans, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)
    {
        return (1, answer, block.timestamp, block.timestamp, 1);
    }
}

contract BlindStopVaultTest is TestFhevm {
    ConfidentialMarginToken internal token;
    MockFeedV2 internal bnbFeed;
    MockFeedV2 internal btcFeed;
    MockFeedV2 internal ethFeed;
    BlindStopVault internal vault;

    Account internal admin;
    Account internal traderLong;
    Account internal traderShort;
    Account internal keeper;
    Account internal auditor;

    uint64 internal constant UNIT = 1_000_000; // 1 cUSDC (6 decimals)

    function setUp() public override {
        super.setUp();
        admin = makeAccount("admin");
        traderLong = makeAccount("traderLong");
        traderShort = makeAccount("traderShort");
        keeper = makeAccount("keeper");
        auditor = makeAccount("auditor");

        bnbFeed = new MockFeedV2("BNB / USD", 600_00000000); // $600.00
        btcFeed = new MockFeedV2("BTC / USD", 90_000_00000000); // $90,000.00
        ethFeed = new MockFeedV2("ETH / USD", 3_000_00000000); // $3,000.00

        token = new ConfidentialMarginToken();
        vault = new BlindStopVault(admin.addr, address(token), address(bnbFeed), address(btcFeed), address(ethFeed));

        // Seed 50,000 cUSDC encrypted LP liquidity
        vm.startPrank(admin.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));
        (externalEuint64 encLiq, bytes memory liqProof) = encryptUint64(50_000 * UNIT, address(vault), admin.addr);
        vault.depositLiquidity(encLiq, liqProof);
        vault.setAuditor(auditor.addr);
        vm.stopPrank();

        vm.prank(traderLong.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));

        vm.prank(traderShort.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));
    }

    function _openPos(
        Account memory trader,
        uint8 marketId,
        string memory label,
        bool isLong,
        uint64 margin,
        uint64 leverage,
        uint64 slCents,
        uint64 tpCents
    ) internal returns (uint256 posId) {
        TypedValue[] memory vals = new TypedValue[](5);
        vals[0] = tvBool(isLong);
        vals[1] = tvUint64(margin);
        vals[2] = tvUint64(leverage);
        vals[3] = tvUint64(slCents);
        vals[4] = tvUint64(tpCents);
        EncryptedInput memory enc = encryptValues(vals, address(vault), trader.addr);

        vm.prank(trader.addr);
        posId = vault.openPosition(
            marketId,
            label,
            enc.externalEboolAt(0),
            enc.externalEuint64At(1),
            enc.externalEuint64At(2),
            enc.externalEuint64At(3),
            enc.externalEuint64At(4),
            enc.inputProof()
        );
    }

    function _updateOrders(Account memory trader, uint256 posId, uint64 newSlCents, uint64 newTpCents) internal {
        TypedValue[] memory vals = new TypedValue[](2);
        vals[0] = tvUint64(newSlCents);
        vals[1] = tvUint64(newTpCents);
        EncryptedInput memory enc = encryptValues(vals, address(vault), trader.addr);

        vm.prank(trader.addr);
        vault.updateShieldedOrders(posId, enc.externalEuint64At(0), enc.externalEuint64At(1), enc.inputProof());
    }

    function _addMargin(Account memory trader, uint256 posId, uint64 extraMargin) internal {
        (externalEuint64 encExtra, bytes memory proof) = encryptUint64(extraMargin, address(vault), trader.addr);
        vm.prank(trader.addr);
        vault.addConfidentialMargin(posId, encExtra, proof);
    }

    function _decBool(ebool h, address target, Account memory acct) internal returns (bool) {
        return decrypt(h, target, acct.key);
    }

    function _decU64(euint64 h, address target, Account memory acct) internal returns (uint64) {
        return decrypt(h, target, acct.key);
    }

    function test_MultiMarketOracleNormalization() public view {
        assertEq(vault.marketCount(), 3);
        assertEq(vault.getOraclePriceCents(0), 60_000); // BNB $600.00
        assertEq(vault.getOraclePriceCents(1), 9_000_000); // BTC $90,000.00
        assertEq(vault.getOraclePriceCents(2), 300_000); // ETH $3,000.00
    }

    function test_StopHuntProbe_ZeroLeakage() public {
        uint256 posId = _openPos(traderLong, 0, "BNB-5x-Long", true, 2_000 * UNIT, 5, 57_000, 66_000);

        bnbFeed.setPrice(585_00000000); // $585 inside [570, 660]
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout, ebool lastTrigger) = vault.getPositionHandles(posId);
        assertTrue(_decBool(isActive, address(vault), traderLong));
        assertFalse(_decBool(lastTrigger, address(vault), traderLong));
        assertEq(_decU64(settledPayout, address(vault), traderLong), 0);
    }

    function test_UpdateShieldedOrders_MoveStopToBreakeven() public {
        // Open BNB 5x Long at $600, initial SL $570, TP $660
        uint256 posId = _openPos(traderLong, 0, "BNB-Breakeven", true, 2_000 * UNIT, 5, 57_000, 66_000);

        // Price rallies to $630 -> trader silently moves SL up to breakeven ($600) and raises TP to $690
        bnbFeed.setPrice(630_00000000);
        _updateOrders(traderLong, posId, 60_000, 69_000);

        // Price retraces to $600 -> hits the updated breakeven SL!
        bnbFeed.setPrice(600_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,, euint64 sl, euint64 tp, ebool isActive, euint64 settledPayout, ebool lastTrigger) =
            vault.getPositionHandles(posId);
        assertEq(_decU64(sl, address(vault), traderLong), 60_000);
        assertEq(_decU64(tp, address(vault), traderLong), 69_000);
        assertFalse(_decBool(isActive, address(vault), traderLong));
        assertTrue(_decBool(lastTrigger, address(vault), traderLong));
        // Breakeven settlement returns exact 2,000 cUSDC margin
        assertEq(_decU64(settledPayout, address(vault), traderLong), 2_000 * UNIT);
    }

    function test_UpdateShieldedOrders_SilentNoOpAfterSettlement() public {
        uint256 posId = _openPos(traderLong, 0, "BNB-Closed", true, 1_000 * UNIT, 5, 57_000, 66_000);

        // Trigger SL at $570
        bnbFeed.setPrice(570_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        // Calling updateShieldedOrders on already-settled position MUST NOT revert and MUST keep old SL/TP
        _updateOrders(traderLong, posId, 50_000, 80_000);

        (,,, euint64 sl, euint64 tp, ebool isActive,,) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), traderLong));
        assertEq(_decU64(sl, address(vault), traderLong), 57_000);
        assertEq(_decU64(tp, address(vault), traderLong), 66_000);
    }

    function test_AddConfidentialMargin_SavesFromLiquidation() public {
        // Open BNB 10x Long with 1,000 cUSDC at $600 (no SL/TP) -> 10% drop ($540) would normally liquidate!
        uint256 posId = _openPos(traderLong, 0, "BNB-10x-TopUp", true, 1_000 * UNIT, 10, 0, 0);

        // Trader silently adds 2,000 cUSDC extra margin (total margin = 3,000 cUSDC)
        _addMargin(traderLong, posId, 2_000 * UNIT);

        (, euint64 marginHandle,,,,,,) = vault.getPositionHandles(posId);
        assertEq(_decU64(marginHandle, address(vault), traderLong), 3_000 * UNIT);

        // Price drops 6% to $564:
        // notional = 3,000 * 10 = 30,000, rawPnl = 30,000 * 3,600 / 60,000 = 1,800 cUSDC < 3,000 margin -> NOT liquidated!
        bnbFeed.setPrice(564_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive,,) = vault.getPositionHandles(posId);
        assertTrue(_decBool(isActive, address(vault), traderLong));
    }

    function test_AddConfidentialMargin_SilentRefundWhenAlreadySettled() public {
        uint256 posId = _openPos(traderLong, 0, "BNB-Settled-Refund", true, 2_000 * UNIT, 5, 57_000, 66_000);

        // Settle via SL at $570 -> 5% * 5x = 25% loss -> payout 1,500 cUSDC
        // Trader balance: 100,000 - 2,000 + 1,500 = 99,500 cUSDC
        bnbFeed.setPrice(570_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);
        assertEq(_decU64(token.confidentialBalanceOf(traderLong.addr), address(token), traderLong), 99_500 * UNIT);

        // Trader tries to add 5,000 cUSDC margin to already-settled position -> MUST NOT revert & MUST refund 100%
        _addMargin(traderLong, posId, 5_000 * UNIT);

        assertEq(_decU64(token.confidentialBalanceOf(traderLong.addr), address(token), traderLong), 99_500 * UNIT);
        assertEq(_decU64(vault.getTotalLockedMargin(), address(vault), auditor), 0);
    }

    function test_BatchKeeperSettlement_MultiMarket() public {
        // Pos 1: BNB 5x Long at $600 (margin 2,000, SL $570, TP $660) -> will hit SL at $570 (payout 1,500)
        uint256 p1 = _openPos(traderLong, 0, "BNB-Long", true, 2_000 * UNIT, 5, 57_000, 66_000);
        // Pos 2: BTC 4x Short at $90,000 (margin 1,000, SL $94,500, TP $85,500) -> will hit TP at $85,500 (5%*4x = +20% -> payout 1,200)
        uint256 p2 = _openPos(traderShort, 1, "BTC-Short", false, 1_000 * UNIT, 4, 9_450_000, 8_550_000);
        // Pos 3: ETH 2x Long at $3,000 (margin 1,500, SL $2,700, TP $3,300) -> stays in range at $3,050 (NOT settled)
        uint256 p3 = _openPos(traderLong, 2, "ETH-Long", true, 1_500 * UNIT, 2, 270_000, 330_000);

        // Verify aggregate locked margin before batch = 2,000 + 1,000 + 1,500 = 4,500 cUSDC (decryptable by auditor!)
        (euint64 liqBefore, euint64 lockedBefore) = vault.getProtocolSolvencyHandles();
        assertEq(_decU64(liqBefore, address(vault), auditor), 50_000 * UNIT);
        assertEq(_decU64(lockedBefore, address(vault), auditor), 4_500 * UNIT);

        // Move prices across all 3 markets
        bnbFeed.setPrice(570_00000000);
        btcFeed.setPrice(85_500_00000000);
        ethFeed.setPrice(3_050_00000000);

        uint256[] memory ids = new uint256[](3);
        ids[0] = p1;
        ids[1] = p2;
        ids[2] = p3;

        vm.prank(keeper.addr);
        vault.checkAndSettleBatch(ids);

        // Verify Pos 1 settled (SL)
        (,,,,, ebool a1, euint64 pay1, ebool t1) = vault.getPositionHandles(p1);
        assertFalse(_decBool(a1, address(vault), traderLong));
        assertTrue(_decBool(t1, address(vault), traderLong));
        assertEq(_decU64(pay1, address(vault), traderLong), 1_500 * UNIT);

        // Verify Pos 2 settled (TP)
        (,,,,, ebool a2, euint64 pay2, ebool t2) = vault.getPositionHandles(p2);
        assertFalse(_decBool(a2, address(vault), traderShort));
        assertTrue(_decBool(t2, address(vault), traderShort));
        assertEq(_decU64(pay2, address(vault), traderShort), 1_200 * UNIT);

        // Verify Pos 3 untouched
        (,,,,, ebool a3, euint64 pay3, ebool t3) = vault.getPositionHandles(p3);
        assertTrue(_decBool(a3, address(vault), traderLong));
        assertFalse(_decBool(t3, address(vault), traderLong));
        assertEq(_decU64(pay3, address(vault), traderLong), 0);

        // Verify Solvency Invariant after batch:
        // Vault liquidity = 50,000 + (2,000 - 1,500) + (1,000 - 1,200) = 50,300 cUSDC
        // Total locked margin = 4,500 - 2,000 - 1,000 = 1,500 cUSDC (only ETH Pos 3 remaining!)
        (euint64 liqAfter, euint64 lockedAfter) = vault.getProtocolSolvencyHandles();
        assertEq(_decU64(liqAfter, address(vault), auditor), 50_300 * UNIT);
        assertEq(_decU64(lockedAfter, address(vault), auditor), 1_500 * UNIT);
    }

    function test_PersistentAuditorACL_AcrossOrderUpdatesAndSettlement() public {
        uint256 posId = _openPos(traderLong, 0, "Audit-Persist", true, 2_000 * UNIT, 5, 57_000, 66_000);

        // Trader grants selective auditor access
        vm.prank(traderLong.addr);
        vault.grantAuditorAccess(posId);

        // Trader later updates SL/TP -> auditor MUST still be able to decrypt new ciphertext handles!
        _updateOrders(traderLong, posId, 58_000, 68_000);

        (,,, euint64 sl, euint64 tp,,,) = vault.getPositionHandles(posId);
        assertEq(_decU64(sl, address(vault), auditor), 58_000);
        assertEq(_decU64(tp, address(vault), auditor), 68_000);

        // Keeper settles -> auditor MUST still be able to decrypt settledPayout & isActive!
        bnbFeed.setPrice(680_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout,) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), auditor));
        assertGt(_decU64(settledPayout, address(vault), auditor), 2_000 * UNIT);
    }

    function test_VoluntaryCloseAndAdminTransfer() public {
        uint256 posId = _openPos(traderShort, 2, "ETH-Short-Close", false, 1_000 * UNIT, 3, 330_000, 270_000);

        // ETH drops 5% to $2,850 -> 3x Short profit = +15% = +150 cUSDC -> payout 1,150 cUSDC
        ethFeed.setPrice(2_850_00000000);
        vm.prank(traderShort.addr);
        vault.closePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout,) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), traderShort));
        assertEq(_decU64(settledPayout, address(vault), traderShort), 1_150 * UNIT);

        // Admin transfer hands over aggregate solvency ACL
        Account memory newAdmin = makeAccount("newAdmin");
        vm.prank(admin.addr);
        vault.transferAdmin(newAdmin.addr);
        assertEq(vault.admin(), newAdmin.addr);
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), newAdmin), 49_850 * UNIT);
    }

    function test_AccessControlAndBatchBounds() public {
        uint256 posId = _openPos(traderLong, 0, "Guard", true, 1_000 * UNIT, 2, 57_000, 66_000);

        // Non-trader cannot update orders
        TypedValue[] memory vals = new TypedValue[](2);
        vals[0] = tvUint64(55_000);
        vals[1] = tvUint64(70_000);
        EncryptedInput memory enc = encryptValues(vals, address(vault), traderShort.addr);
        vm.prank(traderShort.addr);
        vm.expectRevert(BlindStopVault.OnlyTrader.selector);
        vault.updateShieldedOrders(posId, enc.externalEuint64At(0), enc.externalEuint64At(1), enc.inputProof());

        // Batch > MAX_BATCH_SIZE reverts
        uint256[] memory tooMany = new uint256[](13);
        vm.expectRevert(BlindStopVault.BatchTooLarge.selector);
        vault.checkAndSettleBatch(tooMany);

        // Invalid market reverts
        vm.expectRevert(BlindStopVault.InvalidMarket.selector);
        vault.getOraclePriceCents(99);
    }
}
