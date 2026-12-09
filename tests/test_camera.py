"""camera.py: crops, features, numpy scoring, the view check, slots to fetch, and dashboard.camera_json/camera_week."""
import json
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

import camera as K
import dashboard as D

FRAME = Path(__file__).parent / "fixtures" / "cam2701_20261207_1556.jpg"  # Sun 7 Dec 15:56, Woodlands side packed
TAKEN = datetime(2026, 12, 7, 15, 56)


@pytest.fixture(scope="module")
def model():
    return K.load_model()


def test_strip_shape_and_features():
    a = K.strip_arrays(Image.open(FRAME))
    assert set(a) == {"jb", "sg"} and a["jb"].shape == (K.STRIP_H, K.STRIP_W, 3)
    f = K.strip_features(a["sg"], np.zeros((K.STRIP_H, K.STRIP_W)))
    assert len(f) == K.SEG * len(K.FEATURES)
    day, night = K.model_input(f, False), K.model_input(f, True)
    assert len(day) == 2 * len(f) + 1
    assert not day[len(f):].any()  # by day the night flag and night interactions are all 0
    assert np.allclose(night[len(f) + 1:], f)


def test_night_from_the_clock():
    assert K.is_night(datetime(2026, 12, 7, 6, 59)) and K.is_night(datetime(2026, 12, 7, 19, 0))
    assert not K.is_night(datetime(2026, 12, 7, 7, 0)) and not K.is_night(datetime(2026, 12, 7, 18, 59))


def test_model_file_matches_the_features(model):
    m, bases = model
    n = 2 * K.SEG * len(K.FEATURES) + 1
    for side in K.SIDES:
        w = m["sides"][side]
        assert len(w["mean"]) == len(w["scale"]) == n
        assert np.array(w["coef"]).shape == (len(w["classes"]), n)
    for s in K.QUADS:
        assert bases[f"{s}_day"].shape == (K.STRIP_H, K.STRIP_W)
    assert bases["scenery_day"].shape == (int(K.SCENERY.sum()),)


def test_score_is_a_level_with_probabilities(model):
    m, _ = model
    x = np.zeros(2 * K.SEG * len(K.FEATURES) + 1)
    e, p = K.score(m["sides"]["to_johor"], x)
    assert 0 <= e <= 3 and p.sum() == pytest.approx(1) and (p >= 0).all()


def test_real_frame_is_rated(model):
    out = K.rate(Image.open(FRAME), TAKEN, *model)
    assert out["view_ok"] and out["view"] > K.VIEW_MIN
    assert out["to_woodlands"] == {"level": 3, "label": "Jammed", "score": pytest.approx(2.9, abs=0.2)}
    assert out["to_johor"]["label"] in ("Moderate", "Busy")
    json.dumps(out, allow_nan=False)


def test_blank_or_moved_view_is_not_rated(model):
    out = K.rate(Image.new("RGB", (960, 540), (128, 128, 128)), TAKEN, *model)
    assert out == {"view_ok": False, "view": 0.0, "to_johor": None, "to_woodlands": None}
    # the same frame shifted 60 px across and 40 px down: the scenery no longer lines up
    moved = Image.open(FRAME).convert("RGB").transform((960, 540), Image.AFFINE, (1, 0, 60, 0, 1, 40))
    assert not K.rate(moved, TAKEN, *model)["view_ok"]


def test_slots_on_the_10_minute_marks():
    assert K.slot_floor(datetime(2026, 12, 7, 16, 17, 45)) == datetime(2026, 12, 7, 16, 10)
    now = datetime(2026, 12, 7, 16, 12)
    assert K.due_slots(now, set(), catchup_min=30) == [datetime(2026, 12, 7, 15, 40), datetime(2026, 12, 7, 15, 50),
                                                       datetime(2026, 12, 7, 16, 0), datetime(2026, 12, 7, 16, 10)]
    have = {"2026-12-07 15:40:00", "2026-12-07 16:00:00"}  # a missed run left gaps: only those are fetched
    assert K.due_slots(now, have, catchup_min=30) == [datetime(2026, 12, 7, 15, 50), datetime(2026, 12, 7, 16, 10)]


def test_slot_row_rated_missing_stale_view(model):
    slot = datetime(2026, 12, 7, 16, 0)
    im = Image.open(FRAME)
    r = K.slot_row(slot, (im, TAKEN), *model)
    assert r["slot"] == "2026-12-07 16:00:00" and r["taken_at"] == "2026-12-07 15:56:00" and r["note"] is None
    assert r["to_woodlands"] == pytest.approx(2.9, abs=0.2) and r["to_johor"] is not None
    assert K.slot_row(slot, None, *model)["note"] == "missing"
    stuck = K.slot_row(slot, (im, datetime(2026, 12, 7, 15, 40)), *model)  # picture 20 min old at its slot
    assert stuck["note"] == "stale" and stuck["to_johor"] is None
    blank = K.slot_row(slot, (Image.new("RGB", (960, 540), (128, 128, 128)), TAKEN), *model)
    assert blank["note"] == "view" and blank["to_woodlands"] is None


