// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @title IAggregatorV3
/// @notice Minimal Chainlink AggregatorV3Interface for BNB/USD price feed on BNB Smart Chain.
interface IAggregatorV3 {
    function decimals() external view returns (uint8);
    function description() external view returns (string memory);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}
