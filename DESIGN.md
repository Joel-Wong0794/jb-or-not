---
name: JB or Not?
description: How long the JB ⇄ Singapore checkpoint buses take, right now and on a typical day.
colors:
  surface: "#1a1a19"
  tile: "#242422"
  ink: "#f0efec"
  ink-muted: "#c3c2b7"
  line: "#33322f"
  accent: "#3987e5"
  quick: "#3fbf8a"
  moderate: "#e3a33b"
  slow: "#f07a7a"
  today-dots: "#a183ee"
  now-line: "#8a8984"
  surface-light: "#fcfcfb"
  tile-light: "#f3f2ef"
  ink-light: "#0b0b0b"
  ink-muted-light: "#52514e"
  line-light: "#e7e6e2"
  accent-light: "#2a78d6"
  quick-light: "#11704c"
  moderate-light: "#8a5600"
  slow-light: "#bb2a2a"
  today-dots-light: "#7a4fd1"
typography:
  display:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.1
  headline:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.3
  title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "18px"
    fontWeight: 700
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "13px"
    fontWeight: 400
  caption:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "11px"
    fontWeight: 400
rounded:
  cell: "2px"
  tip: "8px"
  control: "10px"
  block: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  section: "32px"
components:
  segment:
    backgroundColor: "transparent"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.control}"
    height: "44px"
  segment-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    height: "44px"
  segment-track:
    backgroundColor: "{colors.tile}"
    rounded: "{rounded.block}"
    padding: "4px"
  day-button:
    backgroundColor: "{colors.tile}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "44px"
  day-button-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
  hour-block:
    backgroundColor: "{colors.tile}"
    textColor: "{colors.ink}"
    typography: "{typography.display}"
    rounded: "{rounded.block}"
    padding: "8px 8px 10px"
  select:
    backgroundColor: "{colors.tile}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "44px"
  header-button:
    backgroundColor: "{colors.tile}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.control}"
    height: "44px"
  chart-tooltip:
    backgroundColor: "{colors.tile}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.tip}"
    padding: "6px 9px"
---

# Design System: JB or Not? (Causeway bus times)

The V2 page in `web/` (plain HTML, CSS and JS, no chart library). Values in the frontmatter are the dark theme, the default; keys ending `-light` are the light theme. The source of truth is the custom properties at the top of `web/app.css`; keep the two in step.

## Overview

**Creative North Star: "The Departure Board"**

The page is read like a transit board: a commuter glances at it on a phone, on the way to the berth, and needs one number. The biggest thing on screen is always a minute figure ("Bus every 6 min", "Crossing 12 min"), with the status word beside it. Everything else (charts, heatmap, data calendar) sits further down or folded away for the people who want depth.

The look is calm and flat: a warm near-black surface, slightly lighter tiles, one blue for data, and three status colours that carry meaning and nothing else. There is no decoration, no shadow, no imagery apart from the live traffic cameras. Text is short because people are on the move.

**Key Characteristics:**
- Dark by default, light kept as an option (theme button, remembered).
- Glance first, depth below: cameras → today so far → planner → folded detail.
- Colour encodes the minutes (green short, red long, one scale per bus and direction) and is never the only cue.
- Flat tonal layers (surface → tile), no shadows.
- Phone-first: 375 px wide, 44 px touch targets, no sideways scroll.

## Colors

A neutral warm-grey base with one data blue and a traffic-light status trio.

### Primary
- **Data Blue** (`accent`): the median line and dots on charts, bars, the focus ring, complete days in the data calendar. One blue in both chart groups (950 is not given its own colour).

### Status
- **Quick Green** (`quick`): the short part of the minutes scale (its very shortest end is the paler `--cam0`).
- **Moderate Amber** (`moderate`): the middle of the minutes scale; also the holiday warning stripe.
- **Slow Red** (`slow`): the long end of the minutes scale; also the "data is old" warning stripe.

**Minutes scale** (`logic.minScale`): one per bus, direction and figure, from the 5th to the 95th percentile of its usual week, at least 10 min wide. Colours blend like the camera levels (`camBlend`), on the rounded minutes. Status colours reach ≥ 5.4:1 contrast against the tile in both themes.

