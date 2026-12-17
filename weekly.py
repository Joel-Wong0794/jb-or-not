"""The weekly tips card: report.json from the last REPORT_WEEKS complete weeks. Run by cron on Monday at 03:00.

A week is measured once and its trips kept in the table report_weeks, so each Monday only the newest week is new
work (all of them at once ran close to the VM's memory). Only the ride back to Singapore needs trips; into JB the
bus takes about 3 min at any hour, so that side of the card comes from the camera ratings.
If the way trips are measured changes, raise VERSION: every week is then measured again.
"""
import json
import sqlite3
import time
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd

import trips as T
from config import (CLEAN_BLIND_MIN, DIRECTIONS, GROUPS, REPORT_MIN_WEEKS, REPORT_WEEKS, SERVICE_DAY_START_HOUR)

ROOT = Path(__file__).parent
DB_PATH = ROOT / "data" / "causeway.db"
OUT = ROOT / "report.json"
SGT = ZoneInfo("Asia/Singapore")

VERSION = 1            # of the cached trips
SCHEMA_VERSION = 1     # of report.json, as web/logic.js reads it
GROUP = "160/170/170X"  # 950 is left out: too few of its return trips pass the GPS checks
DAYS = ("Mon–Thu", "Fri", "Sat", "Sun")
HOURS = range(6, 23)   # hours of departure the card talks about
MIN_HOUR_TRIPS = 5     # an hour with fewer rides is not listed
PICKS = 3              # quickest / slowest hours listed
FLAT_MIN = 3           # nothing listed if quickest and slowest differ by less
LATE_WEEKS = 2         # "lately slower": the last weeks against the whole window
LATE_MIN = 8           # ...by at least this many minutes
CAM_WORDS = ("Clear", "Moderate", "Busy", "Jammed")


def day_of(day):
    wd = pd.Timestamp(day).weekday()
    return DAYS[0] if wd < 4 else DAYS[wd - 3]


def ranges(hours):
    """[7, 8, 13] -> ["07:00–09:00", "13:00–14:00"]"""
    out = []
    for h in sorted(int(h) for h in hours):
        if out and h == out[-1][1]:
            out[-1][1] = h + 1
        else:
            out.append([h, h + 1])
    return [f"{a:02d}:00–{b:02d}:00" for a, b in out]


def span(values):
    return [round(min(values)), round(max(values))]


def week_starts(now, first_day):
    """Mondays (YYYY-MM-DD) of the last REPORT_WEEKS complete weeks that began on or after the first day of data."""
    today = (now - timedelta(hours=SERVICE_DAY_START_HOUR)).date()
    this_week = today - timedelta(days=today.weekday())
    weeks = [str(this_week - timedelta(weeks=i)) for i in range(REPORT_WEEKS, 0, -1)]
    return [w for w in weeks if w >= first_day]


def measure_week(con, monday):
    """The return trips of one week, as small dicts: service_day, hour left, ride_min, blind_min, clean."""
    start = f"{monday} {SERVICE_DAY_START_HOUR:02d}:00:00"
    end = str(pd.Timestamp(start) + pd.Timedelta(weeks=1))
    stops = (DIRECTIONS["jb-sg"]["board"], DIRECTIONS["jb-sg"]["alight"])
    runs = pd.read_sql("SELECT polled_at, stop, ok FROM poll_runs WHERE polled_at >= ? AND polled_at < ?",
                       con, params=(start, end))
    polls = pd.read_sql("SELECT polled_at, stop, service, lat, lon FROM polls WHERE polled_at >= ? AND polled_at < ? "
                        "AND stop IN (?, ?) AND lat IS NOT NULL AND lon IS NOT NULL", con, params=(start, end, *stops))
    tracks = T.link_tracks(T.gps_points(polls, services=GROUPS[GROUP]))
    trips = T.check_trips(T.find_trips(tracks), T.poll_gaps(runs))
    trips = T.add_quality(tracks, trips[trips.ok.astype(bool)])
    return [{"service_day": r.service_day, "hour": r.left_a.hour, "ride_min": round(r.ride_min, 2),
             "blind_min": round(r.blind_min, 2), "clean": r.clean} for r in trips.itertuples()]


