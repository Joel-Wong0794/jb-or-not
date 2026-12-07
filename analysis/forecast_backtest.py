"""Phase 0: can today's live rides improve the strip's "usually" figure for the next hours? (offline backtest)

Replays the V2 strip day by day on past data, with the same code the page uses (dashboard.ride_deviation,
dashboard.live_ride), and scores it against what actually happened.

  * "Usual" for day D = median ride per weekday x hour over the 28 days BEFORE D (special days out), as the page does.
  * Every 15 min of D (a build): dev = how far the rides that arrived in the last hour were from usual.
  * Forecast k hours ahead (k = 0 is the current hour, the strip's Now block; 1-3 are its later blocks):
    usual + weight[k] * dev. The live figure as shown today (last hour's median) is scored too, for k = 0.
  * Actual = median of D's rides that LEFT in that hour (at least MIN_TRIPS_PER_SLOT trips).
  * Weights are fitted walk-forward: day D is predicted with a weight fitted on days before D only (never random
    splits: hours of one day are alike, so a random split would leak the answer into training).

Prints the mean absolute error (MAE, minutes) per direction, bus and k, and the weights to put in
dashboard.FORECAST_WEIGHT (only where the walk-forward test beat "usual" by at least MIN_GAIN).

    .venv/Scripts/python analysis/extract.py          # first: trips over the whole snapshot -> analysis/out/trips.csv
    .venv/Scripts/python analysis/forecast_backtest.py
"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import dashboard as D  # noqa: E402
import trips as T  # noqa: E402
from config import MIN_TRIPS_PER_SLOT  # noqa: E402

HISTORY_DAYS = 28      # the page's "past 4 weeks"
MIN_HISTORY = 14       # test a day only once this many days precede it
MIN_FIT_ROWS = 100     # walk-forward: fit a weight only from this many earlier rows
MIN_GAIN = 0.03        # keep a weight only if it cuts the error by at least 3 % ...
MIN_GAIN_MIN = 0.25    # ... and by at least a quarter of a minute (rides are measured to +-1 min)
KS = (0, 1, 2, 3)
# commute peaks as noted from the first days of data (CLAUDE.md, 11 Oct 2026: morning 06-08h, evening 16-18h),
# fixed BEFORE the peak check so the test can't pick the hours that happen to suit it
PEAK_HOURS = (6, 7, 8, 16, 17, 18)


def load(path):
    t = pd.read_csv(path)
    for col in ("left_a", "reached_b"):
        t[col] = pd.to_datetime(t[col], format="mixed")
    t["ok"], t["special"] = t.ok.astype(bool), t.special.astype(bool)
    return t[t.ok]


def replay(t):
    """One row per (direction, group, test day, build time, k) with the usual, the live figures and the actual."""
    days = sorted(t.service_day.unique())
    first = pd.Timestamp(days[0])
    combos = list(t[["direction", "group"]].drop_duplicates().itertuples(index=False))
    rows = []
    for day in days:
        d0 = pd.Timestamp(day)
        if (d0 - first).days < MIN_HISTORY or D.special_day(day):
            continue
        past = t[(t.service_day < day) & (t.service_day >= f"{d0 - pd.Timedelta(days=HISTORY_DAYS):%Y-%m-%d}")]
        plan = T.slot_stats(D.typical_trips(past), by=("direction", "weekday", "group", "slot"))
        today = t[t.service_day == day]
        actual = (today.assign(hh=today.left_a.dt.strftime("%H")).groupby(["direction", "group", "hh"])
                  .ride_min.agg(["median", "size"]))
        actual = actual[actual["size"] >= MIN_TRIPS_PER_SLOT]["median"]
        p = plan[plan.weekday == d0.strftime("%a")]
        usual = p.assign(hh=p.slot.str[:2]).set_index(["direction", "group", "hh"])["median"]
        for now in pd.date_range(d0 + pd.Timedelta(hours=5), d0 + pd.Timedelta(hours=25), freq="15min"):
            for direction, group in combos:
                dev = D.ride_deviation(today, plan, direction, group, now)
                live = D.live_ride(today[today.direction == direction], group, now)
                for k in KS:
                    x = now.hour + k + (24 if now.hour < 3 else 0)
                    key = (direction, group, f"{x % 24:02d}")
                    if x not in D.HOURS or key not in actual.index or key not in usual.index:
                        continue
                    rows.append({"direction": direction, "group": group, "day": day, "now": now, "k": k,
                                 "actual": actual[key], "usual": usual[key],
                                 "dev": np.nan if dev is None else dev["dev"],
                                 "live": np.nan if live is None else live["median"]})
    return pd.DataFrame(rows)


def fit(rows):
    """Least-squares weight for actual - usual = w * dev (no intercept: with dev = 0 the forecast is the usual)."""
    r = rows.dropna(subset=["dev"])
    return float((r.dev * (r.actual - r.usual)).sum() / (r.dev ** 2).sum()) if len(r) >= MIN_FIT_ROWS else None


def walk_forward(r):
    """Predict each day with a weight fitted on earlier days only. Rows with no live rides keep the usual."""
    pred = r.usual.copy()
    for day in sorted(r.day.unique()):
        w = fit(r[r.day < day])
        if w is not None:
            m = (r.day == day) & r.dev.notna()
            pred[m] = r.usual[m] + w * r.dev[m]
    return pred


def walk_forward_rule(r, rule):
    """Now-block prediction under a peak / off-peak rule. rule = {"peak": x, "off": x}, x = "w" (usual + w * dev,
    w fitted walk-forward on that band's earlier rows only), "live" (the last hour's median) or "usual"."""
    pred = pd.Series(np.nan, index=r.index)
    for band, how in rule.items():
        m = r.peak if band == "peak" else ~r.peak
        if how == "w":
            pred[m] = walk_forward(r[m])
        else:
            pred[m] = r[how][m]
    return pred


def peak_check(rows, direction="jb-sg", group="160/170/170X"):
    """Is it better to use the forecast only at peak hours? Honest version: PEAK_HOURS fixed in advance, the rule picked
    on the first half of the test days and judged on the second half only (picking on all days would flatter it)."""
    r = rows[(rows.direction == direction) & (rows.group == group) & (rows.k == 0)
             & rows.dev.notna() & rows.live.notna()].copy()
    r["peak"] = r.now.dt.hour.isin(PEAK_HOURS)
    rules = {"one weight (now live)": {"peak": "w", "off": "w"}, "live (before)": {"peak": "live", "off": "live"},
             "expected at peaks, live off-peak": {"peak": "w", "off": "live"},
             "own weight per band": {"peak": "w", "off": "w_band"}}
    days = sorted(r.day.unique())
    early = r.day.isin(days[:len(days) // 2])
    print(f"\nPeak check, {direction} {group}, Now block. Peak hours {PEAK_HOURS}. "
          f"Pick on {early.sum()} forecasts ({days[0]}..{days[len(days) // 2 - 1]}), "
          f"judge on {(~early).sum()} ({days[len(days) // 2]}..{days[-1]})")
    print(f"  {'rule':34} {'pick MAE':>8} {'judge MAE':>9}  {'judge peak':>10} {'judge off':>9}  over 10 off")
    for name, rule in rules.items():
        if rule["off"] == "w_band":       # one weight for all hours is "w" on both bands fitted together; this one
            pred = pd.Series(np.nan, index=r.index)  # fits peak and off-peak separately
            for m in (r.peak, ~r.peak):
                pred[m] = walk_forward(r[m])
        elif rule == {"peak": "w", "off": "w"}:
            pred = walk_forward(r)
        else:
            pred = walk_forward_rule(r, rule)
        e = (r.actual - pred).abs()
        print(f"  {name:34} {e[early].mean():8.2f} {e[~early].mean():9.2f}  {e[~early & r.peak].mean():10.2f} "
              f"{e[~early & ~r.peak].mean():9.2f}  {(e[~early] > 10).mean():10.0%}")


def main(path=ROOT / "analysis" / "out" / "trips.csv"):
    rows = replay(load(path))
    peak_check(rows)
    print(f"{len(rows):,} forecasts from {rows.day.nunique()} test days ({rows.day.min()} to {rows.day.max()})\n")
    # "shown" = what the page shows today: the live figure in the Now block (k = 0), the usual in later blocks.
    # The model must beat THAT, on the same builds (those with live rides; elsewhere the forecast is the usual anyway).
    weights = {}
    print(f"{'direction':9} {'bus':13} k  {'n':>6} {'usual':>6} {'live':>6} {'shown':>6} {'model':>6}  gain  weight")
    for (direction, group, k), r in rows.groupby(["direction", "group", "k"]):
        pred = walk_forward(r)
        scored = r.dev.notna() & r.live.notna()
        mae = lambda p: (r.actual - p)[scored].abs().mean()  # noqa: E731
        e_usual, e_live, e_model = mae(r.usual), mae(r.live), mae(pred)
        e_shown = e_live if k == 0 else e_usual
        gain = 1 - e_model / e_shown
        w = fit(r)
        print(f"{direction:9} {group:13} {k}  {scored.sum():6} {e_usual:6.2f} {e_live:6.2f} {e_shown:6.2f} "
              f"{e_model:6.2f}  {gain:+5.0%}  {w if w is None else round(w, 2)}")
        if gain >= MIN_GAIN and e_shown - e_model >= MIN_GAIN_MIN and w is not None and w > 0:
            weights.setdefault(direction, {}).setdefault(group, {})[k] = round(w, 2)
    print(f"\nFORECAST_WEIGHT = {weights}")


if __name__ == "__main__":
    main(*sys.argv[1:])
