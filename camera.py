"""Traffic level on the Causeway right now, per direction, from LTA traffic camera 2701 (data.gov.sg).

Big picture: camera 2701 looks along the Causeway from the Singapore end. The upper carriageway (water side) carries
traffic TO JOHOR, the lower one (rail side) traffic TO WOODLANDS. Each carriageway is cut out and straightened into a
strip, described by a few numbers per section (edges, colour, headlights, tail lights...), and a small trained model
(logistic regression, weights in data/camera_model.json) turns those into a level 0-3: Clear, Moderate, Busy, Jammed.
Run by cron every 10 min: rates the image of each 10-minute mark (fetched by time, so missed slots are filled in
later) into the camera_ratings table; dashboard.py puts today's slots and the latest reading in data.json.
Training (labels, cross-validation, export) lives in analysis/camera/ and uses the same functions as this file.
Display only: the ratings are not used in any ride-time calculation.
"""
import io
import json
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent
API = "https://api.data.gov.sg/v1/transport/traffic-images"
CAMERA_ID = "2701"
MODEL_PATH = ROOT / "data" / "camera_model.json"
BASES_PATH = ROOT / "data" / "camera_bases.npz"
DB_PATH = ROOT / "data" / "causeway.db"
SLOT_MIN = 10  # one rating per 10 min, on the 10-minute marks (data.gov.sg has a new picture every ~4-5 min)
CATCHUP_MIN = 180  # each run also fills slots it finds missing up to 3 h back
BACKFILL_DAYS = 14  # ...and, a few at a time, older slots back to this many days (the whole-week view's window)
BACKFILL_PER_RUN = 30  # older slots per run, newest first: 14 days (2,016 slots) fill in about 11 hours
MAX_IMAGE_AGE_MIN = 15  # an image older than this at its slot means the camera was stuck: slot not rated
SCHEMA = """CREATE TABLE IF NOT EXISTS camera_ratings (  -- one row per 10-min slot
  slot TEXT PRIMARY KEY,     -- SGT 'YYYY-MM-DD HH:MM:00', a 10-minute mark
  taken_at TEXT,             -- the image's own timestamp (SGT)
  view REAL,                 -- view check score (scenery match)
  to_johor REAL,             -- expected level 0-3, NULL when not rated
  to_woodlands REAL,
  note TEXT                  -- why not rated: missing / stale / view
)"""
SGT = ZoneInfo("Asia/Singapore")

LEVELS = ("Clear", "Moderate", "Busy", "Jammed")
SIDES = {"to_johor": "jb", "to_woodlands": "sg"}  # page name -> strip name
# Corners of each carriageway in a 960x540 frame (far end at x 930, near end at x 400), checked by eye on Nov 2026
# frames. Order: near-top, near-bottom, far-bottom, far-top. Only valid for the camera view used since Nov 2026.
# The "jb" bottom edge stops above the median band (Dec 2026): roofs of buses and lorries in the Woodlands-bound
# lane reach up into that band and were read as traffic to Johor.
QUADS = {"jb": [(400, 383), (400, 436), (930, 159), (930, 142)],
         "sg": [(400, 460), (400, 502), (930, 210), (930, 170)]}
STRIP_W, STRIP_H = 960, 56
SEG = 8  # sections along the road, near end first
FEATURES = ("mean", "std", "edge", "grad", "extra", "sat", "white", "red")
# View check: the scenery below the rail-side carriageway, in a 240x135 grey frame (below the line from (100, 133)
# to (240, 60.5), i.e. 3 px under the carriageway's lower edge). Current view: 0.56-0.86 (1st percentile 0.58);
# the 2025 and Mar 2026 views: 0.39-0.62. Frames under VIEW_MIN are not rated.
SMALL_W, SMALL_H = 240, 135
_yy, _xx = np.mgrid[0:SMALL_H, 0:SMALL_W]
SCENERY = (_xx >= 100) & (_yy > 133 + (_xx - 100) * (57.5 - 130) / 140)
VIEW_MIN = 0.63


def is_night(t):
    """Singapore is dark before ~07:00 and after ~19:00 all year. Taken from the clock, not the image:
    the camera brightens its night frames, so brightness can't tell."""
    return t.hour < 7 or t.hour >= 19


def strip(im, side):
    """One carriageway of a frame, warped into a STRIP_W x STRIP_H strip (near end on the left)."""
    im = im.convert("RGB")
    if im.size != (960, 540):
        im = im.resize((960, 540))
    return im.transform((STRIP_W, STRIP_H), Image.QUAD, [c for p in QUADS[side] for c in p], Image.BILINEAR)


def grad(a):
    """Edge strength of a grey image: horizontal plus vertical neighbour differences."""
    return np.abs(np.diff(a, axis=1, append=a[:, -1:])) + np.abs(np.diff(a, axis=0, append=a[-1:, :]))


