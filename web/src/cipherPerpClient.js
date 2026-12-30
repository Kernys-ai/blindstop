import { createPublicClient, createWalletClient, custom, http } from 'viem';
import { bscTestnet as viemBscTestnet } from 'viem/chains';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { web } from '@zama-fhe/sdk/web';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { MetaMaskSDK } from '@metamask/sdk';

export const BSC_TESTNET = {
  chainId: 97,
  chainIdHex: '0x61',
  name: 'BNB Smart Chain Testnet',
  rpcUrl: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  explorerUrl: 'https://testnet.bscscan.com',
  chainlinkBnbUsd: '0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526',
  chainlinkBtcUsd: '0x5741306c21795FdCBb9b265Ea0255F499DFe515C',
  chainlinkEthUsd: '0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7',
  relayerUrl: 'https://relayer.testnet.zama.org',
  deployedToken: '0x9be86C689E2a8770622F5093866B2358c1CffdFd',
  deployedVault: '0xc57A088E1C394C19b92ab809444Db33FB8eFD021',
  deployedVaultOfficialCusdc: '0x36f857a093e5a07d9269a6e4e36f797c7dd057db',
  deployedVaultV1: '0x49E2B15468D424453670850192C63d1a628C6e25',
  zamaOfficialCusdcMock: '0xbD875FBC6048461f703691793049Da082CeF9e78',
  zamaOfficialUsdcMock: '0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc',
  zamaConfidentialRegistry: '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43',
};

export const MARKETS = [
  {
    id: 0,
    symbol: 'BNB-PERP',
    pair: 'BNB / USD',
    binanceSymbol: 'BNBUSDT',
    feed: BSC_TESTNET.chainlinkBnbUsd,
    fallbackPrice: 428.4,
    decimals: 2,
  },
  {
    id: 1,
    symbol: 'BTC-PERP',
    pair: 'BTC / USD',
    binanceSymbol: 'BTCUSDT',
    feed: BSC_TESTNET.chainlinkBtcUsd,
    fallbackPrice: 44213.5,
    decimals: 1,
  },
  {
    id: 2,
    symbol: 'ETH-PERP',
    pair: 'ETH / USD',
    binanceSymbol: 'ETHUSDT',
    feed: BSC_TESTNET.chainlinkEthUsd,
    fallbackPrice: 1373.8,
    decimals: 2,
  },
];

export const ERC7984_ABI = [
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
  {
    type: 'function',
    name: 'setOperator',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'operator', type: 'address' },
      { name: 'until', type: 'uint48' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'confidentialBalanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'isOperator',
    stateMutability: 'view',
    inputs: [
      { name: 'holder', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
];

export const CHAINLINK_ABI = [
  {
    type: 'function',
    name: 'latestRoundData',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'roundId', type: 'uint80' },
      { name: 'answer', type: 'int256' },
      { name: 'startedAt', type: 'uint256' },
      { name: 'updatedAt', type: 'uint256' },
      { name: 'answeredInRound', type: 'uint80' },
    ],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
];

export const CIPHERPERP_ABI = [
  { type: 'function', name: 'admin', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'auditor', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'collateralToken', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'marketCount', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'nextPositionId', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  {
    type: 'function',
    name: 'getOraclePriceCents',
    stateMutability: 'view',
    inputs: [{ name: 'marketId', type: 'uint8' }],
    outputs: [{ type: 'uint64' }],
  },
  { type: 'function', name: 'getVaultLiquidity', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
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
  {
    type: 'function',
    name: 'getPositionMetadata',
    stateMutability: 'view',
    inputs: [{ name: 'positionId', type: 'uint256' }],
    outputs: [
      { name: 'trader', type: 'address' },
      { name: 'marketId', type: 'uint8' },
      { name: 'entryPriceCents', type: 'uint64' },
      { name: 'openedAt', type: 'uint64' },
      { name: 'label', type: 'string' },
      { name: 'auditorAuthorized', type: 'bool' },
    ],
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
    outputs: [{ name: 'positionId', type: 'uint256' }],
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
    name: 'checkAndSettlePosition',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'positionId', type: 'uint256' }],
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
    name: 'closePosition',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'positionId', type: 'uint256' }],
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
    name: 'grantAuditorAccess',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'positionId', type: 'uint256' }],
    outputs: [],
  },
];

export const readOnlyPublicClient = createPublicClient({
  chain: viemBscTestnet,
  transport: http(BSC_TESTNET.rpcUrl),
});

