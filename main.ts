import * as readline from 'node:readline';
import { writeSync } from 'node:fs';

// ---------------------------------------------------------------------------
// Strategy parameters (v3 — trend riding, whipsaw reduction)
// ---------------------------------------------------------------------------
const FAST_PERIOD        = 12;
const SLOW_PERIOD        = 36;
const ATR_PERIOD         = 14;
const VOL_WINDOW         = 20;
const WARMUP             = SLOW_PERIOD + FAST_PERIOD; // 48
const COOLDOWN_TRADE     = 24;   // 6 jam @15m, cukup panjang untuk anti-whipsaw
const CROSS_WINDOW       = 12;   // entry hanya bila cross-up masih "fresh"
const MIN_BUY_PCT        = 20;
const MAX_BUY_PCT_STRONG = 70;   // saat slow EMA menanjak + volatilitas rendah
const MAX_BUY_PCT_BASE   = 60;   // default cap
const VOL_LOW            = 0.0015;
const VOL_HIGH           = 0.006;
const BULL_CONFIRM       = 2;    // butuh N candle konfirmasi untuk entry
const BEAR_CONFIRM       = 2;    // butuh N candle konfirmasi untuk exit (cross-down)
const CLOSE_BELOW_CONFIRM= 2;    // N close di bawah slow EMA sebelumnya exit breakdown
const TEN_12             = 1_000_000_000_000n;
const NET_NUM            = 9970n;
const NET_DEN            = 10000n;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
type Asset = 'ETH' | 'SOL' | 'RAY';
const ASSETS: Asset[] = ['ETH', 'SOL', 'RAY'];

interface PendingOrder {
  pct: number;
  equitySnapshot: bigint;
}

interface AssetState {
  closes: bigint[];
  prevLogClose: number | null;
  emaFast: number | null;
  emaSlow: number | null;
  prevEmaFast: number | null;
  prevEmaSlow: number | null;
  atrEma: number | null;
  holdUnits: bigint;
  candleCount: number;
  cooldownUntil: number;
  pendingBuy: PendingOrder | null;
  pendingSell: PendingOrder | null;
  bullStreak: number;
  bearStreak: number;
  closeBelowSlowStreak: number;
  lastCrossUpBar: number;
}

function makeState(): AssetState {
  return {
    closes: [],
    prevLogClose: null,
    emaFast: null,
    emaSlow: null,
    prevEmaFast: null,
    prevEmaSlow: null,
    atrEma: null,
    holdUnits: 0n,
    candleCount: 0,
    cooldownUntil: -1,
    pendingBuy: null,
    pendingSell: null,
    bullStreak: 0,
    bearStreak: 0,
    closeBelowSlowStreak: 0,
    lastCrossUpBar: -1_000_000,
  };
}

// ---------------------------------------------------------------------------
// Account state
// ---------------------------------------------------------------------------
let btcBalance: bigint = 1_000_000_000_000n;
const states: Record<Asset, AssetState> = {
  ETH: makeState(),
  SOL: makeState(),
  RAY: makeState(),
};

function computeEquity(): bigint {
  let e = btcBalance;
  for (const a of ASSETS) {
    const st = states[a];
    if (st.holdUnits > 0n && st.closes.length > 0) {
      const lastClose = st.closes[st.closes.length - 1];
      e += (st.holdUnits * lastClose) / TEN_12;
    }
  }
  return e;
}

function committedBuySpend(): bigint {
  let s = 0n;
  for (const a of ASSETS) {
    const st = states[a];
    if (st.pendingBuy !== null) {
      s += (st.pendingBuy.equitySnapshot * BigInt(st.pendingBuy.pct)) / 100n;
    }
  }
  return s;
}

function isDigits(s: unknown): s is string {
  return typeof s === 'string' && s.length > 0 && s.length < 200 && /^[0-9]+$/.test(s);
}

