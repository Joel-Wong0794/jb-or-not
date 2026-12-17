"""Weekly tips report: per-trip GPS checks, the week window, the cache and what the card lists."""
import sqlite3
from datetime import datetime

import pandas as pd

import trips as T
import weekly as W
from tests.simulate import simulate


def measured(buses):
    runs, polls = simulate(buses, "2026-11-02 05:30", "2026-11-02 09:00")
    tracks = T.link_tracks(T.gps_points(polls))
    return tracks, T.check_trips(T.find_trips(tracks), T.poll_gaps(runs))


BUS = {"service": "170", "at_a": "2026-11-02 06:00", "left_a": "2026-11-02 06:05", "at_b": "2026-11-02 06:25"}


def test_a_steady_trip_is_clean():
    tracks, trips = measured([BUS])
    assert T.add_quality(tracks, trips, routes={}).clean.tolist() == [True]


def test_a_backward_step_on_the_causeway_is_not_clean():
    tracks, trips = measured([BUS])
    mid = tracks[(tracks.t > "2026-11-02 06:12") & (tracks.t < "2026-11-02 06:20")].index[3]
    tracks.loc[mid, "lat"] += 0.0015  # ~170 m back north
    assert T.add_quality(tracks, trips, routes={}).clean.tolist() == [False]


def test_a_signal_gap_is_not_clean():
    tracks, trips = measured([BUS])
    trips["blind_min"] = 3.0
    assert T.add_quality(tracks, trips, routes={}).clean.tolist() == [False]


def test_add_quality_without_trips():
    tracks, trips = measured([])
    assert T.add_quality(tracks, trips, routes={}).empty


def test_weeks_are_the_last_eight_complete_ones():
    # Monday 14 Dec 2026 03:00: the week of 7 Dec has just ended; data starts Fri 9 Oct, so 5 Oct is incomplete
    weeks = W.week_starts(datetime(2026, 12, 14, 3, 0), first_day="2026-10-09")
    assert weeks[0] == "2026-10-19" and weeks[-1] == "2026-12-07" and len(weeks) == 8
    # before Monday 03:00 the week is still running
    assert W.week_starts(datetime(2026, 12, 14, 2, 59), first_day="2026-10-09")[-1] == "2026-11-30"
    assert W.week_starts(datetime(2026, 10, 26, 4, 0), first_day="2026-10-09") == ["2026-10-12", "2026-10-19"]


def rows(day, hour, ride, n=5, clean=True, blind=0.0):
    return [{"service_day": day, "hour": hour, "ride_min": ride, "blind_min": blind, "clean": clean}] * n


def test_quickest_and_slowest_hours():
    t = pd.DataFrame(rows("2026-12-05", 7, 4) + rows("2026-12-05", 8, 5) + rows("2026-12-05", 13, 6)
                     + rows("2026-12-05", 9, 14) + rows("2026-12-05", 10, 15) + rows("2026-12-05", 17, 20)
                     + rows("2026-12-05", 18, 1, n=4) + rows("2026-12-05", 2, 60))
    sat = next(r for r in W.back_rows(t, since="2026-11-30") if r["day"] == "Sat")
    assert sat["go"] == ["07:00–09:00", "13:00–14:00"] and sat["go_min"] == [4, 6]
    assert sat["avoid"] == ["09:00–11:00", "17:00–18:00"] and sat["avoid_min"] == [14, 20]
    assert sat["best"] == {"hour": 7, "min": 4, "lately": None}
    assert sat["worst"] == {"hour": 17, "min": 20, "lately": None}
    assert sat["go_late"] == [] and sat["avoid_late"] == []


def test_nothing_listed_when_all_day_is_about_the_same():
    t = pd.DataFrame(rows("2026-12-05", 7, 4) + rows("2026-12-05", 9, 6))
    sat = next(r for r in W.back_rows(t, since="2026-11-30") if r["day"] == "Sat")
    assert sat["go"] is None and sat["best"] is None and sat["worst"] is None


def test_listed_hours_that_are_slower_lately_say_so():
    t = pd.DataFrame(rows("2026-11-07", 7, 4, n=20) + rows("2026-12-05", 7, 19, n=5)  # quick over 8 weeks, not lately
                     + rows("2026-11-07", 8, 5, n=20) + rows("2026-11-07", 9, 20, n=20) + rows("2026-11-07", 10, 21, n=20)
                     + rows("2026-11-07", 11, 22, n=20))
    sat = next(r for r in W.back_rows(t, since="2026-11-30") if r["day"] == "Sat")
    assert sat["go_late"] == [{"hour": 7, "min": 19}] and sat["avoid_late"] == []
    assert sat["best"] == {"hour": 7, "min": 4, "lately": 19}


def week_db(path, first="2026-10-09 00:30:00"):
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE poll_runs (polled_at TEXT, stop TEXT, ok INTEGER)")
    con.execute("CREATE TABLE polls (polled_at TEXT, stop TEXT, service TEXT, lat REAL, lon REAL)")
    con.execute("INSERT INTO poll_runs VALUES (?, '46219', 1)", (first,))
    con.commit()
    con.close()
    return path


def test_each_week_is_measured_once(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(W, "measure_week", lambda con, monday: calls.append(monday) or rows(monday, 7, 4))
    path = week_db(tmp_path / "w.db")
    rep = W.build(path, datetime(2026, 11, 9, 3, 0))
    assert calls == ["2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"]
    assert rep["from"] == "2026-10-12" and rep["to"] == "2026-11-08" and rep["weeks"] == 4
    assert rep["made"] == "2026-11-09T03:00:00+08:00" and rep["into"] == [] and rep["trust"]["cam"] == {}
    W.build(path, datetime(2026, 11, 16, 3, 0))
    assert calls[4:] == ["2026-11-09"]


def test_no_report_under_four_weeks(tmp_path, monkeypatch):
    monkeypatch.setattr(W, "measure_week", lambda con, monday: rows(monday, 7, 4))
    assert W.build(week_db(tmp_path / "a.db"), datetime(2026, 11, 2, 3, 0)) is None
    # a week with no trips (the VM was down) doesn't count towards the four
    monkeypatch.setattr(W, "measure_week", lambda con, monday: [])
    assert W.build(week_db(tmp_path / "b.db"), datetime(2026, 11, 9, 3, 0)) is None


def test_camera_picks_for_both_directions(tmp_path, monkeypatch):
    monkeypatch.setattr(W, "measure_week", lambda con, monday: rows(monday, 7, 4))
    path = week_db(tmp_path / "w.db")
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE camera_ratings (slot TEXT, to_johor INTEGER, to_woodlands INTEGER)")
    for h, j in ((7, 0), (8, 1), (9, 1), (10, 3), (11, 3), (12, 2), (13, 1)):
        con.execute("INSERT INTO camera_ratings VALUES (?, ?, 2)", (f"2026-11-07 {h:02d}:10:00", j))  # a Saturday
    con.commit()
    con.close()
    rep = W.build(path, datetime(2026, 11, 9, 3, 0))
    sat = next(r for r in rep["into"] if r["day"] == "Sat")
    assert sat["heavy"] == ["10:00–13:00"] and sat["heavy_road"] == "Jammed"
    assert sat["light"] == ["07:00–10:00"] and sat["light_road"] == "Moderate"
    assert rep["cam_from"] == "2026-11-07"
