<p align="center">
  <img src="web/public/favicon.svg" alt="BlindStop Precision Eclipse Cut Logo" width="84" height="84" />
</p>

<h1 align="center">BlindStop v2</h1>

<p align="center">
  <strong>Stop-Hunt-Proof Confidential Perpetual Vault on BNB Chain (Zama FHEVM + ERC-7984 + Chainlink)</strong>
</p>

<p align="center">
  <a href="https://blindstop-chi.vercel.app"><strong>Live Interactive Demo</strong></a> ·
  <a href="https://testnet.bscscan.com/address/0xc57A088E1C394C19b92ab809444Db33FB8eFD021"><strong>1-Click Vault (BscScan)</strong></a> ·
  <a href="https://testnet.bscscan.com/address/0x36F857a093E5a07d9269A6E4e36f797C7DD057db"><strong>Official cUSDCMock Vault</strong></a> ·
  <a href="THREAT_MODEL.md"><strong>Threat Model</strong></a> ·
  <a href="EVALUATION.md"><strong>Judge Guide</strong></a>
</p>

> **Hide your stop-loss from the chain.**  
> Built for the **BNB Privacy Hackathon — Zama Track (Confidential Onchain Finance)** on **BNB Smart Chain Testnet (Chain ID 97)**.
>
> - **Live Demo**: [https://blindstop-chi.vercel.app](https://blindstop-chi.vercel.app) *(Simulator + 1-Click MEV Stop-Hunt Compare + BSC Testnet Live MetaMask EIP-712)*
> - **Privacy Guarantee**: `21` distinct Zama FHE operators · **`0` calls to `makePubliclyDecryptable`** · Branchless `FHE.select` settlement · `20/20` live BSC Testnet transactions verified across both vaults · `3/3` Sourcify Full Match · `Slither 0 High`

---

## Why BlindStop Exists

On public on-chain perpetual exchanges (such as PancakeSwap Perpetuals, Aster, or Hyperliquid), every trader's **direction, leverage, margin, stop-loss, take-profit, and liquidation price** are readable on-chain. MEV searchers and large players routinely **stop-hunt** visible clusters — pushing price just enough to trigger cascading liquidations and stop-losses before reversing.

**BlindStop v2** eliminates on-chain stop-hunting using **Zama FHEVM (`@fhevm/solidity 0.14.9`)**, **ERC-7984 confidential collateral**, and **3 live Chainlink AggregatorV3 price feeds** on BNB Smart Chain Testnet:

- **Full Confidential Perpetuals**: Direction (`isLong`), collateral margin, leverage (`1x–10x`), stop-loss, take-profit, active state, settled payout, and trigger status are all stored and evaluated as Zama FHE ciphertexts (`ebool`, `euint64`).
- **Zero Public Decryption (`makePubliclyDecryptable` = 0 calls)**: Unlike naive designs that publicly decrypt per-order trigger checks (leaking stops via binary-search probing) or publicly unwrap epoch aggregates, BlindStop evaluates SL/TP/liquidation branchlessly via `FHE.select` and settles **100% inside ERC-7984 `confidentialTransfer`**. A failed keeper probe succeeds without reverting and executes an encrypted `0` payout — leaking **0 bits** on BscScan.
- **3 Live Decentralized Markets**: Real Chainlink `AggregatorV3Interface` feeds for **BNB/USD**, **BTC/USD**, and **ETH/USD** with staleness protection (no admin-pushed mock oracle).
- **Dual-Vault Mainnet Readiness**: Deployed both with a 1-click faucet ERC-7984 `cUSDC` vault for instant judge testing **and** a drop-in vault backed directly by **Zama's Official BSC Testnet `cUSDCMock` (`0xbD875FBC6048461f703691793049Da082CeF9e78`)**.
- **Selective Auditor ACL & Aggregate Solvency**: Traders can grant position-level read ACL (`grantAuditorAccess`), while designated risk auditors and admins can decrypt aggregate `_vaultLiquidity` and `_totalLockedMargin` handles without seeing individual trader stops.
- **Sourcify Full-Match Verified**: All 3 deployed contracts are **creation + runtime Full-Match verified** on Sourcify (`chainId: 97`).

---

## Architecture

```text
Trader (Browser + MetaMask)
  │  @zama-fhe/sdk v3 (3.9.2) — local FHE encryption + EIP-712 user decryption
  ▼
BlindStopVault v2 (Solidity 0.8.27 · @fhevm/solidity 0.14.9 · ZamaBscConfig)
  ├── Collateral: ERC-7984 Confidential Margin Token (1-Click cUSDC  OR  Official Zama cUSDCMock)
  ├── Oracles:    Live Chainlink AggregatorV3 (BNB/USD · BTC/USD · ETH/USD)
  ├── Encrypted State per Position:
  │     ebool  isLong, isActive, lastTriggerStatus
  │     euint64 margin, leverage, stopLossPriceCents, takeProfitPriceCents, settledPayout
  ├── Branchless Settlement (ZERO makePubliclyDecryptable calls):
  │     hitSL / hitTP / isLiquidated  ──►  shouldSettle = FHE.and(isActive, hit)
  │     payout = FHE.select(shouldSettle, rawPayout, 0)
  │     ERC-7984 confidentialTransfer(trader, payout)   // 0 on non-trigger probe!
  ├── Selective Compliance:
  │     grantAuditorAccess(positionId)  ·  getProtocolSolvencyHandles()
  └── Indexing: Goldsky Zama Confidential Transfer Pipeline (goldsky/)
```

---

## Deployed & Verified Contracts (BSC Testnet · Chain ID 97)

| Contract | Address | Source Verification (Sourcify) | BscScan |
| --- | --- | --- | --- |
| **BlindStopVault v2 (1-Click Vault)** | `0xc57A088E1C394C19b92ab809444Db33FB8eFD021` | [Full Match](https://repo.sourcify.dev/97/0xc57A088E1C394C19b92ab809444Db33FB8eFD021) | [BscScan](https://testnet.bscscan.com/address/0xc57A088E1C394C19b92ab809444Db33FB8eFD021) |
| **BlindStopVault v2 (Official Zama `cUSDCMock`)** | `0x36F857a093E5a07d9269A6E4e36f797C7DD057db` | [Full Match](https://repo.sourcify.dev/97/0x36F857a093E5a07d9269A6E4e36f797C7DD057db) | [BscScan](https://testnet.bscscan.com/address/0x36F857a093E5a07d9269A6E4e36f797C7DD057db) |
| **ConfidentialMarginToken (`cUSDC` ERC-7984)** | `0x9be86C689E2a8770622F5093866B2358c1CffdFd` | [Full Match](https://repo.sourcify.dev/97/0x9be86C689E2a8770622F5093866B2358c1CffdFd) | [BscScan](https://testnet.bscscan.com/address/0x9be86C689E2a8770622F5093866B2358c1CffdFd) |
| **Zama Official `cUSDCMock`** | `0xbD875FBC6048461f703691793049Da082CeF9e78` | Official Zama Registry | [BscScan](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |
| **Chainlink BNB/USD** | `0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526` | Live Feed | [BscScan](https://testnet.bscscan.com/address/0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526) |
| **Chainlink BTC/USD** | `0x5741306c21795FdCBb9b265Ea0255F499DFe515C` | Live Feed | [BscScan](https://testnet.bscscan.com/address/0x5741306c21795FdCBb9b265Ea0255F499DFe515C) |
| **Chainlink ETH/USD** | `0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7` | Live Feed | [BscScan](https://testnet.bscscan.com/address/0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7) |

---

## Live On-Chain E2E Proof (20/20 BSC Testnet Transactions · Both Vaults)

Full transaction receipts are indexed in [`web/src/e2eProof.json`](web/src/e2eProof.json). Key highlights:

| Step | Action | BSC Testnet Tx |
| --- | --- | --- |
| `v2-2` | Deposit 50,000 Encrypted `cUSDC` LP Liquidity (1-Click Vault) | [0x8cbd...e505](https://testnet.bscscan.com/tx/0x8cbd8b389f0cbe541e6195c260f6af486934b8798fa068591749919c72d5e505) |
| `v2-6` | Open Encrypted 5x BNB-PERP Long (Dir/Margin/Lev/SL/TP Shielded) | [0x8352...8f62](https://testnet.bscscan.com/tx/0x835292ed775f422715a89f5fcafa31957160fa76a36ff348d4348a17a3ac8f62) |
| `v2-7` | `updateShieldedOrders` (Update Encrypted SL/TP Without Leakage) | [0x3c5d...d69e](https://testnet.bscscan.com/tx/0x3c5d6501bdaf49651f8ea5e1dbccb509f3e9c7e051d1518461aab9d47636d69e) |
| `v2-8` | `addConfidentialMargin` (+500 Encrypted `cUSDC` Top-Up) | [0x0880...0e21](https://testnet.bscscan.com/tx/0x0880f4d166b67a1bbd9f310f49126bd75a8f0d612689ede054fd8dfa5e750e21) |
| `v2-9` | `grantAuditorAccess` (Selective Auditor ACL on Position #1) | [0x990f...bd8](https://testnet.bscscan.com/tx/0x990f8459a182521f20a4ec928c11485f25b38aad1c1993229296a48b2d978bd8) |
| `v2-10` | **Zero-Leakage Batch Keeper Probe (Not Triggered → Encrypted `0` Payout)** | [0x6926...b711](https://testnet.bscscan.com/tx/0x692637c9910a5e6f538e8e6ee4192e7877b572492b8c5277562267076590b711) |
| `v2-11` | Open Encrypted 3x BTC-PERP Long (#2 · Multi-Market) | [0x43ee...90c9](https://testnet.bscscan.com/tx/0x43eeaf64d1cfd1852e3447352a0f33d305ccb8d851bed8696e8b6b549de090c9) |
| `v2-12` | **Live TP Trigger Settlement (`1,000 cUSDC` Payout · EIP-712 Decrypted)** | [0x6f6b...aad4](https://testnet.bscscan.com/tx/0x6f6b3312aa324d25a6cf1794c1f8ed349295fa5e38e84e7efdf7a1aafcddaad4) |
| `v2-13` | Deploy BlindStopVault v2 with Zama Official `cUSDCMock` | [0x2681...443a](https://testnet.bscscan.com/tx/0x268111d2217213a170aba4cab5d292210077bcb4a7a36fe7771fa680bbd5443a) |
| `off-3` | Wrap 10,000 `USDCMock` → **Official Zama `cUSDCMock` (ERC-7984)** | [0xd5a0...b4e2](https://testnet.bscscan.com/tx/0xd5a00da3184cdc9a96a81b77632ecddf74dc8a8e5170c3b91204d3697b18b4e2) |
| `off-5` | Deposit 5,000 Encrypted **Official `cUSDCMock`** LP Liquidity | [0xa09a...86e4](https://testnet.bscscan.com/tx/0xa09aa5dfe89be9de734aedcf8a8de6469cebcf12023a85dd6f366ac3e02a86e4) |
| `off-6` | Open Encrypted 3x BNB-PERP Long on **Official `cUSDCMock` Vault** (#1) | [0x99b8...a176](https://testnet.bscscan.com/tx/0x99b82b1847a4b8aa109ed1dd73cf357c763894cd1acb661169d57d54b90ba176) |
| `off-7` | **Live TP Settlement on Official `cUSDCMock` (`1,000 cUSDCMock` EIP-712 Decrypted)** | [0x9364...4d49](https://testnet.bscscan.com/tx/0x93647c75b92b11ea004094714e462ac74ebbeec71fffdf952d4dfe0bb6e44d49) |

> Compare `v2-10` (non-triggered probe) and `v2-12` (live TP trigger) on BscScan: both succeed with `ConfidentialTransfer` and identical event structure — an outside observer cannot distinguish which call actually settled a position.

---

## Repository Structure

```text
src/
  BlindStopVault.sol              # Core v2 multi-market confidential perpetual vault (501 LOC)
  ConfidentialMarginToken.sol     # ERC-7984 confidential cUSDC token for 1-click testnet UX
  interfaces/                     # IAggregatorV3.sol, IERC7984.sol
script/
  DeployBlindStopV2.s.sol         # Supports both 1-click cUSDC & USE_OFFICIAL_ZAMA_CUSDC=true
test/
  BlindStopVault.t.sol            # 10/10 FHEVM functional tests (multi-market, SL/TP, batch keeper, ACL)
  BlindStopSecurity.t.sol         # 10/10 Red-Team & security invariant tests (0-leak event footprint, ACL, replay, solvency)
  OfficialZamaBscFork.t.sol       # BSC Testnet fork test against Zama Official cUSDCMock
goldsky/
  blindstop-zama-pipeline.yaml    # Goldsky indexer pipeline for chain 97 ERC-7984 events
  schema.sql                      # Analytics schema classifying probes vs settlements
web/
  src/App.jsx                     # Pro BNB Dark/Gold Perp Terminal (Simulator + Live Mode + Dual Vault Switcher)
  src/cipherPerpClient.js         # @zama-fhe/sdk v3 encryption, EIP-712 decryption, viem + MetaMask SDK
  src/e2eProof.json               # Indexed BSC Testnet receipts
  scripts/                        # Live BSC Testnet bootstrap & E2E verification scripts
```

---

## Quickstart

### 1. Run Foundry FHEVM Test Suites (20/20 Passing) & BSC Testnet Fork Test
```bash
forge soldeer install
# Core functional (10/10) + Red-Team & Security Invariants (10/10)
forge test --match-path "test/BlindStop*.t.sol" -vv
# Official Zama cUSDCMock BSC Testnet fork test
forge test --match-path test/OfficialZamaBscFork.t.sol --fork-url https://data-seed-prebsc-1-s1.bnbchain.org:8545 -vv
```

### 2. Security Verification (Slither Static Analysis & Function Coverage)
- **Slither `0.11.6` Static Analysis** (`src/BlindStopVault.sol`, `src/ConfidentialMarginToken.sol`): **0 High / 0 Critical** findings (`slither . --filter-paths "lib/|test/|script/|src/CipherPerpVault.sol"`). All Medium alerts are FHEVM coprocessor false positives (`unused-return` on `FHE.allow*` handles and `reentrancy-no-eth` on trusted Zama `FHE.*` host calls).
- **Function Coverage**: **16/18 external/public functions (100% / 12 of 12 state-changing functions)** in `BlindStopVault.sol` are directly exercised across the 20/20 Foundry functional + Red-Team test suite *(note: `forge coverage` line instrumentation is currently incompatible with `@fhevm-forge-0.14.1` host library stack depth under Solc 0.8.27 `--ir-minimum`)*.

### 3. Run the Frontend Locally
```bash
cd web
npm install
npm run dev
```
- **Simulator Mode & 1-Click MEV Stop-Hunt Compare** work immediately with zero wallet setup (interactive OHLC chart, side-by-side Public Perp vs. BlindStop FHE stop-hunt replay, Ciphertext Inspector).
- **BSC Testnet Live Mode** connects MetaMask (injected / EIP-6963 / MetaMask SDK), supports switching between **1-Click Vault** and **Official Zama `cUSDCMock` Vault**, and runs real FHE encryption, on-chain transactions, and EIP-712 user decryption.

---

## Additional Documentation

- [`THREAT_MODEL.md`](THREAT_MODEL.md) — Cryptographic privacy guarantees, comparison-oracle defense, ACL matrix, and known limitations.
- [`EVALUATION.md`](EVALUATION.md) — 5-minute judge verification guide mapped directly to Zama's judging criteria.

---

## License

Released under the [MIT License](LICENSE).
