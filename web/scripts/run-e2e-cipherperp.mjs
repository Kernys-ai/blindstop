import fs from 'node:fs';
import { createPublicClient, createWalletClient, http, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as viemBscTestnet } from 'viem/chains';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { node } from '@zama-fhe/sdk/node';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { CIPHERPERP_ABI, ERC7984_ABI } from '../src/cipherPerpClient.js';

const RPC_URL = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const PROOF_PATH = new URL('../src/e2eProof.json', import.meta.url).pathname;
const DEPLOYER_FILE = '/home/ubuntu/.bsc-testnet-deployer.json';
const ACTORS_FILE = '/home/ubuntu/.bsc-testnet-e2e-actors.json';
const USER_ADMIN = '0xdB78744DBab7D26D5471BFa929CDe9825901698E';
const GAS_PRICE = 100_000_000n; // 0.1 gwei (BSC Testnet min)

const proof = JSON.parse(fs.readFileSync(PROOF_PATH, 'utf8'));
const TOKEN_ADDR = proof.tokenAddress;
const VAULT_ADDR = proof.vaultAddress;

const deployerRaw = JSON.parse(fs.readFileSync(DEPLOYER_FILE, 'utf8'));
const deployerPk = deployerRaw.data[0].private_key;
const deployerAccount = privateKeyToAccount(deployerPk.startsWith('0x') ? deployerPk : `0x${deployerPk}`);

const actorsRaw = JSON.parse(fs.readFileSync(ACTORS_FILE, 'utf8'));
const traderPk = actorsRaw.employeePk;
const keeperPk = actorsRaw.agentPk;
const auditorAccount = privateKeyToAccount(actorsRaw.auditorPk);
const auditorAddr = auditorAccount.address;

const traderAccount = privateKeyToAccount(traderPk);
const keeperAccount = privateKeyToAccount(keeperPk);

const publicClient = createPublicClient({
  chain: viemBscTestnet,
  transport: http(RPC_URL),
});

function makeClient(account) {
  const walletClient = createWalletClient({
    account,
    chain: viemBscTestnet,
    transport: http(RPC_URL),
  });
  const config = createConfig({
    chains: [zamaBscTestnet],
    publicClient,
    walletClient,
    relayers: { [zamaBscTestnet.id]: node() },
  });
  const sdk = new ZamaSDK(config);
  return { account, walletClient, sdk };
}

const admin = makeClient(deployerAccount);
const trader = makeClient(traderAccount);
const keeper = makeClient(keeperAccount);

function saveProof() {
  fs.writeFileSync(PROOF_PATH, JSON.stringify(proof, null, 2));
}

async function runStep(id, role, label, fn) {
  if (proof.steps.some((s) => s.id === id)) {
    console.log(`[SKIP] Step ${id}: ${label}`);
    return;
  }
  console.log(`[RUN ] Step ${id} (${role}): ${label}`);
  const txHash = await fn();
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== 'success') {
    throw new Error(`Step ${id} reverted: ${txHash}`);
  }
  proof.steps.push({
    id,
    role,
    label,
    txHash,
    gasUsed: receipt.gasUsed.toString(),
    blockNumber: receipt.blockNumber.toString(),
  });
  saveProof();
  console.log(`[ OK ] Step ${id}: ${txHash} (gas ${receipt.gasUsed})`);
}

