// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm, EncryptedInput, TypedValue} from "@fhevm/forge/TestFhevm.sol";
import {ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ConfidentialMarginToken} from "../src/ConfidentialMarginToken.sol";
import {CipherPerpVault} from "../src/CipherPerpVault.sol";
import {IAggregatorV3} from "../src/interfaces/IAggregatorV3.sol";

contract MockChainlinkFeed is IAggregatorV3 {
    uint8 public immutable override decimals = 8;
    string public constant override description = "BNB / USD";
    int256 public answer;

    constructor(int256 initialAnswer) {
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

contract CipherPerpVaultTest is TestFhevm {
    ConfidentialMarginToken internal token;
    MockChainlinkFeed internal feed;
    CipherPerpVault internal vault;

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

        // Initial BNB/USD = $600.00 (8 decimals = 600_00000000)
        feed = new MockChainlinkFeed(600_00000000);
        token = new ConfidentialMarginToken();
        vault = new CipherPerpVault(admin.addr, address(token), address(feed));

        // Fund LP liquidity: admin claims 100,000 cUSDC and deposits 50,000 cUSDC
        vm.startPrank(admin.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));
        (externalEuint64 encLiq, bytes memory liqProof) = encryptUint64(50_000 * UNIT, address(vault), admin.addr);
        vault.depositLiquidity(encLiq, liqProof);
        vm.stopPrank();

        // Fund both traders via 1-click faucet + operator auth
        vm.prank(traderLong.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));

        vm.prank(traderShort.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));
    }

    function _openEncryptedPosition(
        Account memory trader,
        string memory label,
        bool isLong,
        uint64 margin,
        uint64 leverage,
        uint64 stopLossCents,
        uint64 takeProfitCents
    ) internal returns (uint256 posId) {
        TypedValue[] memory vals = new TypedValue[](5);
        vals[0] = tvBool(isLong);
        vals[1] = tvUint64(margin);
        vals[2] = tvUint64(leverage);
        vals[3] = tvUint64(stopLossCents);
        vals[4] = tvUint64(takeProfitCents);
        EncryptedInput memory enc = encryptValues(vals, address(vault), trader.addr);

        vm.prank(trader.addr);
        posId = vault.openPosition(
            label,
            enc.externalEboolAt(0),
            enc.externalEuint64At(1),
            enc.externalEuint64At(2),
            enc.externalEuint64At(3),
            enc.externalEuint64At(4),
            enc.inputProof()
        );
    }

    function _decBool(ebool h, address target, Account memory acct) internal returns (bool) {
        return decrypt(h, target, acct.key);
    }

    function _decU64(euint64 h, address target, Account memory acct) internal returns (uint64) {
        return decrypt(h, target, acct.key);
    }

    function test_OraclePriceNormalization() public view {
        assertEq(vault.getOraclePriceCents(), 60_000); // $600.00
    }

    function test_StopHuntProbe_SilentZeroWhenPriceInRange() public {
        // Trader opens 5x Long with 2,000 cUSDC at $600.00, SL = $570.00 (57000), TP = $660.00 (66000)
        uint256 posId = _openEncryptedPosition(traderLong, "BNB-5x-Long", true, 2_000 * UNIT, 5, 57_000, 66_000);

        // Attacker / keeper probes at $585.00 (between SL and TP) -> MUST NOT revert & MUST NOT settle
        feed.setPrice(585_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout, ebool lastTriggerStatus) = vault.getPositionHandles(posId);
        assertTrue(_decBool(isActive, address(vault), traderLong));
        assertEq(_decU64(settledPayout, address(vault), traderLong), 0);
        assertFalse(_decBool(lastTriggerStatus, address(vault), traderLong));

        // Trader's cUSDC wallet balance still 98,000 (2,000 locked in vault)
        assertEq(_decU64(token.confidentialBalanceOf(traderLong.addr), address(token), traderLong), 98_000 * UNIT);
    }

    function test_LongStopLossTrigger_SettlesInERC7984() public {
        // 5x Long, 2,000 cUSDC margin at $600.00, SL = $570.00, TP = $660.00
        uint256 posId = _openEncryptedPosition(traderLong, "BNB-5x-SL", true, 2_000 * UNIT, 5, 57_000, 66_000);

        // Price drops 5% to $570.00 -> notional = 10,000, loss = 10,000 * 3000 / 60000 = 500 cUSDC -> payout = 1,500 cUSDC
        feed.setPrice(570_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout, ebool lastTriggerStatus) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), traderLong));
        assertEq(_decU64(settledPayout, address(vault), traderLong), 1_500 * UNIT);
        assertTrue(_decBool(lastTriggerStatus, address(vault), traderLong));

        // Trader wallet receives 1,500 cUSDC -> 98,000 + 1,500 = 99,500 cUSDC
        assertEq(_decU64(token.confidentialBalanceOf(traderLong.addr), address(token), traderLong), 99_500 * UNIT);
        // Vault absorbs 500 cUSDC loss -> 50,000 + 500 = 50,500 cUSDC
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), admin), 50_500 * UNIT);

        // Second keeper call MUST silently no-op (zero payout)
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);
        (,,,,,, euint64 settledPayout2, ebool lastTriggerStatus2) = vault.getPositionHandles(posId);
        assertEq(_decU64(settledPayout2, address(vault), traderLong), 1_500 * UNIT);
        assertFalse(_decBool(lastTriggerStatus2, address(vault), traderLong));
    }

    function test_ShortTakeProfitTrigger_PaysConfidentialProfit() public {
        // 10x Short, 1,000 cUSDC margin at $600.00, SL = $630.00, TP = $540.00
        uint256 posId = _openEncryptedPosition(traderShort, "BNB-10x-Short", false, 1_000 * UNIT, 10, 63_000, 54_000);

        // Price drops 10% to $540.00 -> notional = 10,000, profit = 10,000 * 6000 / 60000 = 1,000 cUSDC -> payout = 2,000 cUSDC
        feed.setPrice(540_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout, ebool lastTriggerStatus) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), traderShort));
        assertEq(_decU64(settledPayout, address(vault), traderShort), 2_000 * UNIT);
        assertTrue(_decBool(lastTriggerStatus, address(vault), traderShort));

        // Trader wallet: 100,000 - 1,000 + 2,000 = 101,000 cUSDC
        assertEq(_decU64(token.confidentialBalanceOf(traderShort.addr), address(token), traderShort), 101_000 * UNIT);
        // Vault liquidity: 50,000 - 1,000 = 49,000 cUSDC
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), admin), 49_000 * UNIT);
    }

    function test_VoluntaryCloseByTrader() public {
        // 4x Long, 2,500 cUSDC margin at $600.00
        uint256 posId = _openEncryptedPosition(traderLong, "BNB-4x-Manual", true, 2_500 * UNIT, 4, 55_000, 70_000);

        // Price rises 10% to $660.00 -> notional = 10,000, profit = 1,000 cUSDC -> payout = 3,500 cUSDC
        feed.setPrice(660_00000000);
        vm.prank(traderLong.addr);
        vault.closePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout,) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), traderLong));
        assertEq(_decU64(settledPayout, address(vault), traderLong), 3_500 * UNIT);
        assertEq(_decU64(token.confidentialBalanceOf(traderLong.addr), address(token), traderLong), 101_000 * UNIT);
    }

    function test_AutoLiquidationWhenMarginWipedOut() public {
        // 10x Long, 1,000 cUSDC margin at $600.00, no SL set (0)
        uint256 posId = _openEncryptedPosition(traderLong, "BNB-10x-Liq", true, 1_000 * UNIT, 10, 0, 0);

        // Price drops 15% to $510.00 -> loss = 1,500 > 1,000 margin -> auto-liquidated with 0 payout
        feed.setPrice(510_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout, ebool lastTriggerStatus) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), traderLong));
        assertEq(_decU64(settledPayout, address(vault), traderLong), 0);
        assertTrue(_decBool(lastTriggerStatus, address(vault), traderLong));
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), admin), 51_000 * UNIT);
    }

    function test_SelectiveAuditorDisclosureAndAdminTransfer() public {
        uint256 posId = _openEncryptedPosition(traderLong, "Fund-Audit-Pos", true, 3_000 * UNIT, 3, 56_000, 68_000);

        vm.prank(admin.addr);
        vault.setAuditor(auditor.addr);

        vm.prank(traderLong.addr);
        vault.grantAuditorAccess(posId);

        (ebool isLong, euint64 margin, euint64 leverage, euint64 sl, euint64 tp,,,) = vault.getPositionHandles(posId);
        assertTrue(_decBool(isLong, address(vault), auditor));
        assertEq(_decU64(margin, address(vault), auditor), 3_000 * UNIT);
        assertEq(_decU64(leverage, address(vault), auditor), 3);
        assertEq(_decU64(sl, address(vault), auditor), 56_000);
        assertEq(_decU64(tp, address(vault), auditor), 68_000);
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), auditor), 50_000 * UNIT);

        // Admin transfer hands over vault liquidity ACL
        Account memory newAdmin = makeAccount("newAdmin");
        vm.prank(admin.addr);
        vault.transferAdmin(newAdmin.addr);
        assertEq(vault.admin(), newAdmin.addr);
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), newAdmin), 50_000 * UNIT);
    }
}
