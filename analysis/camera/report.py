"""Figures and numbers for the camera model report (local only, methodology/reports/), from train.py's results.

usage: python analysis/camera/report.py <nov_frames_dir> <dec_frames_dir>
Needs matplotlib (analysis only). Writes methodology/reports/camera/*.jpg|png and prints the tables used in the report.
"""
import json
import sys
from pathlib import Path

import matplotlib
import numpy as np
import pandas as pd
from PIL import Image, ImageDraw, ImageFont

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import camera as K  # noqa: E402

OUT = ROOT / "methodology" / "reports" / "camera"  # local only (gitignored)
RES = ROOT / "analysis" / "out" / "camera"
NAMES = {"to_johor": "To Johor", "to_woodlands": "To Woodlands"}
COL = {"to_johor": (52, 152, 219), "to_woodlands": (243, 156, 18)}
FONT = ImageFont.truetype("arialbd.ttf", 18)
SMALL = ImageFont.truetype("arial.ttf", 15)


def level(v):
    return int(np.clip(round(v), 0, 3))


def crops_figure(nov):
    """A frame with both carriageways outlined, and the two straightened strips cut into 8 sections."""
    im = Image.open(nov / "20261123_1840.jpg").convert("RGB")
    d = ImageDraw.Draw(im)
    for name, s in K.SIDES.items():
        d.polygon(K.QUADS[s], outline=COL[name], width=4)
    d.text((610, 395), "To Woodlands", fill=COL["to_woodlands"], font=FONT, stroke_width=3, stroke_fill="black")
    d.text((560, 225), "To Johor", fill=COL["to_johor"], font=FONT, stroke_width=3, stroke_fill="black")
    gap = 30
    sheet = Image.new("RGB", (960, 540 + 2 * (K.STRIP_H + gap) + 10), "black")
    sheet.paste(im, (0, 0))
    dd = ImageDraw.Draw(sheet)
    for k, (name, s) in enumerate(K.SIDES.items()):
        y = 540 + 10 + k * (K.STRIP_H + gap)
        dd.text((6, y), f"{NAMES[name]} strip (near end left, 8 sections)", fill=COL[name], font=SMALL)
        sheet.paste(K.strip(im, s), (0, y + gap - 8))
        for x in np.linspace(0, 960, K.SEG + 1)[1:-1]:
            dd.line([(x, y + gap - 8), (x, y + gap - 8 + K.STRIP_H)], fill="white", width=1)
    sheet.save(OUT / "crops.jpg", quality=82)


def path(nov, dec, f):
    """Labelled frames come from both folders: November (training) and December (added Dec 2026)."""
    return (nov if f < "202612" else dec) / f"{f}.jpg"


def levels_figure(nov, dec, cv):
    """For each direction and level, two strips the model and the label agree on (one day, one night if any)."""
    rows = []
    for name, s in K.SIDES.items():
        c = cv[(cv.side == name) & (cv.level == cv.label)]
        for lv in range(4):
            pick = c[c.label == lv]
            day = pick[pick.frame.str[9:11].astype(int).between(8, 17)]
            night = pick[~pick.frame.isin(day.frame)]
            chosen = list(day.frame[:1]) + list(night.frame[:1])
            chosen += list(day.frame[1:3 - len(chosen)])
            for f in chosen[:2]:
                rows.append((name, s, lv, f))
    h = K.STRIP_H + 22
    sheet = Image.new("RGB", (960, len(rows) * h + 40), "black")
    d = ImageDraw.Draw(sheet)
    y = 0
    for i, (name, s, lv, f) in enumerate(rows):
        if i == 0 or rows[i - 1][0] != name:
            if i:
                y += 20
            d.text((6, y + 2), f"{NAMES[name]} carriageway", fill=COL[name], font=FONT)
            y += 26
        t = pd.Timestamp(f"{f[:8]} {f[9:11]}:{f[11:]}")
        d.text((6, y), f"{K.LEVELS[lv]}  ·  {t:%a %d %b %H:%M}", fill="white", font=SMALL)
        sheet.paste(K.strip(Image.open(path(nov, dec, f)), s), (0, y + 19))
        y += h
    sheet.crop((0, 0, 960, y)).save(OUT / "levels.jpg", quality=82)


