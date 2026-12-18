# BlindStop v2 — Security & Privacy Threat Model

This document defines what BlindStop encrypts, who can decrypt each ciphertext handle, how BlindStop prevents on-chain comparison-oracle stop-hunting, and what limitations remain before mainnet launch.

---

## 1. Data Classification (Encrypted vs. Public)

| Field | On-Chain Type | Visibility | Rationale |
| --- | --- | --- | --- |
| Direction (`isLong`) | `ebool` | Encrypted | Hides long/short skew from MEV bots |
| Collateral Margin | `euint64` | Encrypted | Hides position size and whale identity |
| Leverage (`1x–10x`) | `euint64` | Encrypted | Prevents liquidation price derivation |
| Stop-Loss Price | `euint64` | Encrypted | Direct target of MEV stop-hunting |
| Take-Profit Price | `euint64` | Encrypted | Prevents front-running TP clusters |
| Active State (`isActive`) | `ebool` | Encrypted | Prevents revealing whether a keeper probe settled the position |
| Settled Payout | `euint64` | Encrypted | Hides PnL and whether settlement was `0` (no-op) or non-zero |
| Last Trigger Status | `ebool` | Encrypted | Allows trader/auditor to verify trigger privately via EIP-712 |
| Protocol Liquidity & Locked Margin | `euint64` | Encrypted | Protects vault-wide exposure while allowing auditor solvency checks |
| Trader Address, Market ID, Entry Price, Timestamp | Plaintext | Public | Minimal metadata required for routing, oracle lookup, and UX |

---

## 2. Decryption & ACL Matrix

BlindStop enforces least-privilege access using Zama FHEVM's native Access Control List (`FHE.allow`, `FHE.allowThis`, `FHE.allowTransient`):

| Role | Can Decrypt | Cannot Decrypt |
| --- | --- | --- |
| **Trader** | Own position handles (`isLong`, `margin`, `leverage`, `SL`, `TP`, `isActive`, `settledPayout`, `lastTriggerStatus`) via EIP-712 permit | Other traders' positions, vault-wide liquidity |
| **Designated Auditor** | Aggregate `_vaultLiquidity` & `_totalLockedMargin`; individual position handles **only** after trader explicitly calls `grantAuditorAccess(positionId)` | Unapproved trader positions |
| **Vault Admin** | Aggregate `_vaultLiquidity` & `_totalLockedMargin` | Individual trader positions (unless explicitly granted by trader) |
| **Keepers / MEV Searchers / Public Observers** | **Nothing** | Every position field, trigger status, payout amount, and aggregate volume |

---

## 3. Core Defense: Zero Public Decryption (`makePubliclyDecryptable` = 0 Calls)

### Attack 1: Comparison-Oracle Stop-Hunting (Per-Order Public Decryption)
If a vault calls `makePubliclyDecryptable` on `hitSL` or `isLiquidated` (or reverts when a trigger is not met), any observer learns a public boolean bit per probe. An adversary with price influence or oracle visibility can binary-search a trader's stop price in `O(log P)` probes.

**BlindStop Mitigation:**
- `BlindStopVault.sol` contains **zero calls to `FHE.makePubliclyDecryptable`**.
- `checkAndSettlePosition` and `checkAndSettleBatch` **never revert** when a position is not triggered or already closed.
- Settlement computes `shouldSettle = FHE.and(pos.isActive, FHE.or(FHE.or(hitSL, hitTP), isLiquidated))` and sets `payout = FHE.select(shouldSettle, rawPayout, FHE.asEuint64(0))`.
- The vault executes `collateral.confidentialTransfer(pos.trader, payout)` unconditionally on every probe. Because ERC-7984 emits an encrypted transfer handle for both `0` and non-zero payouts, a non-triggered probe ([`v2-10`](https://testnet.bscscan.com/tx/0x692637c9910a5e6f538e8e6ee4192e7877b572492b8c5277562267076590b711)) and a real TP payout ([`v2-12`](https://testnet.bscscan.com/tx/0x6f6b3312aa324d25a6cf1794c1f8ed349295fa5e38e84e7efdf7a1aafcddaad4)) are indistinguishable on BscScan.

### Attack 2: Aggregate Volume Leakage via Public DEX Unwrap
Systems that unwrap confidential tokens to swap on a public AMM must publicly decrypt the aggregate triggered size every epoch, revealing total stop volume at each price level.

**BlindStop Mitigation:**
- All collateral, LP liquidity, margin top-ups, and settlement payouts stay **100% inside ERC-7984 (`cUSDC` / official Zama `cUSDCMock`)**. Even aggregate triggered volume is never publicly decrypted on-chain.

### Attack 3: Centralized Oracle Manipulation
Protocols relying on an admin-pushed mock price oracle allow the reporter to fabricate prices and drain vaults or probe stops arbitrarily.

**BlindStop Mitigation:**
- Every open, update, close, and keeper settlement reads directly from live **Chainlink `AggregatorV3Interface`** feeds on BNB Smart Chain Testnet (BNB/USD, BTC/USD, ETH/USD) with round-completeness and staleness guards (`MAX_ORACLE_STALENESS`).

### Attack 4: Out-of-Range Leverage / Negative Margin Overflow
Encrypted inputs cannot be validated with plaintext `require` statements without leaking them.

**BlindStop Mitigation:**
- Leverage is clamped homomorphically inside `[1, 10]` via `FHE.min` / `FHE.max`.
- Payouts are bounded homomorphically between `0` and `_vaultLiquidity` using `FHE.select` and `FHE.min` so no position can underflow or over-withdraw vault liquidity.

---

## 4. Residual Metadata & Mainnet Roadmap

We explicitly acknowledge what remains outside ciphertext scope in this hackathon prototype:

1. **Public Metadata**: Trader address, market ID, entry price, and timestamp of `openPosition` / `closePosition` are public. A trader calling `closePosition` voluntarily reveals that they chose to close at that timestamp (though direction, size, and payout remain encrypted).
2. **Gas / HCU Bounds**: Batch keeper checks are capped at `MAX_BATCH_SIZE = 8` to stay safely below FHEVM per-transaction Homomorphic Computation Unit (HCU) limits.
3. **Keeper Incentives**: Current testnet keepers are permissionless (`checkAndSettleBatch`). Production deployment should add an encrypted or fixed-epoch keeper rebate pool so keepers are economically incentivized without leaking hit counts.
4. **Audit Status**: This codebase is a **hackathon prototype on BSC Testnet (Chain ID 97)** and has not undergone a formal third-party smart contract audit.
