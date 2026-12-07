# Causeway Bus Times

[![CI/CD](https://github.com/Joel-Wong0794/woodlands-checkpoint-bus-study/actions/workflows/ci.yml/badge.svg)](https://github.com/Joel-Wong0794/woodlands-checkpoint-bus-study/actions/workflows/ci.yml)

How long the bus across the Johor–Singapore Causeway takes, and how often one leaves, by weekday and hour.

**Live page (phone-friendly):** https://storage.googleapis.com/woodlands-checkpoint-bus-dashboard/causeway-bus-times

**V2 (new design, installable on a phone's home screen):** https://storage.googleapis.com/woodlands-checkpoint-bus-dashboard/v2/index.html

## What it solves

Many people cross the Causeway between Johor Bahru and Woodlands by bus every day, for work, school or shopping. The questions they ask are simple:

- _When should I leave JB on a Saturday to get back to Singapore quickly?_
- _How long will I wait at the berth, and how long is the ride across?_

Nobody publishes the answers. LTA's live arrival times don't help much here: buses queue at the checkpoints, their ETAs keep slipping, and a bus at the JB berth shows as "due now" almost all the time. Google Maps gives a timetable estimate, not what actually happens.

This project **measures** it instead. It watches the buses every minute, works out how long each one really took to cross and how far apart they left, and builds a typical profile for each weekday and hour.

| Direction      | Board at                   | Alight at                  | Buses                                      |
| -------------- | -------------------------- | -------------------------- | ------------------------------------------ |
| JB → Singapore | 46219 JB Checkpoint        | 46109 Woodlands Checkpoint | 160 / 170 / 170X (same berth, pooled), 950 |
| Singapore → JB | 46101 Woodlands Checkpoint | 46211 JB Checkpoint        | Same                                       |

The page shows, per direction and bus:

- **Now and next 3 hours** (V2): the live ride time, then the usual one for each of the next three hours, coloured against that weekday's usual (Quicker / Usual / Slower ride, More often / Less often buses), with how many days each figure is based on. V1 shows the live figures as **Right now** tiles.
- **Plan your day** (V2): pick *Wait for a bus* or *Ride across*, see a typical week as a grid (weekday × hour you leave), then the picked day hour by hour as bars with the minutes, all from the last 4 weeks. V1 shows line charts by hour with the best (green) and worst (red) hours.
- **Traffic on the Causeway** (V2): LTA's live camera rated separately for each direction, To Johor and To Woodlands, as Clear / Moderate / Busy / Jammed: shown for the direction picked: the latest reading as a label on the picture, and the usual week in a fold (each weekday and 10-minute slot, past 2 weeks) (see below).

It measures the **bus ride only**. Immigration queues before boarding and after getting off aren't in any data source used here.

## Data collection

Data collection is the part that runs non-stop in the background and records raw observations, so there's something to analyse later. Nothing is calculated at this stage: it only stores what LTA said, minute by minute.

- **Source:** [LTA DataMall](https://datamall.lta.gov.sg/) `BusArrival` API. For each stop it lists the next 3 buses of each service, with an ETA and, for buses with GPS on, their current position.
- **How often:** every minute, 24/7, one call per stop (4 stops).
- **What's kept:** each listed bus (service, ETA, GPS position, load, bus type), plus one row per call. That row records whether the call succeeded, so "no bus listed" can be told apart from "we didn't ask".
- **Where:** a SQLite database on a small Google Cloud VM. It grows by about 5 MB a day.

Collection started on 9 Oct 2026 (the SG → JB stops on 11 Oct 2026).

Because only raw data is stored, every result is recomputed from scratch. If a calculation rule changes, the whole history is simply rebuilt with the new rule.

## How the times are worked out

![How the method works](readme/method.png)

In short:

1. **Join the dots.** LTA gives bus positions but no bus ID. Each minute, every position is linked to the nearest position from the minute before, which turns the dots into one journey per bus. Near the checkpoints, positions far from the bus's own route (LTA route lines via sgbusdata) are dropped first ([evaluation](readme/route_filter_report.md)).
2. **Ride time** = first time the bus is seen at the stop across the Causeway, minus the last time it's seen at the boarding berth, minus 1 minute. Buses are only seen once a minute, so the raw difference is about 1 minute too long.
3. **Gap between buses** = time from one departure to the next, counting any bus that uses the same berth.
4. **Typical values** = the median of all rides and gaps in the last 4 weeks for that weekday and hour, public holidays left out, and only shown if there are at least 3.

## Live traffic camera

The page also rates the live LTA camera picture of the Causeway, one level per direction. A small model, trained on 400 frames I rated by hand, cuts out each carriageway, measures edges, colour, headlights and tail lights along it, and turns those into Clear / Moderate / Busy / Jammed. On days it never saw, it matches the hand rating exactly 62–70% of the time and is within one level 98% of the time. Its "to Woodlands" level follows the measured JB → Singapore bus ride: a median of 2.8 min in Clear hours and 15.5 min in Jammed ones. It runs on the VM with numpy alone. Details, accuracy and sample images: [camera model report](readme/camera_model_report.md).

## Architecture

```
LTA DataMall ──every min──▶ collector.py ──▶ SQLite (raw polls)
                                                 │ every 15 min
LTA camera 2701 (data.gov.sg) ──▶ camera.py (every 10 min) ──▶ SQLite (camera_ratings)
                                                 ▼
                              dashboard.py + trips.py ──▶ dashboard.html (V1)
                                       (compute once)  ──▶ data.json (V2 data)
                                                 │
                                                 ▼
                        Cloud Storage (public bucket) ──▶ phone browser
                                      ▲                   (V2: web/ page fetches data.json)
                        web/ (V2 page) ┘ synced by cron
```

| Part                | What it does                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| Google Cloud VM     | e2-micro, Always Free tier, Debian 12. `cron` runs everything                                        |
| `collector.py`      | Polls the 4 stops every minute and stores the raw rows                                               |
| `trips.py`          | Pure functions: GPS positions → bus tracks → rides and departures                                    |
| `camera.py`         | Every 10 min: rates the Causeway camera image of each 10-minute mark per direction, filling missed slots from data.gov.sg's past images (trained model in `data/camera_model.json`, numpy only). Training and checks in `analysis/camera/` |
| `calendar_flags.py` | Singapore and Johor public holidays (`holidays` package), so they stay out of the typical values     |
| `dashboard.py`      | Every 15 min: computes everything once, then writes the V1 page (static HTML, Plotly charts) and `data.json` for V2. Uploaded to a public bucket. No web server |
| `web/`              | The V2 page: plain HTML, CSS and JavaScript (no framework, no build step, no chart library). Downloads `data.json` and draws it; all maths stays in tested Python. Its look (colours, type, components, rules) is written down in [`DESIGN.md`](DESIGN.md) |
| Weekly backup       | Database copied to a private bucket every Sunday, kept for 30 days                                   |
| `quality_app.py`    | Local Streamlit app to inspect data quality from a database snapshot (not run on the VM)             |

## CI/CD

```
git push (main) ──▶ GitHub Actions: install deps, run the test suite
                          │ all tests pass
                          ▼
                    `deploy` branch moved to that commit
                          │ VM checks every 5 min (cron)
                          ▼
                    VM pulls `deploy` ──▶ next collector / dashboard run uses the new code
```

| Step | Where | What it does |
| --- | --- | --- |
| CI | [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Every push and pull request runs the Python tests on a fresh Ubuntu machine with Python 3.11 (same as the VM), then the V2 page's JavaScript tests with Node's built-in runner |
| Release gate | Same workflow | Only if every test passes, the `deploy` branch is fast-forwarded to that commit. A failing commit never reaches the VM |
| CD | [`deploy/update.sh`](deploy/update.sh), cron on the VM | Fetches `deploy` every 5 min and pulls new commits. Reinstalls packages or the crontab only when those files changed. Logs each deploy |

The VM pulls instead of GitHub pushing to it: no SSH key stored in GitHub and no port opened to the internet. The VM only reads from the public repository.

## Known limitations

| Limitation                               | Effect                                                                                                      |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Bus ride only                            | Immigration queues aren't included                                                                          |
| Only buses with GPS switched on are seen | Some buses are missed; a missed bus merges two gaps into one longer gap                                     |
| Positions come once a minute             | Each ride and gap is accurate to about ±1 min                                                               |
| SG → JB rides read low                   | LTA drops a bus from 46211's list once its ETA passes, even mid-Causeway, so slow rides are lost more often |
| Typical values need weeks of data        | Each weekday × hour needs at least 3 rides; quiet hours stay blank until enough data builds up              |
| Camera rating is about the road          | It rates cars and lorries, not the bus. It follows the JB → SG bus ride only loosely and the SG → JB ride not at all; dusk and haze can read a jam as Moderate |
| Holidays are rare                        | Public holidays are left out of the typical values; there aren't enough of them yet for their own profile   |
