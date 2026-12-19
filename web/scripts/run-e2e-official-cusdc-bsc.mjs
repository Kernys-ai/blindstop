import fs from 'node:fs';
import { createPublicClient, createWalletClient, http, formatEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as viemBscTestnet } from 'viem/chains';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { node } from '@zama-fhe/sdk/node';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';

const RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const USDC_MOCK = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
const CUSDC_MOCK = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const OFFICIAL_VAULT = '0x36F857a093E5a07d9269A6E4e36f797C7DD057db';
const GAS_PRICE = 100_000_000n; // 0.1 gwei
const SKIP_WRAP = process.argv.includes('--skip-wrap');

const deployerRaw = JSON.parse(fs.readFileSync('/home/ubuntu/.bsc-testnet-deployer.json', 'utf8'));
const deployerItem = Array.isArray(deployerRaw.data) ? deployerRaw.data[0] : deployerRaw.data;
const normPk = (k) => (k.startsWith('0x') ? k : '0x' + k);
const account = privateKeyToAccount(normPk(deployerItem.private_key || deployerItem.privateKey));

const publicClient = createPublicClient({ chain: viemBscTestnet, transport: http(RPC) });
const walletClient = createWalletClient({ account, chain: viemBscTestnet, transport: http(RPC) });

const sdk = new ZamaSDK(
  createConfig({
    chains: [zamaBscTestnet],
    publicClient,
    walletClient,
    relayers: { [zamaBscTestnet.id]: node() },
  }),
);

const USDC_ABI = [
  { type: 'function', name: 'mint', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] },
];

const CUSDC_ABI = [
  { type: 'function', name: 'wrap', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'setOperator', stateMutability: 'nonpayable', inputs: [{ name: 'operator', type: 'address' }, { name: 'until', type: 'uint48' }], outputs: [] },
];

const VAULT_ABI = [
  { type: 'function', name: 'getOraclePriceCents', stateMutability: 'view', inputs: [{ name: 'marketId', type: 'uint8' }], outputs: [{ type: 'uint64' }] },
  { type: 'function', name: 'nextPositionId', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'depositLiquidity', stateMutability: 'nonpayable', inputs: [{ name: 'encAmount', type: 'bytes32' }, { name: 'inputProof', type: 'bytes' }], outputs: [] },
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
  { type: 'function', name: 'checkAndSettlePosition', stateMutability: 'nonpayable', inputs: [{ name: 'positionId', type: 'uint256' }], outputs: [] },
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

async function sendTx(label, params) {
  const hash = await walletClient.writeContract({ ...params, account, chain: viemBscTestnet, gasPrice: GAS_PRICE });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  console.log(`[OK] ${label}: ${hash} (gasUsed=${receipt.gasUsed})`);
  return { label, hash, blockNumber: Number(receipt.blockNumber), gasUsed: Number(receipt.gasUsed) };
}

async function main() {
  const bal = await publicClient.getBalance({ address: account.address });
  console.log(`Actor ${account.address} balance: ${formatEther(bal)} tBNB`);

  const results = [];
  if (!SKIP_WRAP) {
    const mintAmount = 10_000n * 1_000_000n;
    results.push(await sendTx('mint-USDCMock', { address: USDC_MOCK, abi: USDC_ABI, functionName: 'mint', args: [account.address, mintAmount] }));
    results.push(await sendTx('approve-cUSDCMock', { address: USDC_MOCK, abi: USDC_ABI, functionName: 'approve', args: [CUSDC_MOCK, mintAmount] }));
    results.push(await sendTx('wrap-cUSDCMock', { address: CUSDC_MOCK, abi: CUSDC_ABI, functionName: 'wrap', args: [account.address, mintAmount] }));
    const until = Math.floor(Date.now() / 1000) + 30 * 86400;
    results.push(await sendTx('setOperator-OfficialVault', { address: CUSDC_MOCK, abi: CUSDC_ABI, functionName: 'setOperator', args: [OFFICIAL_VAULT, until] }));
  }

  // 5. Deposit 5,000 encrypted Official cUSDCMock LP liquidity
  const encLiq = await sdk.encrypt({
    contractAddress: OFFICIAL_VAULT,
    userAddress: account.address,
    values: [{ type: 'euint64', value: 5_000n * 1_000_000n }],
  });
  results.push(await sendTx('depositLiquidity-OfficialVault', {
    address: OFFICIAL_VAULT,
    abi: VAULT_ABI,
    functionName: 'depositLiquidity',
    args: [encLiq.encryptedValues[0], encLiq.inputProof],
  }));

  // 6. Open encrypted BNB-PERP 3x Long with 1,000 Official cUSDCMock & live TP trigger
  const liveBnbCents = await publicClient.readContract({ address: OFFICIAL_VAULT, abi: VAULT_ABI, functionName: 'getOraclePriceCents', args: [0] });
  const nextIdBefore = await publicClient.readContract({ address: OFFICIAL_VAULT, abi: VAULT_ABI, functionName: 'nextPositionId' });
  const slCents = liveBnbCents - 5_000n;
  const tpCents = liveBnbCents;

  const encPos = await sdk.encrypt({
    contractAddress: OFFICIAL_VAULT,
    userAddress: account.address,
    values: [
      { type: 'ebool', value: true },
      { type: 'euint64', value: 1_000n * 1_000_000n },
      { type: 'euint64', value: 3n },
      { type: 'euint64', value: slCents },
      { type: 'euint64', value: tpCents },
    ],
  });
  results.push(await sendTx('openPosition-OfficialVault', {
    address: OFFICIAL_VAULT,
    abi: VAULT_ABI,
    functionName: 'openPosition',
    args: [0, 'Official-cUSDCMock-BNB-3x', encPos.encryptedValues[0], encPos.encryptedValues[1], encPos.encryptedValues[2], encPos.encryptedValues[3], encPos.encryptedValues[4], encPos.inputProof],
  }));

  // 7. Settle via permissionless keeper checkAndSettlePosition (live TP payout in Official cUSDCMock!)
  results.push(await sendTx('checkAndSettlePosition-OfficialVault', {
    address: OFFICIAL_VAULT,
    abi: VAULT_ABI,
    functionName: 'checkAndSettlePosition',
    args: [nextIdBefore],
  }));

  // 8. EIP-712 user decryption of settled Official cUSDCMock position
  const handles = await publicClient.readContract({ address: OFFICIAL_VAULT, abi: VAULT_ABI, functionName: 'getPositionHandles', args: [nextIdBefore] });
  await sdk.permits.grantPermit([OFFICIAL_VAULT]);
  const dec = await sdk.decryption.decryptValues([
    { encryptedValue: handles[0], contractAddress: OFFICIAL_VAULT },
    { encryptedValue: handles[1], contractAddress: OFFICIAL_VAULT },
    { encryptedValue: handles[5], contractAddress: OFFICIAL_VAULT },
    { encryptedValue: handles[6], contractAddress: OFFICIAL_VAULT },
    { encryptedValue: handles[7], contractAddress: OFFICIAL_VAULT },
  ]);

  console.log('\n=== OFFICIAL ZAMA cUSDCMock E2E COMPLETE ===');
  console.log('Position ID:', Number(nextIdBefore));
  console.log('Decrypted:', {
    isLong: Boolean(dec[handles[0]]),
    marginUsdc: Number(dec[handles[1]]) / 1e6,
    isActive: Boolean(dec[handles[5]]),
    settledPayoutUsdc: Number(dec[handles[6]]) / 1e6,
    lastTriggerStatus: Boolean(dec[handles[7]]),
  });
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