def _db(tmp_path, rows):
    db = tmp_path / "c.db"
    con = K.open_db(db)
    con.executemany("INSERT INTO camera_ratings VALUES (?, ?, ?, ?, ?, ?)", rows)
    con.commit()
    con.close()
    return db


def test_camera_json_latest_and_week(tmp_path):
    db = _db(tmp_path, [
        ("2026-11-30 23:50:00", "2026-11-30 23:48:00", 0.8, 0.2, 0.1, None),
        ("2026-12-07 15:40:00", "2026-12-07 15:37:00", 0.8, 1.4, 2.6, None),
        ("2026-12-07 16:00:00", "2026-12-07 15:56:05", 0.76, 1.6, 2.91, None),
        ("2026-12-07 16:10:00", None, None, None, None, "missing")])
    out = D.camera_json(db, datetime(2026, 12, 7, 16, 12))
    assert out["latest"] == {"slot": "16:00", "taken_at": "2026-12-07T15:56:05",
                             "to_johor": {"level": 2, "label": "Busy", "score": 1.6},
                             "to_woodlands": {"level": 3, "label": "Jammed", "score": 2.91}}
    assert out["week"]["to_johor"]["level"]["Mon"][23] == 0  # Mon 30 Nov, 23:00 hour
    later = D.camera_json(db, datetime(2026, 12, 7, 16, 45))  # last rated slot 45 min old: no "now", week kept
    assert later["latest"] is None and later["week"] is not None
    json.dumps(out, allow_nan=False)


def test_camera_json_nothing_yet(tmp_path):
    assert D.camera_json(tmp_path / "none.db", datetime(2026, 12, 7, 16, 0)) is None  # no table
    assert D.camera_json(_db(tmp_path, []), datetime(2026, 12, 7, 16, 0)) is None


def test_camera_today_every_10_min_of_the_service_day(tmp_path):
    db = _db(tmp_path, [
        ("2026-12-09 04:50:00", "2026-12-09 04:48:00", 0.8, 1.0, 1.0, None),  # before 05:00: off the axis
        ("2026-12-09 05:00:00", "2026-12-09 04:58:00", 0.8, 0.123, 3.4, None),  # 3.4 -> 3 (scores are 0-3)
        ("2026-12-09 05:20:00", None, None, None, None, "missing"),
        ("2026-12-09 05:30:00", "2026-12-09 05:28:00", 0.8, 2.0, -0.2, None),
        ("2026-12-08 23:50:00", "2026-12-08 23:48:00", 0.8, 3.0, 3.0, None)])  # yesterday
    t = D.camera_today(db, datetime(2026, 12, 9, 5, 34))
    # one value per 10-min slot from 05:00 up to the current slot, None where not rated
    assert t == {"date": "2026-12-09", "start": "05:00",
                 "to_johor": [0.12, None, None, 2.0], "to_woodlands": [3.0, None, None, 0.0]}
    # just after midnight the service day is still the day before: its 05:00 onwards, 23:50 included
    night = D.camera_today(db, datetime(2026, 12, 9, 0, 5))
    assert night["date"] == "2026-12-08" and len(night["to_johor"]) == 115 and night["to_johor"][-2] == 3.0
    assert D.camera_today(db, datetime(2026, 12, 9, 4, 0)) is None  # 03:00-05:00: the new day has not begun
    assert D.camera_today(db, datetime(2026, 12, 10, 9, 0)) is None  # nothing rated today
    assert D.camera_today(tmp_path / "none.db", datetime(2026, 12, 9, 9, 0)) is None
    json.dumps(t, allow_nan=False)
    assert D.camera_json(db, datetime(2026, 12, 9, 5, 34))["today"] == t


def test_data_json_carries_camera():
    now = datetime(2026, 12, 7, 16, 0)
    assert D.data_json(None, now)["camera"] is None
    cam = {"latest": None, "week": None}
    assert D.data_json(None, now, cam)["camera"] == cam


def test_backfill_newest_first_skips_have_and_stops_at_limit():
    now = datetime(2026, 12, 7, 16, 12)
    got = K.backfill_slots(now, {"2026-12-07 12:50:00"}, days=1, limit=3, catchup_min=180)
    # catch-up covers 13:10 onwards; backfill starts the slot before, skips the one already tried
    assert got == [datetime(2026, 12, 7, 13, 0), datetime(2026, 12, 7, 12, 40), datetime(2026, 12, 7, 12, 30)]
    assert K.backfill_slots(now, set(), days=1, limit=999, catchup_min=180)[-1] == datetime(2026, 12, 6, 16, 10)


