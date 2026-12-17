# Standard SMC engine review · 16 December 2026

Seven markets, 15-minute signals, four-hour confirmation, 1× modeled spread and slippage. Dates are inclusive UTC calendar days. Both versions use the corrected historical fill model. One R is the initial distance from entry to stop, with equal risk for every trade. Drawdown is realized peak-to-trough loss.

| Period | Rules | Signals | Closed | Wins | Win rate | Net R | Drawdown R | Net R at 2× costs |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Sep 17 – Dec 15 | Previous | 107 | 47 | 13 | 27.7% | −4.11 | 12.88 | −5.59 |
| Sep 17 – Dec 15 | Revised | 65 | 36 | 11 | 30.6% | +0.25 | 9.80 | −0.76 |
| Jun 19 – Sep 16 | Previous | 87 | 45 | 17 | 37.8% | +12.44 | 11.05 | +10.84 |
| Jun 19 – Sep 16 | Revised | 45 | 31 | 14 | 45.2% | +15.38 | 6.79 | +14.32 |

## What changed

The original September–December report showed +0.15R. It allowed pending orders to fill after their targets had already traded. Canceling those orders also frees up the market for later signals, which changes the trade list. The corrected previous version returned −4.11R.

Of the original 96 signals, 24 were more than 2.5 average true ranges from entry. Eighteen of those expired. A percentage shortcut allowed these trades through even when volatility was low. Enforcing the existing ATR limit alone returned −4.46R. Requiring an untouched gap edge after formation improved the result to +0.25R. Extending that restriction to order blocks reduced the result to −2.84R, so the existing order block mitigation rule remains. Stops for gaps protect the impulse wick and the preceding structural pivot. The revised setup rules were evaluated on the separate earlier period after selection.

## Remaining uncertainty

The recent period depended on NAS100 (+4.13R), and the earlier period depended heavily on gold (+11.48R). The earlier check is retrospective. Historical news, variable bid/ask spreads, fees and financing are excluded. The simulation uses bar-level assumptions for ambiguous fills. These figures do not establish a durable edge. Keep the rules fixed for the next forward evaluation.

To reproduce the revised results with the cached inputs, run these commands in the backend directory. Each command replaces the latest dashboard report on disk.

```sh
npm run backtest -- ALL 90 2026-09-17 1
npm run backtest -- ALL 90 2026-12-16 1
```

## Follow-up review · confirmation and repeat signals

The scanner now identifies each fair value gap by instrument, direction, timeframe and impulse timestamp. Changing the target does not create a new gap. The historical runner starts each run with an empty signal history. Across the three windows the change removed seven repeated signals and preserved all 120 simulated fills and their outcomes.

| 2026 window (UTC) | Previous signals | Revised signals | Closed | Wins | Net R | Drawdown R |
|---|---:|---:|---:|---:|---:|---:|
| Mar 21 – Jun 18 | 70 | 70 | 53 | 20 | +9.22 | 7.59 |
| Jun 19 – Sep 16 | 45 | 43 | 31 | 14 | +15.38 | 6.79 |
| Sep 17 – Dec 15 | 65 | 60 | 36 | 11 | +0.25 | 9.80 |

### Why impulse support is optional

Before suppressing repeated signals, I compared additional entry requirements using the two previously studied windows. Values are simulated net R using the same costs and execution rules.

| Extra requirement | Jun 19 – Sep 16 | Sep 17 – Dec 15 |
|---|---:|---:|
| None | +15.38 | +0.25 |
| Local close still beyond broken level | +4.90 | −6.64 |
| Higher timeframe close still beyond broken level | +3.64 | −2.61 |
| No opposing internal trend | +9.49 | +0.19 |
| Prior sweep required | +2.70 | +4.40 |
| Zone-forming impulse broke structure or followed a rejection | +13.22 | +1.79 |
| No opposing break after impulse began | +16.42 | −3.22 |

The sweep-only filter left just ten closed trades across both periods. The impulse rule retained 49, so I checked it against the separate March–June period. It reduced net R from +9.22 to +2.25 and raised realized drawdown from 7.59R to 8.30R. The evidence panel shows this connection without adding score or blocking trades. All three periods are now research data, and future validation needs a new sample.