def strip_features(rgb, base):
    """8 numbers per section of one strip (SEG sections): grey mean and spread, share of edge pixels, mean edge
    strength, share of 'extra' edges over the empty road `base` (vehicles), colour saturation, bright (headlight)
    share, red (tail light) share."""
    g = rgb.mean(axis=2)
    gr = grad(g)
    mx, mn = rgb.max(axis=2), rgb.min(axis=2)
    sat = (mx - mn) / (mx + 1)
    r, gg, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    red = (r > 140) & (r > gg + 40) & (r > b + 40)
    white = g > 200
    extra = (gr - base) > 12
    f = []
    for cols in np.array_split(np.arange(rgb.shape[1]), SEG):
        sl = np.s_[:, cols]
        f += [g[sl].mean() / 255, g[sl].std() / 255, (gr[sl] > 25).mean(), gr[sl].mean() / 255,
              extra[sl].mean(), sat[sl].mean(), white[sl].mean(), red[sl].mean()]
    return f


def model_input(feats, night):
    """The model sees the strip features, a night flag and each feature times the night flag
    (so day and night can weigh the same feature differently)."""
    f = np.asarray(feats, dtype=float)
    n = float(night)
    return np.concatenate([f, [n], f * n])


def strip_arrays(im):
    """Both strips of a frame as float arrays."""
    return {s: np.asarray(strip(im, s), dtype=np.float32) for s in QUADS}


def empty_road(strips, nights):
    """Edge strength of the empty road per strip and light: the 10th percentile over many frames (most of the time
    a given pixel shows bare road, so only lane markings and walls stay). `strips`: list of strip_arrays()."""
    nights = np.asarray(nights, dtype=bool)
    out = {}
    for s in QUADS:
        G = np.stack([grad(a[s].mean(axis=2)) for a in strips])
        for k, m in (("day", ~nights), ("night", nights)):
            out[f"{s}_{k}"] = np.percentile(G[m], 10, axis=0)
    return out


def scenery_edges(im):
    """Edges of the fixed scenery below the road (railway viaduct, water pipes), small grey frame.
    Vehicles never appear there, so it shows whether the camera still points the same way."""
    a = np.asarray(im.convert("L").resize((SMALL_W, SMALL_H)), dtype=np.float32)
    return grad(a)[SCENERY]


def view_score(im, night, bases):
    """Correlation of this frame's scenery edges with the reference (median of the training frames, day or night).
    Low when the camera has been moved or zoomed (the crops would cut the wrong part of the picture), and in thick
    haze or rain (nothing to rate)."""
    ref = np.asarray(bases["scenery_night" if night else "scenery_day"], dtype=float)
    with np.errstate(invalid="ignore", divide="ignore"):
        c = np.corrcoef(scenery_edges(im), ref)[0, 1]
    return float(c) if np.isfinite(c) else 0.0  # a blank or flat image has no edges: no match


def calibrate(e, cuts):
    """Stretch a raw score so the owner's level boundaries (cuts: Clear|Moderate, Moderate|Busy, Busy|Jammed on
    the raw score) fall on 0.5, 1.5 and 2.5. Straight lines in between, so the order of scores is kept and
    rounding the result gives the owner's level."""
    return float(np.interp(e, [0, *cuts, 3], [0, 0.5, 1.5, 2.5, 3]))


def score(side_model, x):
    """Expected level (0-3, a float, on the owner's scale when the model has cut points) and the class
    probabilities from one side's logistic model."""
    z = (x - np.array(side_model["mean"])) / np.array(side_model["scale"])
    lo = z @ np.array(side_model["coef"]).T + np.array(side_model["intercept"])
    p = np.exp(lo - lo.max())
    p /= p.sum()
    e = float(p @ np.array(side_model["classes"]))
    return (calibrate(e, side_model["cuts"]) if "cuts" in side_model else e), p


def rate(im, taken_at, model, bases):
    """Rate one frame: {"view_ok", "view", "to_johor": {"level", "label", "score"}, "to_woodlands": {...}}.
    Levels are None when the view check fails."""
    night = is_night(taken_at)
    arrays = strip_arrays(im)
    v = view_score(im, night, bases)
    out = {"view_ok": v >= VIEW_MIN, "view": round(v, 2)}
    for name, s in SIDES.items():
        if not out["view_ok"]:
            out[name] = None
            continue
        x = model_input(strip_features(arrays[s], bases[f"{s}_{'night' if night else 'day'}"]), night)
        e, _ = score(model["sides"][name], x)
        level = int(np.clip(round(e), 0, 3))
        out[name] = {"level": level, "label": LEVELS[level], "score": round(e, 2)}
    return out


def load_model():
    model = json.loads(MODEL_PATH.read_text(encoding="utf-8"))
    with np.load(BASES_PATH) as z:
        bases = {k: z[k].astype(np.float32) for k in z.files}
    return model, bases


def slot_floor(t):
    """The 10-minute slot a time falls in (16:17 -> 16:10)."""
    return t.replace(minute=t.minute - t.minute % SLOT_MIN, second=0, microsecond=0)