def confusion_figure(cv):
    fig, axes = plt.subplots(1, 2, figsize=(8.4, 3.8), dpi=110)
    for ax, (name, c) in zip(axes, cv.groupby("side", sort=False)):
        m = pd.crosstab(c.label, c.level).reindex(index=range(4), columns=range(4), fill_value=0)
        ax.imshow(m.values, cmap="Blues")
        for i in range(4):
            for j in range(4):
                v = m.values[i, j]
                ax.text(j, i, v, ha="center", va="center", color="white" if v > m.values.max() / 2 else "black")
        ax.set_xticks(range(4), K.LEVELS, fontsize=8)
        ax.set_yticks(range(4), K.LEVELS, fontsize=8)
        ax.set_xlabel("model (day left out of training)")
        ax.set_ylabel("owner's rating")
        ax.set_title(f"{NAMES[name]}: {(c.level == c.label).mean():.0%} exact, "
                     f"{((c.level - c.label).abs() <= 1).mean():.0%} within 1", fontsize=10)
    fig.tight_layout()
    fig.savefig(OUT / "confusion.png")
    plt.close(fig)


def rides(scores):
    """Hourly mean camera level vs median bus ride (160/170/170X, kept trips), same day and hour."""
    s = scores.copy()
    s["t"] = pd.to_datetime(s.t)
    s = s[s.frame.str[:6].isin(["202611", "202612"])]
    s["day"], s["hour"] = s.t.dt.date, s.t.dt.hour
    ch = s.groupby(["day", "hour"])[list(K.SIDES)].mean()
    t = pd.read_csv(ROOT / "analysis" / "out" / "trips.csv", parse_dates=["left_a"])
    t = t[t.ok.astype(bool) & (t.group == "160/170/170X")]
    t["day"], t["hour"] = t.left_a.dt.date, t.left_a.dt.hour
    rh = t.groupby(["direction", "day", "hour"]).ride_min.median().unstack(0)
    return ch.join(rh, how="inner")


def rides_figure(j):
    fig, axes = plt.subplots(1, 2, figsize=(8.4, 3.6), dpi=110, sharey=True)
    for ax, (cam, ride, title) in zip(axes, [("to_woodlands", "jb-sg", "To Woodlands camera vs JB → SG bus ride"),
                                             ("to_johor", "sg-jb", "To Johor camera vs SG → JB bus ride")]):
        k = j[[cam, ride]].dropna()
        k["lv"] = k[cam].map(level)
        q = k.groupby("lv")[ride].quantile([0.25, 0.5, 0.75]).unstack().reindex(range(4))
        n = k.groupby("lv").size().reindex(range(4), fill_value=0)
        x = np.arange(4)
        ax.bar(x, q[0.5], color="#5b8def", width=0.6)
        ax.errorbar(x, q[0.5], yerr=[q[0.5] - q[0.25], q[0.75] - q[0.5]], fmt="none", ecolor="black", capsize=4)
        ax.set_xticks(x, [f"{K.LEVELS[i]}\nn {n[i]}" for i in x], fontsize=8)
        rho = k[cam].corr(k[ride], method="spearman")
        ax.set_title(f"{title}\nSpearman {rho:.2f} over {len(k)} hours", fontsize=9)
        ax.set_ylabel("bus ride, minutes (median, P25–P75)")
        ax.grid(axis="y", alpha=.3)
    fig.tight_layout()
    fig.savefig(OUT / "rides.png")
    plt.close(fig)


