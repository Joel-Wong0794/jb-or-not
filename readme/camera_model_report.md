# Camera model: Causeway traffic per direction

December 2026 · trained on 400 frames from 16–29 Nov 2026 · checked on unseen days and against measured bus rides

## What it does

LTA traffic camera 2701 looks along the Causeway from the Singapore end. Every 10 minutes, `camera.py` rates the image of each 10-minute mark (16:00, 16:10, …), each carriageway separately:

| Carriageway | Traffic going | At night |
|---|---|---|
| Upper, next to the open water | **To Johor**, away from the camera | Red tail lights |
| Lower, next to the railway and water pipes | **To Woodlands**, towards the camera | White headlights |

Each gets a level: **Clear, Moderate, Busy or Jammed**. The V2 page shows, above the live camera pictures:

- **Now:** the latest reading for each direction, with the time the image was taken (hidden once it is over 45 min old).
- **Today, every 10 min:** one row per hour, newest first, six squares per row (:00 to :50). Each square has two bars, to Johor on top and to Woodlands below, coloured by level. The last 3 hours are open and earlier hours are folded. Tapping a square shows its time and both levels.
- **The usual week:** one grid per direction, a row per weekday and a cell per 10 minutes from midnight, coloured by the median rating of that weekday and time over the past 4 weeks (public holidays, their eves and last days off left out; blank where fewer than 2 days were rated). The current slot is outlined; tapping a row shows the time, the usual level and how many days it is from. This follows the layout of the "Causeway Good Times" page, which rates the same camera by hand.

<img src="camera/page_dark.png" alt="The V2 page's camera section on a phone, dark theme" width="300"> <img src="camera/page_light.png" alt="The same section, light theme" width="300">

<img src="camera/week_dark.jpg" alt="The usual week per direction, dark theme" width="300"> <img src="camera/week_light.jpg" alt="The same, light theme" width="300">

_The usual week as previewed on the laptop with 16 Nov – 6 Dec frames (05:00–01:00 only, so the small hours are blank here; the VM rates all 24 hours)._

Readings are stored per slot in the `camera_ratings` table. data.gov.sg keeps past images, so a slot missed (VM restart, data.gov.sg down) is filled in by the next run, up to 3 hours back. Each run also rates up to 30 older slots of the last 28 days, newest first, so the usual week fills within about a day of starting. A slot whose picture is over 15 minutes older than the slot (a stuck camera) is marked not rated, like a frame that fails the view check. The rating describes cars, lorries and motorcycles on the road. It is not used to calculate any bus time.

![Sun 7 Dec 2026, 15:56: To Johor Busy, To Woodlands Jammed](../tests/fixtures/cam2701_20261207_1556.jpg)

_The test frame: Sun 7 Dec 2026, 15:56. The model rated it To Johor **Busy** and To Woodlands **Jammed** (the Sunday return to Singapore)._

## Key findings

| Question | Finding |
|---|---|
| Does it agree with a person? | **Usually exactly, almost always within one level.** On days it never saw in training, it gives my rating exactly 62% (to Johor) and 70% (to Woodlands) of the time, and is within one level 98% of the time. It is never systematically high or low (average error 0.00). |
| Can it tell the two directions apart? | **Yes.** Its "to Woodlands" level follows the JB → Singapore bus ride (Spearman 0.54 over 311 hours) and not the other direction (−0.03). |
| Does it mean anything for the bus? | **For JB → Singapore, yes.** In hours the camera rates Clear, the median bus ride is 2.8 min. At Jammed it is 15.5 min. For Singapore → JB, no: those rides take about 3 min whatever the road looks like (Spearman 0.14). |
| Does it work at night? | **Yes, as well as by day or better.** It is within one level for 98–99% of night frames. |
| What does it get wrong? | **Dawn, dusk and haze.** The biggest misses are jams in half-light or rain that it rates Moderate. Thick rain is caught by the view check and left unrated. |
| Does it need anything new on the server? | **Only Pillow, to read the image.** The model itself is 34 KB of numbers (`data/camera_model.json`) scored with numpy. No API, no GPU, no cost. |

