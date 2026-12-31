# JB or Not?

[![CI/CD](https://github.com/Joel-Wong0794/jb-or-not/actions/workflows/ci.yml/badge.svg)](https://github.com/Joel-Wong0794/jb-or-not/actions/workflows/ci.yml)

**Should I cross the Causeway now, or wait?** JB or Not? shows how busy the road between Johor Bahru (JB) and Singapore is, how long the bus is taking, and which hours are usually quicker.

### 👉 [Open the live page](https://joel-wong0794.github.io/jb-or-not/)

It's made for phones and updates about every 15 minutes. Add it to your home screen and it opens like an app.

<p>
<img src="readme/page/top.jpg" alt="Top of the page: the live Causeway camera, with traffic to Woodlands rated Jammed" width="280">
&nbsp;
<img src="readme/page/plan.jpg" alt="Plan your day: a typical week in 2-hour blocks, showing the usual minutes to cross" width="280">
</p>

## Why I built it

The Causeway is one of the busiest land crossings in the world. People take the bus across every day for work, school or shopping, and the same ride can take 3 minutes or 40.

The Land Transport Authority (LTA) traffic cameras show what the road looks like right now, but not whether that's normal or when it tends to clear. So the everyday questions are hard to answer: *Is it jammed? Would leaving at 8 be better than 7? When should I head back on a Sunday?*

## What you can see

Choose your direction, then your bus (160 / 170 / 170X, or 950).

| Your question | Where to look | What it shows |
|---|---|---|
| **What's the road like now?** | Traffic condition | The live camera, with traffic in your direction rated Clear, Moderate, Busy or Jammed, and what's usual for this hour |
| **How are the buses today?** | Today so far | How often buses are leaving and how long they take to cross, hour by hour. Faded hours are still to come and show the usual |
| **When should I go?** | Plan your day | A typical week in 2-hour blocks. Tap one to see that day hour by hour |
| **Which hours stand out lately?** | This week's tips | The better and worse hours to travel, refreshed every Monday |

The numbers are minutes. Green is short and red is long. Each bus and direction has its own scale, so you can compare any two days or hours. "Usual" means the typical value for that weekday and hour over the past 4 weeks, holidays included.

**For example:** it's Sunday afternoon in JB and you're thinking of heading home. The camera says *Jammed*, and today's crossings have been red since lunch. The faded hours show it's usually quicker later on, so you stay for dinner.

## How it works

- **Real rides, not timetables.** The system checks live bus data every minute, day and night, and times each bus from one checkpoint to the other. It has measured more than 16,000 rides since October 2026.
- **A model that reads the camera.** A small image model rates the traffic in each direction every 10 minutes. It learned from pictures rated by hand, and was tested on days it hadn't seen and against real bus rides.
- **Clear about thin data.** Figures based on only a few days are faded, and hours with too few rides stay blank. If an update is late, the page says so.
- **Cheap to run.** Everything runs on a free-tier cloud server and costs a few cents a month.
- **Tested before release.** Every change goes through automated tests, and only versions that pass go live.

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
| Data collection and analysis | Python, pandas, NumPy, SQLite |
| Camera rating | scikit-learn for training, NumPy on the server |
| Web app | Plain HTML, CSS and JavaScript, with no framework or build step |
| Hosting | Google Cloud (free-tier server and storage) and GitHub Pages |
| Testing and releases | GitHub Actions. The server fetches tested releases itself, so GitHub holds no server keys |

## Good to know

- **It covers the bus ride only.** Time spent queuing at immigration isn't included.
- **The camera shows the road, not your bus.** It's a good guide for coming back to Singapore. Going to JB, the bus is often quick even when the road looks busy.
- **Holidays affect the usual figures.** For a few weeks after a public holiday, that weekday can look quieter or busier than normal.

_This is an independent project, not affiliated with LTA or the bus operators. Bus data comes from LTA DataMall, and camera images from LTA via data.gov.sg._
