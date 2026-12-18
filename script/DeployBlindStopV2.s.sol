// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {BlindStopVault} from "../src/BlindStopVault.sol";

/// @notice Deploys BlindStopVault v2 using our live ERC-7984 cUSDC token + live BSC Testnet Chainlink feeds.
contract DeployBlindStopV2 is Script {
    address public constant DEPLOYED_ERC7984_CUSDC = 0x9be86C689E2a8770622F5093866B2358c1CffdFd;
    address public constant ZAMA_OFFICIAL_CUSDC_MOCK = 0xbD875FBC6048461f703691793049Da082CeF9e78;
    address public constant BSC_TESTNET_BNB_USD = 0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526;
    address public constant BSC_TESTNET_BTC_USD = 0x5741306c21795FdCBb9b265Ea0255F499DFe515C;
    address public constant BSC_TESTNET_ETH_USD = 0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7;

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);
        bool useOfficial = vm.envOr("USE_OFFICIAL_ZAMA_CUSDC", false);
        address collateral = useOfficial ? ZAMA_OFFICIAL_CUSDC_MOCK : DEPLOYED_ERC7984_CUSDC;

        vm.startBroadcast(pk);
        BlindStopVault vault = new BlindStopVault(
            deployer, collateral, BSC_TESTNET_BNB_USD, BSC_TESTNET_BTC_USD, BSC_TESTNET_ETH_USD
        );
        vm.stopBroadcast();

        console2.log("Deployer / Admin:", deployer);
        console2.log("ERC-7984 Collateral Token:", collateral);
        console2.log("BlindStopVault v2:", address(vault));
        console2.log("BNB/USD Feed:", BSC_TESTNET_BNB_USD, "Cents:", vault.getOraclePriceCents(0));
        console2.log("BTC/USD Feed:", BSC_TESTNET_BTC_USD, "Cents:", vault.getOraclePriceCents(1));
        console2.log("ETH/USD Feed:", BSC_TESTNET_ETH_USD, "Cents:", vault.getOraclePriceCents(2));
    }
}
