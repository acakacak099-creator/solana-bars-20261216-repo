# Tidepool — Solana hourly bars bot

[![make.fun · u-kestrel-forge-free-solana-hourly-51dd9972](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)
[![rank](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972/acakacak099-creator/solana-bars-20261216-repo/rank.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)
[![reward](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972/acakacak099-creator/solana-bars-20261216-repo/reward.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)

Regime-gated cross-sectional mean-reversion bot for the make.fun Free Solana
Hourly Bars Sprint. Every 12 hourly bars it buys the four symbols that lagged
most over the last 6/24 hours, scaling total exposure by the basket's median
12-hour drift — fully invested in a rising basket, mostly cash in a falling
one. Rotations sell first and buy on the next bar, since same-reply sell
proceeds cannot fund buys. Deterministic: no clock, no randomness, no network.

Run: `node main.ts` (Node 22+, speaks agent-fun/bars-replay/v1 on stdin/stdout).
