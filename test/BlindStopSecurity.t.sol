// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Vm} from "forge-std/Vm.sol";
import {TestFhevm, EncryptedInput, TypedValue} from "@fhevm/forge/TestFhevm.sol";
import {ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ConfidentialMarginToken} from "../src/ConfidentialMarginToken.sol";
import {BlindStopVault} from "../src/BlindStopVault.sol";
import {IAggregatorV3} from "../src/interfaces/IAggregatorV3.sol";

interface IAclView {
    function isAllowed(bytes32 handle, address account) external view returns (bool);
    function isAllowedForDecryption(bytes32 handle) external view returns (bool);
}

contract SecurityMockFeed is IAggregatorV3 {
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

/// @notice Adversarial Red-Team & Security Invariant test suite for BlindStopVault v2.
contract BlindStopSecurityTest is TestFhevm {
    ConfidentialMarginToken internal token;
    SecurityMockFeed internal bnbFeed;
    SecurityMockFeed internal btcFeed;
    SecurityMockFeed internal ethFeed;
    BlindStopVault internal vault;

    Account internal admin;
    Account internal trader;
    Account internal attacker;
    Account internal keeper;
    Account internal auditor;

    uint64 internal constant UNIT = 1_000_000;

    function setUp() public override {
        super.setUp();
        admin = makeAccount("secAdmin");
        trader = makeAccount("secTrader");
        attacker = makeAccount("secAttacker");
        keeper = makeAccount("secKeeper");
        auditor = makeAccount("secAuditor");

        bnbFeed = new SecurityMockFeed("BNB / USD", 600_00000000);
        btcFeed = new SecurityMockFeed("BTC / USD", 90_000_00000000);
        ethFeed = new SecurityMockFeed("ETH / USD", 3_000_00000000);

        token = new ConfidentialMarginToken();
        vault = new BlindStopVault(admin.addr, address(token), address(bnbFeed), address(btcFeed), address(ethFeed));

        vm.startPrank(admin.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));
        (externalEuint64 encLiq, bytes memory liqProof) = encryptUint64(50_000 * UNIT, address(vault), admin.addr);
        vault.depositLiquidity(encLiq, liqProof);
        vault.setAuditor(auditor.addr);
        vm.stopPrank();

        vm.prank(trader.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));

        vm.prank(attacker.addr);
        token.faucetAndAuthorize(address(vault), uint48(block.timestamp + 30 days));
    }

    function _openPos(
        Account memory who,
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
        EncryptedInput memory enc = encryptValues(vals, address(vault), who.addr);

        vm.prank(who.addr);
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

    function _decBool(ebool h, address target, Account memory acct) internal returns (bool) {
        return decrypt(h, target, acct.key);
    }

    function _decU64(euint64 h, address target, Account memory acct) internal returns (uint64) {
        return decrypt(h, target, acct.key);
    }

    /// @notice Proves non-triggered probe vs triggered settlement emit identical event count and topic signatures
    ///         (0-bit comparison-oracle leakage on-chain).
    function test_RedTeam_StopHuntProbe_IdenticalEventFootprint() public {
        uint256 posId = _openPos(trader, 0, "ZeroLeak", true, 2_000 * UNIT, 5, 57_000, 66_000);

        // 1. Non-triggered probe at $585
        bnbFeed.setPrice(585_00000000);
        vm.recordLogs();
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);
        Vm.Log[] memory probeLogs = vm.getRecordedLogs();

        // 2. Triggered SL settlement at $570
        bnbFeed.setPrice(570_00000000);
        vm.recordLogs();
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);
        Vm.Log[] memory settleLogs = vm.getRecordedLogs();

        // Both executions MUST emit the exact same number of logs and identical event signatures
        assertEq(probeLogs.length, settleLogs.length);
        for (uint256 i = 0; i < probeLogs.length; i++) {
            assertEq(probeLogs[i].emitter, settleLogs[i].emitter);
            assertEq(probeLogs[i].topics[0], settleLogs[i].topics[0]);
        }
    }

    /// @notice Proves replaying keeper settlement or voluntary close on an already-settled position pays 0 extra.
    function test_RedTeam_DoubleSettlementReplay_ZeroExtraPayout() public {
        uint256 posId = _openPos(trader, 0, "ReplayGuard", true, 2_000 * UNIT, 5, 57_000, 66_000);

        bnbFeed.setPrice(660_00000000); // +10% * 5x = +50% -> payout 3,000 cUSDC
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        uint64 balAfterFirst = _decU64(token.confidentialBalanceOf(trader.addr), address(token), trader);
        uint64 liqAfterFirst = _decU64(vault.getVaultLiquidity(), address(vault), admin);
        assertEq(balAfterFirst, 101_000 * UNIT);
        assertEq(liqAfterFirst, 49_000 * UNIT);

        // Replay keeper check AND voluntary close -> MUST NOT revert and MUST NOT drain extra funds
        vm.prank(attacker.addr);
        vault.checkAndSettlePosition(posId);
        vm.prank(trader.addr);
        vault.closePosition(posId);

        assertEq(_decU64(token.confidentialBalanceOf(trader.addr), address(token), trader), balAfterFirst);
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), admin), liqAfterFirst);
        assertEq(_decU64(vault.getTotalLockedMargin(), address(vault), admin), 0);
    }

    /// @notice Proves 10x Short liquidation wipeout pays 0 cUSDC and absorbs 100% margin into vault liquidity.
    function test_RedTeam_ShortLiquidationWipeout_ExactZeroPayout() public {
        uint256 posId = _openPos(trader, 0, "ShortLiq", false, 2_000 * UNIT, 10, 0, 0);

        // +12% rally to $672 -> 10x Short loss = 120% >= 100% margin -> full liquidation
        bnbFeed.setPrice(672_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout, ebool lastTrigger) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), trader));
        assertTrue(_decBool(lastTrigger, address(vault), trader));
        assertEq(_decU64(settledPayout, address(vault), trader), 0);

        // Solvency invariant: vault liquidity absorbs full 2,000 cUSDC margin -> 52,000 cUSDC
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), auditor), 52_000 * UNIT);
        assertEq(_decU64(vault.getTotalLockedMargin(), address(vault), auditor), 0);
    }

    /// @notice Proves out-of-bounds encrypted leverage (0 and 999) is clamped to [1, 20].
    function test_RedTeam_LeverageClamping_OutOfBoundsInputs() public {
        uint256 lowId = _openPos(trader, 0, "LowLev", true, 1_000 * UNIT, 0, 0, 0);
        uint256 highId = _openPos(trader, 0, "HighLev", true, 1_000 * UNIT, 999, 0, 0);

        (,, euint64 lowLev,,,,,) = vault.getPositionHandles(lowId);
        (,, euint64 highLev,,,,,) = vault.getPositionHandles(highId);

        assertEq(_decU64(lowLev, address(vault), trader), vault.MIN_LEVERAGE());
        assertEq(_decU64(highLev, address(vault), trader), vault.MAX_LEVERAGE());
    }

    /// @notice Proves extreme profit exceeding vault liquidity is capped at margin + _vaultLiquidity (no underflow).
    function test_RedTeam_ProfitCappedAtVaultLiquidity_SolvencyProtected() public {
        // Trader opens 20x Long with 5,000 cUSDC at $600 (notional 100,000)
        uint256 posId = _openPos(trader, 0, "MaxCap", true, 5_000 * UNIT, 20, 0, 0);

        // Price doubles to $1,200 -> rawPnl = 100,000 cUSDC > 50,000 vault liquidity
        bnbFeed.setPrice(1_200_00000000);
        vm.prank(trader.addr);
        vault.closePosition(posId);

        (,,,,,, euint64 settledPayout,) = vault.getPositionHandles(posId);
        // Capped at margin (5,000) + vaultLiquidity (50,000) = 55,000 cUSDC
        assertEq(_decU64(settledPayout, address(vault), trader), 55_000 * UNIT);
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), admin), 0);
        assertEq(_decU64(vault.getTotalLockedMargin(), address(vault), admin), 0);
    }

    /// @notice Proves unauthorized callers revert on all privileged & trader-only entrypoints, and invalid feeds revert.
    function test_RedTeam_UnauthorizedAccessAndOracleGuards() public {
        uint256 posId = _openPos(trader, 0, "AuthGuard", true, 1_000 * UNIT, 3, 57_000, 66_000);

        // Attacker cannot call admin functions
        vm.startPrank(attacker.addr);
        vm.expectRevert(BlindStopVault.OnlyAdmin.selector);
        vault.setAuditor(attacker.addr);

        vm.expectRevert(BlindStopVault.OnlyAdmin.selector);
        vault.transferAdmin(attacker.addr);

        vm.expectRevert(BlindStopVault.OnlyAdmin.selector);
        vault.addMarket("FAKE-PERP", address(bnbFeed));

        // Attacker cannot close or grant auditor access on trader's position
        vm.expectRevert(BlindStopVault.OnlyTrader.selector);
        vault.closePosition(posId);

        vm.expectRevert(BlindStopVault.OnlyTrader.selector);
        vault.grantAuditorAccess(posId);

        // Attacker cannot add margin to trader's position
        (externalEuint64 encExtra, bytes memory proof) = encryptUint64(100 * UNIT, address(vault), attacker.addr);
        vm.expectRevert(BlindStopVault.OnlyTrader.selector);
        vault.addConfidentialMargin(posId, encExtra, proof);
        vm.stopPrank();

        // Non-existent position reverts
        vm.expectRevert(BlindStopVault.PositionNotFound.selector);
        vault.checkAndSettlePosition(999);

        // Zero or negative Chainlink price reverts
        bnbFeed.setPrice(0);
        vm.expectRevert(BlindStopVault.InvalidOraclePrice.selector);
        vault.getOraclePriceCents(0);

        bnbFeed.setPrice(-100);
        vm.expectRevert(BlindStopVault.InvalidOraclePrice.selector);
        vault.getOraclePriceCents(0);
    }

    /// @notice Proves auditor has NO ACL on individual position handles until explicitly granted by trader/admin,
    ///         and proves ZERO handles are ever marked publicly decryptable (`isAllowedForDecryption == false`).
    function test_RedTeam_SelectiveAuditorACL_IsolatedByDefault() public {
        IAclView acl = IAclView(0x50157CFfD6bBFA2DECe204a89ec419c23ef5755D);
        uint256 posId = _openPos(trader, 0, "ACLCheck", true, 1_000 * UNIT, 4, 57_000, 66_000);

        (ebool isLong, euint64 margin,, euint64 sl, euint64 tp, ebool isActive, euint64 payout, ebool trigger) =
            vault.getPositionHandles(posId);
        (euint64 liq, euint64 locked) = vault.getProtocolSolvencyHandles();

        // Aggregate solvency IS allowed for auditor, individual position handles are NOT
        assertTrue(acl.isAllowed(euint64.unwrap(liq), auditor.addr));
        assertTrue(acl.isAllowed(euint64.unwrap(locked), auditor.addr));
        assertFalse(acl.isAllowed(ebool.unwrap(isLong), auditor.addr));
        assertFalse(acl.isAllowed(euint64.unwrap(margin), auditor.addr));
        assertFalse(acl.isAllowed(euint64.unwrap(sl), auditor.addr));
        assertFalse(acl.isAllowed(euint64.unwrap(tp), auditor.addr));

        // Attacker is allowed on NOTHING
        assertFalse(acl.isAllowed(euint64.unwrap(liq), attacker.addr));
        assertFalse(acl.isAllowed(euint64.unwrap(margin), attacker.addr));

        // Zero handles are publicly decryptable before OR after keeper settlement
        assertFalse(acl.isAllowedForDecryption(ebool.unwrap(isLong)));
        assertFalse(acl.isAllowedForDecryption(euint64.unwrap(margin)));
        assertFalse(acl.isAllowedForDecryption(euint64.unwrap(sl)));
        assertFalse(acl.isAllowedForDecryption(euint64.unwrap(tp)));
        assertFalse(acl.isAllowedForDecryption(ebool.unwrap(isActive)));
        assertFalse(acl.isAllowedForDecryption(euint64.unwrap(payout)));
        assertFalse(acl.isAllowedForDecryption(ebool.unwrap(trigger)));
        assertFalse(acl.isAllowedForDecryption(euint64.unwrap(liq)));
        assertFalse(acl.isAllowedForDecryption(euint64.unwrap(locked)));

        // After trader grants selective access, auditor gains read-only ACL on this position only
        vm.prank(trader.addr);
        vault.grantAuditorAccess(posId);
        assertTrue(acl.isAllowed(ebool.unwrap(isLong), auditor.addr));
        assertTrue(acl.isAllowed(euint64.unwrap(margin), auditor.addr));
        assertTrue(acl.isAllowed(euint64.unwrap(sl), auditor.addr));
        assertTrue(acl.isAllowed(euint64.unwrap(tp), auditor.addr));

        // Trigger SL settlement and re-verify zero public decryption flags
        bnbFeed.setPrice(570_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);
        (,,,,, ebool activeAfter, euint64 payoutAfter, ebool triggerAfter) = vault.getPositionHandles(posId);
        assertFalse(acl.isAllowedForDecryption(ebool.unwrap(activeAfter)));
        assertFalse(acl.isAllowedForDecryption(euint64.unwrap(payoutAfter)));
        assertFalse(acl.isAllowedForDecryption(ebool.unwrap(triggerAfter)));
    }

    /// @notice Proves opening with 0 encrypted margin marks position inactive and cannot extract vault funds.
    function test_RedTeam_ZeroMarginOpen_InactivePosition() public {
        uint256 posId = _openPos(trader, 0, "ZeroMargin", true, 0, 10, 0, 60_500);

        (,,,,, ebool isActive,,) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), trader));

        bnbFeed.setPrice(700_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,,, euint64 settledPayout,) = vault.getPositionHandles(posId);
        assertEq(_decU64(settledPayout, address(vault), trader), 0);
        assertEq(_decU64(vault.getVaultLiquidity(), address(vault), admin), 50_000 * UNIT);
    }

    /// @notice Proves SL=0 and TP=0 disable automated SL/TP triggers without false triggers.
    function test_RedTeam_DisabledSLTP_NeverFalseTriggers() public {
        uint256 posId = _openPos(trader, 0, "NoSLTP", true, 2_000 * UNIT, 2, 0, 0);

        // +30% rally and -20% dip (2x leverage -> -40% loss, not liquidated) should both keep position active
        bnbFeed.setPrice(780_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);
        (,,,,, ebool activeAfterRally,,) = vault.getPositionHandles(posId);
        assertTrue(_decBool(activeAfterRally, address(vault), trader));

        bnbFeed.setPrice(480_00000000);
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);
        (,,,,, ebool activeAfterDip,,) = vault.getPositionHandles(posId);
        assertTrue(_decBool(activeAfterDip, address(vault), trader));
    }

    /// @notice Proves admin can dynamically register a 4th Chainlink market (SOL-PERP) and settle accurately.
    function test_RedTeam_DynamicMarketRegistration_SOLPerp() public {
        SecurityMockFeed solFeed = new SecurityMockFeed("SOL / USD", 150_00000000);

        vm.prank(admin.addr);
        uint8 solId = vault.addMarket("SOL-PERP", address(solFeed));
        assertEq(solId, 3);
        assertEq(vault.getOraclePriceCents(solId), 15_000);

        uint256 posId = _openPos(trader, solId, "SOL-Long", true, 1_000 * UNIT, 5, 13_500, 16_500);
        solFeed.setPrice(165_00000000); // +10% * 5x = +50% -> payout 1,500 cUSDC
        vm.prank(keeper.addr);
        vault.checkAndSettlePosition(posId);

        (,,,,, ebool isActive, euint64 settledPayout,) = vault.getPositionHandles(posId);
        assertFalse(_decBool(isActive, address(vault), trader));
        assertEq(_decU64(settledPayout, address(vault), trader), 1_500 * UNIT);
    }
}
