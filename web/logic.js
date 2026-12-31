// Pure helpers for the V2 page: no DOM, no network, so Node can test them (tests/test_web.mjs).
// app.js does the drawing; everything here only turns numbers and strings into other numbers and strings.

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_NAMES = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday",
  Sat: "Saturday", Sun: "Sunday" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SERVICE_DAY_START_HOUR = 3;  // a service day runs 03:00 -> 02:59 (config.py)
// the hour axis, as on V1's charts: 05:00 -> 01:00 the next morning (dashboard.HOURS = range(5, 26))
export const HOURS = Array.from({ length: 21 }, (_, i) => String((5 + i) % 24).padStart(2, "0"));
export const TABS = ["wait", "ride"];

// Where data.json lives. The VM uploads it next to the page in the bucket, so there (and in a local preview) it
// is in the same folder. Anywhere else (the page on GitHub Pages) it is fetched from the bucket, which allows
// that origin through its CORS rule.
export const BUCKET_DATA = "https://storage.googleapis.com/woodlands-checkpoint-bus-dashboard/v2/data.json";
export const dataUrl = host =>
  ["storage.googleapis.com", "localhost", "127.0.0.1", ""].includes(host) ? "data.json" : BUCKET_DATA;

const pad = n => String(n).padStart(2, "0");

// Singapore time from the viewer's clock, whatever their timezone. Before 03:00 counts as the day before
// (the service day), and plots after 23:00 on the hour axis (x = 24.5 for 00:30).
export function sgtParts(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Singapore", weekday: "short",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).map(x => [x.type, x.value]));
  const hour = +p.hour, minute = +p.minute, i = WEEKDAYS.indexOf(p.weekday), early = hour < SERVICE_DAY_START_HOUR;
  return { day: early ? WEEKDAYS[(i + 6) % 7] : WEEKDAYS[i], hour, minute,
    x: hour + minute / 60 + (early ? 24 : 0), label: `${pad(hour)}:${pad(minute)}` };
}

// the hour picker's default: the current hour, or 05 while no buses run (02:00-04:59)
export function defaultHour(parts) {
  const h = pad(parts.hour);
  return HOURS.includes(h) ? h : "05";
}

// Plan your day's picked day and hour, as the clock moves from `was` to `now` ({ day, hh }): each one that still
// equals the old "now" moves on with it; one the viewer picked stays. `was` null (first render) changes nothing.
export function followNow(pick, was, now) {
  if (!was) return { day: pick.day, hour: pick.hour };
  return { day: pick.day === was.day ? now.day : pick.day, hour: pick.hour === was.hh ? now.hh : pick.hour };
}

