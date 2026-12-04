// Bot BTC Ledger: trend follower multi-timeframe per aset.
//
// Ide dasar: tiap aset (ETH, SOL, RAY) diperdagangkan terhadap BTC hanya
// ketika trennya naik secara meyakinkan, dan dilepas ketika trennya
// berbalik secara meyakinkan. Tren diukur dari dua EMA atas log harga
// close (cepat vs lambat). Sinyal butuh konfirmasi dua candle supaya satu
// candle liar tidak memicu trade, dan ada jeda antar trade supaya fee
// 0,3% tidak menggerogoti edge. Ukuran posisi menyesuaikan volatilitas
// realized: pasar tenang -> posisi lebih besar, pasar liar -> kecil.
//
// Akuntansi internal meniru engine persis: saldo BTC + posisi tiap aset
// dilacak sebagai BigInt, order yang diputuskan di step t terisi di open
// candle berikutnya dari aset itu, fee 0,3% dipotong saat fill, dan total
// holdings = saldo BTC + semua posisi dinilai di close terakhir.
//
// Deterministik penuh: tidak ada randomness, tidak ada jam dinding,
// tidak ada network, tidak ada file. Dua run pada data yang sama
// menghasilkan jawaban yang byte-identik.

import { stdin, stdout } from "node:process";

// ------------------------------------------------------------------
// Konstanta uang & engine (satuan: pBTC = 1e-12 BTC, qty = 1e-12 unit)
// ------------------------------------------------------------------
const START_BTC = 1000000000000n;
const UNIT = 1000000000000n; // 1e12, penyebut value(q, p) = q*p/UNIT
const FEE_KEEP_NUM = 9970n; // fee 0,3% -> yang tersisa 99,7%
const FEE_KEEP_DEN = 10000n;

// ------------------------------------------------------------------
// Parameter strategi (dipilih dari penalaran + grade lokal, bukan hafalan)
// ------------------------------------------------------------------
const FAST_LEN = 10; // EMA cepat atas log close
const SLOW_LEN = 30; // EMA lambat atas log close
const CONFIRM_BARS = 2; // berapa candle berturut-turut untuk konfirmasi
const CROSS_FRESH_MAX = 6; // cross-up masih dianggap segar (candle)
const COOLDOWN_BARS = 24; // jeda minimum antar trade per aset
const VOL_BARS = 24; // jendela volatilitas realized (candle)
const WARMUP_BARS = 40; // candle minimum sebelum boleh entry
const LAST_ENTRY_BAR = 258; // berhenti buka posisi baru menjelang akhir
const PCT_MIN = 20; // batas bawah sizing (aturan harness)
const PCT_MAX = 70; // batas atas sizing yang kami pakai
const PCT_CALM = 70; // sizing saat pasar sangat tenang
const PCT_FLOOR = 25; // sizing saat pasar sangat liar

// ------------------------------------------------------------------
// Util kecil
// ------------------------------------------------------------------
function clampInt(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

// value(qty, price) = floor(qty * price / UNIT)
function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / UNIT;
}

// ------------------------------------------------------------------
// State per aset
// ------------------------------------------------------------------
type PendingBuy = { spend: bigint };
type PendingSell = { qty: bigint };

class AssetBook {
  readonly name: string;
  bars = 0; // jumlah candle yang sudah diterima aset ini
  fastEma = 0; // EMA cepat log close
  slowEma = 0; // EMA lambat log close
  fastInit = false;
  slowInit = false;
  upStreak = 0; // candle berturut-turut fast > slow
  downStreak = 0; // candle berturut-turut fast < slow
  barsSinceCrossUp = 9999; // candle sejak cross-up terakhir
  logCloses: number[] = []; // riwayat log close (untuk volatilitas)
  qty = 0n; // posisi yang sedang dipegang (1e-12 unit)
  pendingBuy: PendingBuy | null = null;
  pendingSell: PendingSell | null = null;
  lastTradeBar = -1000000; // bar terakhir ada trade (untuk cooldown)
  lastClose = 0n; // close terakhir yang diterima

  constructor(name: string) {
    this.name = name;
  }

  // Catat satu close baru, update EMA + streak + volatilitas.
  observe(close: bigint): void {
    const logP = Math.log(Number(close));
    this.bars += 1;
    this.lastClose = close;

    const fastK = 2 / (FAST_LEN + 1);
    const slowK = 2 / (SLOW_LEN + 1);
    if (!this.fastInit) {
      this.fastEma = logP;
      this.fastInit = true;
    } else {
      this.fastEma += fastK * (logP - this.fastEma);
    }
    if (!this.slowInit) {
      this.slowEma = logP;
      this.slowInit = true;
    } else {
      this.slowEma += slowK * (logP - this.slowEma);
    }

    if (this.fastEma > this.slowEma) {
      if (this.upStreak === 0 && this.downStreak > 0) {
        // baru saja cross ke atas
        this.barsSinceCrossUp = 0;
      }
      this.upStreak += 1;
      this.downStreak = 0;
    } else if (this.fastEma < this.slowEma) {
      this.upStreak = 0;
      this.downStreak += 1;
    } else {
      this.upStreak = 0;
      this.downStreak = 0;
    }
    if (this.barsSinceCrossUp < 9999) this.barsSinceCrossUp += 1;

    this.logCloses.push(logP);
    if (this.logCloses.length > VOL_BARS + 1) this.logCloses.shift();
  }