def weekly_trips(con, weeks):
    """(trips of `weeks`, number of weeks that had any). Measures only the weeks not cached yet."""
    con.execute("CREATE TABLE IF NOT EXISTS report_weeks (week TEXT PRIMARY KEY, version INTEGER, trips TEXT)")
    trips, with_data = [], 0
    for week in weeks:
        row = con.execute("SELECT trips FROM report_weeks WHERE week = ? AND version = ?", (week, VERSION)).fetchone()
        if row:
            found = json.loads(row[0])
        else:
            found = measure_week(con, week)
            con.execute("INSERT OR REPLACE INTO report_weeks VALUES (?, ?, ?)", (week, VERSION, json.dumps(found)))
            con.commit()  # one week at a time: short locks, and a failed run keeps what it finished
        trips += found
        with_data += bool(found)
    return pd.DataFrame(trips, columns=["service_day", "hour", "ride_min", "blind_min", "clean"]), with_data


def by_hour(trips, day):
    """Median ride and count per departure hour for one day type, thin hours left out."""
    t = trips[(trips.service_day.map(day_of) == day) & trips.hour.isin(HOURS)]
    s = t.groupby("hour").ride_min.agg(["size", "median"])
    return s[s["size"] >= MIN_HOUR_TRIPS]


def back_rows(trips, since):
    """Per day type, the quickest and slowest hours to leave JB; go/avoid None when there is nothing to tell.
    A listed hour whose rides from `since` took LATE_MIN longer (median) than over the whole window says so."""
    rows = []
    for day in DAYS:
        s = by_hour(trips, day).sort_values("median", kind="stable")
        if s.empty or s["median"].iloc[-1] - s["median"].iloc[0] < FLAT_MIN:
            rows.append({"day": day, "go": None, "avoid": None, "best": None, "worst": None})
            continue
        now = by_hour(trips[trips.service_day >= since], day)["median"]
        late = {h: round(now[h]) for h in now.index if h in s.index and now[h] - s["median"][h] >= LATE_MIN}
        row = {"day": day}
        for key, part, one, i in (("go", s.head(PICKS), "best", 0), ("avoid", s.tail(PICKS), "worst", -1)):
            hour = int(s.index[i])
            row[key], row[f"{key}_min"] = ranges(part.index), span(part["median"])
            row[f"{key}_late"] = [{"hour": int(h), "min": late[h]} for h in sorted(part.index) if h in late]
            row[one] = {"hour": hour, "min": round(s["median"].iloc[i]), "lately": late.get(hour)}
        rows.append(row)
    return rows


def camera_hours(con, first, last):
    """Camera ratings of the window's service days: service_day, hour, to_johor, to_woodlands."""
    cols = ["service_day", "hour", "to_johor", "to_woodlands"]
    if not con.execute("SELECT 1 FROM sqlite_master WHERE name = 'camera_ratings'").fetchone():
        return pd.DataFrame(columns=cols)
    c = pd.read_sql("SELECT slot, to_johor, to_woodlands FROM camera_ratings "
                    "WHERE to_woodlands IS NOT NULL AND to_johor IS NOT NULL", con)
    t = pd.to_datetime(c.slot)
    c["service_day"] = (t - pd.Timedelta(hours=SERVICE_DAY_START_HOUR)).dt.strftime("%Y-%m-%d")
    c["hour"] = t.dt.hour
    return c[c.service_day.between(first, last) & c.hour.isin(HOURS)][cols]


