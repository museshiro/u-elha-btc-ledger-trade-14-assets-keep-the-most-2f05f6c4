# BTC Ledger: Trade 14 Assets, Keep the Most BTC

[![BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/museshiro/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/museshiro/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

[BTC Ledger: Trade 14 Assets, Keep the Most BTC — bounty page](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A deterministic trading bot for the make.fun `btc-ledger/v1` harness. It starts
with 1 BTC of paper money and trades ETH, SOL, and RAY against BTC on 15-minute
candles, scored on final BTC × (1 − max drawdown).

## Strategy

Multi-timeframe trend-following with confirmation: EMA 12 vs EMA 36 on log
closes, 2-candle confirmation for entries and exits, volatility-based sizing
(20–70% of total holdings), 24-candle cooldown between trades per asset, and
exact internal accounting of BTC balance and positions (fills at the next
candle's open, 0.3% fee). Full detail, backtest numbers, and honest limitations
in [STRATEGY.md](STRATEGY.md).

## Practice-window result (grade-local, kit dev dataset)

| | Score (pBTC) | Final BTC | Max drawdown | Trades |
|---|---|---|---|---|
| This bot (v3) | 984,947,369,641 | 1.0283 | 4.22% | 16 |
| Baseline momentum | 620,892,344,722 | 0.788 | 21.20% | 440 |
| Baseline hold | 1,000,000,000,000 | 1.0 | 0% | 0 (not prize-eligible) |

Deterministic: two local grades produce byte-identical action logs
(sha256 `f24008a494e39397d4bb577920eb5656c67e8eb84dfc9867bb1907b645db40be`).

## Run

```sh
node main.ts
```

Reads NDJSON candle lines on stdin (`agent-fun/btc-ledger/v1`), answers one
JSON decision per line on stdout, exits on EOF. Node 22, no dependencies, no
network, no files, no clock, no randomness.

## License

MIT — see [LICENSE](LICENSE).