// Share link, as V1: values in any order, e.g. #jb-sg,Sat,950,18,ride. Anything unknown is ignored, so a
// hand-edited or old link can't inject anything (values are only ever compared against these lists).
export function parseHash(hash, { dirs, grps }) {
  const out = {};
  for (const v of (hash || "").replace(/^#/, "").split(",")) {
    if (dirs.includes(v)) out.dir = v;
    else if (WEEKDAYS.includes(v)) out.day = v;
    else if (grps.includes(v)) out.grp = v;
    else if (TABS.includes(v)) out.tab = v;
    else if (HOURS.includes(v)) out.hour = v;
  }
  return out;
}

// The link for the current view: direction and bus always; day, tab and hour only when not the defaults
// (today, Waiting, the current hour), so a shared link opened later still starts on "now".
export function formatHash(state, now) {
  const parts = [state.dir, state.day !== now.day ? state.day : "", state.grp,
    state.tab !== "wait" ? state.tab : "", state.hour !== now.hour ? state.hour : ""];
  return "#" + parts.filter(Boolean).join(",");
}

const nextHour = hh => pad((+hh + 1) % 24);
export const hourLabel = hh => `${hh}:00–${nextHour(hh)}:00`;     // "18:00–19:00" (the hour picker)
export const slotLabel = hh => `${hh}00–${nextHour(hh)}00hrs`;    // "1800–1900hrs" (hover text, as V1)
export const hourX = hh => (+hh < SERVICE_DAY_START_HOUR ? +hh + 24 : +hh);  // position on the hour axis

// One figure per hour on the axis (null where there's not enough data), e.g. the median ride for each hour.
// byHour = data.json typical[<weekday>], kind = "ride" | "gap", field = "median" | "p25" | "p75" | "n".
export function series(byHour, kind, field) {
  return HOURS.map(h => {
    const s = byHour && byHour[h] && byHour[h][kind];
    return s && s[field] !== undefined && s[field] !== null ? s[field] : null;
  });
}

export const minText = m => (m === null || m === undefined ? "—" : `${Math.round(m)} min`);

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// "from 14 trips, 3 days" (how much the figure rests on); "trips" -> "trip" for 1
export function countText(stat, what) {
  const unit = what.endsWith("s") ? what.slice(0, -1) : what;
  let text = `from ${plural(stat.n, unit)}`;
  if (stat.est) text += `, ${stat.est} estimated`;
  else if (stat.days) text += `, ${plural(stat.days, "day")}`;
  return text;
}

// "2026-10-09" -> "Fri 9 Oct" (dates are calendar dates; read as UTC so the viewer's timezone can't shift them)
function parseDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export function dayLabel(iso) {
  const d = parseDate(iso);
  return `${WEEKDAYS[(d.getUTCDay() + 6) % 7]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
// the line under a chart: which days the typical comes from, e.g. "2 Fri · 9 Oct, 16 Oct"
export function datesNote(dates, day) {
  if (!dates || !dates.length) return `No ${day} data yet`;
  return `${dates.length} ${day} · ` + dates.map(d => dayLabel(d).slice(4)).join(", ");
}

// Data collected calendar (as V1's coverage strip): complete / partial / missing per day
export function coverLevel(share, rules) {
  if (share === null || share === undefined) return "none";
  return share >= rules.cover_full ? "full" : share >= rules.cover_part ? "part" : "miss";
}
export function coverageSummary(coverage, rules) {
  const shown = Object.values(coverage).filter(s => s !== null);
  if (!shown.length) return "Data collected: none yet";
  return `Data collected: ${shown.filter(s => coverLevel(s, rules) === "full").length} of ${shown.length} days complete`;
}
// whole weeks Monday -> Sunday from the first day of the window to the week of today; null = outside the window
export function calendarCells(coverage, today) {
  const days = Object.keys(coverage).sort();
  if (!days.length) return [];
  const first = parseDate(days[0]), last = parseDate(today), dayMs = 86400000;
  const start = first.getTime() - ((first.getUTCDay() + 6) % 7) * dayMs;
  const end = last.getTime() + (6 - (last.getUTCDay() + 6) % 7) * dayMs;
  const cells = [];
  for (let t = start; t <= end; t += dayMs) {
    const d = new Date(t), iso = d.toISOString().slice(0, 10);
    cells.push(iso in coverage ? { date: iso, day: d.getUTCDate(), share: coverage[iso] } : null);
  }
  return cells;
}

// ---------- the "now + 3 hours" strip (step 3) ----------

// Colours compare a figure with its own weekday's usual (user, 7 Dec 2026), so Saturday's peak shows as slow even
// when it beats a weekday morning. base = dayBase: the median of that weekday's hourly medians (each service hour
// counts once, so busy hours with many trips don't outweigh quiet ones). A figure is Quicker / Slower (for the gap:
// More often / Less often) once it is REL.pct (25%) and at least REL.min (2) minutes away from the base.
export const REL = { pct: 0.25, min: 2 };
const WORDS = { ride: ["Quicker", "Usual", "Slower"], gap: ["More often", "Usual", "Less often"] };
const KEYS = ["quick", "usual", "slow"];

export function dayBase(g, day, kind = "ride") {
  const byHour = (g && g.typical && g.typical[day]) || {};
  const v = HOURS.map(hh => byHour[hh] && byHour[hh][kind] && byHour[hh][kind].median)
    .filter(m => m !== undefined && m !== null).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = Math.floor(v.length / 2);
  return v.length % 2 ? v[i] : (v[i - 1] + v[i]) / 2;
}

// status of the minutes as shown (rounded) against base; null when either is missing
export function statusOf(min, base, kind = "ride") {
  if (min === null || min === undefined || base === null || base === undefined) return null;
  const m = Math.round(min), d = Math.max(REL.min, REL.pct * base);
  const i = m < base - d ? 0 : m > base + d ? 2 : 1;
  return { key: KEYS[i], word: WORDS[kind][i] };
}

// Colour of the bus grids: the minutes themselves, on one scale per bus, direction and figure, so the same number
// has the same colour on every day and hour. The scale runs from the short end of that bus's usual week (lo) to the
// long end (hi). The ends are the 5th and 95th percentile of the week's hours, so one odd hour does not stretch it.
// SCALE_SPAN: never narrower than 10 min, or a bus that always takes 3-4 min would run from green to red.
export const SCALE_SPAN = 10;
export function minScale(g, kind) {
  const v = Object.values((g && g.typical) || {}).flatMap(byHour => HOURS.map(hh => byHour[hh] && byHour[hh][kind]))
    .filter(s => s && s.median !== null && s.median !== undefined).map(s => s.median).sort((a, b) => a - b);
  if (!v.length) return null;
  const at = p => Math.round(v[Math.round(p * (v.length - 1))]), lo = at(0.05);
  return { lo, hi: Math.max(at(0.95), lo + SCALE_SPAN) };
}
// where a figure sits on that scale: 0 (lo or less) to 3 (hi or more), the steps of camBlend. Uses the minutes as
// shown (rounded), so two squares with the same number never differ in colour.
export function minScore(min, scale) {
  if (min === null || min === undefined || !scale) return null;
  return Math.min(3, Math.max(0, (Math.round(min) - scale.lo) / (scale.hi - scale.lo) * 3));
}

// The Bus status headline: one line from the Now block (stripBlocks()[0]), drawn like the camera's usual line.
// main = the lead figure (the gap between buses where shown, else the ride), with its status word; rest = the ride
// after a gap. null when the block has no figure (no buses, not enough data).
export function busHeadline(b) {
  if (!b) return null;
  const n = v => Math.round(v), gapLeads = b.gap !== null && b.gap !== undefined;
  if (!gapLeads && (b.ride === null || b.ride === undefined)) return null;
  const usual = b.kind === "usual";
  const main = gapLeads ? `a bus every ${n(b.gap)} min` : `${n(b.ride)} min to cross the Causeway`;
  const ride = gapLeads && b.ride !== null && b.ride !== undefined ? `, ${n(b.ride)} min to cross the Causeway` : "";
  const prefix = b.kind === "today" ? `${b.label}:` : usual ? "Usually" : "Now";
  return { prefix, main, status: gapLeads ? b.gapStatus : b.status,
    rest: (usual ? " at this hour" : "") + ride };
}

// The headline's figures, read from the today-so-far blocks so the two always agree: the current hour (so far) if
// its lead row (interval where shown, else crossing) has a figure, else the hour before; null if neither (the page
// then shows the usual). The forecast is not used here.
export function todayBlock(g, opts) {
  if (!g) return null;
  const ride = busToday(g, "ride", opts), gap = g.gap_shown ? busToday(g, "gap", opts) : null, lead = gap || ride;
  const i = (opts.hour < 3 ? opts.hour + 24 : opts.hour) - 5;
  const st = (kind, c) => (c && c.mode === "seen" && c.cls ? { key: c.cls, word: WORDS[kind][KEYS.indexOf(c.cls)] } : null);
  const val = c => (c && c.mode === "seen" ? c.v : null);
  for (const k of [i, i - 1]) {
    if (k < 0 || k >= HOURS.length || lead[k].mode !== "seen") continue;
    return { kind: "today", label: hourLabel(HOURS[k]) + (k === i ? " so far" : ""), lead: gap ? "gap" : "ride",
      gap: gap ? val(gap[k]) : null, gapStatus: gap ? st("gap", gap[k]) : null,
      ride: val(ride[k]), status: st("ride", ride[k]) };
  }
  return null;
}

// "2026-12-06" -> "Sun" (the weekday whose usual a heatmap row is compared with)
export const weekdayOf = iso => WEEKDAYS[(new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7];

// Four blocks: now, then the next 3 hours (the usual figure for today's weekday at that hour, past 4 weeks).
// Now = expected (g.forecast for this hour: the usual adjusted by how the last hour ran; only some buses have one,
// see dashboard.FORECAST_WEIGHT), else live (the last hour's trips), else the usual. g = one bus group from data.json.
// Hours belong to the service day, so at 00:30 "now" is still the evening's weekday; past 01:00 there are no buses.
// stale = the data is over 30 min old: then the "live" figures are old too, so Now shows the usual instead.
export function stripBlocks(g, { hour, day, rules, stale = false }) {
  const byHour = (g.typical && g.typical[day]) || {};
  const blocks = [];
  for (let i = 0; i < 4; i++) {
    const hh = pad((hour + i) % 24);
    // lead = the big number: the gap between buses where it's shown (the first question at the berth), else the
    // ride; the same for all four blocks of a bus so they line up
    const b = { hh, label: i === 0 ? "Now" : `${hh}:00`, kind: "none", ride: null, gap: null, status: null,
      basis: "", rough: false, gapStatus: null, lead: g.gap_shown ? "gap" : "ride" };
    const expected = i === 0 && !stale && g.forecast ? g.forecast[hh] : undefined;
    if (expected !== undefined && expected !== null) {
      Object.assign(b, { kind: "expected", ride: expected,
        basis: g.live && g.live.ride ? `last hr ${Math.round(g.live.ride.median)} min` : "",
        gap: g.gap_shown && g.live && g.live.gap ? g.live.gap.median : null });
    } else if (i === 0 && !stale && g.live && g.live.ride) {
      Object.assign(b, { kind: "live", ride: g.live.ride.median, basis: `${g.live.ride.n} trips`,
        gap: g.gap_shown && g.live.gap ? g.live.gap.median : null });
    } else if (!HOURS.includes(hh)) {
      b.basis = "No buses";
      b.status = null;
    } else fillUsual(b, byHour[hh], g, rules, day);
    if (b.kind === "live" || b.kind === "expected") rate(b, g, day);
    blocks.push(b);
  }
  return blocks;
}

// the usual figure for one weekday and hour (s = data.json typical[day][hh]): shared by the strip's later hours
// and the Typical block under the hour picker, so the two always agree
function fillUsual(b, s, g, rules, day) {
  if (s && s.ride) {
    const rough = s.ride.days < rules.min_days;
    Object.assign(b, { kind: "usual", ride: s.ride.median, rough,
      basis: plural(s.ride.days, "day") });
  } else b.basis = "Not enough data yet";
  if (g.gap_shown && s && s.gap) b.gap = s.gap.median;
  return rate(b, g, day);
}

// a block's ride and gap, each against its weekday's usual (see statusOf)
function rate(b, g, day) {
  b.status = statusOf(b.ride, dayBase(g, day, "ride"), "ride");
  b.gapStatus = statusOf(b.gap, dayBase(g, day, "gap"), "gap");
  return b;
}

// "Typical Friday, 19:00–20:00": the same block as the strip, for the day and hour picked in Plan your day
export function typicalBlock(g, { day, hour, rules }) {
  const b = { hh: hour, label: `Typical ${DAY_NAMES[day]}, ${hourLabel(hour)}`, kind: "none", ride: null, gap: null,
    status: null, basis: "", rough: false, gapStatus: null, lead: g.gap_shown ? "gap" : "ride" };
  return fillUsual(b, ((g.typical && g.typical[day]) || {})[hour], g, rules, day);
}

// The whole week at a glance: a row per weekday, a cell per hour on the axis, each rated against that weekday's own
// usual (past 4 weeks, as the Typical block). kind follows the Plan your day tab: "ride" (Quicker / Usual / Slower)
// or "gap" (More often / Usual / Less often; empty where the gap isn't shown). value = the minutes, text = the tap
// caption, with the word beside the colour.
export function weekGrid(g, rules, kind = "ride") {
  return WEEKDAYS.map(day => {
    const base = dayBase(g, day, kind);
    return { day, cells: HOURS.map(hh => cellOf(g, day, hh, kind, rules, base)) };
  });
}

// one weekday and hour of the usual figure (kind "ride" or "gap"; gap only where it's shown), rated against base
function cellOf(g, day, hh, kind, rules, base) {
  const s = (((g.typical && g.typical[day]) || {})[hh] || {})[kind];
  const value = s && (kind === "ride" || g.gap_shown) ? s.median : null;
  const head = `${DAY_NAMES[day]}, ${hourLabel(hh)}: `;
  if (value === null || value === undefined) {
    return { hh, value: null, status: null, rough: false, text: head + "not enough data yet" };
  }
  const rough = s.days < rules.min_days, status = statusOf(value, base, kind);
  const what = kind === "gap" ? `a bus every ${minText(value)}` : minText(value);
  return { hh, value, status, rough,
    text: `${head}${what}, from ${plural(s.days, "day")}` };
}

// The whole week drawn as 2-hour blocks (user, 31 Dec 2026: a number in all 147 hour squares was too cluttered on a
// phone, and 3-hour blocks too long): 05-07, 07-09 ... 21-23, then 23-02. The day has 21 hours, so the odd one (01,
// when few buses run) joins the last block. value = the median of the block's hourly figures; a block can hide an
// odd hour, so the caption gives the lowest and highest hour in it.
export const BLOCK_HOURS = 2;
export function weekBlocks(g, rules, kind = "ride") {
  return weekGrid(g, rules, kind).map(({ day, cells }) => {
    const n = Math.floor(cells.length / BLOCK_HOURS);
    return { day, blocks: Array.from({ length: n }, (_, i) =>
      blockOf(day, cells.slice(i * BLOCK_HOURS, i === n - 1 ? cells.length : (i + 1) * BLOCK_HOURS), kind)) };
  });
}

function blockOf(day, cells, kind) {
  const hours = cells.map(c => c.hh), seen = cells.filter(c => c.value !== null);
  const head = `${DAY_NAMES[day]}, ${hours[0]}:00–${nextHour(hours[hours.length - 1])}:00: `;
  const b = { hours, first: seen.length ? seen[0].hh : hours[0], value: null, rough: false, text: head + "not enough data yet" };
  if (!seen.length) return b;
  const v = seen.map(c => c.value).sort((x, y) => x - y), i = Math.floor(v.length / 2);
  b.value = v.length % 2 ? v[i] : (v[i - 1] + v[i]) / 2;
  b.rough = seen.every(c => c.rough);
  const lo = Math.round(v[0]), hi = Math.round(v[v.length - 1]);
  b.text = head + (kind === "gap" ? "a bus about every " : "about ") + minText(b.value)
    + (seen.length === 1 ? ` (${hourLabel(seen[0].hh)} only)` : lo === hi ? " each hour" : `, ${lo}–${hi} min by hour`);
  return b;
}

// the hour a tapped block picks for the hour-by-hour chart: keep the picked hour if it is inside the block, else the
// block's first hour with data
export const blockHour = (b, hour) => (b.hours.includes(hour) ? hour : b.first);

// Plan your day's list: one day hour by hour. width = the bar, in % of the largest figure of this bus over the
// whole week (one scale per bus and choice, so a long bar on Monday means the same as on Saturday); 0 where missing.
export function dayHours(g, day, kind, rules) {
  const weekMax = Math.max(0, ...weekGrid(g, rules, kind).flatMap(r => r.cells.map(c => c.value || 0)));
  const base = dayBase(g, day, kind);
  const rows = HOURS.map(hh => {
    const c = cellOf(g, day, hh, kind, rules, base);
    return { ...c, width: c.value && weekMax ? Math.round(c.value / weekMax * 100) : 0 };
  });
  return { rows, any: rows.some(r => r.value !== null) };
}

// one short line above the strip on holidays; the strip itself still shows the normal weekday figures.
// Neutral on purpose: Deepavali 2026 rides were quicker than usual (and buses less frequent), not busier.
export function warningText(calendar, dir) {
  if (calendar.ph) return "Holiday today: times may differ, buses may run less often";
  if (calendar.ph_eve) return "Holiday tomorrow: times may differ from usual";
  if (calendar.ph_last_day && dir === "jb-sg") return "Last day of a long weekend: the return may be busier";
  return "";
}

// ---------- stale data (step 4) ----------

// minutes since data.json was built ("2026-11-26T15:30:07+08:00"), or null if the time can't be read
export function ageMinutes(generatedAt, now = new Date()) {
  const t = Date.parse(generatedAt);
  return Number.isNaN(t) ? null : Math.floor((now.getTime() - t) / 60000);
}

// a build every 15 min (taking up to ~10) means data over 30 min old is a missed build: say so, plainly
export function staleText(age) {
  if (age === null || age <= 30) return "";
  const when = age < 120 ? `${age} min` : `${Math.floor(age / 60)} h`;
  return `Data is ${when} old. Collection may be paused.`;
}

// Traffic on the Causeway as rated from camera 2701 (camera.py, every 10 min). data.camera =
// { latest: { slot, taken_at, to_johor: {level, label}, to_woodlands }, week: {...} }.
export const CAM_LEVELS = ["Clear", "Moderate", "Busy", "Jammed"];

// The "now" tiles: one per direction, or [] when there is no recent rating (image over maxAgeMin old;
// taken_at is Singapore time without an offset). Colours reuse the ride bands: Clear and Moderate green,
// Busy amber, Jammed red; the word is always shown.
const CAM_CLASS = ["quick", "quick", "moderate", "slow"];
export function cameraRows(latest, nowMs, maxAgeMin = 45) {
  if (!latest || !latest.taken_at) return [];
  const age = (nowMs - Date.parse(latest.taken_at + "+08:00")) / 60000;
  if (!(age >= -5 && age <= maxAgeMin)) return [];
  return [["To Johor", latest.to_johor], ["To Woodlands", latest.to_woodlands]].filter(([, r]) => r)
    .map(([name, r]) => ({ name, label: r.label, cls: CAM_CLASS[r.level] || "none" }));
}

// The camera side for a page direction: going to JB = the "to Johor" carriageway, returning = "to Woodlands".
export const CAM_SIDE = { "sg-jb": { key: "to_johor", short: "j", name: "To Johor" },
  "jb-sg": { key: "to_woodlands", short: "w", name: "To Woodlands" } };

// Singapore calendar date and minute of day from a timestamp (Singapore has no daylight saving: UTC+8).
export function sgtClock(nowMs) {
  const t = new Date(nowMs + 8 * 3600e3);
  return { date: t.toISOString().slice(0, 10), min: t.getUTCHours() * 60 + t.getUTCMinutes() };
}
// Blended colour for a camera score (0-3, an average): a mix of the two nearest level colours (--cam0..3 in
// app.css), e.g. 2.4 = 60% Busy, 40% Jammed. Average, not the middle reading: an hour that was half Busy, half
// Jammed shows between the two instead of jumping to one.
export function camBlend(score) {
  const x = Math.min(3, Math.max(0, score)), i = Math.min(2, Math.floor(x)), f = Math.round((x - i) * 100);
  return `color-mix(in oklab, var(--cam${i}) ${100 - f}%, var(--cam${i + 1}))`;
}
// Words for a blended score: the nearest level, plus where it leans when it is a quarter level or more away.
export function camWords(score) {
  const l = Math.min(3, Math.max(0, Math.round(score))), d = score - l;
  return CAM_LEVELS[l] + (Math.abs(d) >= 0.25 && l + Math.sign(d) >= 0 && l + Math.sign(d) <= 3 ? `, towards ${CAM_LEVELS[l + Math.sign(d)]}` : "");
}
// The usual week from the camera (data.camera.week, built by dashboard.camera_week) for one side ("to_johor" or
// "to_woodlands"), weekday (calendar day) and hour: the score (the hour's average; from the level when the data
// has no averages), its level (0-3) and days. A week from before the hourly change has 144 ten-min values a day:
// an hour is then the middle of its six levels.
function camHour(s, day, hr) {
  const lv = s.level[day] || [], dn = s.days[day] || [], per = lv.length / 24 || 1;
  const sc = s.score && s.score[day] && per === 1 ? s.score[day][hr] : null;
  const v = lv.slice(hr * per, hr * per + per).filter(x => x !== null && x !== undefined).sort((x, y) => x - y);
  const n = Math.max(0, ...dn.slice(hr * per, hr * per + per));
  if (sc !== null && sc !== undefined) return { v: Math.min(3, Math.max(0, Math.round(sc))), s: sc, n };
  const mid = v.length ? v[Math.floor((v.length - 1) / 2)] : null;
  return { v: mid, s: mid, n };
}
// The usual week laid out like the bus grid (weekGrid): a row per weekday, a cell per hour on HOURS (05 -> 01);
// 00 and 01 are that day's night, so they come from the next calendar day. Cell = { hh, v (level or null), n (days),
// cls ("lv0".."lv3" or ""), text (tap caption, naming a public holiday counted in it) }. [] when there is no week
// for that side.
export function cameraWeek(week, side) {
  const s = week && week[side];
  if (!s) return [];
  return WEEKDAYS.map((day, di) => ({ day, cells: HOURS.map(hh => {
    const hr = Number(hh), cal = hr < 5 ? WEEKDAYS[(di + 1) % 7] : day, { v, s: sc, n } = camHour(s, cal, hr);
    const head = `${DAY_NAMES[day]}, ${hourLabel(hh)}: `, hol = ((s.holiday || {})[cal] || [])[hr];
    return { hh, v, n, cls: v === null ? "" : `lv${v}`, bg: v === null ? undefined : camBlend(sc),
      text: head + (v === null ? "no reading yet"
        : `usually ${camWords(sc)}, from ${plural(n, "day")}${hol ? `, incl. ${hol}` : ""}`) };
  }) }));
}
// The usual level for the current Singapore weekday and hour on one side (from the usual week), for the line
// under the cameras; null when there is no usual value there yet.
export const DAY_FULL = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday",
  Sun: "Sunday" };
export function cameraUsualNow(week, side, nowMs) {
  const s = week && week[side];
  if (!s) return null;
  const { date, min } = sgtClock(nowMs);
  const day = WEEKDAYS[(new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7];
  const { v, s: sc } = camHour(s, day, Math.floor(min / 60));
  if (v === null) return null;
  // same words and blended colour as that hour's square in the week grid
  const when = `on ${DAY_FULL[day]}s at this hour`;
  return { label: camWords(sc), cls: CAM_CLASS[v] || "none", bg: camBlend(sc), when,
    text: `Usually ${camWords(sc)} ${when}` };
}

// Today so far under the cameras, in the usual week's hour blocks: per hour (05 -> 01) the average of that hour's
// 10-min ratings (data.camera.today, from 05:00), blended into a colour. [{ hh, v, bg, cls, text }]; cls "nil" =
// an hour still to come. null without a reading today on that side.
export function cameraToday(today, side) {
  const raw = today && today[side];
  if (!raw || !raw.some(x => x !== null && x !== undefined)) return null;
  return HOURS.map((hh, k) => {
    const head = `${hourLabel(hh)}: `;
    if (k * 6 >= raw.length) return { hh, v: null, cls: "nil", text: head + "not yet" };
    const got = raw.slice(k * 6, k * 6 + 6).filter(x => x !== null && x !== undefined);
    if (!got.length) return { hh, v: null, cls: "", text: head + "no reading" };
    const sc = got.reduce((a, b) => a + b, 0) / got.length, v = Math.min(3, Math.max(0, Math.round(sc)));
    return { hh, v, bg: camBlend(sc), cls: `lv${v}`, text: head + camWords(sc) + (k * 6 + 6 > raw.length ? " so far" : "") };
  });
}

// Today so far for Bus status, drawn like the camera's today row: one block per service hour (05 -> 01), coloured
// against this weekday's usual (statusOf / dayBase, as every bus colour on the page). Two looks only, today / usual:
//   mode "seen"  today's figure for that hour (the current one so far): kind "gap" = today's bus interval
//                (g.today_gaps, from Python), "ride" = median of today's crossings that left in that hour
//                (at least rules.min_trips). The forecast stays out of the grid: it is in the headline only.
//   mode "ahead" hours to come: the usual for this weekday and hour (drawn faded); cls "nil" without one
//   mode "none"  a past hour (or the current one) with too few buses seen
// [{ hh, v, cls, mode, text }]; null without a group.
export function busToday(g, kind, { day, hour, rules }) {
  if (!g) return null;
  const nowX = hour < 3 ? hour + 24 : hour, base = dayBase(g, day, kind), min = (rules && rules.min_trips) || 3;
  const fig = m => (kind === "gap" ? `a bus every ${Math.round(m)} min` : `${Math.round(m)} min to cross`);
  const med = v => { const s = [...v].sort((a, b) => a - b), i = Math.floor(s.length / 2);
    return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
  const cell = (hh, v, mode, text) => {
    const st = statusOf(v, base, kind);
    return { hh, v: Math.round(v), cls: st ? st.key : "", mode, text };
  };
  return HOURS.map((hh, k) => {
    const u = g.typical && g.typical[day] && g.typical[day][hh] && g.typical[day][hh][kind];
    const usual = u && u.median !== null && u.median !== undefined ? u.median : null;
    const was = usual === null ? "" : ` (usually ${Math.round(usual)})`, x = 5 + k;
    if (x > nowX) return usual === null ? { hh, v: null, cls: "nil", mode: "ahead", text: `${hourLabel(hh)}: not yet` }
      : cell(hh, usual, "ahead", `${hourLabel(hh)}: usually ${fig(usual)}`);
    const head = hourLabel(hh) + (x === nowX ? " so far" : "");
    let v = null;
    if (kind === "gap") { const y = g.today_gaps && g.today_gaps[hh]; v = y ? y.median : null; }
    else { const r = (g.today || []).filter(t => t.left.slice(0, 2) === hh && t.ride !== null).map(t => t.ride);
      v = r.length >= min ? med(r) : null; }
    if (v === null) return { hh, v: null, cls: "", mode: "none", text: `${head}: too few buses seen` };
    return cell(hh, v, "seen", `${head}: ${fig(v)}${was}`);
  });
}

// ---------- weekly tips (weekly.py writes report.json next to data.json every Monday) ----------

// the report's day groups, from a weekday name ("Mon")
export const dayGroup = day => (day === "Fri" || day === "Sat" || day === "Sun" ? day : "Mon–Thu");
// ["11:00–13:00", "22:00–23:00"] -> "11–13, 22–23"
export const shortHours = ranges => ranges.map(r => `${r.slice(0, 2)}–${r.slice(6, 8)}`).join(", ");

export const reportUrl = data => data.replace(/data\.json$/, "report.json");
// shown only while current: a report older than 9 days means a Monday run was missed
export const reportFresh = (report, now = new Date()) =>
  !!report && report.schema_version === 1 && ageMinutes(report.made, now) <= 9 * 24 * 60;
