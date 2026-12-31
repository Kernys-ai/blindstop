import React, { useEffect, useMemo, useState } from 'react';
import {
  BSC_TESTNET,
  MARKETS,
  connectWalletAndZamaSdk,
  restoreWalletAndZamaSdk,
  decryptHandlesForUser,
  fetchAllMarketPrices,
  fetchMarketCandles,
  fetchVaultState,
  txAddConfidentialMargin,
  txBatchKeeperSettle,
  txClosePosition,
  txDepositLiquidity,
  txFaucetAndAuthorize,
  txGrantAuditorAccess,
  txOpenEncryptedPosition,
  txSetOperator,
  txUpdateShieldedOrders,
} from './cipherPerpClient.js';
import e2eProof from './e2eProof.json';

function shortHex(v) {
  if (!v || v.length < 14) return v || '--';
  return `${v.slice(0, 6)}...${v.slice(-4)}`;
}

// Deterministic realistic OHLC candle fallback anchored to live Chainlink price
function buildFallbackCandles(anchorPrice, currentPrice) {
  const deltas = [
    -0.016, -0.012, -0.015, -0.008, -0.011, -0.005, 0.001, -0.004, 0.005, 0.01, 0.007, 0.013, 0.009, 0.004,
    -0.002, 0.004, 0.008, 0.003, -0.001, 0.002, -0.003, 0.001, 0.005, 0.002, -0.002, 0.0,
  ];
  const candles = [];
  let prevClose = anchorPrice * (1 + deltas[0] - 0.003);
  for (let i = 0; i < deltas.length; i++) {
    const close = anchorPrice * (1 + deltas[i]);
    const open = prevClose;
    const bodyMax = Math.max(open, close);
    const bodyMin = Math.min(open, close);
    const wick = anchorPrice * (0.0025 + ((i * 7) % 5) * 0.0008);
    candles.push({
      o: open,
      h: bodyMax + wick,
      l: bodyMin - wick * 0.9,
      c: close,
      v: 40 + ((i * 19) % 60),
    });
    prevClose = close;
  }
  const lastOpen = prevClose;
  candles.push({
    o: lastOpen,
    h: Math.max(lastOpen, currentPrice) * 1.002,
    l: Math.min(lastOpen, currentPrice) * 0.998,
    c: currentPrice,
    v: 85,
  });
  return candles;
}

function PriceShieldChart({ candles, entryUsd, currentUsd, stopLossUsd, takeProfitUsd, isLong, canSeeSecrets }) {
  const series = useMemo(() => {
    if (candles && candles.length > 4) {
      const cloned = candles.slice(0, -1);
      const prev = cloned[cloned.length - 1];
      cloned.push({
        o: prev.c,
        h: Math.max(prev.c, currentUsd) * 1.0015,
        l: Math.min(prev.c, currentUsd) * 0.9985,
        c: currentUsd,
        v: prev.v * 1.15,
      });
      return cloned;
    }
    return buildFallbackCandles(entryUsd, currentUsd);
  }, [candles, entryUsd, currentUsd]);

  const allVals = [entryUsd, currentUsd];
  series.forEach((c) => {
    allVals.push(c.h, c.l);
  });
  if (stopLossUsd > 0) allVals.push(stopLossUsd);
  if (takeProfitUsd > 0) allVals.push(takeProfitUsd);

  const minP = Math.min(...allVals) * 0.99;
  const maxP = Math.max(...allVals) * 1.01;
  const span = Math.max(1, maxP - minP);
  const maxVol = Math.max(1, ...series.map((c) => c.v));

  const W = 760;
  const H = 264;
  const padL = 12;
  const padR = 78;
  const padT = 16;
  const padB = 22;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  const yOf = (price) => padT + ((maxP - price) / span) * chartH;
  const stepX = chartW / series.length;
  const candleW = Math.max(4, Math.min(13, stepX * 0.58));
  const xCenter = (idx) => padL + stepX * idx + stepX * 0.5;

  const gridPrices = [0, 0.25, 0.5, 0.75, 1].map((t) => maxP - t * span);

  const yEntry = yOf(entryUsd);
  const yCurr = yOf(currentUsd);
  const ySL = yOf(stopLossUsd);
  const yTP = yOf(takeProfitUsd);

  const bandTop = yOf(entryUsd * 1.06);
  const bandBot = yOf(entryUsd * 0.94);

  const isUp = currentUsd >= entryUsd;
  const lineColor = isUp ? '#0ecb81' : '#f6465d';
  const fmtPrice = (p) => (p >= 1000 ? `$${Math.round(p).toLocaleString()}` : `$${p.toFixed(1)}`);

  return (
    <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      <defs>
        <pattern id="cipherHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="#2b3139" strokeWidth="1" />
        </pattern>
      </defs>

      {/* Horizontal price grid */}
      {gridPrices.map((gp, i) => {
        const y = yOf(gp);
        return (
          <g key={i}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#171c22" strokeWidth="1" />
            <text
              x={W - padR + 6}
              y={y + 3}
              fill="#5e6673"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {fmtPrice(gp)}
            </text>
          </g>
        );
      })}

      {/* Volume histogram at bottom */}
      {series.map((c, i) => {
        const vh = (c.v / maxVol) * 28;
        const bull = c.c >= c.o;
        return (
          <rect
            key={`v-${i}`}
            x={xCenter(i) - candleW / 2}
            y={H - padB - vh}
            width={candleW}
            height={vh}
            fill={bull ? '#0ecb81' : '#f6465d'}
            opacity="0.16"
          />
        );
      })}

      {/* Attacker View: Sealed Ciphertext Uncertainty Band */}
      {!canSeeSecrets && (
        <g>
          <rect
            x={padL}
            y={Math.min(bandTop, bandBot)}
            width={chartW}
            height={Math.abs(bandBot - bandTop)}
            fill="url(#cipherHatch)"
            opacity="0.52"
          />
          <text
            x={padL + 12}
            y={Math.min(bandTop, bandBot) + 15}
            fill="#848e9c"
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            FHE SHIELDED BAND — DIRECTION, SL &amp; TP ENCRYPTED (ebool / euint64)
          </text>
        </g>
      )}

      {/* OHLC Candlesticks */}
      {series.map((c, i) => {
        const cx = xCenter(i);
        const bull = c.c >= c.o;
        const col = bull ? '#0ecb81' : '#f6465d';
        const yH = yOf(c.h);
        const yL = yOf(c.l);
        const yTop = yOf(Math.max(c.o, c.c));
        const yBot = yOf(Math.min(c.o, c.c));
        const bodyH = Math.max(1.5, yBot - yTop);
        return (
          <g key={`c-${i}`}>
            <line x1={cx} y1={yH} x2={cx} y2={yL} stroke={col} strokeWidth="1.2" />
            <rect x={cx - candleW / 2} y={yTop} width={candleW} height={bodyH} fill={col} />
          </g>
        );
      })}

      {/* Trader / Authorized Auditor View: Exact Encrypted SL & TP Lines */}
      {canSeeSecrets && stopLossUsd > 0 && (
        <g>
          <line
            x1={padL}
            y1={ySL}
            x2={W - padR}
            y2={ySL}
            stroke="#f6465d"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
          <rect x={W - padR + 2} y={ySL - 8} width="74" height="16" fill="#f6465d" />
          <text
            x={W - padR + 5}
            y={ySL + 3}
            fill="#ffffff"
            fontSize="9.5"
            fontWeight="600"
            fontFamily="JetBrains Mono, monospace"
          >
            SL {fmtPrice(stopLossUsd)}
          </text>
        </g>
      )}

      {canSeeSecrets && takeProfitUsd > 0 && (
        <g>
          <line
            x1={padL}
            y1={yTP}
            x2={W - padR}
            y2={yTP}
            stroke="#0ecb81"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
          <rect x={W - padR + 2} y={yTP - 8} width="74" height="16" fill="#0ecb81" />
          <text
            x={W - padR + 5}
            y={yTP + 3}
            fill="#0b0e11"
            fontSize="9.5"
            fontWeight="600"
            fontFamily="JetBrains Mono, monospace"
          >
            TP {fmtPrice(takeProfitUsd)}
          </text>
        </g>
      )}

      {/* Public Entry Price Reference */}
      <line x1={padL} y1={yEntry} x2={W - padR} y2={yEntry} stroke="#474d57" strokeWidth="1" strokeDasharray="2 3" />
      <text x={padL + 6} y={yEntry - 5} fill="#848e9c" fontSize="10" fontFamily="JetBrains Mono, monospace">
        ENTRY {fmtPrice(entryUsd)} {canSeeSecrets ? (isLong ? '· LONG' : '· SHORT') : '· SIDE SEALED'}
      </text>

      {/* Current Oracle Marker */}
      <line x1={padL} y1={yCurr} x2={W - padR} y2={yCurr} stroke={lineColor} strokeWidth="1" strokeOpacity="0.55" />
      <rect x={W - padR + 2} y={yCurr - 9} width="74" height="18" fill={lineColor} />
      <text
        x={W - padR + 5}
        y={yCurr + 3}
        fill="#0b0e11"
        fontSize="10"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        {fmtPrice(currentUsd)}
      </text>
    </svg>
  );
}

