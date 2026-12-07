"""Download past Causeway camera images (data.gov.sg traffic-images, cameras 2701/2702) every 10 min, for training
and checking the camera model (camera.py). Not run on the VM.

usage: python analysis/camera/fetch_frames.py <out_dir> <first_day YYYY-MM-DD> <days>
Saves <out_dir>/<cam>/<YYYYmmdd_HHMM>.jpg resized to 960x540, and index.csv (asked, cam, image timestamp).
Service hours only (05:00 -> 01:00 next day). Skips files already there, so it can be rerun.
"""
import csv, io, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

import requests
from PIL import Image

API = "https://api.data.gov.sg/v1/transport/traffic-images"
CAMS = ("2701", "2702")
out, first, days = Path(sys.argv[1]), datetime.fromisoformat(sys.argv[2]), int(sys.argv[3])
for c in CAMS:
    (out / c).mkdir(parents=True, exist_ok=True)
s = requests.Session()
s.headers["User-Agent"] = "Mozilla/5.0 (causeway study)"


def times():
    for d in range(days):
        t = first + timedelta(days=d, hours=5)
        end = first + timedelta(days=d + 1, hours=1)
        while t <= end:
            yield t
            t += timedelta(minutes=10)


def one(t):
    name = t.strftime("%Y%m%d_%H%M")
    if all((out / c / f"{name}.jpg").exists() for c in CAMS):
        return []
    err = None
    for attempt in range(4):
        try:
            r = s.get(API, params={"date_time": t.strftime("%Y-%m-%dT%H:%M:%S")}, timeout=30)
            r.raise_for_status()
            cams = {c["camera_id"]: c for c in r.json()["items"][0]["cameras"] if c["camera_id"] in CAMS}
            rows = []
            for c in CAMS:
                if c not in cams:
                    continue
                img = s.get(cams[c]["image"], timeout=30)
                img.raise_for_status()
                im = Image.open(io.BytesIO(img.content)).convert("RGB").resize((960, 540))
                im.save(out / c / f"{name}.jpg", quality=85)
                rows.append((t.isoformat(), c, cams[c]["timestamp"]))
            return rows
        except Exception as e:  # noqa: BLE001 - retry anything, report at the end
            err = e
            time.sleep(2 * (attempt + 1))
    print("failed", t, err, flush=True)
    return []


ts = list(times())
done = 0
with open(out / "index.csv", "a", newline="") as f, ThreadPoolExecutor(4) as ex:
    w = csv.writer(f)
    for rows in ex.map(one, ts):
        w.writerows(rows)
        done += 1
        if done % 100 == 0:
            print(done, "/", len(ts), flush=True)
print("done", len(ts), flush=True)