## How it works

### 1. Cut out each carriageway

Each carriageway is outlined by four fixed corners in the 960 × 540 picture and straightened into a strip 960 × 56 pixels, with the near end on the left. Each strip is split into 8 sections, because a car near the camera is much bigger than one at the far end.

![The two carriageways outlined, and the strips cut from them](camera/crops.jpg)

### 2. Describe each section with 8 numbers

| Number | What it picks up |
|---|---|
| Brightness and its spread | The road is light grey; vehicles are darker and patchier |
| Share of edge pixels, average edge strength | Vehicle outlines |
| **Extra edges over the empty road** | Edges that the empty road doesn't have. The empty road is worked out from 1,689 frames: for each pixel, its 10th-percentile edge strength (most of the time a pixel shows bare road), separately for day and night. This removes lane markings and railings |
| Colour saturation | Painted vehicles against grey tarmac |
| Bright pixels | Headlights (traffic coming towards the camera) |
| Red pixels | Tail lights (traffic going away) |

That is 64 numbers per carriageway, plus whether it is night. Night comes from the clock (before 07:00 or from 19:00), not from the picture: the camera brightens its night frames, so brightness can't tell. Each number is also given a separate night weight, so a headlight can count differently by day and by night.

### 3. Turn the numbers into a level

A logistic regression, one for each carriageway, gives the chance of each level. The rating is the expected level (for example 2.6), rounded for the label (Jammed). Gradient boosting, a more complex model, was no more accurate in cross-validation, so the simple model was kept. It can be stored as a short list of weights and scored with plain numpy.

What pushes a strip towards Jammed rather than Clear, roughly in order:

| To Johor | To Woodlands |
|---|---|
| Darker road surface (covered by vehicles) | Darker road surface |
| Extra edges over the empty road | Bright pixels (headlights coming towards the camera) |
| Red pixels (tail lights going away) | Edge strength, and extra edges at night |
| Edge share and strength | Less colour (a solid block of vehicles) |

### 4. Check the camera still points the same way

The crops only work if the camera hasn't moved. Before rating, `camera.py` compares the edges of the fixed scenery below the road (the railway viaduct and pipes, where vehicles never go) with the same area in the training frames. If they match poorly (correlation under 0.63), the frame is not rated and the page shows no rating.