export default function App() {
  const [envMode, setEnvMode] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('blindstop_env_mode') || 'simulator';
    }
    return 'simulator';
  }); // simulator | testnet
  const [dockTab, setDockTab] = useState('positions'); // positions | mev | inspector | logs | proof | architecture
  const [mevSimStep, setMevSimStep] = useState(3); // 0=idle, 1=scan, 2=attack, 3=verdict
  const [mevSimRunning, setMevSimRunning] = useState(false);
  const [simRole, setSimRole] = useState('attacker'); // attacker | trader | auditor
  const [selectedMarketId, setSelectedMarketId] = useState(0); // 0=BNB, 1=BTC, 2=ETH

  const [marketPrices, setMarketPrices] = useState({
    0: { priceUsd: 428.4, priceCents: 42840, updatedAt: 0, live: false },
    1: { priceUsd: 44213.5, priceCents: 4421350, updatedAt: 0, live: false },
    2: { priceUsd: 1373.8, priceCents: 137380, updatedAt: 0, live: false },
  });
  const [candles, setCandles] = useState(null);
  const [vaultMode, setVaultMode] = useState('demo'); // 'demo' | 'official'
  const vaultAddress =
    vaultMode === 'official' ? BSC_TESTNET.deployedVaultOfficialCusdc : BSC_TESTNET.deployedVault;
  const [liveState, setLiveState] = useState(null);
  const [session, setSession] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [lastTxHash, setLastTxHash] = useState('');
  const [txStep, setTxStep] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [decryptedMap, setDecryptedMap] = useState({});
  const [decryptedSolvency, setDecryptedSolvency] = useState(null);

  const activeMarket = MARKETS[selectedMarketId] || MARKETS[0];
  const activeOracle = marketPrices[selectedMarketId] || marketPrices[0];

  // Order ticket state
  const [posSide, setPosSide] = useState('long');
  const [posMargin, setPosMargin] = useState('2000');
  const [posLev, setPosLev] = useState(5);
  const [posSL, setPosSL] = useState('405');
  const [posTP, setPosTP] = useState('470');
  const [liqAmount, setLiqAmount] = useState('25000');

  // Simulator position state
  const [simOracleUsd, setSimOracleUsd] = useState(428.4);
  const [simPos, setSimPos] = useState({
    id: 1,
    marketId: 0,
    entryUsd: 428.4,
    isLong: true,
    margin: 2000,
    leverage: 5,
    stopLossUsd: 407.0,
    takeProfitUsd: 471.0,
    active: true,
    settledPayout: 0,
    auditorGranted: false,
  });
  const [simLogs, setSimLogs] = useState([
    {
      kind: 'info',
      text: 'Position #1 opened @ Chainlink BNB/USD $428.40 — Side, Margin, Leverage, SL, and TP encrypted via Zama FHEVM.',
    },
  ]);

  useEffect(() => {
    fetchAllMarketPrices()
      .then((all) => {
        setMarketPrices(all);
        const px = Number(all[0].priceUsd.toFixed(2));
        setSimOracleUsd(px);
        setSimPos((prev) => ({
          ...prev,
          entryUsd: px,
          stopLossUsd: Number((px * 0.95).toFixed(2)),
          takeProfitUsd: Number((px * 1.1).toFixed(2)),
        }));
        setPosSL(String(Math.round(px * 0.95)));
        setPosTP(String(Math.round(px * 1.1)));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchMarketCandles(activeMarket.binanceSymbol, activeOracle.priceUsd).then((c) => setCandles(c));
  }, [activeMarket.binanceSymbol, activeOracle.priceUsd]);

  function handleSelectMarket(mId) {
    setSelectedMarketId(mId);
    const m = MARKETS[mId];
    const px = Number((marketPrices[mId]?.priceUsd || m.fallbackPrice).toFixed(2));
    setSimOracleUsd(px);
    setSimPos((prev) => ({
      ...prev,
      marketId: mId,
      entryUsd: px,
      stopLossUsd: Number((px * 0.95).toFixed(2)),
      takeProfitUsd: Number((px * 1.1).toFixed(2)),
      active: true,
      settledPayout: 0,
    }));
    setPosSL(String(Math.round(px * 0.95)));
    setPosTP(String(Math.round(px * 1.1)));
  }

  function simulateMoveStopToBreakeven() {
    if (!simPos.active) {
      setSimLogs((prev) => [
        {
          kind: 'probe',
          text: '[updateShieldedOrders] Position already settled — FHE.select silently no-oped (0 reverts, 0 state leakage).',
        },
        ...prev,
      ]);
      setDockTab('logs');
      return;
    }
    setSimPos((prev) => ({ ...prev, stopLossUsd: prev.entryUsd }));
    setSimLogs((prev) => [
      {
        kind: 'info',
        text: `[updateShieldedOrders] Stop-Loss silently moved to breakeven ($${simPos.entryUsd.toFixed(2)}) — MEV bots see only ciphertext handle update.`,
      },
      ...prev,
    ]);
    setDockTab('logs');
  }

  function simulateAddConfidentialMargin() {
    if (!simPos.active) {
      setSimLogs((prev) => [
        {
          kind: 'probe',
          text: '[addConfidentialMargin] Position already settled — FHE.select silently refunded 1,000 cUSDC via ERC-7984 (0 reverts, 0 funds stuck).',
        },
        ...prev,
      ]);
      setDockTab('logs');
      return;
    }
    setSimPos((prev) => ({ ...prev, margin: prev.margin + 1000 }));
    setSimLogs((prev) => [
      {
        kind: 'info',
        text: `[addConfidentialMargin] +$1,000 cUSDC silently added via ERC-7984 (new margin: $${(simPos.margin + 1000).toLocaleString()}). Liquidation distance widened without MEV signaling.`,
      },
      ...prev,
    ]);
    setDockTab('logs');
  }

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('blindstop_env_mode', envMode);
    }
  }, [envMode]);

  useEffect(() => {
    let active = true;
    restoreWalletAndZamaSdk()
      .then((s) => {
        if (!active || !s) return;
        setSession(s);
        setStatusMsg(`Reconnected ${shortHex(s.account)} on BNB Smart Chain Testnet (97)`);
        if (s.ethereum?.on) {
          s.ethereum.on('accountsChanged', (accs) => {
            if (!accs || accs.length === 0) {
              localStorage.removeItem('blindstop_wallet_connected');
              setSession(null);
            } else {
              restoreWalletAndZamaSdk().then((ns) => ns && setSession(ns)).catch(() => {});
            }
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!vaultAddress) return;
    fetchVaultState(vaultAddress)
      .then((st) => setLiveState(st))
      .catch(() => {});
  }, [vaultAddress]);

  async function handleConnect() {
    setErrorMsg('');
    setBusy('connect');
    try {
      const s = await connectWalletAndZamaSdk();
      setSession(s);
      setStatusMsg(`Connected ${shortHex(s.account)} on BNB Smart Chain Testnet (97)`);
    } catch (e) {
      setErrorMsg(e?.message || 'Wallet connection failed');
    } finally {
      setBusy('');
    }
  }

  async function runTx(name, fn) {
    if (!session) {
      setErrorMsg('Connect MetaMask first.');
      return;
    }
    setErrorMsg('');
    setStatusMsg('');
    setLastTxHash('');
    setTxStep('Preparing transaction...');
    setBusy(name);
    try {
      const txHash = await fn((step) => setTxStep(step));
      setLastTxHash(txHash || '');
      setStatusMsg(`Confirmed ${name} · ${shortHex(txHash)}`);
      if (name === 'open') {
        setDockTab('positions');
      }
      if (vaultAddress) {
        const st = await fetchVaultState(vaultAddress);
        setLiveState(st);
      }
    } catch (e) {
      setErrorMsg(e?.shortMessage || e?.message || `${name} failed`);
    } finally {
      setTxStep('');
      setBusy('');
    }
  }

  async function handleDecryptPosition(pos) {
    if (!session || !vaultAddress) return;
    setErrorMsg('');
    setTxStep('1/2 Sign EIP-712 decryption permit in MetaMask...');
    setBusy(`decrypt-${pos.id}`);
    try {
      const h = pos.handles;
      const ordered = [
        h.isLong,
        h.margin,
        h.leverage,
        h.stopLossPriceCents,
        h.takeProfitPriceCents,
        h.isActive,
        h.settledPayout,
        h.lastTriggerStatus,
      ];
      const vals = await decryptHandlesForUser(session, vaultAddress, ordered, (step) => setTxStep(step));
      setDecryptedMap((prev) => ({
        ...prev,
        [pos.id]: {
          isLong: Boolean(vals[0]),
          marginUsdc: (Number(vals[1]) / 1e6).toLocaleString(),
          leverage: Number(vals[2]),
          stopLossUsd: (Number(vals[3]) / 100).toFixed(2),
          takeProfitUsd: (Number(vals[4]) / 100).toFixed(2),
          isActive: Boolean(vals[5]),
          settledPayoutUsdc: (Number(vals[6]) / 1e6).toLocaleString(),
        },
      }));
      setLastTxHash('');
      setStatusMsg(`Position #${pos.id} decrypted via EIP-712 user permit.`);
    } catch (e) {
      setErrorMsg(e?.message || 'EIP-712 User Decryption failed (ACL required)');
    } finally {
      setTxStep('');
      setBusy('');
    }
  }

  async function handleDecryptSolvency() {
    if (!session || !vaultAddress || !liveState?.vaultLiquidityHandle) return;
    setErrorMsg('');
    setTxStep('1/2 Sign EIP-712 decryption permit in MetaMask...');
    setBusy('decrypt-solvency');
    try {
      const vals = await decryptHandlesForUser(
        session,
        vaultAddress,
        [liveState.vaultLiquidityHandle, liveState.totalLockedMarginHandle],
        (step) => setTxStep(step),
      );
      const liq = Number(vals[0]) / 1e6;
      const locked = Number(vals[1]) / 1e6;
      setDecryptedSolvency({
        vaultLiquidityUsdc: liq.toLocaleString(undefined, { maximumFractionDigits: 2 }),
        totalLockedMarginUsdc: locked.toLocaleString(undefined, { maximumFractionDigits: 2 }),
        ratio: locked > 0 ? `${Math.round((liq / locked) * 100)}%` : '100%+ Backed',
      });
      setLastTxHash('');
      setStatusMsg('Protocol solvency handles decrypted via EIP-712 (Admin/Auditor ACL).');
    } catch (e) {
      setErrorMsg(e?.message || 'Solvency decryption requires Admin or designated Auditor ACL');
    } finally {
      setTxStep('');
      setBusy('');
    }
  }

  function handleOpenOrder() {
    if (envMode === 'simulator') {
      const px = simOracleUsd;
      setSimPos({
        id: simPos.id + 1,
        entryUsd: px,
        isLong: posSide === 'long',
        margin: Number(posMargin) || 2000,
        leverage: Number(posLev) || 5,
        stopLossUsd: Number(posSL) || 0,
        takeProfitUsd: Number(posTP) || 0,
        active: true,
        settledPayout: 0,
        auditorGranted: false,
      });
      setSimLogs((prev) => [
        {
          kind: 'info',
          text: `Position #${simPos.id + 1} opened @ $${px.toFixed(2)} — 5 encrypted parameters sealed on-chain.`,
        },
        ...prev,
      ]);
      setStatusMsg(`Simulated encrypted ${posSide.toUpperCase()} opened at $${px.toFixed(2)}.`);
      return;
    }

    runTx('openPosition', (onProgress) =>
      txOpenEncryptedPosition(
        session,
        vaultAddress,
        {
          marketId: selectedMarketId,
          label: `${activeMarket.symbol}-${posLev}x-${posSide.toUpperCase()}`,
          isLong: posSide === 'long',
          marginUsdc: posMargin,
          leverage: posLev,
          stopLossUsd: posSL,
          takeProfitUsd: posTP,
        },
        onProgress,
      ),
    );
  }

  function simulateKeeperProbe() {
    const price = simOracleUsd;
    const hitSL = simPos.isLong ? price <= simPos.stopLossUsd : price >= simPos.stopLossUsd;
    const hitTP = simPos.isLong ? price >= simPos.takeProfitUsd : price <= simPos.takeProfitUsd;
    const notional = simPos.margin * simPos.leverage;
    const pnl = ((notional * (price - simPos.entryUsd)) / simPos.entryUsd) * (simPos.isLong ? 1 : -1);
    const wipedOut = pnl <= -simPos.margin;
    const shouldSettle = simPos.active && (hitSL || hitTP || wipedOut);

    if (shouldSettle) {
      const payout = Math.max(0, Math.round(simPos.margin + pnl));
      setSimPos((prev) => ({ ...prev, active: false, settledPayout: payout }));
      setSimLogs((prev) => [
        {
          kind: 'settled',
          text: `[Keeper @ $${price.toFixed(2)}] tx succeeded (0 reverts). ERC-7984 settlement executed — Trader/Auditor decrypts: SETTLED ($${payout.toLocaleString()} cUSDC).`,
        },
        ...prev,
      ]);
    } else {
      setSimLogs((prev) => [
        {
          kind: 'probe',
          text: `[MEV Probe @ $${price.toFixed(2)}] tx succeeded (0 reverts) — FHE.select transferred encrypted 0. Stop-Loss level remains completely hidden.`,
        },
        ...prev,
      ]);
    }
    setDockTab('logs');
  }

  const canSeeSimSecrets = simRole === 'trader' || (simRole === 'auditor' && simPos.auditorGranted);
  const displayPrice =
    envMode === 'simulator'
      ? simOracleUsd
      : selectedMarketId === 0 && liveState
        ? liveState.oraclePriceCents / 100
        : activeOracle.priceUsd;
  const notionalUsd = (Number(posMargin) || 0) * (Number(posLev) || 1);
  const estLiqPrice =
    posSide === 'long'
      ? displayPrice * (1 - 1 / Math.max(1, Number(posLev)))
      : displayPrice * (1 + 1 / Math.max(1, Number(posLev)));

  function runMevComparisonSim() {
    setDockTab('mev');
    setMevSimRunning(true);
    setMevSimStep(1);
    setTimeout(() => setMevSimStep(2), 750);
    setTimeout(() => {
      setMevSimStep(3);
      setMevSimRunning(false);
    }, 1650);
  }

  return (
    <div className="terminal">
      {/* Top Market Ticker Bar */}
      <header className="market-bar">
        <div className="market-left">
          <div className="wordmark">
            <svg className="wordmark-svg" width="26" height="26" viewBox="0 0 128 128" fill="none" aria-hidden="true">
              <defs>
                <linearGradient id="bsHdrRing" x1="18" y1="14" x2="110" y2="114" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#6EFFD8" />
                  <stop offset="45%" stopColor="#00E5A0" />
                  <stop offset="100%" stopColor="#007A68" />
                </linearGradient>
                <linearGradient id="bsHdrCore" x1="30" y1="26" x2="98" y2="102" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#A7FFEA" />
                  <stop offset="42%" stopColor="#00E5A0" />
                  <stop offset="100%" stopColor="#006B5E" />
                </linearGradient>
                <linearGradient id="bsHdrGold" x1="22" y1="98" x2="106" y2="30" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#C98800" />
                  <stop offset="35%" stopColor="#F5BE14" />
                  <stop offset="68%" stopColor="#FFF0A8" />
                  <stop offset="100%" stopColor="#F0B90B" />
                </linearGradient>
                <mask id="bsHdrCrescent">
                  <rect width="128" height="128" fill="black" />
                  <circle cx="64" cy="64" r="35" fill="white" />
                  <circle cx="51" cy="59" r="30.5" fill="black" />
                  <g transform="rotate(-36 64 64)">
                    <rect x="8" y="55" width="112" height="18" rx="9" fill="black" />
                  </g>
                </mask>
                <mask id="bsHdrRingMask">
                  <rect width="128" height="128" fill="white" />
                  <g transform="rotate(-36 64 64)">
                    <rect x="6" y="54" width="116" height="20" rx="10" fill="black" />
                  </g>
                </mask>
              </defs>
              <circle cx="64" cy="64" r="47" stroke="url(#bsHdrRing)" strokeWidth="7" mask="url(#bsHdrRingMask)" />
              <rect width="128" height="128" fill="url(#bsHdrCore)" mask="url(#bsHdrCrescent)" />
              <g transform="rotate(-36 64 64)">
                <rect x="18" y="59.2" width="92" height="9.6" rx="4.8" fill="url(#bsHdrGold)" />
              </g>
            </svg>
            <span>
              BLIND<span style={{ color: '#00E5A0' }}>STOP</span>
            </span>
          </div>
          <div className="divider-v" />
          <div className="market-tabs">
            {MARKETS.map((m) => (
              <button
                key={m.id}
                className={`market-pill ${selectedMarketId === m.id ? 'active' : ''}`}
                onClick={() => handleSelectMarket(m.id)}
              >
                {m.symbol}
              </button>
            ))}
          </div>
          <div className="stat-strip">
            <div className="stat-item">
              <span className="stat-label">Chainlink Oracle</span>
              <span className="stat-val price-main mono">${displayPrice.toFixed(2)}</span>
            </div>
            <div className="stat-item">
              <span className="stat-label">Privacy Engine</span>
              <span className="stat-val mono">Zama FHEVM v0.14</span>
            </div>
            <div className="stat-item">
              <span className="stat-label">Vault Contract</span>
              <span className="stat-val mono">
                <a href={`${BSC_TESTNET.explorerUrl}/address/${vaultAddress}`} target="_blank" rel="noreferrer">
                  {shortHex(vaultAddress)}
                </a>
              </span>
            </div>
            <div className="stat-item">
              <span className="stat-label">Network</span>
              <span className="stat-val mono">BSC Testnet (97)</span>
            </div>
          </div>
        </div>

        <div className="market-right">
          <div className="env-switch">
            <button
              className={`env-btn ${envMode === 'simulator' ? 'active' : ''}`}
              onClick={() => setEnvMode('simulator')}
            >
              Simulator
            </button>
            <button
              className={`env-btn ${envMode === 'testnet' ? 'active' : ''}`}
              onClick={() => setEnvMode('testnet')}
            >
              BSC Testnet Live
            </button>
          </div>
          <button
            className={`btn-wallet ${session ? 'connected mono' : ''}`}
            disabled={busy === 'connect'}
            onClick={handleConnect}
          >
            {session ? shortHex(session.account) : 'Connect MetaMask'}
          </button>
        </div>
      </header>

      {txStep && (
        <div className="notice-bar pending">
          <span className="mono">{txStep}</span>
        </div>
      )}
      {errorMsg && (
        <div className="notice-bar error">
          <span>{errorMsg}</span>
          <button className="btn-flat" onClick={() => setErrorMsg('')}>
            Dismiss
          </button>
        </div>
      )}
      {statusMsg && (
        <div className="notice-bar ok">
          <span className="mono">
            {statusMsg}
            {lastTxHash && (
              <>
                {' · '}
                <a
                  href={`${BSC_TESTNET.explorerUrl}/tx/${lastTxHash}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#fcd535', textDecoration: 'underline' }}
                >
                  View on BscScan ↗
                </a>
              </>
            )}
          </span>
          <button
            className="btn-flat"
            onClick={() => {
              setStatusMsg('');
              setLastTxHash('');
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 2-Pane Trading Desk */}
      <div className="workspace">
        <div className="main-pane">
          {/* Chart Top Strip: Perspective Switcher */}
          <div className="chart-header">
            <div className="role-group">
              <span className="role-label">On-Chain View</span>
              <button
                className={`role-tab attacker ${simRole === 'attacker' ? 'active' : ''}`}
                onClick={() => setSimRole('attacker')}
              >
                MEV / Public Observer
              </button>
              <button
                className={`role-tab ${simRole === 'trader' ? 'active' : ''}`}
                onClick={() => setSimRole('trader')}
              >
                Trader (ACL Owner)
              </button>
              <button
                className={`role-tab ${simRole === 'auditor' ? 'active' : ''}`}
                onClick={() => setSimRole('auditor')}
              >
                Risk Auditor ({simPos.auditorGranted ? 'Granted' : 'Blocked'})
              </button>
            </div>
            <div className="mono" style={{ fontSize: 11, color: '#5e6673' }}>
              Feed: {activeMarket.pair} · {shortHex(activeMarket.feed)}
            </div>
          </div>

          {/* Interactive Price & Shielded Stop-Loss Chart */}
          <div className="chart-wrap">
            <PriceShieldChart
              candles={candles}
              entryUsd={simPos.entryUsd}
              currentUsd={displayPrice}
              stopLossUsd={simPos.stopLossUsd}
              takeProfitUsd={simPos.takeProfitUsd}
              isLong={simPos.isLong}
              canSeeSecrets={canSeeSimSecrets}
            />
          </div>

          {/* Stop-Hunt Oracle Scrubber */}
          <div className="sim-controls">
            <div className="scrubber-group">
              <span className="stat-label" style={{ whiteSpace: 'nowrap' }}>
                Simulate Price
              </span>
              <input
                type="range"
                min={Math.round(simPos.entryUsd * 0.8)}
                max={Math.round(simPos.entryUsd * 1.2)}
                step={simPos.entryUsd >= 5000 ? '50' : '0.5'}
                value={simOracleUsd}
                onChange={(e) => setSimOracleUsd(Number(e.target.value))}
              />
              <span className="mono" style={{ fontSize: 12, minWidth: 74, textAlign: 'right' }}>
                ${simOracleUsd >= 1000 ? Math.round(simOracleUsd).toLocaleString() : simOracleUsd.toFixed(2)}
              </span>
            </div>
            <div className="sim-action-row">
              <button className="btn-flat accent" onClick={runMevComparisonSim}>
                {mevSimRunning ? 'Simulating...' : '▶ MEV Stop-Hunt Compare'}
              </button>
              <button className="btn-flat danger" onClick={simulateKeeperProbe}>
                Probe Stop-Loss
              </button>
              <button className="btn-flat" onClick={simulateMoveStopToBreakeven}>
                SL → Breakeven
              </button>
              <button className="btn-flat" onClick={simulateAddConfidentialMargin}>
                +$1k Margin
              </button>
              <button
                className="btn-flat accent"
                onClick={() => setSimPos((p) => ({ ...p, auditorGranted: !p.auditorGranted }))}
              >
                {simPos.auditorGranted ? 'Revoke Auditor' : 'Grant Auditor'}
              </button>
            </div>
          </div>

          {/* Docked Bottom Tabs */}
          <div className="dock">
            <div className="dock-tabs">
              <button
                className={`dock-tab ${dockTab === 'positions' ? 'active' : ''}`}
                onClick={() => setDockTab('positions')}
              >
                {envMode === 'simulator' ? 'Shielded Position (Sim)' : `Live Positions (${liveState?.totalPositions || 0})`}
              </button>
              <button
                className={`dock-tab mev-tab ${dockTab === 'mev' ? 'active' : ''}`}
                onClick={() => setDockTab('mev')}
              >
                MEV Stop-Hunt Compare
              </button>
              <button
                className={`dock-tab ${dockTab === 'inspector' ? 'active' : ''}`}
                onClick={() => setDockTab('inspector')}
              >
                Ciphertext Inspector
              </button>
              <button
                className={`dock-tab ${dockTab === 'logs' ? 'active' : ''}`}
                onClick={() => setDockTab('logs')}
              >
                Zero-Leakage Log ({simLogs.length})
              </button>
              <button
                className={`dock-tab ${dockTab === 'proof' ? 'active' : ''}`}
                onClick={() => setDockTab('proof')}
              >
                BSC Testnet Proof ({e2eProof.steps.length})
              </button>
              <button
                className={`dock-tab ${dockTab === 'architecture' ? 'active' : ''}`}
                onClick={() => setDockTab('architecture')}
              >
                Why FHE vs Commit-Reveal
              </button>
            </div>

            <div className="dock-body">
              {dockTab === 'positions' && envMode === 'simulator' && (
                <table className="desk-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Side</th>
                      <th>Entry</th>
                      <th>Margin / Lev</th>
                      <th>Stop-Loss</th>
                      <th>Take-Profit</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="mono">#{simPos.id}</td>
                      <td>
                        {canSeeSimSecrets ? (
                          <span className={simPos.isLong ? 'tag-long' : 'tag-short'}>
                            {simPos.isLong ? 'LONG' : 'SHORT'}
                          </span>
                        ) : (
                          <span className="sealed-val">ebool: 0x8a3f..</span>
                        )}
                      </td>
                      <td className="mono">${simPos.entryUsd.toFixed(2)}</td>
                      <td className="mono">
                        {canSeeSimSecrets ? (
                          `$${simPos.margin.toLocaleString()} · ${simPos.leverage}x`
                        ) : (
                          <span className="sealed-val">euint64: 0x4c91..</span>
                        )}
                      </td>
                      <td className="mono">
                        {canSeeSimSecrets ? (
                          `$${simPos.stopLossUsd.toFixed(2)}`
                        ) : (
                          <span className="sealed-val">SEALED</span>
                        )}
                      </td>
                      <td className="mono">
                        {canSeeSimSecrets ? (
                          `$${simPos.takeProfitUsd.toFixed(2)}`
                        ) : (
                          <span className="sealed-val">SEALED</span>
                        )}
                      </td>
                      <td className="mono">
                        {canSeeSimSecrets ? (
                          simPos.active ? 'ACTIVE' : `SETTLED ($${simPos.settledPayout.toLocaleString()})`
                        ) : (
                          <span className="sealed-val">ZERO-LEAK</span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              )}

              {dockTab === 'positions' && envMode === 'testnet' && (
                <table className="desk-table">
                  <thead>
                    <tr>
                      <th>Position</th>
                      <th>Entry</th>
                      <th>Ciphertext Handles</th>
                      <th>EIP-712 Decrypted</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveState?.positions?.length ? (
                      liveState.positions.map((pos) => {
                        const dec = decryptedMap[pos.id];
                        return (
                          <tr key={pos.id}>
                            <td className="mono">
                              #{pos.id} {pos.label}
                            </td>
                            <td className="mono">${(pos.entryPriceCents / 100).toFixed(2)}</td>
                            <td className="mono" style={{ color: '#848e9c' }}>
                              {shortHex(pos.handles.isLong)} / {shortHex(pos.handles.stopLossPriceCents)}
                            </td>
                            <td className="mono">
                              {dec ? (
                                `${dec.isLong ? 'LONG' : 'SHORT'} ${dec.leverage}x · $${dec.marginUsdc} · SL $${dec.stopLossUsd}`
                              ) : (
                                <span className="sealed-val">ACL ENCRYPTED</span>
                              )}
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                                <button
                                  className="btn-flat"
                                  disabled={Boolean(busy)}
                                  onClick={() => handleDecryptPosition(pos)}
                                >
                                  {busy === `decrypt-${pos.id}` ? '...' : 'Decrypt'}
                                </button>
                                <button
                                  className="btn-flat"
                                  disabled={Boolean(busy)}
                                  title="Live updateShieldedOrders: move Stop-Loss to entry breakeven"
                                  onClick={() => {
                                    const entryUsd = pos.entryPriceCents / 100;
                                    const tpUsd = dec?.takeProfitUsd ? Number(dec.takeProfitUsd) : entryUsd * 1.15;
                                    runTx(`sl-be-${pos.id}`, (onProgress) =>
                                      txUpdateShieldedOrders(session, vaultAddress, pos.id, entryUsd, tpUsd, onProgress),
                                    );
                                  }}
                                >
                                  SL→BE
                                </button>
                                <button
                                  className="btn-flat"
                                  disabled={Boolean(busy)}
                                  title="Live addConfidentialMargin: +500 encrypted cUSDC"
                                  onClick={() =>
                                    runTx(`topup-${pos.id}`, (onProgress) =>
                                      txAddConfidentialMargin(session, vaultAddress, pos.id, 500, onProgress),
                                    )
                                  }
                                >
                                  +$500
                                </button>
                                <button
                                  className="btn-flat"
                                  disabled={Boolean(busy)}
                                  title="Live checkAndSettleBatch: zero-leakage keeper probe"
                                  onClick={() =>
                                    runTx(`batch-${pos.id}`, (onProgress) =>
                                      txBatchKeeperSettle(session, vaultAddress, [pos.id], onProgress),
                                    )
                                  }
                                >
                                  Batch Probe
                                </button>
                                <button
                                  className="btn-flat"
                                  disabled={Boolean(busy)}
                                  title="Live grantAuditorAccess: selective auditor ACL"
                                  onClick={() =>
                                    runTx(`auditor-${pos.id}`, (onProgress) =>
                                      txGrantAuditorAccess(session, vaultAddress, pos.id, onProgress),
                                    )
                                  }
                                >
                                  Auditor ACL
                                </button>
                                <button
                                  className="btn-flat danger"
                                  disabled={Boolean(busy)}
                                  onClick={() =>
                                    runTx(`close-${pos.id}`, (onProgress) =>
                                      txClosePosition(session, vaultAddress, pos.id, onProgress),
                                    )
                                  }
                                >
                                  Close
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={5} style={{ color: '#5e6673', padding: '18px 8px' }}>
                          No live positions opened on {shortHex(vaultAddress)} yet. Claim testnet cUSDC on the right
                          panel and submit an encrypted order.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}

              {dockTab === 'inspector' && (() => {
                const livePos = envMode === 'testnet' ? liveState?.positions?.[0] : null;
                const liveDec = livePos ? decryptedMap[livePos.id] : null;
                const isLive = envMode === 'testnet';
                return (
                <div className="inspector-grid">
                  <div className="inspector-panel">
                    <div className="inspector-head">
                      <span>{isLive ? `Live BSC Testnet Handles (#${livePos?.id || '-'})` : 'MEV Bot / BscScan Public View'}</span>
                      <span className="sealed-val">ZERO PLAINTEXT</span>
                    </div>
                    <table className="desk-table">
                      <tbody>
                        <tr>
                          <td>isLong (ebool)</td>
                          <td className="mono" style={{ color: '#848e9c' }}>
                            {livePos ? shortHex(livePos.handles.isLong) : '0x8a3f...00610100'}
                          </td>
                        </tr>
                        <tr>
                          <td>margin (euint64)</td>
                          <td className="mono" style={{ color: '#848e9c' }}>
                            {livePos ? shortHex(livePos.handles.margin) : '0x4c91...00610500'}
                          </td>
                        </tr>
                        <tr>
                          <td>stopLossPriceCents</td>
                          <td className="mono" style={{ color: '#848e9c' }}>
                            {livePos ? shortHex(livePos.handles.stopLossPriceCents) : '0x7e2d...00610500'}
                          </td>
                        </tr>
                        <tr>
                          <td>takeProfitPriceCents</td>
                          <td className="mono" style={{ color: '#848e9c' }}>
                            {livePos ? shortHex(livePos.handles.takeProfitPriceCents) : '0x19fb...00610500'}
                          </td>
                        </tr>
                        <tr>
                          <td>vaultLiquidity / locked</td>
                          <td className="mono" style={{ color: '#848e9c' }}>
                            {liveState?.vaultLiquidityHandle
                              ? `${shortHex(liveState.vaultLiquidityHandle)} / ${shortHex(liveState.totalLockedMarginHandle)}`
                              : '0xc04a...00610100'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="inspector-panel">
                    <div className="inspector-head">
                      <span>
                        {isLive
                          ? 'EIP-712 Live Decrypted View (MetaMask)'
                          : `EIP-712 Decrypted View (${simRole.toUpperCase()})`}
                      </span>
                      {isLive ? (
                        <div style={{ display: 'flex', gap: 6 }}>
                          {livePos && (
                            <button
                              className="btn-flat"
                              disabled={!session || Boolean(busy)}
                              onClick={() => handleDecryptPosition(livePos)}
                            >
                              {busy === `decrypt-${livePos.id}` ? '...' : `Decrypt #${livePos.id}`}
                            </button>
                          )}
                          <button
                            className="btn-flat"
                            disabled={!session || Boolean(busy)}
                            onClick={handleDecryptSolvency}
                          >
                            {busy === 'decrypt-solvency' ? '...' : 'Decrypt Solvency'}
                          </button>
                        </div>
                      ) : (
                        <span style={{ color: canSeeSimSecrets ? '#0ecb81' : '#f6465d' }}>
                          {canSeeSimSecrets ? 'ACL AUTHORIZED' : 'ACL DENIED'}
                        </span>
                      )}
                    </div>
                    <table className="desk-table">
                      <tbody>
                        <tr>
                          <td>Direction · Leverage</td>
                          <td className="mono">
                            {isLive
                              ? liveDec
                                ? `${liveDec.isLong ? 'LONG' : 'SHORT'} · ${liveDec.leverage}x`
                                : '[CLICK DECRYPT WITH ACL WALLET]'
                              : canSeeSimSecrets
                                ? `${simPos.isLong ? 'LONG' : 'SHORT'} · ${simPos.leverage}x`
                                : '[ACL_DENIED]'}
                          </td>
                        </tr>
                        <tr>
                          <td>Locked Margin</td>
                          <td className="mono">
                            {isLive
                              ? liveDec
                                ? `$${liveDec.marginUsdc} cUSDC`
                                : '[SEALED ON BSC TESTNET]'
                              : canSeeSimSecrets
                                ? `$${simPos.margin.toLocaleString()} cUSDC`
                                : '[ACL_DENIED]'}
                          </td>
                        </tr>
                        <tr>
                          <td>Stop-Loss / Take-Profit</td>
                          <td className="mono">
                            {isLive
                              ? liveDec
                                ? `$${liveDec.stopLossUsd} / $${liveDec.takeProfitUsd}`
                                : '[SEALED ON BSC TESTNET]'
                              : canSeeSimSecrets
                                ? `$${simPos.stopLossUsd.toFixed(2)} / $${simPos.takeProfitUsd.toFixed(2)}`
                                : '[ACL_DENIED]'}
                          </td>
                        </tr>
                        <tr>
                          <td>Vault Solvency (Auditor)</td>
                          <td className="mono">
                            {isLive
                              ? decryptedSolvency
                                ? `LP $${decryptedSolvency.vaultLiquidityUsdc} · Locked $${decryptedSolvency.totalLockedMarginUsdc} cUSDC`
                                : '[CLICK DECRYPT SOLVENCY (ADMIN/AUDITOR)]'
                              : simRole === 'auditor' || simRole === 'trader'
                                ? `LP $50,000 · Locked $${simPos.active ? simPos.margin.toLocaleString() : '0'} cUSDC`
                                : '[AUDITOR_ACL_ONLY]'}
                          </td>
                        </tr>
                        <tr>
                          <td>Protocol Solvency Ratio</td>
                          <td className="mono" style={{ color: '#0ecb81' }}>
                            {isLive
                              ? decryptedSolvency
                                ? `${decryptedSolvency.ratio} (EIP-712 Verified)`
                                : '[SEALED AGGREGATE]'
                              : simRole === 'auditor' || simRole === 'trader'
                                ? '100% Backed (Encrypted)'
                                : '[SEALED]'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
                );
              })()}

              {dockTab === 'logs' && (
                <div className="log-feed">
                  {simLogs.map((l, idx) => (
                    <div key={idx} className={`log-row mono ${l.kind}`}>
                      {l.text}
                    </div>
                  ))}
                </div>
              )}

              {dockTab === 'proof' && (
                <table className="desk-table">
                  <thead>
                    <tr>
                      <th>Step</th>
                      <th>Role</th>
                      <th>On-Chain Action</th>
                      <th>BscScan Tx</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="mono">Deploy 1</td>
                      <td>Deployer</td>
                      <td>ERC-7984 ConfidentialMarginToken (cUSDC)</td>
                      <td className="mono">
                        <a
                          href={`${BSC_TESTNET.explorerUrl}/tx/${e2eProof.tokenDeployTx}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {shortHex(e2eProof.tokenDeployTx)}
                        </a>
                      </td>
                    </tr>
                    <tr>
                      <td className="mono">Deploy 2</td>
                      <td>Deployer</td>
                      <td>BlindStop Vault (Chainlink BNB/USD + Zama FHEVM)</td>
                      <td className="mono">
                        <a
                          href={`${BSC_TESTNET.explorerUrl}/tx/${e2eProof.vaultDeployTx}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {shortHex(e2eProof.vaultDeployTx)}
                        </a>
                      </td>
                    </tr>
                    {e2eProof.steps.map((s) => (
                      <tr key={s.id}>
                        <td className="mono">#{s.id}</td>
                        <td>{s.role}</td>
                        <td>{s.label}</td>
                        <td className="mono">
                          <a href={`${BSC_TESTNET.explorerUrl}/tx/${s.txHash}`} target="_blank" rel="noreferrer">
                            {shortHex(s.txHash)}
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {dockTab === 'mev' && (() => {
                const entry = simPos.entryUsd;
                const sl = simPos.stopLossUsd;
                const wickPrice = simPos.isLong ? sl * 0.996 : sl * 1.004;
                const reboundPrice = simPos.isLong ? entry * 1.022 : entry * 0.978;
                const fmtUsd = (p) => (p >= 1000 ? `$${Math.round(p).toLocaleString()}` : `$${p.toFixed(2)}`);
                const reboundProfit = Math.round(simPos.margin * simPos.leverage * 0.022);
                const publicLoss = Math.round(simPos.margin * Math.min(0.95, (Math.abs(entry - sl) / entry) * simPos.leverage));
                return (
                  <div className="mev-compare-wrap">
                    <div className="mev-toolbar">
                      <div className="mev-summary-meta">
                        <span className="mev-pill">LIVE SCENARIO</span>
                        <span className="mono" style={{ fontSize: 11, color: '#848e9c' }}>
                          {activeMarket.pair} · Entry {fmtUsd(entry)} · {simPos.leverage}x {simPos.isLong ? 'LONG' : 'SHORT'} · Margin ${simPos.margin.toLocaleString()} · Hidden SL {fmtUsd(sl)}
                        </span>
                      </div>
                      <button className="btn-flat accent" disabled={mevSimRunning} onClick={runMevComparisonSim}>
                        {mevSimRunning ? 'Running 3-Step Attack...' : '▶ Replay 1-Click Stop-Hunt'}
                      </button>
                    </div>

                    <div className="mev-grid">
                      {/* Left: Public Perp */}
                      <div className="mev-card vuln">
                        <div className="mev-card-head">
                          <span className="mev-title vuln">Traditional Public Perp DEX</span>
                          <span className="mev-badge vuln">STOP-HUNTED</span>
                        </div>
                        <div className="mev-steps">
                          <div className={`mev-step ${mevSimStep >= 1 ? 'shown' : ''}`}>
                            <span className="mev-step-num">1</span>
                            <div>
                              <strong>Mempool &amp; Storage Read (Plaintext)</strong>
                              <p className="mono">
                                side={simPos.isLong ? 'LONG' : 'SHORT'} · stopLoss={fmtUsd(sl)} · margin=${simPos.margin.toLocaleString()}
                              </p>
                            </div>
                          </div>
                          <div className={`mev-step ${mevSimStep >= 2 ? 'shown' : ''}`}>
                            <span className="mev-step-num">2</span>
                            <div>
                              <strong>Targeted Flash Wick to {fmtUsd(wickPrice)}</strong>
                              <p>
                                MEV bot pushes spot just past {fmtUsd(sl)}, sweeps the stop cluster, then lets price rebound to {fmtUsd(reboundPrice)}.
                              </p>
                            </div>
                          </div>
                          <div className={`mev-step ${mevSimStep >= 3 ? 'shown' : ''}`}>
                            <span className="mev-step-num">3</span>
                            <div>
                              <strong>Outcome: Forced Stop-Out</strong>
                              <div className="mev-verdict vuln mono">
                                Trader: -${publicLoss.toLocaleString()} (STOPPED OUT) · MEV Bot: +${Math.round(publicLoss * 0.85).toLocaleString()}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Right: BlindStop v2 */}
                      <div className="mev-card safe">
                        <div className="mev-card-head">
                          <span className="mev-title safe">BlindStop v2 (Zama FHEVM + ERC-7984)</span>
                          <span className="mev-badge safe">ZERO-LEAKAGE</span>
                        </div>
                        <div className="mev-steps">
                          <div className={`mev-step ${mevSimStep >= 1 ? 'shown' : ''}`}>
                            <span className="mev-step-num">1</span>
                            <div>
                              <strong>On-Chain Storage Read (Sealed Handles)</strong>
                              <p className="mono">
                                side=ebool:0x8a3f.. · stopLoss=euint64:0x7e21.. · PubDecrypt=0
                              </p>
                            </div>
                          </div>
                          <div className={`mev-step ${mevSimStep >= 2 ? 'shown' : ''}`}>
                            <span className="mev-step-num">2</span>
                            <div>
                              <strong>Blind Keeper Probe → Branchless No-Op</strong>
                              <p>
                                Bot probes blindly via <code>checkAndSettlePosition()</code>. <code>FHE.select</code> transfers encrypted <code>0</code> with 100% identical <code>PositionChecked</code> log footprint.
                              </p>
                            </div>
                          </div>
                          <div className={`mev-step ${mevSimStep >= 3 ? 'shown' : ''}`}>
                            <span className="mev-step-num">3</span>
                            <div>
                              <strong>Outcome: Position Protected</strong>
                              <div className="mev-verdict safe mono">
                                Trader: +${reboundProfit.toLocaleString()} at {fmtUsd(reboundPrice)} · MEV Bot: Gas Wasted (0 bits leaked)
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {dockTab === 'architecture' && (
                <div className="compare-grid">
                  <div className="compare-col">
                    <h4 style={{ color: '#f6465d' }}>Public Perp DEX (Vulnerable to Stop-Hunting)</h4>
                    <p>
                      Direction, leverage, and stop-loss / liquidation thresholds are readable in plaintext. Predatory
                      traders and MEV bots push spot prices just enough to sweep clustered stops. Commit-reveal cannot
                      solve this because triggers must evaluate continuously against live Chainlink prices.
                    </p>
                  </div>
                  <div className="compare-col">
                    <h4 style={{ color: '#0ecb81' }}>BlindStop (Zama FHEVM + ERC-7984 + Chainlink)</h4>
                    <p>
                      All five position parameters are encrypted client-side. Permissionless keepers evaluate live
                      Chainlink BNB/USD directly on ciphertext via FHE.le / FHE.ge / FHE.select. Unmet probes silently
                      transfer encrypted 0 with zero reverts, leaking zero information about stop levels.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Order Ticket Panel */}
        <aside className="order-pane">
          <div className="order-header">
            <span>Shielded Order Ticket</span>
            <span className="mono" style={{ fontSize: 11, color: '#5e6673' }}>
              {envMode === 'simulator' ? 'SIM MODE' : 'BSC TESTNET'}
            </span>
          </div>

          <div className="order-body">
            <div className="side-toggle">
              <button
                className={`side-btn long ${posSide === 'long' ? 'active' : ''}`}
                onClick={() => setPosSide('long')}
              >
                Long
              </button>
              <button
                className={`side-btn short ${posSide === 'short' ? 'active' : ''}`}
                onClick={() => setPosSide('short')}
              >
                Short
              </button>
            </div>

            <div className="input-box">
              <div className="input-label-row">
                <span>Collateral Margin</span>
                <span className="enc-hint">euint64 · ERC-7984</span>
              </div>
              <div className="input-shell">
                <input value={posMargin} onChange={(e) => setPosMargin(e.target.value)} />
                <span className="input-unit">cUSDC</span>
              </div>
            </div>

            <div className="lev-row">
              <div className="input-label-row">
                <span>Encrypted Leverage</span>
                <span className="mono" style={{ color: '#eaecef' }}>
                  {posLev}x
                </span>
              </div>
              <input
                type="range"
                min="1"
                max="20"
                step="1"
                value={posLev}
                onChange={(e) => setPosLev(Number(e.target.value))}
              />
              <div className="lev-ticks">
                <span>1x</span>
                <span>5x</span>
                <span>10x</span>
                <span>15x</span>
                <span>20x</span>
              </div>
            </div>

            <div className="input-grid-2">
              <div className="input-box">
                <div className="input-label-row">
                  <span>Stop-Loss</span>
                  <span className="enc-hint">
                    {Number(posSL) > 0 && displayPrice > 0
                      ? `${(((Number(posSL) - displayPrice) / displayPrice) * 100 >= 0 ? '+' : '')}${(((Number(posSL) - displayPrice) / displayPrice) * 100).toFixed(1)}%`
                      : 'SEALED'}
                  </span>
                </div>
                <div className="input-shell">
                  <input value={posSL} onChange={(e) => setPosSL(e.target.value)} />
                  <span className="input-unit">USD</span>
                </div>
              </div>
              <div className="input-box">
                <div className="input-label-row">
                  <span>Take-Profit</span>
                  <span className="enc-hint">
                    {Number(posTP) > 0 && displayPrice > 0
                      ? `${(((Number(posTP) - displayPrice) / displayPrice) * 100 >= 0 ? '+' : '')}${(((Number(posTP) - displayPrice) / displayPrice) * 100).toFixed(1)}%`
                      : 'SEALED'}
                  </span>
                </div>
                <div className="input-shell">
                  <input value={posTP} onChange={(e) => setPosTP(e.target.value)} />
                  <span className="input-unit">USD</span>
                </div>
              </div>
            </div>

            <div className="summary-block mono">
              <div className="summary-line">
                <span>Oracle Entry</span>
                <strong>${displayPrice.toFixed(2)}</strong>
              </div>
              <div className="summary-line">
                <span>Position Notional</span>
                <strong>${notionalUsd.toLocaleString()}</strong>
              </div>
              <div className="summary-line">
                <span>Est. Liquidation</span>
                <strong>${Math.max(0, estLiqPrice).toFixed(2)}</strong>
              </div>
              <div className="summary-line">
                <span>Mempool / BscScan Leak</span>
                <strong style={{ color: '#0ecb81' }}>0% (FHE)</strong>
              </div>
            </div>

            <button
              className={`btn-submit ${posSide}`}
              disabled={Boolean(busy)}
              onClick={handleOpenOrder}
            >
              {busy === 'openPosition'
                ? 'Encrypting & Submitting...'
                : envMode === 'simulator'
                  ? `Simulate Shielded ${posSide === 'long' ? 'Long' : 'Short'}`
                  : `Encrypt & Open ${posSide === 'long' ? 'Long' : 'Short'}`}
            </button>
          </div>

          {/* Testnet Faucet & Vault Liquidity Utility */}
          <div className="utility-section">
            <div className="utility-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>BSC Testnet ERC-7984 Utilities</span>
              <span className="mono" style={{ fontSize: 10, color: '#fcd535' }}>
                {vaultMode === 'official' ? 'Official cUSDCMock' : '1-Click cUSDC'}
              </span>
            </div>
            <div className="env-switch" style={{ width: '100%' }}>
              <button
                className={`env-btn ${vaultMode === 'demo' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setVaultMode('demo');
                  setDecryptedMap({});
                  setDecryptedSolvency(null);
                }}
              >
                1-Click Vault
              </button>
              <button
                className={`env-btn ${vaultMode === 'official' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setVaultMode('official');
                  setDecryptedMap({});
                  setDecryptedSolvency(null);
                }}
              >
                Official Zama cUSDCMock
              </button>
            </div>
            {vaultMode === 'demo' ? (
              <button
                className="btn-flat accent"
                style={{ width: '100%', padding: '8px 0' }}
                disabled={Boolean(busy)}
                onClick={() =>
                  runTx('faucetAndAuthorize', (onProgress) =>
                    txFaucetAndAuthorize(
                      session,
                      liveState?.collateralToken || BSC_TESTNET.deployedToken,
                      vaultAddress,
                      onProgress,
                    ),
                  )
                }
              >
                {busy === 'faucetAndAuthorize'
                  ? 'Confirming Faucet...'
                  : '1-Click Faucet: 100,000 cUSDC + Auth Vault'}
              </button>
            ) : (
              <button
                className="btn-flat accent"
                style={{ width: '100%', padding: '8px 0' }}
                disabled={Boolean(busy)}
                onClick={() =>
                  runTx('setOperator', (onProgress) =>
                    txSetOperator(
                      session,
                      BSC_TESTNET.zamaOfficialCusdcMock,
                      vaultAddress,
                      onProgress,
                    ),
                  )
                }
              >
                {busy === 'setOperator'
                  ? 'Authorizing Operator...'
                  : 'Authorize Official cUSDCMock (0xbD87...9e78)'}
              </button>
            )}
            <div style={{ display: 'flex', gap: 6 }}>
              <div className="input-shell" style={{ flex: 1, height: 32 }}>
                <input value={liqAmount} onChange={(e) => setLiqAmount(e.target.value)} />
                <span className="input-unit">LP</span>
              </div>
              <button
                className="btn-flat"
                disabled={Boolean(busy)}
                onClick={() =>
                  runTx('depositLiquidity', (onProgress) =>
                    txDepositLiquidity(session, vaultAddress, liqAmount, onProgress),
                  )
                }
              >
                {busy === 'depositLiquidity' ? 'Depositing...' : 'Deposit LP'}
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