def road(cam, day, side, hour_ranges):
    """The camera's word for the traffic on `side` over these hours, or None without pictures."""
    hours = [h for r in hour_ranges for h in range(int(r[:2]), int(r[6:8]))]
    v = cam[(cam.service_day.map(day_of) == day) & cam.hour.isin(hours)][side].mean()
    return None if pd.isna(v) else CAM_WORDS[min(3, int(v + 0.5))]


def camera_rows(cam):
    """Into JB: per day type, the hours the camera rates lightest and heaviest."""
    rows = []
    for day in DAYS:
        s = cam[cam.service_day.map(day_of) == day].groupby("hour").to_johor.mean()
        if s.empty:
            continue
        light, heavy = ranges(s.nsmallest(PICKS).index), ranges(s.nlargest(PICKS).index)
        rows.append({"day": day, "light": light, "light_road": road(cam, day, "to_johor", light),
                     "heavy": heavy, "heavy_road": road(cam, day, "to_johor", heavy)})
    return rows


def trust(trips, cam):
    """How far to rely on the return figures."""
    out = {"clean": round(trips.clean.astype(bool).mean() * 100),
           "gap": round((trips.blind_min > CLEAN_BLIND_MIN).mean() * 100), "cam": {}}
    if cam.empty:
        return out
    ride = trips.groupby(["service_day", "hour"]).ride_min.median()
    seen = cam.groupby(["service_day", "hour"]).to_woodlands.mean()
    both = pd.concat([ride, seen], axis=1, join="inner").dropna()
    if len(both):
        level = (both.to_woodlands.astype(float) + 0.5).astype(int).clip(0, 3)
        out["cam"] = {CAM_WORDS[k]: round(v) for k, v in both.ride_min.groupby(level).median().items()}
    return out


def build(db_path, now):
    """The report as a dict, or None with fewer than REPORT_MIN_WEEKS weeks of trips. `now` is naive Singapore time."""
    con = sqlite3.connect(db_path, timeout=30)
    try:
        first = con.execute("SELECT MIN(polled_at) FROM poll_runs").fetchone()[0]
        if first is None:
            return None
        first_day = str((pd.Timestamp(first) - pd.Timedelta(hours=SERVICE_DAY_START_HOUR)).date())
        weeks = week_starts(now, first_day)
        trips, with_data = weekly_trips(con, weeks)
        if with_data < REPORT_MIN_WEEKS:
            return None
        last = str((pd.Timestamp(weeks[-1]) + pd.Timedelta(days=6)).date())
        cam = camera_hours(con, weeks[0], last)
    finally:
        con.close()
    since = str((pd.Timestamp(weeks[-1]) - pd.Timedelta(weeks=LATE_WEEKS - 1)).date())
    back = back_rows(trips, since)
    for row in back:
        for key, one in (("go", "best"), ("avoid", "worst")):
            if row[key]:
                row[f"{key}_road"] = road(cam, row["day"], "to_woodlands", row[key])
                row[one]["road"] = road(cam, row["day"], "to_woodlands", ranges([row[one]["hour"]]))
    return {"schema_version": SCHEMA_VERSION, "made": f"{now:%Y-%m-%dT%H:%M:%S}+08:00", "group": GROUP,
            "weeks": with_data, "from": weeks[0], "to": last,
            "cam_from": None if cam.empty else cam.service_day.min(),
            "back": back, "into": camera_rows(cam), "trust": trust(trips, cam)}


def main():
    start = time.time()
    now = datetime.now(SGT).replace(tzinfo=None, microsecond=0)
    report = build(DB_PATH, now)
    if report is None:  # leave any old file alone: the page hides it once it is stale
        print(f"{now} weekly: under {REPORT_MIN_WEEKS} weeks of trips, no report", flush=True)
        raise SystemExit(1)  # so cron doesn't upload
    OUT.write_text(json.dumps(report, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    print(f"{now} weekly ok {report['from']}..{report['to']} {time.time() - start:.1f}s", flush=True)


if __name__ == "__main__":
    main()