### Chart overlays
- **Band blue** (`--band`, accent at 22% / 16% light): the P25–P75 "usually" band.
- **Best green / Worst red** (`--best`, `--worst`, translucent): shaded best and worst hours behind a chart.
- **Hour grey** (`--hourband`, 18% grey): the selected hour.
- **Now line** (`now-line`): dotted vertical line labelled "now HH:MM".
- **Today purple** (`today-dots`): today's individual trips as dots.

### Neutral
- **Board Black** (`surface`): page background, sticky bar background.
- **Tile Grey** (`tile`): blocks, tiles, segmented-control track, inputs, tooltips.
- **Chalk** (`ink`): main text; also the fill of a selected segment or day.
- **Muted Chalk** (`ink-muted`): secondary text, notes, axis labels, unselected controls.
- **Rule** (`line`): borders, chart grid, dividers.

### Named Rules
**The Number In The Colour Rule.** A coloured bus square always carries its minutes (14-day grid: in the tap caption); a camera colour always comes with its word. Colour alone never carries the meaning.

**The Clear Of The Bands Rule.** Chart line and dot colours must stay clearly apart from the green and red best/worst bands. That is why the lines are blue and today's dots are purple, not orange or green.

**The Tokens Only Rule.** Every colour is a custom property in `app.css`; `app.js` reads chart colours from those same properties (`getComputedStyle`), so a theme switch repaints charts. Never hard-code a colour in JS.

## Typography