export async function fetchLiveBnbPrice() {
  const [, answer, , updatedAt] = await readOnlyPublicClient.readContract({
    address: BSC_TESTNET.chainlinkBnbUsd,
    abi: CHAINLINK_ABI,
    functionName: 'latestRoundData',
  });
  const priceUsd = Number(answer) / 1e8;
  return {
    priceUsd,
    priceCents: Math.round(priceUsd * 100),
    updatedAt: Number(updatedAt),
  };
}

export async function fetchAllMarketPrices() {
  const results = await Promise.all(
    MARKETS.map(async (m) => {
      try {
        const [, answer, , updatedAt] = await readOnlyPublicClient.readContract({
          address: m.feed,
          abi: CHAINLINK_ABI,
          functionName: 'latestRoundData',
        });
        const priceUsd = Number(answer) / 1e8;
        return [m.id, { priceUsd, priceCents: Math.round(priceUsd * 100), updatedAt: Number(updatedAt), live: true }];
      } catch {
        return [
          m.id,
          { priceUsd: m.fallbackPrice, priceCents: Math.round(m.fallbackPrice * 100), updatedAt: 0, live: false },
        ];
      }
    }),
  );
  return Object.fromEntries(results);
}

export async function fetchMarketCandles(binanceSymbol, anchorPrice) {
  try {
    const res = await fetch(`https://api.binance.com/api/v3/klines?symbol=${binanceSymbol}&interval=15m&limit=28`);
    if (!res.ok) throw new Error('kline fetch failed');
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('empty klines');
    const lastClose = Number(rows[rows.length - 1][4]) || anchorPrice;
    const scale = anchorPrice / lastClose;
    return rows.map((r) => ({
      o: Number(r[1]) * scale,
      h: Number(r[2]) * scale,
      l: Number(r[3]) * scale,
      c: Number(r[4]) * scale,
      v: Number(r[5]),
    }));
  } catch {
    return null;
  }
}

export async function fetchVaultState(vaultAddress) {
  if (!vaultAddress) return null;
  const [admin, auditor, collateralToken, marketCount, nextPositionId, oraclePriceCents, solvency] =
    await Promise.all([
      readOnlyPublicClient.readContract({ address: vaultAddress, abi: CIPHERPERP_ABI, functionName: 'admin' }),
      readOnlyPublicClient.readContract({ address: vaultAddress, abi: CIPHERPERP_ABI, functionName: 'auditor' }),
      readOnlyPublicClient.readContract({
        address: vaultAddress,
        abi: CIPHERPERP_ABI,
        functionName: 'collateralToken',
      }),
      readOnlyPublicClient.readContract({ address: vaultAddress, abi: CIPHERPERP_ABI, functionName: 'marketCount' }),
      readOnlyPublicClient.readContract({
        address: vaultAddress,
        abi: CIPHERPERP_ABI,
        functionName: 'nextPositionId',
      }),
      readOnlyPublicClient.readContract({
        address: vaultAddress,
        abi: CIPHERPERP_ABI,
        functionName: 'getOraclePriceCents',
        args: [0],
      }),
      readOnlyPublicClient.readContract({
        address: vaultAddress,
        abi: CIPHERPERP_ABI,
        functionName: 'getProtocolSolvencyHandles',
      }),
    ]);

  const count = Number(nextPositionId) - 1;
  const positions = [];
  const startId = Math.max(1, count - 11);
  for (let id = count; id >= startId; id--) {
    const [meta, handles] = await Promise.all([
      readOnlyPublicClient.readContract({
        address: vaultAddress,
        abi: CIPHERPERP_ABI,
        functionName: 'getPositionMetadata',
        args: [BigInt(id)],
      }),
      readOnlyPublicClient.readContract({
        address: vaultAddress,
        abi: CIPHERPERP_ABI,
        functionName: 'getPositionHandles',
        args: [BigInt(id)],
      }),
    ]);
    positions.push({
      id,
      trader: meta[0],
      marketId: Number(meta[1]),
      entryPriceCents: Number(meta[2]),
      openedAt: Number(meta[3]),
      label: meta[4],
      auditorAuthorized: Boolean(meta[5]),
      handles: {
        isLong: handles[0],
        margin: handles[1],
        leverage: handles[2],
        stopLossPriceCents: handles[3],
        takeProfitPriceCents: handles[4],
        isActive: handles[5],
        settledPayout: handles[6],
        lastTriggerStatus: handles[7],
      },
    });
  }

  return {
    admin,
    auditor,
    collateralToken,
    marketCount: Number(marketCount),
    totalPositions: count,
    oraclePriceCents: Number(oraclePriceCents),
    vaultLiquidityHandle: solvency[0],
    totalLockedMarginHandle: solvency[1],
    positions,
  };
}