def frame_sheet(paths_and_titles, out, cols=2):
    W, H, cap = 480, 270, 46
    rows = -(-len(paths_and_titles) // cols)
    sheet = Image.new("RGB", (cols * W, rows * (H + cap)), "black")
    d = ImageDraw.Draw(sheet)
    for k, (p, l1, l2) in enumerate(paths_and_titles):
        x, y = (k % cols) * W, (k // cols) * (H + cap)
        sheet.paste(Image.open(p).convert("RGB").resize((W, H)), (x, y + cap))
        d.text((x + 6, y + 4), l1, fill="#bbbbbb", font=SMALL)
        d.text((x + 6, y + 23), l2, fill="white", font=SMALL)
    sheet.save(out, quality=80)


def dec_figure(scores, dec):
    c = scores[scores.frame.str[:6] == "202612"].reset_index(drop=True)
    day, nt = c[~c.night], c[c.night]
    idx = [(day.to_woodlands - day.to_johor).idxmax(), (day.to_johor - day.to_woodlands).idxmax(),
           (day.to_johor + day.to_woodlands).idxmax(), (day.to_johor + day.to_woodlands).idxmin(),
           (nt.to_woodlands - nt.to_johor).idxmax(), (nt.to_johor + nt.to_woodlands).idxmin()]
    items = []
    for i in idx:
        r = c.loc[i]
        t = pd.Timestamp(r.t)
        items.append((dec / f"{r.frame}.jpg", f"{t:%a %d %b %H:%M}",
                      f"To Johor: {K.LEVELS[level(r.to_johor)]}   To Woodlands: {K.LEVELS[level(r.to_woodlands)]}"))
    frame_sheet(items, OUT / "december.jpg")


def misses_figure(cv, nov, dec):
    """The labelled frames where the model was furthest off (out of sample), to show what it gets wrong."""
    c = cv.assign(err=(cv.pred - cv.label).abs()).sort_values("err", ascending=False)
    c = c.drop_duplicates("frame").head(4)
    items = [(path(nov, dec, r.frame), f"{pd.Timestamp(r.frame[:8] + ' ' + r.frame[9:]):%a %d %b %H:%M} · {NAMES[r.side]}",
              f"Owner rated {K.LEVELS[int(r.label)]}, model said {K.LEVELS[int(r.level)]} ({r.pred:.1f})")
             for r in c.itertuples()]
    frame_sheet(items, OUT / "misses.jpg")
    return c


def rejected_figure(scores, nov, dec):
    """The current-view frames the view check turned away (lowest score per day): what 'not rated' looks like."""
    v = scores[scores.frame.str[:6].isin(["202611", "202612"]) & (scores.view < K.VIEW_MIN)]
    v = v.sort_values("view").drop_duplicates("day").head(4)
    items = [((nov if r.frame < "202612" else dec) / f"{r.frame}.jpg",
              f"{pd.Timestamp(r.t):%a %d %b %H:%M}", f"view check {r.view:.2f} (under {K.VIEW_MIN}): not rated")
             for r in v.itertuples()]
    frame_sheet(items, OUT / "rejected.jpg")


def weights():
    """Which inputs push a strip towards Jammed rather than Clear (standardised coefficient, Jammed minus Clear)."""
    m = json.loads((ROOT / "data" / "camera_model.json").read_text())
    names = [f"{f} s{k + 1}" for k in range(K.SEG) for f in K.FEATURES]
    names = names + ["night"] + [f"{n} (night)" for n in names]
    out = {}
    for side, w in m["sides"].items():
        coef = np.array(w["coef"])
        cls = list(w["classes"])
        diff = coef[cls.index(3)] - coef[cls.index(0)]
        by_feat = pd.Series(diff, index=names)
        group = by_feat.groupby(lambda n: n.split(" ")[0] + (" (night)" if "night)" in n else "")).sum()
        out[side] = group.sort_values(ascending=False).round(2)
    return pd.DataFrame(out)


def main(nov, dec):
    OUT.mkdir(parents=True, exist_ok=True)
    cv = pd.read_csv(RES / "cv.csv")
    scores = pd.read_csv(RES / "scores.csv")
    crops_figure(nov)
    levels_figure(nov, dec, cv)
    confusion_figure(cv)
    j = rides(scores)
    rides_figure(j)
    dec_figure(scores, dec)
    miss = misses_figure(cv, nov, dec)
    rejected_figure(scores, nov, dec)
    print("labels per level:\n", cv.pivot_table(index="label", columns="side", values="frame", aggfunc="count"))
    for name, c in cv.groupby("side", sort=False):
        night = c.frame.str[9:13].astype(int).map(lambda x: x < 700 or x >= 1900)
        for part, cc in (("all", c), ("day", c[~night]), ("night", c[night])):
            print(f"{name} {part}: n {len(cc)} exact {(cc.level == cc.label).mean():.3f} within1 "
                  f"{((cc.level - cc.label).abs() <= 1).mean():.3f} mae {(cc.pred - cc.label).abs().mean():.2f} "
                  f"spearman {cc.pred.corr(cc.label, method='spearman'):.2f} bias {(cc.pred - cc.label).mean():+.2f}")
    for cam in K.SIDES:
        for ride in ("jb-sg", "sg-jb"):
            k = j[[cam, ride]].dropna()
            print(f"{cam} vs {ride}: spearman {k[cam].corr(k[ride], method='spearman'):.2f} n {len(k)}")
    k = j[["to_woodlands", "jb-sg"]].dropna()
    print(k.assign(lv=k.to_woodlands.map(level)).groupby("lv")["jb-sg"].describe()[["count", "25%", "50%", "75%"]])
    print("worst misses:\n", miss[["frame", "side", "label", "pred"]])
    print("weights (Jammed minus Clear, summed over sections):\n", weights())
    v = scores.assign(month=scores.frame.str[:6])
    print("view check, share rejected by month:", v.assign(r=v.view < K.VIEW_MIN).groupby("month").r.mean().round(3).to_dict())


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