def test_camera_week_median_per_weekday_and_hour(tmp_path):
    rows = []
    for d, ratings in (("2026-11-23", ((0, 0.2), (30, 0.4))), ("2026-11-30", ((0, 1.2), (50, 2.6))),
                       ("2026-11-16", ((0, 2.9),))):  # Mondays, 08:xx; 16 Nov is too old
        for m, j in ratings:
            rows.append((f"{d} 08:{m:02d}:00", f"{d} 08:{m:02d}:00", 0.8, j, 3.0, None))
    rows.append(("2026-11-24 08:00:00", None, None, None, None, "missing"))  # a Tuesday never rated
    rows.append(("2026-11-25 09:10:00", "2026-11-25 09:08:00", 0.8, 2.0, 2.0, None))  # one Wednesday only
    rows.append(("2026-12-07 08:00:00", "2026-12-07 07:58:00", 0.8, 3.0, 3.0, None))  # today: not in the week
    w = D.camera_week(_db(tmp_path, rows), datetime(2026, 12, 7, 16, 0))
    # the hour's median over every reading of both Mondays (0.2, 0.4, 1.2, 2.6 -> 0.8), from 2 days
    assert w["to_johor"]["level"]["Mon"][8] == 1 and w["to_johor"]["days"]["Mon"][8] == 2
    assert w["to_woodlands"]["level"]["Mon"][8] == 3
    # and the hour's average (0.2 + 0.4 + 1.2 + 2.6) / 4 = 1.1, for the blended colour on the page
    assert w["to_johor"]["score"]["Mon"][8] == 1.1 and w["to_johor"]["score"]["Tue"][8] is None
    assert w["to_johor"]["days"]["Tue"][8] == 0 and w["to_johor"]["level"]["Tue"][8] is None
    assert w["to_johor"]["days"]["Wed"][9] == 1 and w["to_johor"]["level"]["Wed"][9] == 2  # one day is enough
    assert len(w["to_johor"]["level"]["Sun"]) == 24 and w["to"] == "2026-12-06"
    json.dumps(w, allow_nan=False)
    assert D.camera_week(tmp_path / "none.db", datetime(2026, 12, 7)) is None  # no table yet


def test_camera_week_keeps_holidays_and_names_them(tmp_path):
    rows = [(f"{d} 09:{m:02d}:00", f"{d} 09:{m:02d}:00", 0.8, j, j, None)
            for d, j in (("2026-12-25", 3.0), ("2026-12-18", 0.0), ("2026-12-24", 2.0)) for m in (0, 10)]
    w = D.camera_week(_db(tmp_path, rows), datetime(2026, 12, 28, 14, 0))
    s = w["to_johor"]
    # Christmas Day (Fri) and its eve (Thu) are counted like any other day
    assert s["days"]["Fri"][9] == 2 and s["level"]["Fri"][9] in (1, 2)
    assert s["days"]["Thu"][9] == 1 and s["level"]["Thu"][9] == 2
    # and the public holiday is named for the hours it is in (eves are not public holidays)
    assert s["holiday"]["Fri"][9] == "Christmas Day (25 Dec)" and s["holiday"]["Fri"][10] is None
    assert "Thu" not in s["holiday"]
    json.dumps(w, allow_nan=False)


def test_calibrate_puts_owner_cut_points_on_level_boundaries():
    cuts = [1.0, 1.4, 2.0]  # the owner's Clear | Moderate | Busy | Jammed boundaries on the raw score
    assert [K.calibrate(e, cuts) for e in (0, 1.0, 1.4, 2.0, 3)] == pytest.approx([0, 0.5, 1.5, 2.5, 3])
    assert K.calibrate(1.2, cuts) == pytest.approx(1.0)  # halfway between two cut points
    xs = np.linspace(0, 3, 31)
    assert np.all(np.diff([K.calibrate(e, cuts) for e in xs]) > 0)  # order kept


def test_score_applies_cuts_only_when_the_model_has_them(model):
    m, _ = model
    side = {k: v for k, v in m["sides"]["to_johor"].items() if k != "cuts"}
    x = np.zeros(2 * K.SEG * len(K.FEATURES) + 1)
    raw, _ = K.score(side, x)
    e, _ = K.score({**side, "cuts": [1.0, 1.4, 2.0]}, x)
    assert e == pytest.approx(K.calibrate(raw, [1.0, 1.4, 2.0]))
