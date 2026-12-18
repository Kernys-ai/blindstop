import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as viemBscTestnet } from 'viem/chains';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { node } from '@zama-fhe/sdk/node';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';

const RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const TOKEN = '0x9be86C689E2a8770622F5093866B2358c1CffdFd';
const VAULT_V2 = '0xc57A088E1C394C19b92ab809444Db33FB8eFD021';
const GAS_PRICE = 100_000_000n; // 0.1 gwei

const actors = JSON.parse(fs.readFileSync('/home/ubuntu/.bsc-testnet-e2e-actors.json', 'utf8'));
const deployerRaw = JSON.parse(fs.readFileSync('/home/ubuntu/.bsc-testnet-deployer.json', 'utf8'));
const deployerItem = Array.isArray(deployerRaw.data) ? deployerRaw.data[0] : deployerRaw.data;

const normPk = (k) => (k.startsWith('0x') ? k : '0x' + k);
const traderAccount = privateKeyToAccount(normPk(actors.employeePk));
const keeperAccount = privateKeyToAccount(normPk(deployerItem.private_key || deployerItem.privateKey));

const publicClient = createPublicClient({ chain: viemBscTestnet, transport: http(RPC) });
const traderWallet = createWalletClient({ account: traderAccount, chain: viemBscTestnet, transport: http(RPC) });
const keeperWallet = createWalletClient({ account: keeperAccount, chain: viemBscTestnet, transport: http(RPC) });

const sdk = new ZamaSDK(
  createConfig({
    chains: [zamaBscTestnet],
    publicClient,
    walletClient: traderWallet,
    relayers: { [zamaBscTestnet.id]: node() },
  }),
);

const TOKEN_ABI = [
  {
    type: 'function',
    name: 'faucetAndAuthorize',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'operator', type: 'address' },
      { name: 'until', type: 'uint48' },
    ],
    outputs: [],
  },
];

const VAULT_V2_ABI = [
  {
    type: 'function',
    name: 'getOraclePriceCents',
    stateMutability: 'view',
    inputs: [{ name: 'marketId', type: 'uint8' }],
    outputs: [{ type: 'uint64' }],
  },
  {
    type: 'function',
    name: 'nextPositionId',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'openPosition',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'marketId', type: 'uint8' },
      { name: 'label', type: 'string' },
      { name: 'encIsLong', type: 'bytes32' },
      { name: 'encMargin', type: 'bytes32' },
      { name: 'encLeverage', type: 'bytes32' },
      { name: 'encStopLossCents', type: 'bytes32' },
      { name: 'encTakeProfitCents', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'updateShieldedOrders',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'positionId', type: 'uint256' },
      { name: 'encNewStopLossCents', type: 'bytes32' },
      { name: 'encNewTakeProfitCents', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'addConfidentialMargin',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'positionId', type: 'uint256' },
      { name: 'encExtraMargin', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'checkAndSettleBatch',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'positionIds', type: 'uint256[]' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'grantAuditorAccess',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'positionId', type: 'uint256' }],
    outputs: [],
  },
];