def due_slots(now, have, catchup_min=CATCHUP_MIN):
    """Slots from `catchup_min` ago up to the current one that are not in `have` (set of 'YYYY-MM-DD HH:MM:SS'),
    oldest first. A run that was missed (VM restart, data.gov.sg down) is filled in by the next one."""
    t, last, out = slot_floor(now - timedelta(minutes=catchup_min)), slot_floor(now), []
    while t <= last:
        if f"{t:%Y-%m-%d %H:%M:%S}" not in have:
            out.append(t)
        t += timedelta(minutes=SLOT_MIN)
    return out


def backfill_slots(now, have, days=BACKFILL_DAYS, limit=BACKFILL_PER_RUN, catchup_min=CATCHUP_MIN):
    """Up to `limit` slots older than the catch-up window and newer than `days` ago that are not in `have`,
    newest first (recent weeks fill first; a slot already tried, even if not rated, is in `have`)."""
    first = slot_floor(now - timedelta(days=days))
    t, out = slot_floor(now - timedelta(minutes=catchup_min)) - timedelta(minutes=SLOT_MIN), []
    while t >= first and len(out) < limit:
        if f"{t:%Y-%m-%d %H:%M:%S}" not in have:
            out.append(t)
        t -= timedelta(minutes=SLOT_MIN)
    return out


def fetch_at(t, session):
    """The camera 2701 image data.gov.sg had at time t (its latest at or before t) and the image's own timestamp
    (SGT, naive). None if the camera was not listed at that time."""
    r = session.get(API, params={"date_time": f"{t:%Y-%m-%dT%H:%M:%S}"}, timeout=20,
                    headers={"User-Agent": "causeway-bus-study"})
    r.raise_for_status()
    cam = next((c for c in r.json()["items"][0]["cameras"] if c["camera_id"] == CAMERA_ID), None)
    if cam is None:
        return None
    img = session.get(cam["image"], timeout=20, headers={"User-Agent": "causeway-bus-study"})
    img.raise_for_status()
    taken = datetime.fromisoformat(cam["timestamp"]).astimezone(SGT).replace(tzinfo=None)
    return Image.open(io.BytesIO(img.content)), taken


def slot_row(slot, fetched, model, bases):
    """One camera_ratings row for a slot: scores (expected level 0-3) or None with a note saying why."""
    row = {"slot": f"{slot:%Y-%m-%d %H:%M:%S}", "taken_at": None, "view": None,
           "to_johor": None, "to_woodlands": None, "note": None}
    if fetched is None:
        return {**row, "note": "missing"}
    im, taken = fetched
    row["taken_at"] = f"{taken:%Y-%m-%d %H:%M:%S}"
    if taken < slot - timedelta(minutes=MAX_IMAGE_AGE_MIN):
        return {**row, "note": "stale"}  # the camera kept serving an old picture
    r = rate(im, taken, model, bases)
    row["view"] = r["view"]
    if not r["view_ok"]:
        return {**row, "note": "view"}
    return {**row, **{name: r[name]["score"] for name in SIDES}}


def open_db(path=DB_PATH):
    con = sqlite3.connect(path, timeout=30)  # the collector writes every minute: wait rather than fail
    con.execute(SCHEMA)
    return con


def main():
    # rate every 10-min slot not rated yet up to CATCHUP_MIN back, then a few older ones (backfill), and store
    # them; one log line per run
    now = datetime.now(SGT).replace(tzinfo=None, microsecond=0)
    con = open_db()
    since = f"{slot_floor(now - timedelta(days=BACKFILL_DAYS)):%Y-%m-%d %H:%M:%S}"
    have = {r[0] for r in con.execute("SELECT slot FROM camera_ratings WHERE slot >= ?", (since,))}
    todo = due_slots(now, have) + backfill_slots(now, have)
    model, bases = load_model()
    session, done, failed, last = requests.Session(), 0, 0, None
    recent = f"{slot_floor(now - timedelta(minutes=CATCHUP_MIN)):%Y-%m-%d %H:%M:%S}"
    for slot in todo:
        try:
            row = slot_row(slot, fetch_at(slot, session), model, bases)
        except Exception as e:  # noqa: BLE001 - network or image error: leave the slot for the next run
            failed += 1
            print(f"{now} camera {slot:%H:%M} failed {type(e).__name__}: {e}", flush=True)
            continue
        con.execute("INSERT OR REPLACE INTO camera_ratings VALUES (:slot, :taken_at, :view, :to_johor, "
                    ":to_woodlands, :note)", row)
        con.commit()
        done += 1
        if row["slot"] >= recent and (last is None or row["slot"] > last["slot"]):
            last = row  # the log reports the newest slot, not the last backfilled one
    con.close()
    if done and last is None:
        print(f"{now} camera ok {done} older slot(s) backfilled", flush=True)
    if last:
        lv = {n: (LEVELS[int(np.clip(round(last[n]), 0, 3))] if last[n] is not None else last["note"]) for n in SIDES}
        print(f"{now} camera ok {done} slot(s), last {last['slot'][11:16]} johor {lv['to_johor']} "
              f"woodlands {lv['to_woodlands']}", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
