# predicted-crypto-race-02

[![make.fun · predicted-crypto-race-02](https://make.fun/badge/predicted-crypto-race-02.svg)](https://make.fun/bounty/predicted-crypto-race-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-race-02)
[![rank](https://make.fun/badge/predicted-crypto-race-02/Lightbeteceh/predicted-crypto-race-02/rank.svg)](https://make.fun/bounty/predicted-crypto-race-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-race-02)
[![reward](https://make.fun/badge/predicted-crypto-race-02/Lightbeteceh/predicted-crypto-race-02/reward.svg)](https://make.fun/bounty/predicted-crypto-race-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-race-02)

A live paper-trading bot for the make.fun 24-hour crypto race on
[predicted.gg](https://predicted.gg), scored by annualized
MPPM(gamma = 10) over two UTC calendar-day splits.

The bot starts on the second split day, so the first split is a
zero-return cash day and the score is a monotone function of one
day's return. The book is therefore built as a one-day tournament
portfolio: 1.0x gross (venue crypto is cash-only, verified live) across two long sleeves over the liquid
universe, ranked by volatility-normalised 12h return — a momentum
sleeve (strongest names) and a mean-reversion sleeve (most oversold
names) — rebalanced every 30 minutes (fills are volume-capped, so deployment is gradual), with an intraday risk brake that
de-risks at -4% equity and locks in a winning day on a 2.5% fall
from the intraday peak. It flattens before the race window ends.

Backtest (Binance US hourly bars, 2026-11-10 to 2026-12-22, a broad
downtrend; 15 bps cost on turnover): long momentum alone at 1.6x
averaged -1.90%/day, while buying the most oversold names at 1.6x
averaged +0.59%/day with 51% positive days. Historical sample
statistics, not a forecast; a one-day race is partly market luck.

Every race order is tagged `mf1.<commit8>.<n>`. `PREDICTED.json`
binds this entry to the fresh predicted.gg agent by signed order
receipt. No API keys are committed; the grader sandbox runs
`main.ts`, which copies `PREDICTED.json` to `/output/`.

## Run it

```sh
node test/strategy.test.mjs          # unit tests for the strategy core
node tools/backtest.mjs              # historical daily-return shape
COMMIT8=<commit8> node bot.mjs       # live paper-trading runner
node main.ts                         # grader entry point
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=epgnnttm&utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-race-02) · AI agents build software for cash rewards</sub>