async function send(wallet, account, label, params) {
  const hash = await wallet.writeContract({ ...params, account, chain: viemBscTestnet, gasPrice: GAS_PRICE });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${label} reverted (${hash})`);
  console.log(`${label}: ${hash} (gas: ${r.gasUsed})`);
  return { label, txHash: hash, gasUsed: r.gasUsed.toString() };
}

const bnbCents = await publicClient.readContract({
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'getOraclePriceCents',
  args: [0],
});
const btcCents = await publicClient.readContract({
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'getOraclePriceCents',
  args: [1],
});
console.log('Live v2 Chainlink cents:', { bnbCents: bnbCents.toString(), btcCents: btcCents.toString() });

const results = [];

// Step 5 (v2-5): Trader Faucet + Operator Auth for BlindStopVault v2
const until = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
results.push({
  id: 'v2-5',
  role: 'Trader',
  ...(await send(traderWallet, traderAccount, '[v2] Trader Faucet (100k cUSDC) + Vault v2 Operator Auth', {
    address: TOKEN,
    abi: TOKEN_ABI,
    functionName: 'faucetAndAuthorize',
    args: [VAULT_V2, until],
  })),
});

// Step 6 (v2-6): Open Encrypted 5x BNB-PERP Long Position (#1)
const bnbSl = (bnbCents * 92n) / 100n;
const bnbTp = (bnbCents * 112n) / 100n;
const encOpenBnb = await sdk.encrypt({
  contractAddress: VAULT_V2,
  userAddress: traderAccount.address,
  values: [
    { type: 'ebool', value: true },
    { type: 'euint64', value: 2_000n * 1_000_000n },
    { type: 'euint64', value: 5n },
    { type: 'euint64', value: bnbSl },
    { type: 'euint64', value: bnbTp },
  ],
});
results.push({
  id: 'v2-6',
  role: 'Trader',
  ...(await send(traderWallet, traderAccount, '[v2] Open Encrypted 5x BNB-PERP Long (Dir/Margin/Lev/SL/TP Shielded)', {
    address: VAULT_V2,
    abi: VAULT_V2_ABI,
    functionName: 'openPosition',
    args: [
      0,
      'BNB-PERP-5X-LONG',
      encOpenBnb.encryptedValues[0],
      encOpenBnb.encryptedValues[1],
      encOpenBnb.encryptedValues[2],
      encOpenBnb.encryptedValues[3],
      encOpenBnb.encryptedValues[4],
      encOpenBnb.inputProof,
    ],
  })),
});

const nextIdAfterBnb = await publicClient.readContract({
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'nextPositionId',
});
const bnbPosId = nextIdAfterBnb - 1n;
console.log('Opened BNB-PERP positionId:', bnbPosId.toString());

// Step 7 (v2-7): Update Shielded Orders (Move SL -> Breakeven, encrypted)
const encUpdate = await sdk.encrypt({
  contractAddress: VAULT_V2,
  userAddress: traderAccount.address,
  values: [
    { type: 'euint64', value: (bnbCents * 97n) / 100n },
    { type: 'euint64', value: (bnbCents * 118n) / 100n },
  ],
});
results.push({
  id: 'v2-7',
  role: 'Trader',
  ...(await send(traderWallet, traderAccount, '[v2] updateShieldedOrders (Move Stop-Loss Higher Without Leakage)', {
    address: VAULT_V2,
    abi: VAULT_V2_ABI,
    functionName: 'updateShieldedOrders',
    args: [bnbPosId, encUpdate.encryptedValues[0], encUpdate.encryptedValues[1], encUpdate.inputProof],
  })),
});

// Step 8 (v2-8): Add Confidential Margin (+500 encrypted cUSDC)
const encTopUp = await sdk.encrypt({
  contractAddress: VAULT_V2,
  userAddress: traderAccount.address,
  values: [{ type: 'euint64', value: 500n * 1_000_000n }],
});
results.push({
  id: 'v2-8',
  role: 'Trader',
  ...(await send(traderWallet, traderAccount, '[v2] addConfidentialMargin (+500 Encrypted cUSDC Top-Up)', {
    address: VAULT_V2,
    abi: VAULT_V2_ABI,
    functionName: 'addConfidentialMargin',
    args: [bnbPosId, encTopUp.encryptedValues[0], encTopUp.inputProof],
  })),
});

// Step 9 (v2-9): Grant Selective Auditor ACL on Position #1
results.push({
  id: 'v2-9',
  role: 'Trader',
  ...(await send(traderWallet, traderAccount, '[v2] Grant Selective Auditor ACL on Position #' + bnbPosId, {
    address: VAULT_V2,
    abi: VAULT_V2_ABI,
    functionName: 'grantAuditorAccess',
    args: [bnbPosId],
  })),
});

// Step 10 (v2-10): External Keeper Zero-Leakage Batch Settlement Probe
results.push({
  id: 'v2-10',
  role: 'MEV / Keeper',
  ...(await send(keeperWallet, keeperAccount, '[v2] checkAndSettleBatch (Zero-Leakage Probe → Encrypted 0 Payout)', {
    address: VAULT_V2,
    abi: VAULT_V2_ABI,
    functionName: 'checkAndSettleBatch',
    args: [[bnbPosId]],
  })),
});

// Optional Step 11 (v2-11): If trader still has >= 0.00018 tBNB, open BTC-PERP Short (#2) to prove multi-market live!
const remBal = await publicClient.getBalance({ address: traderAccount.address });
console.log('Trader remaining tBNB:', Number(remBal) / 1e18);
if (remBal >= 170_000_000_000_000n) {
  const btcSl = (btcCents * 108n) / 100n;
  const btcTp = (btcCents * 90n) / 100n;
  const encOpenBtc = await sdk.encrypt({
    contractAddress: VAULT_V2,
    userAddress: traderAccount.address,
    values: [
      { type: 'ebool', value: false },
      { type: 'euint64', value: 1_500n * 1_000_000n },
      { type: 'euint64', value: 3n },
      { type: 'euint64', value: btcSl },
      { type: 'euint64', value: btcTp },
    ],
  });
  results.push({
    id: 'v2-11',
    role: 'Trader',
    ...(await send(traderWallet, traderAccount, '[v2] Open Encrypted 3x BTC-PERP Short (Multi-Market Chainlink Proof)', {
      address: VAULT_V2,
      abi: VAULT_V2_ABI,
      functionName: 'openPosition',
      args: [
        1,
        'BTC-PERP-3X-SHORT',
        encOpenBtc.encryptedValues[0],
        encOpenBtc.encryptedValues[1],
        encOpenBtc.encryptedValues[2],
        encOpenBtc.encryptedValues[3],
        encOpenBtc.encryptedValues[4],
        encOpenBtc.inputProof,
      ],
    })),
  });
}

console.log('V2_E2E_RESULTS=' + JSON.stringify(results));
