"""Train and check the camera model (camera.py), then export it to data/.

usage: python analysis/camera/train.py <train_frames_dir> [<extra_frames_dir> ...]
  train_frames_dir: camera 2701 frames (960x540, <YYYYmmdd_HHMM>.jpg, from fetch_frames.py; 16-29 Nov 2026
  every 10 min). They give the empty-road edge reference.
  extra dirs: more frames (e.g. 1-6 Dec 2026, or an older camera view for the view check). labels.csv refers to
  frames in any of the folders (Nov and Dec 2026 since Dec 2026).
Needs scikit-learn (training only; not in requirements.txt, the VM scores with numpy alone).

Labels: labels.csv (Claude's ratings) and owner_labels.csv (the project owner's, whose scale the page uses).
Training mixes them (mixed_rows) and fits cut points so rounding gives the owner's level (fit_cuts).

Steps: empty-road reference -> features of every frame -> leave-one-day-out cross-validation, judged against the
owner's ratings (each day predicted by a model that never saw it) -> scores for every frame, out of sample ->
final model + cut points on all labels -> data/camera_model.json + data/camera_bases.npz. Results go to
analysis/out/camera/.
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


def mixed_rows(lab, own, name):
    """Training rows on the owner's scale: the owner's own ratings (weight 1), plus each of my labels spread over
    the owner's levels by how often the owner gave each level to frames I rated the same (P(owner | mine), from
    the owner ratings given; +0.5 smoothing within one level). My label is dropped where the owner rated it."""
    P = np.zeros((4, 4))
    for j in range(4):
        for k in range(4):
            P[j, k] = ((own.claude == j) & (own.owner == k)).sum() + (0.5 if abs(j - k) <= 1 else 0)
    P /= P.sum(axis=1, keepdims=True)
    mine = lab[(lab[name] >= 0) & ~lab.frame.isin(own.frame)]
    rows = [pd.DataFrame({"i": mine.i, "y": k, "w": P[mine[name].values, k]}) for k in range(4)]
    rows.append(pd.DataFrame({"i": own.i, "y": own.owner, "w": 1.0}))
    rows = pd.concat(rows)
    return rows[rows.w > 0]


def fit_cuts(score, owner):
    """Cut points a < b < c on the raw score that give levels closest to the owner's (least total level error)."""
    best = None
    for a in np.arange(0.3, 2.0, 0.05):
        for b in np.arange(a + 0.1, 2.6, 0.05):
            for c in np.arange(b + 0.1, 3.0, 0.05):
                err = np.abs(np.digitize(score, [a, b, c]) - owner).sum()
                if best is None or err < best[0]:
                    best = (err, (float(a), float(b), float(c)))
    return best[1]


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
    own = pd.read_csv(HERE / "owner_labels.csv")
    for t in (lab, own):
        t["i"] = t.frame.map(idx)
        assert t.i.notna().all(), "labelled frames missing from the frame folders"
        t["i"] = t.i.astype(int)
        t["day"] = t.frame.str[:8]
    # 3 + 4. leave-one-day-out on the mixed labels: each day's frames scored by a model trained on the other
    # days, with cut points fitted on the other days' owner ratings; judged against the owner's ratings
    model = {"version": 2, "trained": f"{datetime.now():%Y-%m-%d}", "labels": int(len(lab)),
             "owner_labels": int(len(own)), "train_frames": f"{train[0].stem} .. {train[-1].stem}",
             "levels": list(K.LEVELS), "sides": {}}
    cv = []
    for name, s in K.SIDES.items():
        oos = np.full(len(meta), np.nan)
        o = own[own.side == name]
        for day in meta.day.unique():
            rows = mixed_rows(lab[lab.day != day], o[o.day != day], name)
            m = make_model().fit(X[s][rows.i], rows.y, logisticregression__sample_weight=rows.w)
            ot = o[o.day != day]
            cuts = fit_cuts(m.predict_proba(X[s][ot.i]) @ m.classes_, ot.owner.values)
            te = (meta.day == day).values
            oos[te] = [K.calibrate(e, cuts) for e in m.predict_proba(X[s][te]) @ m.classes_]
        meta[name] = oos
        cv.append(pd.DataFrame({"frame": o.frame, "side": name, "label": o.owner, "pred": oos[o.i]}))
        # 5. final model on all labels + cut points; check numpy scoring (camera.score) gives sklearn's answer
        rows = mixed_rows(lab, o, name)
        m = make_model().fit(X[s][rows.i], rows.y, logisticregression__sample_weight=rows.w)
        sc, lr = m[0], m[1]
        side = {"strip": s, "mean": sc.mean_.tolist(), "scale": sc.scale_.tolist(), "coef": lr.coef_.tolist(),
                "intercept": lr.intercept_.tolist(), "classes": lr.classes_.tolist()}
        e = np.array([K.score(side, x)[0] for x in X[s][rows.i]])
        assert np.allclose(e, m.predict_proba(X[s][rows.i]) @ m.classes_), "numpy scoring differs from sklearn"
        side["cuts"] = [round(c, 2) for c in fit_cuts(m.predict_proba(X[s][o.i]) @ m.classes_, o.owner.values)]
        model["sides"][name] = side
    cv = pd.concat(cv)
    cv["level"] = cv.pred.round().clip(0, 3).astype(int)
    meta.to_csv(OUT / "scores.csv", index=False)
    cv.to_csv(OUT / "cv.csv", index=False)
    (ROOT / "data" / "camera_model.json").write_text(json.dumps(model), encoding="utf-8")
    np.savez_compressed(ROOT / "data" / "camera_bases.npz", **{k: v.astype(np.float16) for k, v in bases.items()})
    for name in K.SIDES:
        c = cv[cv.side == name]
        print(f"{name} cuts {model['sides'][name]['cuts']}, against the owner: n {len(c)}  exact {(c.level == c.label).mean():.3f}  within1 "
              f"{((c.level - c.label).abs() <= 1).mean():.3f}  mae {(c.pred - c.label).abs().mean():.3f}  "
              f"spearman {c.pred.corr(c.label, method='spearman'):.3f}")
    meta["month"] = meta.frame.str[:6]
    print(meta.groupby(["month", "night"]).view.quantile([0, 0.01, 0.05, 0.5]).unstack().round(2))
    print("share under VIEW_MIN:", meta.assign(low=meta.view < K.VIEW_MIN).groupby("month").low.mean().round(3).to_dict())


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
