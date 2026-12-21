# BlindStop v2 — 5-Minute Judge Verification Guide

This guide maps **BlindStop v2** directly to the **Zama Track (Confidential Onchain Finance on BNB Chain)** judging criteria so judges can verify every claim on-chain in under 5 minutes.

---

## 1. Alignment with Zama Judging Criteria

| Judging Criterion | How BlindStop v2 Satisfies It | Verification Link |
| --- | --- | --- |
| **1. Confidentiality is Essential** *(Does the app break if made public?)* | On public perp DEXs, visible stop-losses and liquidations are directly MEV stop-hunted. BlindStop encrypts direction, margin, leverage, SL, TP, active state, and payout end-to-end. | [`src/BlindStopVault.sol`](src/BlindStopVault.sol) |
| **2. Clear Privacy & Threat Model** *(What is encrypted, who decrypts, zero side-channel leak)* | **Zero `makePubliclyDecryptable` calls**; branchless `FHE.select` settlement returns encrypted `0` on failed probes; explicit Trader / Auditor / Admin ACL matrix. | [`THREAT_MODEL.md`](THREAT_MODEL.md) |
| **3. Working BSC Testnet Deployment & E2E** *(Real FHEVM + ERC-7984 + live tx receipts)* | **20/20 verified BSC Testnet transactions across BOTH vaults**: 13/13 on 1-Click Vault + 7/7 live E2E on **Official Zama `cUSDCMock` Vault** (mint → wrap → LP deposit → 3x BNB open → live TP payout `1,000 cUSDCMock` EIP-712 decrypted). | [`web/src/e2eProof.json`](web/src/e2eProof.json) · [Official TP Tx](https://testnet.bscscan.com/tx/0x93647c75b92b11ea004094714e462ac74ebbeec71fffdf952d4dfe0bb6e44d49) |
| **4. Mainnet Readiness** *(Official Zama stack, decentralized oracles, verified source)* | `@fhevm/solidity 0.14.9` + `@zama-fhe/sdk 3.9.2` + **Official Zama `cUSDCMock` (`0xbD87...9e78`) live vault** + **3 live Chainlink feeds** (BNB/BTC/ETH) + **Sourcify Full Match** on all 3 contracts + Goldsky pipeline. | [Sourcify Vault](https://repo.sourcify.dev/97/0xc57A088E1C394C19b92ab809444Db33FB8eFD021) · [Official Vault](https://repo.sourcify.dev/97/0x36F857a093E5a07d9269A6E4e36f797C7DD057db) |
| **5. Product UX & Accessibility** *(Usable with or without testnet wallet)* | BNB Dark/Gold pro perp terminal with live OHLC chart, zero-wallet interactive Simulator, and 1-click BSC Testnet Live mode (with 1-Click Vault ↔ Official Zama `cUSDCMock` switcher). | [`web/src/App.jsx`](web/src/App.jsx) |

---

## 2. Five-Minute On-Chain Verification Steps

### Step 1 — Verify Zero-Leakage Probe vs. Live TP Payout on BscScan (60 sec)
Open both transactions side-by-side:
- **Non-Triggered Probe (`v2-10`)**: [0x692637c9...6590b711](https://testnet.bscscan.com/tx/0x692637c9910a5e6f538e8e6ee4192e7877b572492b8c5277562267076590b711)
- **Live TP Trigger Payout (`v2-12`)**: [0x6f6b3312...fcddaad4](https://testnet.bscscan.com/tx/0x6f6b3312aa324d25a6cf1794c1f8ed349295fa5e38e84e7efdf7a1aafcddaad4)

**What to observe**:
- Both calls succeed (`Status: Success`) with similar gas (`1.61M` vs `1.48M`).
- Both emit `ConfidentialTransfer` and `BatchKeeperSettlementChecked`.
- Neither leaks direction, margin, stop-loss, take-profit, trigger boolean, or payout amount.
- When decrypted by the trader via EIP-712 (`@zama-fhe/sdk` v3), Position #2 in `v2-12` confirmed: `isLong: true`, `marginUsdc: 1000`, `leverage: 3`, `isActive: false`, `settledPayoutUsdc: 1000`, `lastTriggerStatus: true`.

### Step 2 — Verify Sourcify Full-Match Source Code (30 sec)
All 3 deployed contracts match both **creation** and **runtime** bytecode on Sourcify (`chainId: 97`):
- BlindStopVault v2 (1-Click): https://repo.sourcify.dev/97/0xc57A088E1C394C19b92ab809444Db33FB8eFD021
- BlindStopVault v2 (Official Zama `cUSDCMock`): https://repo.sourcify.dev/97/0x36F857a093E5a07d9269A6E4e36f797C7DD057db
- ConfidentialMarginToken (`cUSDC`): https://repo.sourcify.dev/97/0x9be86C689E2a8770622F5093866B2358c1CffdFd

### Step 3 — Confirm Zero `makePubliclyDecryptable` Calls in Solidity (15 sec)
```bash
grep -rn "makePubliclyDecryptable" src/
# Expected output: (no matches)
```

### Step 4 — Verify Official Zama `cUSDCMock` + Live Chainlink Feeds via `cast` (30 sec)
```bash
# Official Zama cUSDCMock wired into BlindStopVault v2
cast call 0x36F857a093E5a07d9269A6E4e36f797C7DD057db "collateralToken()(address)" \
  --rpc-url https://data-seed-prebsc-1-s1.bnbchain.org:8545
# Expected: 0xbD875FBC6048461f703691793049Da082CeF9e78

# Live Chainlink BNB/USD price in cents (Market 0)
cast call 0x36F857a093E5a07d9269A6E4e36f797C7DD057db "getOraclePriceCents(uint8)(uint64)" 0 \
  --rpc-url https://data-seed-prebsc-1-s1.bnbchain.org:8545
```

### Step 5 — Run Foundry FHEVM Functional + Red-Team Security Suite (20/20 Passing) & Fork Test
```bash
# 10/10 Functional + 10/10 Red-Team Security Invariants:
#   - Identical event footprint (non-triggered probe vs triggered SL settlement)
#   - acl.isAllowedForDecryption(handle) == false across all handles before & after settlement
#   - Selective auditor ACL isolation, double-settlement replay guard, short liquidation,
#     leverage clamping [1, 20], vault liquidity payout cap, unauthorized access & oracle guards
forge test --match-path "test/BlindStop*.t.sol" -vv

# Official Zama cUSDCMock BSC Testnet fork compatibility
forge test --match-path test/OfficialZamaBscFork.t.sol \
  --fork-url https://data-seed-prebsc-1-s1.bnbchain.org:8545 -vv
```

### Step 6 — Static Analysis (Slither `0.11.6`) & Function Coverage Summary
```bash
slither . --filter-paths "lib/|test/|script/|src/CipherPerpVault.sol"
```

| Verification Dimension | Verified Result | Notes |
| --- | --- | --- |
| **Slither High / Critical** | **0 High · 0 Critical** | Verified on `BlindStopVault.sol` & `ConfidentialMarginToken.sol` with Slither `0.11.6` |
| **Slither Medium (Triaged)** | **0 exploitable** *(55 FHEVM false positives)* | `49` `unused-return` on `FHE.allow*` / ERC-7984 return handles; `6` `reentrancy-no-eth` on trusted Zama `FHE.*` coprocessor calls |
| **Slither Low / Info** | `7 Low` · `2 Info` | Bounded `MAX_BATCH_SIZE = 12` keeper loop, intentional `setAuditor(address(0))` disable option, ERC-7984 `isOperator` expiry timestamp |
| **Function Test Coverage** | **16/18 external/public (100% / 12 of 12 state-changing)** | Only 2 pure view getters (`getTraderPositions`, `getPositionMetadata`) uncalled in Foundry tests; `forge coverage` line-mode hits a known `@fhevm-forge-0.14.1` Yul stack-depth limit under `--ir-minimum` |
