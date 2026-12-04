# BTC Ledger: Trade 14 Assets, Keep the Most BTC

[![BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/museshiro/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/museshiro/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

[BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

## Strategi

Bot trend-following multi-timeframe per aset (ETH, SOL, RAY terhadap BTC): EMA cepat (10) vs EMA lambat (30) atas log harga close. Entry hanya bila EMA cepat di atas EMA lambat selama 2 candle berturut-turut dan cross-up-nya masih segar (≤ 6 candle); exit jual 100% bila tren berbalik terkonfirmasi 2 candle. Ukuran posisi 25–70% dari total holdings, lebih besar saat volatilitas realized rendah dan lebih kecil saat liar, dengan cooldown 24 candle antar trade per aset supaya fee 0,3% tidak menggerogoti edge. Semua akuntansi uang memakai BigInt dan meniru engine persis (fill di open candle berikutnya, fee 0,3% saat fill); bot deterministik penuh — tanpa network, jam, atau file.

## Hasil practice window (grade lokal, 288 candle 1–4 Des 2026)

| Bot | Skor (pBTC) | Final BTC | Max drawdown | Trade |
| --- | --- | --- | --- | --- |
| **Bot ini** | **1.002.119.807.308** | **1,0338** | **3,07%** | **9** |
| Hold (baseline) | 1.000.000.000.000 | 1,0000 | 0% | 0 (tidak eligible) |
| Momentum satu-candle (baseline) | 620.892.344.722 | 0,788 | 21,20% | 440 |

Dua run grade lokal menghasilkan action log byte-identik (sha256 `86aa33e1a4022e6d1eb9e380ed8c955a33834fc27b58a1c2f8afaa38dc950c29`).

Rincian trade practice window: ETH 3, SOL 0, RAY 6. SOL tidak pernah memenuhi syarat entry terkonfirmasi pada window ini, sehingga bot membiarkannya — menahan diri dari aset yang trennya tidak meyakinkan adalah bagian dari strategi, bukan kegagalan sinyal.

## Cara run

```sh
node main.ts
```

Bot membaca candle NDJSON dari stdin dan menjawab satu keputusan JSON per baris di stdout, lalu exit saat stdin EOF.
