# JB or Not?

[![CI/CD](https://github.com/Joel-Wong0794/jb-or-not/actions/workflows/ci.yml/badge.svg)](https://github.com/Joel-Wong0794/jb-or-not/actions/workflows/ci.yml)

**Should I cross the Causeway now, or wait?** JB or Not? shows how busy the Johor–Singapore Causeway is right now, how long the bus takes across, and when it is usually quickest. That way you can pick a good time to go to JB or come back to Singapore.

### 👉 [Open the live page](https://joel-wong0794.github.io/jb-or-not/)

Made for phones and updated every 15 minutes. Add it to your home screen and it opens like an app.

<p>
<img src="readme/page/top.jpg" alt="Top of the page: direction, then Traffic condition with the live Causeway camera rated Jammed" width="280">
&nbsp;
<img src="readme/page/plan.jpg" alt="Plan your day: a typical week as a grid, then Tuesday hour by hour" width="280">
</p>

## The problem

The Causeway is one of the busiest land crossings in the world. Many people take the bus across every day for work, school or shopping, and the same ride can take 3 minutes or 40.

The information that exists doesn't answer the real question:

- **The LTA Traffic cameras show the current situation.** There are not historical record of past situation to get a sense of the traffic patterns.
- **When should I leave for JB/Singapore?**

So the questions people actually ask have no direct answer: *"Is it jammed right now?"*, *"Will it be better if I leave at 8 instead of 7?"*, *"When is the best time to come back on a Sunday?"*

## How it helps

The page answers four questions, in order:

| Question | Section | What you see |
|---|---|---|
| **What's the road like right now?** | Traffic condition | The live Causeway camera, with the traffic in your direction rated **Clear / Moderate / Busy / Jammed**, and how busy it usually is at this hour on this weekday |
| **How are the buses running today?** | Today so far | One block per hour for the bus interval and the crossing, with the minutes in it, coloured from green (short) to red (long): today's hours so far, then the usual for the hours to come (faded), with a one-line summary of the latest hour |
| **When is the best time to go?** | Plan your day | A typical week at a glance (weekday × hour), then any day hour by hour |
| **Which hours were good and bad lately?** | This week's tips (floating button) | Rebuilt every Monday from up to 8 weeks: today's quickest and slowest hour, then the quickest and slowest hours to leave JB by day of the week (and, into JB, the lightest and heaviest road), with how reliable that is |

Pick a direction (**Going to JB** or **Returning to Singapore**) and a bus (**160 / 170 / 170X** or **950**) at the top. Everything below follows that choice.

## How to read the page

| You see | It means |
|---|---|
| **Clear / Moderate / Busy / Jammed** | How full the road is in your direction, read from the live camera every 10 minutes |
| **Bus every 6 min** | Typical time between buses leaving the berth: roughly how long you'll wait |
| **Crossing 12 min** | Time on the bus from one checkpoint to the other. Immigration queues are not included |
| **Green to red squares** | The minutes themselves, short to long, on one scale for each bus and direction, so any two days or hours can be compared. The number is in the square (in the 14-day grid, tap it), so you never have to rely on colour alone |
| **(quicker)**, **(more often)** in the summary line | The latest hour compared with a normal hour on the same weekday |
| **expected** (in the Now block) | A short-term estimate: the usual for this hour, adjusted by how the last hour actually ran |
| **usually** | The typical value for this weekday and hour over the past 4 weeks, every day included (holidays too) |
| **N days** | How many days a figure is based on. Under 3 days is marked *rough* |
| **Bus Interval / Causeway Crossing Duration** | Switches Plan your day between the time between buses and the time to cross |
| **Data is N min old** | Appears only when an update is late, so you never trust old numbers by mistake |

**How you'd use it.** Say it's Sunday afternoon in JB. Open the page, choose *Returning to Singapore*, and look at the camera: is the road towards Woodlands *Jammed*, and is that usual for now? Then check *Today so far*: if the crossing has been red all afternoon, tap the next hours to see what is usual then, and have dinner first. *Plan your day* shows which Sunday hours are usually quickest, for next time.

## What makes it work

This is the approach in brief; the detailed method is kept private.

- **Measured, not timetabled.** Live public transport data is collected every minute, 24/7, and turned into real checkpoint-to-checkpoint ride times and waits. That's over 16,000 measured rides since collection began in October 2026.
- **A small computer-vision model reads the traffic camera.** It rates each direction of the bridge separately. It was trained on hand-rated pictures and tuned to how a regular commuter would describe the road. It runs on a tiny server with no GPU and no paid AI service.
- **Checked against reality.** The camera rating was tested against a person's ratings on days it had never seen, and against measured bus rides. The *expected* estimate was replayed over 36 past days and was more accurate than either the usual value or the last hour alone.
- **Honest about uncertainty.** Every figure says how many days it rests on, thin data is shown faded, and the usual values are the past 4 weeks as they happened, holidays included.
- **Runs for almost nothing.** The whole system runs on a free-tier cloud machine (a few cents a month), and the page is a static site.
- **Nothing goes live untested.** Automated tests run on every change, and only a passing version is deployed.

## Architecture

```
Live bus data (LTA) ────────────┐
Causeway camera (data.gov.sg) ──┤
                                ▼
            Cloud VM (Python, scheduled jobs)
            collect → measure → rate camera → summarise
                                │ every 15 min
                                ▼
                  data.json in cloud storage
                                │
GitHub (tests pass) ──▶ GitHub Pages: the web app ──▶ your phone
```

| Part | Built with |
|---|---|
| Data collection and analysis | Python, pandas, numpy, SQLite |
| Camera rating | A small image model trained in-house (scikit-learn to train, numpy to run) |
| Web app | Plain HTML, CSS and JavaScript: no framework, no build step, installable on a phone |
| Hosting | Google Cloud (free-tier VM and storage), GitHub Pages |
| Quality and delivery | Python and JavaScript tests on every change, run by GitHub Actions. The server pulls only tested releases, so no keys are stored in GitHub and no port is open |

## Limitations

| Limitation | What it means for you |
|---|---|
| Bus ride only | Immigration queues before and after the bus are not included |
| Typical values need weeks of data | Quiet hours stay blank until there are enough rides |
| The camera sees the road, not the bus | It tracks the ride back to Singapore well. Going to JB, the bus ride stays short even when the road looks busy |
| Holidays are in the usual values | A public holiday counts like any other day, so for a few weeks after one its weekday can look quieter or busier than normal |

_An independent project, not affiliated with LTA or the bus operators. Bus data: LTA DataMall. Camera images: LTA, via data.gov.sg._