| Frames | Rated | Not rated |
|---|---|---|
| Current view, Nov 2026 | 99.2% | 0.8%, mostly rainstorms that hide the road |
| Current view, Dec 2026 (not used for training) | 99.6% | 0.4%, dark frames at 19:20–19:30 (dusk) |
| Older view, Mar 2026 (camera moved) | 0.5% | 99.5% |
| Older views, Jan–Apr 2025, Feb 2026 (close to today's) | 14–42% | 58–86% |

It catches a clear move and rain that hides the road. It does not reliably catch a small shift: the 2025 views, only slightly different, often pass.

![Frames the view check turned away](camera/rejected.jpg)

## How the labels were made

I (Claude) rated 400 frames picked at random from 16–29 Nov 2026 (every 10 minutes, 05:00 to 01:00). Each carriageway was rated on its own straightened strip, in sheets of 10 frames, without the time of day or any model output. Vehicles were assigned to a carriageway by where their wheels are, since tall lorries in the lower lanes stick up into the upper strip.

| Level | Meaning | To Johor | To Woodlands |
|---|---|---|---|
| Clear | Few vehicles, wide gaps | 47 | 45 |
| Moderate | Steady traffic with gaps | 139 | 92 |
| Busy | Lanes mostly filled, short gaps | 90 | 82 |
| Jammed | Packed queue, nose to tail | 119 | 177 |
| Unreadable | Fog or rain hides the road | 5 | 4 |

Two examples per level that both the model and I agree on, by day and night:

![Example strips for each level](camera/levels.jpg)

## How well it rates

**Method.** Leave one day out: for each of the 15 days, a model is trained on the other 14 days' labels and rates that day's frames. Every number below is from frames the model did not see in training.

| | To Johor | To Woodlands |
|---|---|---|
| Exact level | 62% | 70% |
| Within one level | 98% | 98% |
| Average error (levels) | 0.46 | 0.39 |
| Spearman with my rating | 0.80 | 0.84 |
| Bias (model − mine) | 0.00 | 0.00 |
| Exact level, day / night | 61% / 65% | 66% / 77% |

![Confusion matrices: my rating against the model's](camera/confusion.png)

Most disagreements are between neighbouring levels (Moderate vs Busy, Busy vs Jammed), where a person would hesitate too. Clear is the weakest: the model often calls a nearly empty road Moderate. A difference of two levels is rare (2%).

### The biggest misses

![The four labelled frames the model got most wrong](camera/misses.jpg)

Three of the four are jams towards Woodlands in half-light or rain (07:00, 16:20, 18:10). The clock calls these frames day, but they look like night, and the haze softens the vehicles. The fourth is the reverse: a moderate road at 19:00 that it rated Jammed.

## Against measured bus rides

For each hour from 16 Nov to 2 Dec, the camera level averaged over that hour's frames (all out of sample) is set against the median bus ride (160/170/170X) leaving in that hour.

![Bus ride by camera level, each direction](camera/rides.png)

| Camera "to Woodlands" level | Hours | JB → SG bus ride, median (P25–P75) |
|---|---|---|
| Clear | 11 | 2.8 min (2.5–5.5) |
| Moderate | 81 | 4.8 min (3.0–11.0) |
| Busy | 118 | 7.4 min (5.0–13.4) |
| Jammed | 101 | 15.5 min (10.0–22.0) |

The camera tracks the JB → Singapore ride but leaves a wide spread. A jammed road can still mean a 10-minute bus ride, and a moderate one a 3-minute ride. It shows the road, not the bus lane or the checkpoint. The Singapore → JB bus ride is about 3 minutes at every camera level, so the "to Johor" rating says nothing about that bus.

## On days it never saw

December frames (1–6 Dec 2026) were not used in training at all. Below are the frames with the most extreme ratings:

![December frames with the model's ratings](camera/december.jpg)

## Limits

- **One rater.** All labels are mine. A second person's ratings would show how much of the remaining 30–38% disagreement is the model and how much is the scale itself.
- **Two weeks of training frames.** 16–29 Nov 2026 covers weekdays, weekends, rain and night, but not a public holiday or the year-end school holidays.
- **Half-light and haze.** The night flag comes from the clock. In dark rain or at dusk the model can rate a jam Moderate.
- **Small camera shifts.** The view check catches a big move and heavy rain, not a slight nudge. If LTA moves the camera, the corners in `camera.py` and the model need redoing (label new frames, run `train.py`).
- **Road, not bus.** The ratings are about general traffic. They match the JB → Singapore bus ride moderately and the Singapore → JB ride not at all.

## Reproduce

| Step | Command |
|---|---|
| Download frames (cameras 2701 and 2702, every 10 min) | `python analysis/camera/fetch_frames.py <frames_dir> 2026-11-16 14` |
| Train, cross-validate, export to `data/` | `python analysis/camera/train.py <frames_dir>/2701 [<more frames>...]` (needs scikit-learn) |
| Figures and numbers for this page | `python analysis/camera/report.py <frames_dir>/2701 <dec_frames_dir>` (needs matplotlib) |
| Rate the last 3 hours' 10-min slots, plus 30 older ones | `python camera.py` → `camera_ratings` table in `data/causeway.db` |

Labels: [`analysis/camera/labels.csv`](../analysis/camera/labels.csv) (frame time, to Johor, to Woodlands; −1 = unreadable). The frames themselves (about 340 MB) are not in the repository; data.gov.sg still serves past images by time.

_Camera images: Land Transport Authority, via data.gov.sg (Singapore Open Data Licence)._
