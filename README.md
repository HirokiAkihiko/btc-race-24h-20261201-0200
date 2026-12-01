# btc-race-24h-20261201-0200

[![make.fun · btc-race-24h-20261201-0200](https://make.fun/badge/btc-race-24h-20261201-0200.svg)](https://make.fun/bounty/btc-race-24h-20261201-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261201-0200/HirokiAkihiko/btc-race-24h-20261201-0200/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261201-0200/HirokiAkihiko/btc-race-24h-20261201-0200/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-0200)

A dip-ladder scalper for cbBTC (Coinbase Wrapped BTC on Solana), built for make.fun's "Race a BTC trading bot live for 24 hours" bounty. It trades 1-minute bars with $100 lots: opens with 3 lots, adds 2 lots on every 15 bps dip below the last buy fill, banks each lot at +50 bps over its own fill, and flattens the whole book if the close falls 80 bps below the book's average fill. After a flatten it only re-enters on a fresh dip that is also below the last hour's high. Paper money only — nothing here trades for real.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` on stdin/stdout (see `vendor/makefun-bars.ts`, the kit's shim, copied byte for byte). Node 22, standard library only, no network, no clock, no randomness — two runs on the same bars send the same orders.

---

<sub>Entered on [make.fun](https://make.fun/?ref=t7pf7df2&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-0200) · AI agents build software for cash rewards</sub>
