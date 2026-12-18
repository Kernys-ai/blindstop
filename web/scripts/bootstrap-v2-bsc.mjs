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
const USER_ADMIN = '0xdB78744DBab7D26D5471BFa929CDe9825901698E';
const AUDITOR = '0xA11D5cde245f5Af9a6139C34457F67dEC4009782';
const GAS_PRICE = 100_000_000n; // 0.1 gwei

const d = JSON.parse(fs.readFileSync('/home/ubuntu/.bsc-testnet-deployer.json', 'utf8'));
const item = Array.isArray(d.data) ? d.data[0] : d.data;
let pk = item.private_key || item.privateKey;
if (!pk.startsWith('0x')) pk = '0x' + pk;

const account = privateKeyToAccount(pk);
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
    name: 'depositLiquidity',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encAmount', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'setAuditor',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'newAuditor', type: 'address' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'transferAdmin',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'newAdmin', type: 'address' }],
    outputs: [],
  },
  { type: 'function', name: 'admin', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'auditor', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  {
    type: 'function',
    name: 'getProtocolSolvencyHandles',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'vaultLiquidity', type: 'bytes32' },
      { name: 'totalLockedMargin', type: 'bytes32' },
    ],
  },
];

async function send(label, params) {
  const hash = await walletClient.writeContract({ ...params, account, chain: viemBscTestnet, gasPrice: GAS_PRICE });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${label} reverted`);
  console.log(`${label}: ${hash} (gas: ${r.gasUsed})`);
  return { hash, gasUsed: r.gasUsed.toString() };
}

const until = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
const s1 = await send('1. Faucet + Operator Auth for BlindStopVault v2', {
  address: TOKEN,
  abi: TOKEN_ABI,
  functionName: 'faucetAndAuthorize',
  args: [VAULT_V2, until],
});

const enc = await sdk.encrypt({
  contractAddress: VAULT_V2,
  userAddress: account.address,
  values: [{ type: 'euint64', value: 50_000n * 1_000_000n }],
});
const s2 = await send('2. Deposit 50,000 Encrypted cUSDC LP Liquidity', {
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'depositLiquidity',
  args: [enc.encryptedValues[0], enc.inputProof],
});

const s3 = await send('3. Designate Risk Auditor (Solvency ACL)', {
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'setAuditor',
  args: [AUDITOR],
});

const s4 = await send('4. Transfer Admin + Solvency ACL to User MetaMask', {
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'transferAdmin',
  args: [USER_ADMIN],
});

const finalAdmin = await publicClient.readContract({ address: VAULT_V2, abi: VAULT_V2_ABI, functionName: 'admin' });
const [liqH, lockedH] = await publicClient.readContract({
  address: VAULT_V2,
  abi: VAULT_V2_ABI,
  functionName: 'getProtocolSolvencyHandles',
});

console.log('Verified v2 admin():', finalAdmin);
console.log('Solvency handles:', { vaultLiquidity: liqH, totalLockedMargin: lockedH });
console.log('SUMMARY:', JSON.stringify({ s1, s2, s3, s4, finalAdmin, liqH, lockedH }));