let cachedMetaMaskSdk = null;

async function discoverAllInjectedProviders(waitMs = 300) {
  if (typeof window === 'undefined') return [];
  const providers = [];
  const seen = new Set();

  const add = (p, info = null) => {
    if (p && !seen.has(p)) {
      seen.add(p);
      providers.push({ provider: p, info });
    }
  };

  await new Promise((resolve) => {
    const handler = (event) => {
      if (event?.detail?.provider) {
        add(event.detail.provider, event.detail.info || null);
      }
    };
    window.addEventListener('eip6963:announceProvider', handler);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    setTimeout(() => {
      window.removeEventListener('eip6963:announceProvider', handler);
      resolve();
    }, waitMs);
  });

  if (window.ethereum?.providers && Array.isArray(window.ethereum.providers)) {
    for (const p of window.ethereum.providers) add(p, null);
  }
  if (window.ethereum) {
    add(window.ethereum, null);
  }

  // Prefer MetaMask first
  providers.sort((a, b) => {
    const aMM = a.info?.rdns === 'io.metamask' || a.provider?.isMetaMask ? 1 : 0;
    const bMM = b.info?.rdns === 'io.metamask' || b.provider?.isMetaMask ? 1 : 0;
    return bMM - aMM;
  });

  return providers.map((x) => x.provider);
}

async function discoverInjectedProvider() {
  const list = await discoverAllInjectedProviders(300);
  return list[0] || null;
}

async function connectViaMetaMaskMobile() {
  if (!cachedMetaMaskSdk) {
    cachedMetaMaskSdk = new MetaMaskSDK({
      dappMetadata: {
        name: 'BlindStop — FHE Perpetual Vault',
        url: typeof window !== 'undefined' ? window.location.origin : 'https://bnbchain.org',
      },
      preferDesktop: false,
      checkInstallationImmediately: false,
      useDeeplink: true,
    });
  }
  const accounts = await cachedMetaMaskSdk.connect();
  const provider = cachedMetaMaskSdk.getProvider();
  if (!provider || !accounts || accounts.length === 0) {
    throw new Error('MetaMask 모바일 앱 연결이 취소되었거나 완료되지 않았습니다.');
  }
  return { ethereum: provider, account: accounts[0] };
}

async function buildSessionFromProvider(ethereum, account) {
  const walletClient = createWalletClient({
    account,
    chain: viemBscTestnet,
    transport: custom(ethereum),
  });

  const config = createConfig({
    chains: [zamaBscTestnet],
    publicClient: readOnlyPublicClient,
    walletClient,
    relayers: { [zamaBscTestnet.id]: web() },
  });

  const sdk = new ZamaSDK(config);
  return { account, walletClient, sdk, ethereum };
}

export async function restoreWalletAndZamaSdk() {
  if (typeof window === 'undefined') return null;

  for (const waitMs of [250, 500]) {
    const providers = await discoverAllInjectedProviders(waitMs);
    for (const ethereum of providers) {
      try {
        const accounts = await ethereum.request({ method: 'eth_accounts' });
        const account = accounts?.[0];
        if (account) {
          localStorage.setItem('blindstop_wallet_connected', '1');
          return buildSessionFromProvider(ethereum, account);
        }
      } catch {
        // try next provider
      }
    }
  }
  return null;
}

export async function connectWalletAndZamaSdk() {
  let ethereum = await discoverInjectedProvider();
  let account = null;

  if (ethereum) {
    const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
    account = accounts?.[0];
  } else {
    const mobile = await connectViaMetaMaskMobile();
    ethereum = mobile.ethereum;
    account = mobile.account;
  }

  if (!account) {
    throw new Error('연결된 지갑 계정이 없습니다.');
  }

  try {
    await ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: BSC_TESTNET.chainIdHex }],
    });
  } catch (err) {
    if (err?.code === 4902) {
      await ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: BSC_TESTNET.chainIdHex,
            chainName: BSC_TESTNET.name,
            nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
            rpcUrls: [BSC_TESTNET.rpcUrl],
            blockExplorerUrls: [BSC_TESTNET.explorerUrl],
          },
        ],
      });
    }
  }

  if (typeof window !== 'undefined') {
    localStorage.setItem('blindstop_wallet_connected', '1');
  }

  return buildSessionFromProvider(ethereum, account);
}

