// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {ConfidentialMarginToken} from "../src/ConfidentialMarginToken.sol";
import {CipherPerpVault} from "../src/CipherPerpVault.sol";

/// @notice Deploys ConfidentialMarginToken (ERC-7984) and CipherPerpVault on BNB Smart Chain Testnet.
/// @dev Uses real Chainlink BNB/USD feed on BSC Testnet: 0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526.
contract DeployCipherPerp is Script {
    address public constant BSC_TESTNET_BNB_USD_FEED = 0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526;

    function run() external returns (ConfidentialMarginToken token, CipherPerpVault vault) {
        address initialAdmin = vm.envOr("INITIAL_ADMIN", msg.sender);
        address priceFeed = vm.envOr("CHAINLINK_PRICE_FEED", BSC_TESTNET_BNB_USD_FEED);

        vm.startBroadcast();
        token = new ConfidentialMarginToken();
        vault = new CipherPerpVault(initialAdmin, address(token), priceFeed);
        vm.stopBroadcast();

        console2.log("ConfidentialMarginToken (ERC-7984 cUSDC):", address(token));
        console2.log("CipherPerpVault:", address(vault));
        console2.log("Chainlink BNB/USD Feed:", priceFeed);
        console2.log("Initial Admin:", initialAdmin);
    }
}
