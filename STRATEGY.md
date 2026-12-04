# Strategi: Trend Riding Multi-Timeframe dengan Konfirmasi dan Proteksi Drawdown

## Ringkasan
Bot ini adalah trend-follower pada harga ETH, SOL, dan RAY yang dikutip dalam BTC
(candle 15 menit). Ia hanya masuk saat tren naik terkonfirmasi di dua timeframe
(EMA cepat vs EMA lambat + konfirmasi candle), menahan posisi selama tren hidup,
dan keluar hanya saat pembalikan tren terkonfirmasi — bukan saat pullback kecil.
Skor kompetisi adalah `final BTC × (1 − max drawdown)`, jadi strategi ini
menyeimbangkan dua hal yang saling tarik: menangkap tren naik multi-hari, dan
tidak membayar fee 0,3% untuk trade yang tidak punya edge.

## Edge
1. **Tren multi-hari itu nyata di window ini, noise per-candle tidak.** Di practice
   window (1–4 Des 2026) ketiga aset naik 7–10% terhadap BTC, tapi ~50% candle
   individual turun. Sinyal satu candle (seperti baseline momentum) hampir
   seluruhnya noise; sinyal EMA multi-candle menyaringnya.
2. **Fee menghukum frekuensi.** Satu round-trip = ~0,6% (masuk + keluar) plus
   selisih fill di open berikutnya. Trade hanya dilakukan bila sinyalnya kuat
   dan posisi ditahan lama — 16 trade dalam 288 candle, bukan ratusan.
3. **Drawdown dihukum sekeras profit dihargai.** Posisi dipegang per aset dengan
   sizing berbasis volatilitas realized, dan exit dipicu pembalikan tren
   terkonfirmasi, sehingga koreksi intraday tidak memakan ekuitas sedalam
   buy-and-hold penuh.

## Aturan keputusan (per aset, independen)
- **Indikator:** EMA cepat (periode 12) dan EMA lambat (periode 36) pada log
  close; ATR (EMA 14 dari true range log); volatilitas realized (std log-return
  20 candle). Semua harga dihitung dari string harga BigInt; EMA/ATR memakai
  Number dari log harga — deterministik penuh, tanpa random, tanpa jam.
- **Entry (buy):** hanya bila (a) EMA cepat > EMA lambat, (b) close di atas EMA
  cepat selama 2 candle berturut-turut, (c) cross-up masih "fresh" (dalam
  12 candle terakhir), (d) histori ≥ 48 candle (warmup), (e) tidak dalam
  cooldown 24 candle setelah trade sebelumnya di aset itu.
- **Sizing:** 20–70% dari total holdings, diskalakan oleh volatilitas realized
  (vol rendah → sampai 70% saat slow EMA menanjak; vol tinggi → turun ke 20%).
- **Exit (sell 100%):** bila pembalikan terkonfirmasi — EMA cepat memotong ke
  bawah EMA lambat dan bertahan 2 candle, ATAU close di bawah EMA lambat
  selama 2 candle berturut-turut. Tidak ada exit pada satu candle merah, tidak
  ada trailing stop ketat (keduanya terbukti memicu whipsaw di iterasi awal).
- **Akuntansi internal:** bot melacak sendiri saldo BTC dan posisi tiap aset
  (satuan 10^-12 unit) mengikuti aturan engine secara eksak: buy
  `qty = floor(floor(spend×9970/10000)×10^12/open)`, saldo berkurang spend
  penuh saat fill di open candle berikutnya; sell
  `proceeds = floor(floor(qty×open/10^12)×9970/10000)`. Order yang diputuskan
  disimpan sebagai pending beserta snapshot ekuitas saat keputusan, lalu
  di-fill saat candle berikutnya dari aset itu tiba. Tidak ada buy bila saldo
  tidak cukup, tidak ada sell bila tidak memegang posisi.
- **Robustness:** baris yang tidak bisa di-parse dijawab hold; tidak ada state
  yang bergantung pada urutan kedatangan selain per aset; dua run menghasilkan
  action log byte-identik (terverifikasi).

## Bukti backtest (practice window, grade-local kit, driver process)
| Versi | Skor (pBTC) | Final BTC | Max DD | Trade | Fee |
|---|---|---|---|---|---|
| v1 (EMA 8/24, trail 3,5 ATR, cooldown 6) | 918.515.672.236 | 0,992 | 7,40% | 37 | 5,38% |
| v2 (perbaiki akuntansi, konfirmasi, cooldown 12) | 958.732.096.984 | 1,0062 | 4,72% | 29 | 4,11% |
| **v3 (FINAL — EMA 12/36, exit terkonfirmasi 2 candle, cooldown 24, sizing s.d. 70%)** | **984.947.369.641** | **1,0283** | **4,22%** | **16** | **2,63%** |
| v4 (exit bertahap 50% + cap vol per aset) | 983.428.285.773 | 1,0263 | 4,18% | 16 | 2,62% |

v4 ditolak: skor sedikit lebih rendah dari v3 (0,9834 vs 0,9849), jadi v3 yang
dikirim. Determinisme v3: dua grade menghasilkan action log sha256 yang sama
(`f24008a494e39397d4bb577920eb5656c67e8eb84dfc9867bb1907b645db40be`).

### Baseline kit (untuk perbandingan, grade yang sama)
| Bot | Skor (pBTC) | Final BTC | Max DD | Trade | Fee |
|---|---|---|---|---|---|
| hold (tidak pernah trading) | 1.000.000.000.000 | 1,0 | 0% | 0 | 0% |
| momentum (beli 20% saat close>open, jual 100% saat close<open) | 620.892.344.722 | 0,788 | 21,20% | 440 | 23,24% |

v3 mengalahkan momentum dengan margin besar (skor 0,985 vs 0,621) dan
menghasilkan final BTC > 1,0 dengan 16 trade. `hold` mencatat skor 1,0 tapi
tidak pernah trading sehingga tidak eligible hadiah (aturan minimum 1 filled
trade) — v3 memenuhi syarat minimum dengan 16 filled trade.

## Perbedaan dari kedua baseline
- **vs hold:** bot ini benar-benar trading (16 filled trade) dan menghasilkan
  final BTC 1,0283 > 1,0, sehingga eligible hadiah; hold tidak.
- **vs momentum:** momentum bereaksi pada SATU candle (close vs open) tanpa
  memori, tanpa filter tren, tanpa stop, tanpa sizing — 440 trade dan fee
  23% memakan seluruh modal. Bot ini memakai EMA 12/36 + konfirmasi 2 candle
  + cooldown 24 candle + sizing berbasis volatilitas, sehingga hanya 16 trade
  dengan fee 2,63% dan drawdown 4,22% vs 21,20%.

## Keterbatasan (jujur)
- Practice window ketiganya tren naik; di final window yang belum direkam,
  bila pasar sideways/ turun, bot akan banyak menahan BTC (cash) dan skornya
  mendekati 1,0 dari bawah — itu disengaja: menahan BTC lebih baik daripada
  memaksakan trade tanpa tren.
- Drawdown 4,22% masih di atas target 3,5%: koreksi intraday RAY (vol
  tertinggi) masih sempat memakan posisi sebelum exit terkonfirmasi. v4 yang
  mencoba menutup celah ini tidak memperbaiki skor, jadi diterima apa adanya.
- Parameter (EMA 12/36, cooldown 24, sizing 20–70%) dipilih dari backtest
  practice window — ada risiko overfitting ringan; mitigasinya adalah sinyal
  yang lambat dan generik (trend-following klasik), bukan pola spesifik window.