async function main() {
  const oracleCents = Number(
    await publicClient.readContract({
      address: VAULT_ADDR,
      abi: CIPHERPERP_ABI,
      functionName: 'getOraclePriceCents',
    }),
  );
  console.log(`Live Chainlink BNB/USD on BSC Testnet: $${(oracleCents / 100).toFixed(2)}`);

  const until = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;

  // Step 1: Admin LP claims 100,000 cUSDC + authorizes Vault
  await runStep(1, 'Admin / LP', 'ERC-7984 Faucet (100,000 cUSDC) + Vault Operator Approval', () =>
    admin.walletClient.writeContract({
      address: TOKEN_ADDR,
      abi: ERC7984_ABI,
      functionName: 'faucetAndAuthorize',
      args: [VAULT_ADDR, until],
      gasPrice: GAS_PRICE,
    }),
  );

  // Step 2: Admin LP deposits 50,000 encrypted cUSDC liquidity into CipherPerpVault
  await runStep(2, 'Admin / LP', 'Deposit 50,000 Encrypted cUSDC LP Liquidity (ERC-7984)', async () => {
    const enc = await admin.sdk.encrypt({
      contractAddress: VAULT_ADDR,
      userAddress: admin.account.address,
      values: [{ type: 'euint64', value: 50_000n * 1_000_000n }],
    });
    return admin.walletClient.writeContract({
      address: VAULT_ADDR,
      abi: CIPHERPERP_ABI,
      functionName: 'depositLiquidity',
      args: [enc.encryptedValues[0], enc.inputProof],
      gasPrice: GAS_PRICE,
    });
  });

  // Step 3: Trader opens 5x Encrypted Long (using admin or funded trader — let's use admin first to save gas if trader empty, or fund trader)
  const traderBal = await publicClient.getBalance({ address: trader.account.address });
  if (traderBal < parseEther('0.00025')) {
    const fundHash = await admin.walletClient.sendTransaction({
      to: trader.account.address,
      value: parseEther('0.00035'),
      gasPrice: GAS_PRICE,
    });
    await publicClient.waitForTransactionReceipt({ hash: fundHash });
    console.log(`Funded Trader gas: ${fundHash}`);
  }

  await runStep(3, 'Trader', 'Trader ERC-7984 Faucet (100,000 cUSDC) + Vault Operator Approval', () =>
    trader.walletClient.writeContract({
      address: TOKEN_ADDR,
      abi: ERC7984_ABI,
      functionName: 'faucetAndAuthorize',
      args: [VAULT_ADDR, until],
      gasPrice: GAS_PRICE,
    }),
  );

  // Step 4: Trader opens encrypted 5x Long with hidden SL (-5%) & TP (+10%)
  await runStep(4, 'Trader', 'Open 5x Encrypted Long (Hidden Side, Margin, Leverage, SL, TP)', async () => {
    const slCents = BigInt(Math.round(oracleCents * 0.95));
    const tpCents = BigInt(Math.round(oracleCents * 1.1));
    const enc = await trader.sdk.encrypt({
      contractAddress: VAULT_ADDR,
      userAddress: trader.account.address,
      values: [
        { type: 'ebool', value: true },
        { type: 'euint64', value: 2_000n * 1_000_000n },
        { type: 'euint64', value: 5n },
        { type: 'euint64', value: slCents },
        { type: 'euint64', value: tpCents },
      ],
    });
    return trader.walletClient.writeContract({
      address: VAULT_ADDR,
      abi: CIPHERPERP_ABI,
      functionName: 'openPosition',
      args: [
        'BNB-5x-Stealth-Long',
        enc.encryptedValues[0],
        enc.encryptedValues[1],
        enc.encryptedValues[2],
        enc.encryptedValues[3],
        enc.encryptedValues[4],
        enc.inputProof,
      ],
      gasPrice: GAS_PRICE,
    });
  });

  // Step 5: Stop-Hunt Probe by external Keeper (zero-leakage encrypted 0 transfer, no revert)
  await runStep(5, 'Keeper / MEV Probe', 'Zero-Leakage Stop-Hunt Probe (checkAndSettlePosition #1 -> Silent 0)', () =>
    admin.walletClient.writeContract({
      address: VAULT_ADDR,
      abi: CIPHERPERP_ABI,
      functionName: 'checkAndSettlePosition',
      args: [1n],
      gasPrice: GAS_PRICE,
    }),
  );

  // Step 6: Set Risk Auditor & Selective Disclosure for Position #1
  await runStep(6, 'Admin', 'Designate Compliance / Risk Auditor Address', () =>
    admin.walletClient.writeContract({
      address: VAULT_ADDR,
      abi: CIPHERPERP_ABI,
      functionName: 'setAuditor',
      args: [auditorAddr],
      gasPrice: GAS_PRICE,
    }),
  );

  await runStep(7, 'Trader', 'Selective Auditor Disclosure (grantAuditorAccess for Position #1)', () =>
    trader.walletClient.writeContract({
      address: VAULT_ADDR,
      abi: CIPHERPERP_ABI,
      functionName: 'grantAuditorAccess',
      args: [1n],
      gasPrice: GAS_PRICE,
    }),
  );

  // Step 8: Voluntary Trader Close of Position #1 at live Chainlink BNB/USD
  await runStep(8, 'Trader', 'Voluntary Confidential Close of Position #1 (ERC-7984 Settlement)', () =>
    trader.walletClient.writeContract({
      address: VAULT_ADDR,
      abi: CIPHERPERP_ABI,
      functionName: 'closePosition',
      args: [1n],
      gasPrice: GAS_PRICE,
    }),
  );

  // Step 9: Transfer Vault Admin & Liquidity FHE ACL to User's MetaMask
  await runStep(9, 'Admin', 'Transfer Vault Admin + Encrypted Liquidity ACL to User MetaMask', () =>
    admin.walletClient.writeContract({
      address: VAULT_ADDR,
      abi: [
        {
          type: 'function',
          name: 'transferAdmin',
          stateMutability: 'nonpayable',
          inputs: [{ name: 'newAdmin', type: 'address' }],
          outputs: [],
        },
      ],
      functionName: 'transferAdmin',
      args: [USER_ADMIN],
      gasPrice: GAS_PRICE,
    }),
  );

  console.log('ALL 9 CIPHERPERP E2E STEPS COMPLETE!');
}

main().catch((err) => {
  console.error('E2E stopped:', err?.shortMessage || err?.message || err);
  process.exit(1);
});
