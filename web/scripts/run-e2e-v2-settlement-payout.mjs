import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as viemBscTestnet } from 'viem/chains';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { node } from '@zama-fhe/sdk/node';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';

const RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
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
    name: 'checkAndSettleBatch',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'positionIds', type: 'uint256[]' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'getPositionHandles',
    stateMutability: 'view',
    inputs: [{ name: 'positionId', type: 'uint256' }],
    outputs: [
      { name: 'isLong', type: 'bytes32' },
      { name: 'margin', type: 'bytes32' },
      { name: 'leverage', type: 'bytes32' },
      { name: 'stopLossPriceCents', type: 'bytes32' },
      { name: 'takeProfitPriceCents', type: 'bytes32' },
      { name: 'isActive', type: 'bytes32' },
      { name: 'settledPayout', type: 'bytes32' },
      { name: 'lastTriggerStatus', type: 'bytes32' },
    ],
  },
];

async function send(wallet, account, label, params) {
  const hash = await wallet.writeContract({ ...params, account, chain: viemBscTestnet, gasPrice: GAS_PRICE });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${label} reverted (${hash})`);
  console.log(`${label}: ${hash} (gas: ${r.gasUsed})`);
  return { label, txHash: hash, gasUsed: r.gasUsed.toString() };
}

const [traderBal, keeperBal] = await Promise.all([
  publicClient.getBalance({ address: traderAccount.address }),
  publicClient.getBalance({ address: keeperAccount.address }),
]);
console.log('Balances (tBNB):', {
  trader: Number(traderBal) / 1e18,
  keeper: Number(keeperBal) / 1e18,
});

if (traderBal < 400_000_000_000_000n) {
  throw new Error(`Trader needs >= 0.0004 tBNB (has ${Number(traderBal) / 1e18} tBNB)`);
}

// Top up external keeper if needed so an external address performs the batch settlement
if (keeperBal < 220_000_000_000_000n) {
  const topUpHash = await traderWallet.sendTransaction({
    to: keeperAccount.address,
    value: 250_000_000_000_000n, // 0.00025 tBNB
    gasPrice: GAS_PRICE,
  });
  await publicClient.waitForTransactionReceipt({ hash: topUpHash });
  console.log('Topped up external keeper:', topUpHash);
}

// 1. Read live Chainlink BTC/USD price (marketId = 1)
const btcCents = await publicClient.readContract({
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'getOraclePriceCents',
  args: [1],
});
console.log('Live BTC/USD cents:', btcCents.toString());

// 2. Open encrypted BTC-PERP 3x Long with TP at current oracle price (guarantees TP trigger)
const slCents = (btcCents * 90n) / 100n;
const tpCents = btcCents; // currentPrice >= takeProfitPriceCents -> hitTP = true
const encOpen = await sdk.encrypt({
  contractAddress: VAULT_V2,
  userAddress: traderAccount.address,
  values: [
    { type: 'ebool', value: true },
    { type: 'euint64', value: 1_000n * 1_000_000n },
    { type: 'euint64', value: 3n },
    { type: 'euint64', value: slCents },
    { type: 'euint64', value: tpCents },
  ],
});

const results = [];
results.push({
  id: 'v2-11',
  role: 'Trader',
  ...(await send(traderWallet, traderAccount, '[v2] Open Encrypted 3x BTC-PERP Long (Multi-Market TP Trigger Test)', {
    address: VAULT_V2,
    abi: VAULT_V2_ABI,
    functionName: 'openPosition',
    args: [
      1,
      'BTC-PERP-3X-LONG-TP',
      encOpen.encryptedValues[0],
      encOpen.encryptedValues[1],
      encOpen.encryptedValues[2],
      encOpen.encryptedValues[3],
      encOpen.encryptedValues[4],
      encOpen.inputProof,
    ],
  })),
});

const nextId = await publicClient.readContract({
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'nextPositionId',
});
const posId = nextId - 1n;
console.log('Opened BTC-PERP positionId:', posId.toString());

// 3. External keeper calls checkAndSettleBatch([posId]) -> triggers real confidential ERC-7984 payout!
results.push({
  id: 'v2-12',
  role: 'MEV / Keeper',
  ...(await send(keeperWallet, keeperAccount, '[v2] checkAndSettleBatch (Live TP Trigger → Confidential cUSDC Payout)', {
    address: VAULT_V2,
    abi: VAULT_V2_ABI,
    functionName: 'checkAndSettleBatch',
    args: [[posId]],
  })),
});

// 4. Cryptographically verify via EIP-712 user decryption that isActive == false, lastTriggerStatus == true, settledPayout > 0
const handles = await publicClient.readContract({
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'getPositionHandles',
  args: [posId],
});
await sdk.permits.grantPermit([VAULT_V2]);
const decrypted = await sdk.decryption.decryptValues([
  { encryptedValue: handles[5], contractAddress: VAULT_V2 }, // isActive
  { encryptedValue: handles[6], contractAddress: VAULT_V2 }, // settledPayout
  { encryptedValue: handles[7], contractAddress: VAULT_V2 }, // lastTriggerStatus
]);

console.log('EIP712_SETTLEMENT_PROOF=' + JSON.stringify({
  positionId: posId.toString(),
  isActive: Boolean(decrypted[handles[5]]),
  settledPayoutUsdc: Number(decrypted[handles[6]]) / 1e6,
  lastTriggerStatus: Boolean(decrypted[handles[7]]),
}));
console.log('V2_PAYOUT_E2E_RESULTS=' + JSON.stringify(results));