async function assertVaultAuthorized(session, vaultAddress) {
  try {
    const tokenAddress = await readOnlyPublicClient.readContract({
      address: vaultAddress,
      abi: CIPHERPERP_ABI,
      functionName: 'collateralToken',
    });
    const ok = await readOnlyPublicClient.readContract({
      address: tokenAddress,
      abi: ERC7984_ABI,
      functionName: 'isOperator',
      args: [session.account, vaultAddress],
    });
    if (!ok) {
      throw new Error(
        'Vault 토큰 권한(Operator)이 아직 승인되지 않았습니다. 먼저 우측 하단의 "1-Click Faucet + Auth Vault" (또는 Official cUSDCMock 승인) 버튼을 1회 실행해 주세요.',
      );
    }
  } catch (err) {
    if (err?.message?.includes('Operator')) throw err;
  }
}

async function writeBscContract(session, params, fallbackGas = 1_800_000n) {
  let gasPrice = 120_000_000n; // 0.12 gwei (BSC Testnet live base is 0.1 gwei)
  try {
    const livePrice = await readOnlyPublicClient.getGasPrice();
    gasPrice = (livePrice * 120n) / 100n;
    if (gasPrice < 100_000_000n) gasPrice = 100_000_000n;
  } catch {
    // keep 0.12 gwei fallback
  }

  let gas = fallbackGas;
  try {
    const est = await readOnlyPublicClient.estimateContractGas({
      ...params,
      account: session.account,
    });
    gas = (est * 125n) / 100n;
  } catch {
    // use safe fallback gas cap instead of MetaMask's inflated 28M fallback
  }

  return session.walletClient.writeContract({
    ...params,
    account: session.account,
    chain: viemBscTestnet,
    gas,
    gasPrice,
  });
}

