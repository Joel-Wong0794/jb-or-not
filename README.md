# JB or Not?

[![CI/CD](https://github.com/Joel-Wong0794/jb-or-not/actions/workflows/ci.yml/badge.svg)](https://github.com/Joel-Wong0794/jb-or-not/actions/workflows/ci.yml)

**When is the best time to take the bus across the Johor–Singapore Causeway?** JB or Not? (Causeway bus times) answers it from real measurements: how long you'll wait for a bus, how long the ride takes, and how busy the bridge is, right now and on a typical day.

### 👉 [Open the live page](https://joel-wong0794.github.io/jb-or-not/)

Made for phones. Add it to your home screen and it opens like an app. Updated every 15 minutes.

<p>
<img src="readme/page/top.jpg" alt="Top of the page: direction, then Traffic condition with the live Causeway camera rated Jammed" width="280">
&nbsp;
<img src="readme/page/plan.jpg" alt="Plan your day: a typical week as a grid, then Tuesday hour by hour" width="280">
</p>

## What you can see

| Section | What it tells you |
| --- | --- |
| **Traffic condition** | LTA's Causeway cameras, with the traffic in your direction rated **Clear / Moderate / Busy / Jammed** on the picture, and how busy it usually is at this time on this weekday |
| **Usual traffic, the whole week** | The camera's usual level for every weekday and hour, laid out like the bus grid |
| **Bus status** | Pick your bus (160 / 170 / 170X or 950), then the sections below |
| **Now and next 3 hours** | How often a bus leaves and how long the ride takes, now and for the next three hours |
| **Plan your day** | A typical week at a glance (weekday × hour you leave), then any day hour by hour: pick *Wait for a bus* or *Ride across* |

Colours compare each hour with a usual hour of the same weekday (*More often / Usual / Less often*, *Quicker / Usual / Slower*), and every colour comes with a word. Each figure says how many days it is based on.

Both directions are covered:

| Direction | Board at | Alight at | Buses |
| --- | --- | --- | --- |
| Singapore → JB | 46101 Woodlands Checkpoint | 46211 JB Checkpoint | 160 / 170 / 170X (same berth, pooled), 950 |
| JB → Singapore | 46219 JB Checkpoint | 46109 Woodlands Checkpoint | Same |

It measures the **bus ride only**. Immigration queues before boarding and after getting off aren't in any data source used here.

## Why measure it?

Many people cross the Causeway by bus every day for work, school or shopping, and ask the same things: *when should I leave JB on a Saturday to get home quickly? How long will I wait at the berth?*

Nobody publishes the answer:

- LTA's live arrival times don't help at the checkpoints. Buses queue, their ETAs keep slipping, and a bus at the JB berth shows as "due now" almost all the time.
- Map apps give a timetable estimate, not what actually happens.

So this project **measures** it. It watches every bus once a minute, times each one from checkpoint to checkpoint, and builds a typical profile for every weekday and hour. Data collection started on 9 Oct 2026.

## How it works

![How the method works](readme/method.png)

1. **Collect.** Every minute, 24/7, the [LTA DataMall](https://datamall.lta.gov.sg/) `BusArrival` API is asked about the 4 checkpoint stops. Each listed bus is stored as it was reported: service, ETA, GPS position. Nothing is calculated at this stage, so the whole history can be recomputed when a rule improves.
2. **Join the dots.** LTA gives positions but no bus ID. Each minute, every position is linked to the nearest one from the minute before, which turns the dots into one journey per bus. Positions far from the bus's own route are dropped first ([evaluation](readme/route_filter_report.md)).
3. **Time it.** Ride = first sighting at the stop across the bridge, minus the last sighting at the berth, minus 1 minute (positions come once a minute, so the raw difference is about a minute too long). Gap between buses = time from one departure to the next, of any bus from the same berth.
4. **Make it typical.** The median of the last 4 weeks for each weekday and hour, with public holidays (Singapore and Johor) left out, and shown only when there are at least 3 rides.
5. **Look ahead.** For JB → Singapore on 160/170/170X, the "Now" ride is the usual one adjusted by how the last hour ran. Replayed over 36 past days, its average error was 4.2 minutes, against 4.7 for the last hour alone and 5.1 for the usual alone.

### Rating the traffic camera

LTA's camera 2701 looks along the Causeway. Every 10 minutes the VM rates both carriageways (to Johor and to Woodlands) as Clear, Moderate, Busy or Jammed:

- each carriageway is cut out of the picture and straightened into a strip;
- along the strip it measures edges, colour, headlights and tail lights against the empty road;
- a small logistic-regression model, trained on 678 hand-rated frames and set to the project owner's sense of Clear to Jammed, turns those numbers into a level.

On days it never saw, it matches the owner's rating exactly 74% of the time towards Woodlands (99% within one level) and 55% towards Johor (93%), where queued lorries are the main disagreement. The "to Woodlands" level tracks the measured JB → Singapore bus ride: a median of 3.0 min in Clear hours and 16.0 min in Jammed ones. It needs no GPU and no paid API: the model is 34 KB of numbers, scored with numpy. Details and sample images: [camera model report](readme/camera_model_report.md).

## Architecture

```
LTA DataMall ──every min──▶ collector.py ──▶ SQLite (raw polls)
                                                 │ every 15 min
LTA camera 2701 (data.gov.sg) ──▶ camera.py (every 10 min) ──▶ SQLite (camera_ratings)
                                                 ▼
                              dashboard.py + trips.py ──▶ data.json (and the V1 page)
                                                 │
                                                 ▼
                        Cloud Storage (public bucket) ──data.json──┐
                                                                   ▼
GitHub (main, tests pass) ──▶ GitHub Pages: web/ (the page) ──▶ phone browser
```

| Part | What it does |
| --- | --- |
| Google Cloud VM | e2-micro on the Always Free tier, Debian 12. `cron` runs everything; no web server |
| `collector.py` | Polls the 4 stops every minute and stores the raw rows (about 5 MB a day) |
| `trips.py` | Pure functions: GPS positions → bus tracks → rides and departures |
| `camera.py` | Rates the camera picture of each 10-minute mark, filling missed slots from data.gov.sg's past images. Training and checks in `analysis/camera/` |
| `calendar_flags.py` | Singapore and Johor public holidays (`holidays` package) |
| `dashboard.py` | Every 15 min: computes everything once and writes `data.json` to the public bucket |
| `web/` | The page, published on GitHub Pages by CI after the tests pass: plain HTML, CSS and JavaScript, with no framework, no build step and no chart library. All maths stays in tested Python. Its look is written down in [`DESIGN.md`](DESIGN.md) |
| Weekly backup | Database copied to a private bucket every Sunday, kept for 30 days |
| `quality_app.py` | Local Streamlit app to inspect data quality from a database snapshot |

The first version of the page (static HTML with Plotly charts) still runs at [causeway-bus-times](https://storage.googleapis.com/woodlands-checkpoint-bus-dashboard/causeway-bus-times).

## CI/CD

```
git push (main) ──▶ GitHub Actions: Python tests + the page's JavaScript tests
                          │ all pass
                          ▼
                    `deploy` branch moved to that commit
                          │ VM checks every 5 min (cron)
                          ▼
                    VM pulls `deploy` ──▶ the next run uses the new code
```

| Step | Where | What it does |
| --- | --- | --- |
| CI | [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Every push and pull request runs the Python tests (Python 3.11, as on the VM) and the page's tests with Node's built-in runner |
| Release gate | Same workflow | Only if every test passes is the `deploy` branch fast-forwarded. A failing commit never reaches the VM |
| CD | [`deploy/update.sh`](deploy/update.sh), cron on the VM | Fetches `deploy` every 5 min, pulls new commits, reinstalls packages or the crontab only when those files changed |

The VM pulls instead of GitHub pushing to it: no SSH key stored in GitHub and no port open to the internet. `main` is protected: changes land through pull requests with the tests passing.

## Known limitations

| Limitation | Effect |
| --- | --- |
| Bus ride only | Immigration queues aren't included |
| Only buses with GPS switched on are seen | Some buses are missed; a missed bus merges two gaps into one longer gap |
| Positions come once a minute | Each ride and gap is accurate to about ±1 min |
| Some SG → JB arrivals are estimated | LTA drops a bus from 46211's list once its ETA passes, even mid-Causeway. Those arrivals are estimated from the usual speed along the bridge at that hour |
| Typical values need weeks of data | Each weekday × hour needs at least 3 rides; quiet hours stay blank until enough data builds up |
| The camera rates the road, not the bus | It follows the JB → SG bus ride only loosely and the SG → JB ride not at all; dusk and haze can read a jam as Moderate |
| Holidays are rare | Public holidays are left out of the typical values; there aren't enough of them yet for their own profile |

_An independent project, not affiliated with LTA or the bus operators. Bus data: LTA DataMall. Camera images: LTA, via data.gov.sg._