**Font:** the system UI stack (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`). No web fonts: nothing to download on a phone data plan.

**Character:** plain and native; hierarchy comes from size and weight, not from a second family.

### Hierarchy
- **Display** (700, 34px, line-height 1.1; 40px in the full-width Typical block): the one big minute figure per block. Always tabular numbers.
- **Headline** (700, 20px, 1.3): page title only.
- **Title** (700, 18px): section headings (Live cameras, Plan your day). Sub-headings 15px / 600 in muted ink.
- **Body** (400, 16px, 1.5): base size; controls inherit it.
- **Label** (13–14px): notes, legends, tooltips, status words (650), block hour labels (14px / 650).
- **Caption** (11–12px): "from N days", heatmap and calendar labels.

### Named Rules
**The Tabular Numbers Rule.** Minute figures use `font-variant-numeric: tabular-nums` so blocks and tiles line up.

**The Short Words Rule.** Labels are a few words ("Bus every", "Crossing"). Explanations go in the folded "How to read this", never in the main flow.

## Layout

A single column, `max-width: 760px`, centred, 16px side padding, built for 375 px phones first. From 1024 px wide (laptops, desktops) the column fills the whole screen (16px side padding, no maximum); everything inside already scales with the width, except the cameras, which stop at 900px each.

- **Order (fixed):** header (title, updated time, Share, theme) → sticky bar (direction) → warning lines → **Traffic condition** (live cameras, "Usually <level> at this time on a <weekday>" line, usual traffic fold) → **Bus status** (bus picker, today so far, headline line, How to read this, Plan your day: Wait / Ride choice, week grid, days, hour by hour, More detail (Crossing tab only), data calendar). How it is measured lives in the (?) About dialog, no footer. A round (?) button floats bottom-right on every screen, with a "This week's tips" pill beside it (both half transparent) that opens the weekly report as tables; the pill is hidden when the report is over 9 days old.
- **Sticky bar:** the direction toggle stays at the top while scrolling. The bus picker is the first thing in Bus status and pins just under it while that section is on screen (CSS sticky inside the section; its offset is the direction bar's measured height).
- **Headings:** the two blocks are `h2` at 22px in white on a solid **blue** band (`secband` #3a5a80 slate blue, both themes; white text 7.1:1) running edge to edge across the screen, text lined up with the content. Same blue for both blocks; blue is not a status colour; Live cameras and Plan your day are `h3` at 18px; titles inside Plan your day are `h4` at 15px in `ink2`.
- **Usual-now line:** under the cameras, bold, a 12px dot in the level colour (Clear and Moderate green, Busy amber, Jammed red) plus the word. Hidden when the usual week has no value for this weekday and hour.
- **Bus today so far:** the camera today row's look: a bordered box, a block per hour 05–01 in two labelled rows (Bus Interval where shown, Crossing Duration, matching the Plan your day tabs; each label on its own line above its row), the minutes in each block, coloured on the minutes scale, current hour outlined; today's hours solid, hours to come show the usual, with the colour (not the number) faded to 40% (no usual = dashed); key line "Green = short, red = long", "Faded = still to come (usual)". tap = caption line. The headline under it reads the latest block (this hour so far, else the hour before; else the usual), e.g. "12:00–13:00 so far: a bus every 13 min (usual)"; the forecast is not shown on the page. The headline sits under it, as the camera usual line does.
- **Day buttons:** 7 equal columns, 4px gap.
- **Cameras:** auto-fit columns of at least 260px (one column on a phone, two on wider screens).
- **Heatmap:** 76px label column + 21 hour columns (05–01h), 2px gap.
- **Spacing rhythm:** 4 / 8 / 12 / 16 / 20 / 32px; 32px above section headings, 16–20px between groups inside a section.
- **Charts:** full width, resize with the container; hour ticks every 2 h, every 4 h under 520px.

## Elevation & Depth

Flat. Depth is tonal only: the page is `surface`, anything you can read or tap sits on `tile`, separated by `line` borders where needed. No `box-shadow` anywhere. The camera viewer is one overlay: a full-screen dialog on 50% black, so the page shows through. The About sheet is the other: a `surface` card with a `line` border on 55% black.

### Named Rules
**The Flat Board Rule.** No shadows, gradients or glows. The only gradient is the diagonal half-fill that marks a partly collected day in the data calendar.

## Shapes

Soft rectangles. Radius grows with the size of the thing: 2px heatmap cells, 3px legend swatches, 5px calendar cells, 8px tooltips and warning lines, 10px buttons, inputs and camera images, 12px chart boxes and the segmented track. Borders are 1px `line`; a warning line has a 4px left stripe.

## Components

### Segmented toggles (direction, bus)
Character: the main switch, pill-in-a-track.
- **Track:** `tile`, 12px radius, 4px padding, buttons share the width equally.
- **Unselected:** transparent, muted ink, 44px tall (52px for direction, with a 12px sub-line naming the stops).
- **Selected:** inverted (ink background, surface text, 600 weight). State is `aria-pressed`.

### Hour block (signature)
Character: one departure-board tile per hour.
- `tile` background, 12px radius, 4px top edge in the status colour (line colour when there is no status).
- Inside, top to bottom: hour label, source ("live" / "usually"), lead label, big number + "min", secondary line ("Crossing 12 min" + status word); "live" / "expected" shown only when the Now block has it (then a blank line in the others), no day count (a block on under 3 days is faded).
- **Lead:** "Bus every" where the bus gap is shown for that bus and direction; otherwise "Crossing". The same lead for all 4 blocks of a bus.
- **Rough** (fewer than 3 days): dashed top edge, big number and status at 55% opacity, "N days · rough".
- **Tap:** sets the planner to today and that hour, switches to the ride tab and scrolls to the chart.
- **Wide variant:** the Typical block under the hour picker: full width, 40px number, 14px secondary text.

### Day buttons and hour select
- Day buttons: `tile`, 1px `line` border, 10px radius, 44px; selected is inverted like the segments.
- Hour select: native `<select>`, `tile` background, 1px border, 10px radius, 44px tall.

### Tabs (Bus Interval / Causeway Crossing Duration)
Underline tabs: equal width, muted text; selected has ink text, 600 weight and a 3px ink underline.

### Header buttons (Share, theme)
`tile` background, 1px `line` border, 10px radius, 44 × 64px minimum, muted text at 14px.

### Warning line
A `tile` strip with a 4px left stripe: amber for holiday today / tomorrow / last day off, red for "data is N min old". Hidden when not needed.

### Hour bars (no chart library)
- The picked day runs **across** the screen, one column per hour (05 → 01), like "popular times": the minutes sit on top of each bar (11px), the bar grows up from a 150px track, the hour is written underneath every 3 hours and for the picked hour (never two labels side by side). The whole day fits a 375px phone without scrolling. Columns are narrow (~15px) but 190px tall, so they stay tappable. "Hour you leave (24-h clock) →" under them, and the key sentence repeats below, so every colour has its word nearby.
- Bar 12px tall, 3px radius, in the minutes-scale colour; length on one scale per bus and choice (the week's largest median). Rough hours at half opacity; missing hours show "—" and no bar.
- The picked hour has a 2px ink outline; tapping a row shows its full text underneath.
- Each chart (camera today, camera week, whole week, hour by hour, 14-day heatmap) sits in a faint 1px `--line` box, radius 12, padding 10/12.
- More detail (14-day heatmap) shows only on the Crossing tab; the Bus Interval tab has none (buses seen per hour repeated the interval and undercounted it).

### Heatmap and data calendar
- Whole week grid: 7 days × 10 two-hour blocks (05–07 … 21–23, then 23–02), each column headed by its start hour. Not 147 hour squares: a number in every hour was too cluttered on a phone. Blocks are buttons, 36px tall, 5px radius, 3px row and 2px column gap, 16px semibold minutes (the median of the block's hours). Tapping one outlines it, prints its range by hour underneath and moves the hour-by-hour chart to that day. Number ink flips to the surface colour on strong colours. All hours under 3 days: colour faded, number not.
- Today so far keeps one 24px square per hour, minutes inside (3% of the page width, 9.5–13px).
- Heatmap (14 days): 16px-tall cells, 2px radius, colour only (too narrow for numbers on a phone), on the same scale. Key under both: a gradient bar with its two ends in minutes. The selected cell has a 2px ink outline.
- Data calendar: 7-column week grid of square cells: complete = blue fill, partial = diagonal half-fill, missing = dashed outline, no data = tile; today outlined; ★ marks a public holiday.

### Folded detail
Native `<details>`: muted 14px summary, at least 32px tall. Used for How to read this, More detail and the data calendar. The detail inside is drawn when the fold opens.

### About button and sheet
A 48px round button, `ink` fill with `surface` "?" (the inverse of the page, so it stands out without a shadow), fixed 16px from the bottom-right corner (clear of the phone's safe area). The page keeps 88px free at the bottom so it never hides the last line. It opens a short sheet (max 440px wide, 14px radius): what the page is, how it is measured, that it is independent of LTA, and a link to GitHub. Close button, Esc or a tap outside closes it.

### Camera images and viewer
16:9 images, 10px radius, caption underneath in muted 13px. The Causeway picture carries the camera reading for the picked direction as a label (top-left, white 14px / 650 on 72% black, 4px left stripe in the level colour, word and rating time always shown, e.g. "To Woodlands: Jammed · 22:26"). The usual traffic week sits in a fold under the cameras, closed on every page load, like every fold. It is drawn exactly like the bus week grid (a square per hour 05–01, hour labels every 3 h, "Hour of the day (24-h clock) →", key line "Traffic is… Clear / Moderate / Busy / Jammed"), so the page has one time scale; Clear is a pale green, Moderate green, Busy amber, Jammed red. Tap opens a full-screen dialog with +, −, Reset and ✕ buttons (dark #222, 44px), pinch, wheel and drag to pan.

## Do's and Don'ts

### Do:
- **Do** lead every block with one big minute number, with its status word beside it.
- **Do** keep every touch target at least 44px tall.
- **Do** add colours as tokens in both theme blocks of `app.css`, and check them in dark and light at 375px width.
- **Do** keep text phone-short; put explanations in a fold.
- **Do** show how many days a typical figure rests on, and mark it rough under 3.
- **Do** respect `prefers-reduced-motion` (transitions are already switched off by it); keep motion to 150ms colour changes.

### Don't:
- **Don't** use colour as the only signal: show the minutes or the word.
- **Don't** use green, red or orange for chart lines or dots: they clash with the best/worst bands.
- **Don't** add shadows, gradients, web fonts or decorative images.
- **Don't** add alarming banners; a warning is one short line with a coloured stripe.
- **Don't** add chart zoom or drag; tap shows a tooltip, nothing else.
- **Don't** hard-code colours in JS; read them from the CSS tokens.