export async function txFaucetAndAuthorize(session, tokenAddress, vaultAddress, onProgress) {
  const until = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
  onProgress?.('1/2 Confirm Faucet + Vault Auth in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: tokenAddress,
      abi: ERC7984_ABI,
      functionName: 'faucetAndAuthorize',
      args: [vaultAddress, until],
    },
    350_000n,
  );
  onProgress?.('2/2 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function txSetOperator(session, tokenAddress, vaultAddress, onProgress) {
  const until = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
  onProgress?.('1/2 Confirm Official Zama cUSDCMock setOperator in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: tokenAddress,
      abi: ERC7984_ABI,
      functionName: 'setOperator',
      args: [vaultAddress, until],
    },
    120_000n,
  );
  onProgress?.('2/2 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function txDepositLiquidity(session, vaultAddress, amountUsdc, onProgress) {
  await assertVaultAuthorized(session, vaultAddress);
  const raw = BigInt(Math.round(Number(amountUsdc) * 1e6));
  onProgress?.('1/3 Encrypting LP amount with Zama FHE...');
  const encrypted = await session.sdk.encrypt({
    contractAddress: vaultAddress,
    userAddress: session.account,
    values: [{ type: 'euint64', value: raw }],
  });
  onProgress?.('2/3 Confirm LP deposit in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: vaultAddress,
      abi: CIPHERPERP_ABI,
      functionName: 'depositLiquidity',
      args: [encrypted.encryptedValues[0], encrypted.inputProof],
    },
    900_000n,
  );
  onProgress?.('3/3 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function txOpenEncryptedPosition(
  session,
  vaultAddress,
  { marketId = 0, label, isLong, marginUsdc, leverage, stopLossUsd, takeProfitUsd },
  onProgress,
) {
  await assertVaultAuthorized(session, vaultAddress);
  const marginRaw = BigInt(Math.round(Number(marginUsdc) * 1e6));
  const levRaw = BigInt(Math.max(1, Math.min(20, Math.round(Number(leverage)))));
  const slCents = BigInt(Math.max(0, Math.round(Number(stopLossUsd || 0) * 100)));
  const tpCents = BigInt(Math.max(0, Math.round(Number(takeProfitUsd || 0) * 100)));

  onProgress?.('1/3 Encrypting side, margin, leverage, SL & TP with Zama FHE...');
  const encrypted = await session.sdk.encrypt({
    contractAddress: vaultAddress,
    userAddress: session.account,
    values: [
      { type: 'ebool', value: Boolean(isLong) },
      { type: 'euint64', value: marginRaw },
      { type: 'euint64', value: levRaw },
      { type: 'euint64', value: slCents },
      { type: 'euint64', value: tpCents },
    ],
  });

  onProgress?.('2/3 Confirm shielded order in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: vaultAddress,
      abi: CIPHERPERP_ABI,
      functionName: 'openPosition',
      args: [
        Number(marketId),
        label,
        encrypted.encryptedValues[0],
        encrypted.encryptedValues[1],
        encrypted.encryptedValues[2],
        encrypted.encryptedValues[3],
        encrypted.encryptedValues[4],
        encrypted.inputProof,
      ],
    },
    2_100_000n,
  );
  onProgress?.('3/3 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function txBatchKeeperSettle(session, vaultAddress, positionIds, onProgress) {
  onProgress?.('1/2 Confirm batch zero-leakage keeper probe in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: vaultAddress,
      abi: CIPHERPERP_ABI,
      functionName: 'checkAndSettleBatch',
      args: [positionIds.map((id) => BigInt(id))],
    },
    2_000_000n,
  );
  onProgress?.('2/2 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function txUpdateShieldedOrders(
  session,
  vaultAddress,
  positionId,
  newStopLossUsd,
  newTakeProfitUsd,
  onProgress,
) {
  const slCents = BigInt(Math.max(0, Math.round(Number(newStopLossUsd || 0) * 100)));
  const tpCents = BigInt(Math.max(0, Math.round(Number(newTakeProfitUsd || 0) * 100)));
  onProgress?.('1/3 Encrypting updated SL/TP with Zama FHE...');
  const encrypted = await session.sdk.encrypt({
    contractAddress: vaultAddress,
    userAddress: session.account,
    values: [
      { type: 'euint64', value: slCents },
      { type: 'euint64', value: tpCents },
    ],
  });
  onProgress?.('2/3 Confirm shielded SL/TP update in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: vaultAddress,
      abi: CIPHERPERP_ABI,
      functionName: 'updateShieldedOrders',
      args: [BigInt(positionId), encrypted.encryptedValues[0], encrypted.encryptedValues[1], encrypted.inputProof],
    },
    900_000n,
  );
  onProgress?.('3/3 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function txAddConfidentialMargin(session, vaultAddress, positionId, extraMarginUsdc, onProgress) {
  await assertVaultAuthorized(session, vaultAddress);
  const extraRaw = BigInt(Math.round(Number(extraMarginUsdc) * 1e6));
  onProgress?.('1/3 Encrypting margin top-up with Zama FHE...');
  const encrypted = await session.sdk.encrypt({
    contractAddress: vaultAddress,
    userAddress: session.account,
    values: [{ type: 'euint64', value: extraRaw }],
  });
  onProgress?.('2/3 Confirm confidential margin top-up in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: vaultAddress,
      abi: CIPHERPERP_ABI,
      functionName: 'addConfidentialMargin',
      args: [BigInt(positionId), encrypted.encryptedValues[0], encrypted.inputProof],
    },
    1_500_000n,
  );
  onProgress?.('3/3 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function txGrantAuditorAccess(session, vaultAddress, positionId, onProgress) {
  onProgress?.('1/2 Confirm selective auditor ACL grant in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: vaultAddress,
      abi: CIPHERPERP_ABI,
      functionName: 'grantAuditorAccess',
      args: [BigInt(positionId)],
    },
    650_000n,
  );
  onProgress?.('2/2 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function txClosePosition(session, vaultAddress, positionId, onProgress) {
  onProgress?.('1/2 Confirm position close in MetaMask...');
  const hash = await writeBscContract(
    session,
    {
      address: vaultAddress,
      abi: CIPHERPERP_ABI,
      functionName: 'closePosition',
      args: [BigInt(positionId)],
    },
    1_400_000n,
  );
  onProgress?.('2/2 Waiting for BSC Testnet confirmation...');
  await readOnlyPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function decryptHandlesForUser(session, contractAddress, handles, onProgress) {
  onProgress?.('1/2 Sign EIP-712 decryption permit in MetaMask...');
  await session.sdk.permits.grantPermit([contractAddress]);
  onProgress?.('2/2 Re-encrypting & decrypting handles via Zama KMS...');
  const record = await session.sdk.decryption.decryptValues(
    handles.map((h) => ({ encryptedValue: h, contractAddress })),
  );
  return handles.map((h) => record[h]);
}
