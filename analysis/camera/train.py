"""Train and check the camera model (camera.py), then export it to data/.

usage: python analysis/camera/train.py <train_frames_dir> [<extra_frames_dir> ...]
  train_frames_dir: the frames labels.csv refers to (camera 2701, 960x540, <YYYYmmdd_HHMM>.jpg, from
  fetch_frames.py; 16-29 Nov 2026 every 10 min). Its frames also give the empty-road edge reference.
  extra dirs: more frames to score out of sample (e.g. Dec 2026, or an older camera view for the view check).
Needs scikit-learn (training only; not in requirements.txt, the VM scores with numpy alone).

Steps: empty-road reference -> features of every frame -> leave-one-day-out cross-validation of the labelled
frames (each day predicted by a model that never saw it) -> scores for every frame, out of sample -> final model
on all labels -> data/camera_model.json + data/camera_bases.npz. Results go to analysis/out/camera/.
"""
import json
import sys
import warnings
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import camera as K  # noqa: E402

warnings.filterwarnings("ignore")
HERE = Path(__file__).resolve().parent
OUT = ROOT / "analysis" / "out" / "camera"
C = 0.1  # logistic regularisation strength (smaller = simpler model)


def frames(d):
    return sorted(Path(d).glob("*.jpg"))


def when(p):
    return datetime.strptime(p.stem, "%Y%m%d_%H%M")


def make_model():
    return make_pipeline(StandardScaler(), LogisticRegression(C=C, max_iter=3000))


def main(train_dir, extra_dirs):
    OUT.mkdir(parents=True, exist_ok=True)
    train = frames(train_dir)
    # 1. empty-road edges from the training frames (float16 to keep memory down)
    G = {s: [] for s in K.QUADS}
    nights, scen = [], []
    for p in train:
        im = Image.open(p)
        scen.append(K.scenery_edges(im))
        a = K.strip_arrays(im)
        for s in K.QUADS:
            G[s].append(K.grad(a[s].mean(axis=2)).astype(np.float16))
        nights.append(K.is_night(when(p)))
    nights = np.array(nights)
    bases = {}
    for s in K.QUADS:
        st = np.stack(G[s])
        for k, m in (("day", ~nights), ("night", nights)):
            bases[f"{s}_{k}"] = np.percentile(st[m].astype(np.float32), 10, axis=0).astype(np.float32)
    scen = np.array(scen)
    bases["scenery_day"] = np.median(scen[~nights], axis=0)
    bases["scenery_night"] = np.median(scen[nights], axis=0)
    del G
    # 2. features (and view score) of every frame
    rows, X = [], {s: [] for s in K.QUADS}
    for d in [train_dir, *extra_dirs]:
        for p in frames(d):
            t, im = when(p), Image.open(p)
            night = K.is_night(t)
            a = K.strip_arrays(im)
            for s in K.QUADS:
                X[s].append(K.model_input(K.strip_features(a[s], bases[f"{s}_{'night' if night else 'day'}"]), night))
            rows.append({"frame": p.stem, "t": t, "day": p.stem[:8], "night": night, "set": Path(d).name,
                         "view": K.view_score(im, night, bases)})
    meta = pd.DataFrame(rows)
    X = {s: np.array(v) for s, v in X.items()}
    idx = {f: i for i, f in enumerate(meta.frame)}
    lab = pd.read_csv(HERE / "labels.csv")
    lab["i"] = lab.frame.map(idx)
    assert lab.i.notna().all(), "labelled frames missing from the training folder"
    lab["i"] = lab.i.astype(int)
    # 3 + 4. leave-one-day-out: each day's frames scored by a model trained on the other days' labels
    cv = []
    for name, s in K.SIDES.items():
        d = lab[lab[name] >= 0]
        oos = np.full(len(meta), np.nan)
        for day in meta.day.unique():
            tr = d[meta.day.values[d.i] != day]
            m = make_model().fit(X[s][tr.i], tr[name])
            te = (meta.day == day).values
            oos[te] = m.predict_proba(X[s][te]) @ m.classes_
        meta[name] = oos
        cv.append(pd.DataFrame({"frame": d.frame, "side": name, "label": d[name], "pred": oos[d.i]}))
    cv = pd.concat(cv)
    cv["level"] = cv.pred.round().clip(0, 3).astype(int)
    meta.to_csv(OUT / "scores.csv", index=False)
    cv.to_csv(OUT / "cv.csv", index=False)
    # 5. final model on all labels; check numpy scoring (camera.score) gives sklearn's answer
    model = {"version": 1, "trained": f"{datetime.now():%Y-%m-%d}", "labels": int(len(lab)),
             "train_frames": f"{train[0].stem} .. {train[-1].stem}", "levels": list(K.LEVELS), "sides": {}}
    for name, s in K.SIDES.items():
        d = lab[lab[name] >= 0]
        m = make_model().fit(X[s][d.i], d[name])
        sc, lr = m[0], m[1]
        model["sides"][name] = {"strip": s, "mean": sc.mean_.tolist(), "scale": sc.scale_.tolist(),
                                "coef": lr.coef_.tolist(), "intercept": lr.intercept_.tolist(),
                                "classes": lr.classes_.tolist()}
        e = np.array([K.score(model["sides"][name], x)[0] for x in X[s][d.i]])
        assert np.allclose(e, m.predict_proba(X[s][d.i]) @ m.classes_), "numpy scoring differs from sklearn"
    (ROOT / "data" / "camera_model.json").write_text(json.dumps(model), encoding="utf-8")
    np.savez_compressed(ROOT / "data" / "camera_bases.npz", **{k: v.astype(np.float16) for k, v in bases.items()})
    for name in K.SIDES:
        c = cv[cv.side == name]
        print(f"{name}: n {len(c)}  exact {(c.level == c.label).mean():.3f}  within1 "
              f"{((c.level - c.label).abs() <= 1).mean():.3f}  mae {(c.pred - c.label).abs().mean():.3f}  "
              f"spearman {c.pred.corr(c.label, method='spearman'):.3f}")
    meta["month"] = meta.frame.str[:6]
    print(meta.groupby(["month", "night"]).view.quantile([0, 0.01, 0.05, 0.5]).unstack().round(2))
    print("share under VIEW_MIN:", meta.assign(low=meta.view < K.VIEW_MIN).groupby("month").low.mean().round(3).to_dict())


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
