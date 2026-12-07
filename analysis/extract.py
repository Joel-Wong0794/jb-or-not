"""Step 1 of the offline analysis: run the dashboard's trip pipeline over the WHOLE database snapshot.

The live dashboard only looks at the last 28 days. Here every service day in data/vm_causeway.db is measured once,
with exactly the same code (trips.py), and the results are saved as CSV in analysis/out/ for insights.py.

    .venv/Scripts/python analysis/extract.py [path/to/snapshot.db]
"""
import sqlite3
import sys
import time
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import trips as T  # noqa: E402
from config import DIRECTIONS  # noqa: E402
from dashboard import day_type, special_day  # noqa: E402

OUT = ROOT / "analysis" / "out"


def main(db=ROOT / "data" / "vm_causeway.db"):
    OUT.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)  # read-only: never touch the snapshot
    runs = pd.read_sql("SELECT polled_at, stop, ok FROM poll_runs", con)
    polls = pd.read_sql("SELECT polled_at, stop, service, lat, lon FROM polls "
                        "WHERE lat IS NOT NULL AND lon IS NOT NULL", con)
    # GPS share per stop x service x hour (data quality): all listed buses vs those with a position
    gps = pd.read_sql("SELECT stop, service, substr(polled_at, 12, 2) AS hour, count(*) AS listed, "
                      "sum(lat IS NOT NULL) AS with_gps FROM polls GROUP BY 1, 2, 3", con)
    con.close()
    print(f"loaded {len(runs):,} runs, {len(polls):,} GPS rows in {time.time() - t0:.0f} s")

    trips, deps = [], []
    for d in DIRECTIONS:
        tracks = T.link_tracks(T.gps_points(polls, direction=d))
        gaps = T.poll_gaps(runs, d)
        trips.append(T.add_lost(tracks, T.check_trips(T.find_trips(tracks), gaps, d), gaps, d))
        dep = T.find_departures(tracks, d).assign(direction=d)
        deps.append(dep)
        gaps.assign(direction=d).to_csv(OUT / f"gaps_{d}.csv", index=False)
        print(f"{d}: {len(trips[-1]):,} trips, {len(dep):,} departures ({time.time() - t0:.0f} s)")
    trips, deps = pd.concat(trips, ignore_index=True), pd.concat(deps, ignore_index=True)
    for f in (trips, deps):
        f["day_type"], f["special"] = f.service_day.map(day_type), f.service_day.map(special_day)
    trips.to_csv(OUT / "trips.csv", index=False)
    deps.to_csv(OUT / "departures.csv", index=False)
    runs.to_csv(OUT / "runs.csv.gz", index=False)
    gps.to_csv(OUT / "gps_share.csv", index=False)
    print(f"done in {time.time() - t0:.0f} s -> {OUT}")


if __name__ == "__main__":
    main(*sys.argv[1:])