  // Rata-rata |return log| selama jendela volatilitas.
  realizedVol(): number {
    const n = this.logCloses.length;
    if (n < 2) return 0;
    let sum = 0;
    for (let i = 1; i < n; i++) {
      sum += Math.abs(this.logCloses[i] - this.logCloses[i - 1]);
    }
    return sum / (n - 1);
  }

  // Ukuran posisi (% dari total holdings): tenang -> besar, liar -> kecil.
  sizePct(): number {
    const vol = this.realizedVol();
    // vol ~0,002 (tenang) -> 70%; vol ~0,010 (liar) -> ~30%; vol ~0,015 -> 25%.
    const raw = PCT_CALM - vol * 4000;
    return clampInt(Math.round(raw), PCT_FLOOR, PCT_MAX);
  }

  get holding(): boolean {
    return this.qty > 0n;
  }

  get cooledDown(): boolean {
    return this.bars - this.lastTradeBar >= COOLDOWN_BARS;
  }

  get entryReady(): boolean {
    return (
      this.bars >= WARMUP_BARS &&
      this.bars <= LAST_ENTRY_BAR &&
      this.upStreak >= CONFIRM_BARS &&
      this.barsSinceCrossUp <= CROSS_FRESH_MAX &&
      !this.holding &&
      this.cooledDown
    );
  }

  get exitReady(): boolean {
    return this.holding && this.downStreak >= CONFIRM_BARS;
  }
}

// ------------------------------------------------------------------
// Buku besar (ledger) bot
// ------------------------------------------------------------------
const books = new Map<string, AssetBook>();
for (const a of ["ETH", "SOL", "RAY"]) books.set(a, new AssetBook(a));

let btcBalance = START_BTC;

// Total holdings E = saldo BTC + semua posisi dinilai di close terakhir.
function totalHoldings(): bigint {
  let e = btcBalance;
  for (const b of books.values()) {
    if (b.qty > 0n && b.lastClose > 0n) e += valueOf(b.qty, b.lastClose);
  }
  return e;
}

// BTC yang sudah dicadangkan untuk buy yang menunggu fill.
function reservedSpend(): bigint {
  let r = 0n;
  for (const b of books.values()) {
    if (b.pendingBuy) r += b.pendingBuy.spend;
  }
  return r;
}

// Terapkan fill yang jatuh tempo di open candle ini, sebelum memutuskan.
function applyPendingFill(book: AssetBook, open: bigint): void {
  if (book.pendingBuy) {
    const spend = book.pendingBuy.spend;
    const afterFee = (spend * FEE_KEEP_NUM) / FEE_KEEP_DEN;
    const qty = (afterFee * UNIT) / open;
    if (qty > 0n) {
      btcBalance -= spend;
      book.qty += qty;
    }
    book.pendingBuy = null;
  }
  if (book.pendingSell) {
    const qty = book.pendingSell.qty;
    const gross = valueOf(qty, open);
    const proceeds = (gross * FEE_KEEP_NUM) / FEE_KEEP_DEN;
    btcBalance += proceeds;
    book.qty -= qty;
    book.pendingSell = null;
  }
}

// ------------------------------------------------------------------
// Pengambil keputusan untuk satu baris candle
// ------------------------------------------------------------------
function decide(line: {
  asset: string;
  open: string;
  close: string;
}): string {
  const book = books.get(line.asset);
  if (!book) return '{"action":"hold"}';

  const open = BigInt(line.open);
  const close = BigInt(line.close);
  if (open <= 0n || close <= 0n) return '{"action":"hold"}';

  // 1. Fill order dari step sebelumnya di open candle ini.
  applyPendingFill(book, open);

  // 2. Update tren dengan close candle ini.
  book.observe(close);

  const holdings = totalHoldings();

  // 3. Exit: tren berbalik terkonfirmasi -> jual seluruh posisi.
  if (book.exitReady) {
    const qty = book.qty;
    if (qty > 0n) {
      book.pendingSell = { qty };
      book.lastTradeBar = book.bars;
      return '{"action":"sell","pct":100}';
    }
    return '{"action":"hold"}';
  }

  // 4. Entry: tren naik terkonfirmasi + cross masih segar + cooldown.
  // Beli hanya bila spend penuh (% dari total holdings) muat di saldo
  // BTC bebas; bila tidak muat, tunggu bar berikutnya (tanpa memaksa
  // masuk dengan ukuran kecil — di practice window, memaksa masuk ke
  // aset yang sedang turun justru merugikan).
  if (book.entryReady) {
    const pct = book.sizePct();
    const spend = (holdings * BigInt(pct)) / 100n;
    const free = btcBalance - reservedSpend();
    if (spend > 0n && spend <= free) {
      book.pendingBuy = { spend };
      book.lastTradeBar = book.bars;
      return `{"action":"buy","pct":${pct}}`;
    }
  }

  return '{"action":"hold"}';
}

// ------------------------------------------------------------------
// Loop stdin/stdout: satu baris masuk -> satu jawaban keluar
// ------------------------------------------------------------------
let buffer = "";
stdin.setEncoding("utf8");
stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let idx = buffer.indexOf("\n");
  while (idx >= 0) {
    const raw = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    idx = buffer.indexOf("\n");
    if (raw.length === 0) continue;
    let answer = '{"action":"hold"}';
    try {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.asset === "string" &&
        typeof parsed.open === "string" &&
        typeof parsed.close === "string"
      ) {
        answer = decide(parsed);
      }
    } catch {
      // Baris bukan JSON -> hold (tidak pernah terjadi di harness).
    }
    stdout.write(answer + "\n");
  }
});
stdin.on("end", () => {
  // Tidak ada lagi yang perlu dijawab; keluar dengan bersih.
  process.exit(0);
});
