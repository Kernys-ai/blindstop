// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Test} from "forge-std/Test.sol";
import {BlindStopVault} from "../src/BlindStopVault.sol";
import {IERC7984} from "../src/interfaces/IERC7984.sol";

interface IERC7984Metadata is IERC7984 {
    function name() external view returns (string memory);
    function symbol() external view returns (string memory);
    function decimals() external view returns (uint8);
}

/// @title OfficialZamaBscForkTest
/// @notice Verifies drop-in compatibility of BlindStopVault v2 with Zama's official
///         BSC Testnet cUSDCMock (ERC-7984) and live Chainlink BNB/BTC/ETH price feeds.
contract OfficialZamaBscForkTest is Test {
    address constant ZAMA_OFFICIAL_CUSDC_MOCK = 0xbD875FBC6048461f703691793049Da082CeF9e78;
    address constant BSC_CHAINLINK_BNB_USD = 0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526;
    address constant BSC_CHAINLINK_BTC_USD = 0x5741306c21795FdCBb9b265Ea0255F499DFe515C;
    address constant BSC_CHAINLINK_ETH_USD = 0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7;

    function test_DropInCompatibleWithOfficialZamaCUSDCMockOnBscFork() public {
        // Runs against live BSC Testnet fork when --fork-url is provided; skips cleanly in offline local mode
        if (ZAMA_OFFICIAL_CUSDC_MOCK.code.length == 0) {
            return;
        }

        IERC7984Metadata cusdc = IERC7984Metadata(ZAMA_OFFICIAL_CUSDC_MOCK);
        assertEq(cusdc.decimals(), 6, "Zama cUSDCMock must use 6 decimals");
        assertEq(keccak256(bytes(cusdc.symbol())), keccak256(bytes("cUSDCMock")));

        BlindStopVault vault = new BlindStopVault(
            address(this),
            ZAMA_OFFICIAL_CUSDC_MOCK,
            BSC_CHAINLINK_BNB_USD,
            BSC_CHAINLINK_BTC_USD,
            BSC_CHAINLINK_ETH_USD
        );

        assertEq(address(vault.collateralToken()), ZAMA_OFFICIAL_CUSDC_MOCK);
        assertEq(vault.confidentialProtocolId(), 10001, "Must bind to Zama BSC Testnet Protocol ID 10001");
        assertGt(vault.getOraclePriceCents(0), 0, "Live BNB/USD feed");
        assertGt(vault.getOraclePriceCents(1), 0, "Live BTC/USD feed");
        assertGt(vault.getOraclePriceCents(2), 0, "Live ETH/USD feed");

        // Verify standard ERC-7984 operator hook works on official Zama cUSDCMock
        assertFalse(cusdc.isOperator(address(this), address(vault)));
    }
}