// ---------------------------------------------------------------------------
// Per-line processing
// ---------------------------------------------------------------------------
function processLine(line: string): string {
  const HOLD = '{"action":"hold"}';

  let obj: any;
  try { obj = JSON.parse(line); } catch { return HOLD; }
  if (!obj || typeof obj !== 'object') return HOLD;

  const assetField = obj.asset;
  if (assetField !== 'ETH' && assetField !== 'SOL' && assetField !== 'RAY') return HOLD;
  const asset = assetField as Asset;

  if (!isDigits(obj.open) || !isDigits(obj.high) || !isDigits(obj.low) || !isDigits(obj.close)) return HOLD;

  let openB: bigint, highB: bigint, lowB: bigint, closeB: bigint;
  try {
    openB  = BigInt(obj.open);
    highB  = BigInt(obj.high);
    lowB   = BigInt(obj.low);
    closeB = BigInt(obj.close);
  } catch { return HOLD; }
  if (openB <= 0n || closeB <= 0n || highB <= 0n || lowB <= 0n) return HOLD;
  if (highB < lowB) return HOLD;

  const st = states[asset];

  // ---- 1. Fill pending orders at this candle's open (accounting unchanged) ----
  if (st.pendingBuy !== null) {
    const { pct, equitySnapshot } = st.pendingBuy;
    st.pendingBuy = null;
    const spend = (equitySnapshot * BigInt(pct)) / 100n;
    if (spend > 0n && spend <= btcBalance) {
      const netSpend = (spend * NET_NUM) / NET_DEN;
      const qty = (netSpend * TEN_12) / openB;
      if (qty > 0n) {
        btcBalance -= spend;
        st.holdUnits += qty;
      }
    }
  }

  if (st.pendingSell !== null) {
    const { pct, equitySnapshot } = st.pendingSell;
    st.pendingSell = null;
    if (st.holdUnits > 0n && st.closes.length > 0) {
      const lastClose = st.closes[st.closes.length - 1];
      const target = (equitySnapshot * BigInt(pct)) / 100n;
      let qty = (target * TEN_12) / lastClose;
      if (pct >= 100 || qty >= st.holdUnits) qty = st.holdUnits;
      if (qty > 0n) {
        const valAtOpen = (qty * openB) / TEN_12;
        const proceeds = (valAtOpen * NET_NUM) / NET_DEN;
        btcBalance += proceeds;
        st.holdUnits -= qty;
        if (st.holdUnits <= 0n) st.holdUnits = 0n;
      }
    }
  }

  // ---- 2. Update indicators with this candle ----
  st.closes.push(closeB);
  if (st.closes.length > 256) st.closes.shift();
  st.candleCount += 1;

  const logClose = Math.log(Number(closeB));
  const logHigh  = Math.log(Number(highB));
  const logLow   = Math.log(Number(lowB));

  st.prevEmaFast = st.emaFast;
  st.prevEmaSlow = st.emaSlow;
  const aF = 2 / (FAST_PERIOD + 1);
  const aS = 2 / (SLOW_PERIOD + 1);
  st.emaFast = st.emaFast === null ? logClose : st.emaFast + aF * (logClose - st.emaFast);
  st.emaSlow = st.emaSlow === null ? logClose : st.emaSlow + aS * (logClose - st.emaSlow);

  const prevCloseLog = st.prevLogClose ?? logClose;
  const tr = Math.max(
    logHigh - logLow,
    Math.abs(logHigh - prevCloseLog),
    Math.abs(logLow - prevCloseLog),
  );
  const aA = 2 / (ATR_PERIOD + 1);
  st.atrEma = st.atrEma === null ? tr : st.atrEma + aA * (tr - st.atrEma);
  st.prevLogClose = logClose;

  // realized vol dari return log terakhir
  let vol = 0.004;
  if (st.closes.length >= VOL_WINDOW + 1) {
    const rets: number[] = [];
    for (let i = st.closes.length - VOL_WINDOW; i < st.closes.length; i++) {
      rets.push(Math.log(Number(st.closes[i]) / Number(st.closes[i - 1])));
    }
    let mean = 0;
    for (const r of rets) mean += r;
    mean /= rets.length;
    let vari = 0;
    for (const r of rets) vari += (r - mean) * (r - mean);
    vari /= rets.length;
    vol = Math.sqrt(vari);
  }

  const f  = st.emaFast!;
  const s  = st.emaSlow!;
  const pf = st.prevEmaFast;
  const ps = st.prevEmaSlow;

  // streaks
  if (f > s && logClose > f) st.bullStreak += 1;
  else st.bullStreak = 0;

  if (f < s) st.bearStreak += 1;
  else st.bearStreak = 0;

  if (logClose < s) st.closeBelowSlowStreak += 1;
  else st.closeBelowSlowStreak = 0;

  if (pf !== null && ps !== null && pf <= ps && f > s) {
    st.lastCrossUpBar = st.candleCount;
  }

  // ---- 3. Decide action (fills on next candle's open) ----
  const canAct = st.candleCount > st.cooldownUntil;

  if (st.holdUnits > 0n && st.pendingSell === null && st.pendingBuy === null) {
    // ---- EXIT: hanya pada pembalikan tren terkonfirmasi ----
    // (a) cross-down fast<slow yang dikonfirmasi tetap fast<slow ≥2 candle
    // (b) breakdown: close di bawah slow ≥2 candle berturut-turut DAN fast<slow
    const exitByCrossDown  = st.bearStreak >= BEAR_CONFIRM;
    const exitByBreakdown  = st.closeBelowSlowStreak >= CLOSE_BELOW_CONFIRM && f < s;
    if (exitByCrossDown || exitByBreakdown) {
      const eq = computeEquity();
      st.pendingSell = { pct: 100, equitySnapshot: eq };
      st.cooldownUntil = st.candleCount + COOLDOWN_TRADE;
      return `{"action":"sell","pct":100}`;
    }
  } else if (st.holdUnits === 0n && st.pendingBuy === null && canAct && st.candleCount >= WARMUP) {
    // ---- ENTRY: fresh cross-up + konfirmasi multi-candle ----
    const nearCross = (st.candleCount - st.lastCrossUpBar) <= CROSS_WINDOW;
    if (st.bullStreak >= BULL_CONFIRM && nearCross) {
      const slowRising = ps !== null && s > ps;
      const maxPct = slowRising ? MAX_BUY_PCT_STRONG : MAX_BUY_PCT_BASE;

      let bp: number;
      if (vol <= VOL_LOW) bp = maxPct;
      else if (vol >= VOL_HIGH) bp = MIN_BUY_PCT;
      else {
        const t = (vol - VOL_LOW) / (VOL_HIGH - VOL_LOW);
        bp = maxPct - t * (maxPct - MIN_BUY_PCT);
      }
      let candidatePct = Math.round(bp);
      if (candidatePct < MIN_BUY_PCT) candidatePct = MIN_BUY_PCT;
      if (candidatePct > maxPct) candidatePct = maxPct;

      const eq = computeEquity();
      if (eq > 0n) {
        const maxSpend = btcBalance - committedBuySpend();
        if (maxSpend > 0n) {
          const maxPctBig = (maxSpend * 100n) / eq;
          let finalPct = candidatePct;
          if (BigInt(finalPct) > maxPctBig) finalPct = Math.floor(Number(maxPctBig));
          if (finalPct >= MIN_BUY_PCT) {
            st.pendingBuy = { pct: finalPct, equitySnapshot: eq };
            st.cooldownUntil = st.candleCount + COOLDOWN_TRADE;
            return `{"action":"buy","pct":${finalPct}}`;
          }
        }
      }
    }
  }

  return HOLD;
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  const resp = processLine(line);
  try {
    writeSync(1, resp + '\n');
  } catch {
    process.exit(0);
  }
}
