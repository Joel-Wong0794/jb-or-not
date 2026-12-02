# Route-line filter: evaluation

December 2026 · data 9 Oct – 2 Dec 2026 (~920,000 GPS positions)

## What the filter does

Near the two checkpoints (lat 1.440–1.475, lon 103.755–103.785), a GPS position more than **300 m** from its own bus's route line is dropped before positions are linked into journeys. Route lines are LTA's route geometry via the open [sgbusdata](https://github.com/cheeaun/sgbusdata) project, trimmed to this area ([`data/route_lines.json`](../data/route_lines.json)).

## Key findings

| Question | Finding |
|---|---|
| Is there a real problem? | **Yes, and it's stable.** 1.3% of positions near the checkpoints were off-route in 9–20 Oct, and 1.5% in 21 Oct – 2 Dec. 72% sit in one cluster 500–700 m east of the JB checkpoint, 99% on weekdays, 96% between 12:00 and 17:59. |
| What are they? | **Mostly not parked buses.** The off-route stretches are short (median 2 positions) and journeys jump about 700–800 m into and out of them within a minute. That is a journey switching to a different bus, which makes ride times wrong. |
| Which buses? | 160: 4.5% of positions, 950: 1.8%, 170X: 1.3%, 170: 0.1%. |
| Effect on JB → SG | Median / P75 / P90 ride unchanged (9 / 17 / 25 min). 14 of 280 weekday × hour figures move by 1 min or more (at most 4). About 250 fewer false departures (10,547 → 10,299, −2.4%), which feeds "Bus every". |
| Effect on SG → JB | None (5 positions removed). |
| Is it more accurate? | **Less biased, not more precise.** Compared with a bus 170 leaving within 10 min (170 is barely affected), weekday 13–17h: median difference +1.0 → +0.2 min, average difference 5.6 → 5.8 min. |
| Is 300 m a fragile choice? | **No.** Positions thin out between 300 and 550 m, before a separate bump at 600–700 m (the cluster). Any limit from 150 to 500 m gives at most 5 figures different from 300 m. |

## Verdict

The filter removes a consistent source of journeys switching to the wrong bus, checked against an independent reference (LTA's route lines). It reduces false departures and bias, and leaves the headline numbers unchanged. It does not make individual rides measurably more precise.

## Limits

- **No ground truth.** "Off-route = not this bus's journey" is inferred from where the positions are and how they behave.
- **Re-paired trips.** About 300 weekday-afternoon trips (4%) are paired differently. 60 of them become rides over 30 min with 12–15 min without a GPS position, which can't be verified either way.
- **Static route file.** A permanent route change or roadworks would need the file to be regenerated.
