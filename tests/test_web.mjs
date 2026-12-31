// Tests for web/logic.js (the V2 page's pure functions). Run from the project root: node --test tests/test_web.mjs
// (or node --test "tests/*.mjs"). Built-in Node test runner: no npm packages.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../web/logic.js";

test("Singapore time and the 03:00 service day, whatever the viewer's timezone", () => {
  // 2026-10-09 is a Friday. 18:20 SGT = 10:20 UTC
  assert.deepEqual(L.sgtParts(new Date("2026-10-09T10:20:00Z")),
    { day: "Fri", hour: 18, minute: 20, x: 18 + 20 / 60, label: "18:20" });
  // Sat 00:30 SGT still belongs to Friday's service day and plots after 23:00
  const p = L.sgtParts(new Date("2026-10-09T16:30:00Z"));
  assert.equal(p.day, "Fri"); assert.equal(p.x, 24.5);
  // Sat 03:10 SGT starts Saturday
  assert.equal(L.sgtParts(new Date("2026-10-09T19:10:00Z")).day, "Sat");
});

test("default hour is the current hour, 05 when no buses run", () => {
  assert.equal(L.defaultHour({ hour: 18 }), "18");
  assert.equal(L.defaultHour({ hour: 0 }), "00");
  assert.equal(L.defaultHour({ hour: 3 }), "05");
});

test("share link: read any order, ignore junk", () => {
  const opts = { dirs: ["sg-jb", "jb-sg"], grps: ["160-170-170X", "950"] };
  assert.deepEqual(L.parseHash("#jb-sg,Sat,950,18,ride", opts),
    { dir: "jb-sg", day: "Sat", grp: "950", hour: "18", tab: "ride" });
  assert.deepEqual(L.parseHash("#18,xx,<b>,Sun", opts), { day: "Sun", hour: "18" });
  assert.deepEqual(L.parseHash("#04", opts), {});  // 04:00 is not on the hour list
  assert.deepEqual(L.parseHash("", opts), {});
});

test("share link: write only what differs from the defaults", () => {
  const now = { day: "Fri", hour: "18" };
  assert.equal(L.formatHash({ dir: "jb-sg", grp: "950", day: "Fri", hour: "18", tab: "wait" }, now), "#jb-sg,950");
  assert.equal(L.formatHash({ dir: "jb-sg", grp: "950", day: "Sat", hour: "07", tab: "ride" }, now),
    "#jb-sg,Sat,950,ride,07");
});

test("hour labels", () => {
  assert.equal(L.hourLabel("18"), "18:00–19:00");
  assert.equal(L.hourLabel("23"), "23:00–00:00");
  assert.equal(L.slotLabel("13"), "1300–1400hrs");
  assert.equal(L.slotLabel("23"), "2300–0000hrs");
  assert.deepEqual([L.hourX("05"), L.hourX("23"), L.hourX("00"), L.hourX("01")], [5, 23, 24, 25]);
  assert.equal(L.HOURS.length, 21);
  assert.deepEqual([L.HOURS[0], L.HOURS.at(-1)], ["05", "01"]);
});

test("series over the hour axis, null where hidden", () => {
  const byHour = { "05": { ride: { median: 8, p25: 6, p75: 9, n: 4, days: 2 } }, "00": { gap: { median: 3 } } };
  const s = L.series(byHour, "ride", "median");
  assert.equal(s.length, 21); assert.equal(s[0], 8); assert.equal(s[1], null); assert.equal(s[19], null);
  assert.equal(L.series(byHour, "gap", "median")[19], 3);
  assert.equal(L.series(undefined, "ride", "median").every(v => v === null), true);
});

test("minutes and counts as text", () => {
  assert.equal(L.minText(7.5), "8 min");
  assert.equal(L.minText(null), "—");
  assert.equal(L.countText({ n: 14, days: 3 }, "trips"), "from 14 trips, 3 days");
  assert.equal(L.countText({ n: 1, days: 1 }, "trips"), "from 1 trip, 1 day");
  assert.equal(L.countText({ n: 12, est: 5 }, "trips"), "from 12 trips, 5 estimated");
});

test("dates behind a weekday", () => {
  assert.equal(L.dayLabel("2026-10-09"), "Fri 9 Oct");
  assert.equal(L.datesNote(["2026-10-09", "2026-10-16"], "Fri"), "2 Fri · 9 Oct, 16 Oct");
  assert.equal(L.datesNote([], "Sat"), "No Sat data yet");
});

test("coverage levels and summary", () => {
  const rules = { cover_full: 0.95, cover_part: 0.5 };
  assert.deepEqual([0.95, 0.94, 0.5, 0.49, null].map(s => L.coverLevel(s, rules)), ["full", "part", "part", "miss", "none"]);
  assert.equal(L.coverageSummary({ a: 1, b: 0.6, c: null }, rules), "Data collected: 1 of 2 days complete");
  assert.equal(L.coverageSummary({ c: null }, rules), "Data collected: none yet");
});

test("coverage calendar: whole weeks Monday to Sunday", () => {
  // window Wed 7 Oct .. Fri 9 Oct; today Fri 9 Oct -> one week Mon 5 .. Sun 11
  const cells = L.calendarCells({ "2026-10-07": 1, "2026-10-08": 1, "2026-10-09": 0.5 }, "2026-10-09");
  assert.equal(cells.length, 7);
  assert.deepEqual(cells.map(c => c && c.date), [null, null, "2026-10-07", "2026-10-08", "2026-10-09", null, null]);
  assert.equal(cells[4].day, 9);
});

// ---------- step 3: the "now + 3 hours" strip ----------

const RULES = { quick_max: 10, slow_min: 25, min_days: 3 };

test("status against the weekday's usual: 25% and at least 2 min away, on the minutes shown", () => {
  const key = (m, base, kind) => (L.statusOf(m, base, kind) || {}).key;
  // base 12: margin 3 -> under 9 Quicker, over 15 Slower; 8.6 shows "9 min" -> Usual
  assert.deepEqual([8.4, 8.6, 12, 15, 15.4, 15.5].map(m => key(m, 12)),
    ["quick", "usual", "usual", "usual", "usual", "slow"]);
  // base 4 (a quick Sunday): the 2-min floor, so 3 or 6 min is still Usual and 7 is Slower
  assert.deepEqual([1, 3, 6, 7].map(m => key(m, 4)), ["quick", "usual", "usual", "slow"]);
  assert.equal(L.statusOf(20, 12).word, "Slower");
  assert.deepEqual([3, 12].map(m => L.statusOf(m, 7, "gap").word), ["More often", "Less often"]);
  assert.equal(L.statusOf(null, 12), null);
  assert.equal(L.statusOf(12, null), null);  // no usual for that weekday yet
});

test("the weekday's usual = median of its hourly medians; weekday of a date", () => {
  const g = { typical: { Fri: { "07": { ride: { median: 30 } }, "12": { ride: { median: 10 }, gap: { median: 5 } },
    "20": { ride: { median: 14 } }, "23": { ride: { median: 4 } } } } };
  assert.equal(L.dayBase(g, "Fri"), 12);  // 4, 10, 14, 30
  assert.equal(L.dayBase(g, "Fri", "gap"), 5);
  assert.equal(L.dayBase(g, "Sat"), null);
  assert.equal(L.weekdayOf("2026-12-06"), "Sun");
  assert.equal(L.weekdayOf("2026-12-07"), "Mon");
});

const slot = (median, days, gap) => ({ ride: { median, n: 10, days }, ...(gap ? { gap: { median: gap, n: 8, days } } : {}) });
const G = {
  gap_shown: true,
  live: { window: ["17:20", "18:20"], ride: { median: 22, n: 7 }, gap: { median: 6, n: 9 } },
  typical: { Fri: { "18": slot(21, 4, 6), "19": slot(17, 4, 7), "20": slot(12, 2, 9), "00": slot(5, 3), "01": slot(4, 3) } },
};

test("strip at 18:20 on a Friday: live now, then the usual for 19, 20, 21", () => {
  const b = L.stripBlocks(G, { hour: 18, day: "Fri", rules: RULES });
  assert.deepEqual(b.map(x => [x.label, x.hh, x.kind]),
    [["Now", "18", "live"], ["19:00", "19", "usual"], ["20:00", "20", "usual"], ["21:00", "21", "none"]]);
  // Friday's usual: ride 12 min (hours 21, 17, 12, 5, 4), gap 7 (6, 7, 9)
  assert.deepEqual([b[0].ride, b[0].gap, b[0].status.key, b[0].gapStatus.word, b[0].basis], [22, 6, "slow", "Usual", "7 trips"]);
  assert.deepEqual([b[1].ride, b[1].gap, b[1].status.key, b[1].basis, b[1].rough], [17, 7, "slow", "4 days", false]);
  assert.deepEqual([b[2].basis, b[2].rough, b[2].status.key, b[2].gapStatus.key], ["2 days", true, "usual", "usual"]);
  assert.deepEqual([b[3].ride, b[3].basis], [null, "Not enough data yet"]);
});

test("strip after midnight stays on the service day, and ends when buses stop", () => {
  const b = L.stripBlocks({ ...G, live: { ...G.live, ride: null, gap: null } }, { hour: 0, day: "Fri", rules: RULES });
  assert.deepEqual(b.map(x => [x.label, x.kind, x.ride]),
    [["Now", "usual", 5], ["01:00", "usual", 4], ["02:00", "none", null], ["03:00", "none", null]]);
  assert.equal(b[0].basis, "3 days");                   // no live trips: the usual figure stands in for now
  assert.equal(b[2].basis, "No buses");
  assert.equal(b[0].status.key, "quick");
});

test("no gap where V1 hides it", () => {
  const b = L.stripBlocks({ ...G, gap_shown: false }, { hour: 18, day: "Fri", rules: RULES });
  assert.deepEqual(b.map(x => x.gap), [null, null, null, null]);
});

test("holiday warning line", () => {
  const cal = (o = {}) => ({ ph: false, ph_eve: false, ph_last_day: false, ...o });
  assert.equal(L.warningText(cal(), "jb-sg"), "");
  assert.equal(L.warningText(cal({ ph: true }), "sg-jb"), "Holiday today: times may differ, buses may run less often");
  assert.equal(L.warningText(cal({ ph_eve: true }), "sg-jb"), "Holiday tomorrow: times may differ from usual");
  assert.equal(L.warningText(cal({ ph_last_day: true }), "jb-sg"), "Last day of a long weekend: the return may be busier");
  assert.equal(L.warningText(cal({ ph_last_day: true }), "sg-jb"), "");  // the return crush is JB -> SG only
});

// ---------- step 4: stale data line, home-screen install ----------

test("age of the data in minutes, from data.json's generated_at (+08:00)", () => {
  const now = new Date("2026-11-26T07:47:30Z");  // 15:47:30 SGT
  assert.equal(L.ageMinutes("2026-11-26T15:30:07+08:00", now), 17);
  assert.equal(L.ageMinutes("not a date", now), null);
});

test("stale line only when the data is over 30 min old", () => {
  assert.equal(L.staleText(29), "");
  assert.equal(L.staleText(null), "");
  assert.equal(L.staleText(47), "Data is 47 min old. Collection may be paused.");
  assert.equal(L.staleText(185), "Data is 3 h old. Collection may be paused.");
});

test("home-screen manifest points at icons that exist, at the stated sizes", async () => {
  const { readFile } = await import("node:fs/promises");
  const m = JSON.parse(await readFile(new URL("../web/manifest.json", import.meta.url), "utf8"));
  assert.equal(m.display, "standalone");
  assert.equal(m.start_url, "index.html");
  for (const icon of m.icons) {
    const png = await readFile(new URL(`../web/${icon.src}`, import.meta.url));
    assert.equal(png.toString("latin1", 1, 4), "PNG");  // PNG signature
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];  // IHDR width, height
    assert.equal(`${w}x${h}`, icon.sizes);
  }
});

test("stale data: the Now block stops claiming to be live and shows the usual figure", () => {
  const b = L.stripBlocks(G, { hour: 18, day: "Fri", rules: RULES, stale: true });
  assert.deepEqual([b[0].kind, b[0].ride, b[0].basis], ["usual", 21, "4 days"]);
});

// ---------- the strip leads with the bus gap (26 Nov, user) ----------

test("strip leads with 'bus every' where the gap is shown, else with the ride", () => {
  const withGap = L.stripBlocks(G, { hour: 18, day: "Fri", rules: RULES });
  assert.deepEqual(withGap.map(b => b.lead), ["gap", "gap", "gap", "gap"]);
  const noGap = L.stripBlocks({ ...G, gap_shown: false }, { hour: 18, day: "Fri", rules: RULES });
  assert.deepEqual(noGap.map(b => b.lead), ["ride", "ride", "ride", "ride"]);  // same lead across a bus's blocks
});

// ---------- Now forecast (Phase 1): usual adjusted by how the last hour ran ----------

test("Now block shows the expected ride for a bus leaving now, with the last hour as its basis", () => {
  const g = { ...G, forecast: { "18": 21.6 } };
  const b = L.stripBlocks(g, { hour: 18, day: "Fri", rules: RULES });
  assert.deepEqual([b[0].kind, b[0].ride, b[0].gap, b[0].basis, b[0].status.key],
    ["expected", 21.6, 6, "last hr 22 min", "slow"]);
  assert.deepEqual(b.slice(1).map(x => x.kind), ["usual", "usual", "none"]);  // later hours: still the usual
});

test("Now forecast is ignored when stale or for another hour; live stays where there is none", () => {
  const g = { ...G, forecast: { "18": 21.6 } };
  assert.equal(L.stripBlocks(g, { hour: 18, day: "Fri", rules: RULES, stale: true })[0].kind, "usual");
  assert.equal(L.stripBlocks(g, { hour: 19, day: "Fri", rules: RULES })[0].kind, "live");  // built last hour
  assert.equal(L.stripBlocks({ ...G, forecast: {} }, { hour: 18, day: "Fri", rules: RULES })[0].kind, "live");
  assert.equal(L.stripBlocks(G, { hour: 18, day: "Fri", rules: RULES })[0].kind, "live");  // older data.json
});

test("Typical block for a chosen day and hour: same figures and rules as the strip's usual blocks", () => {
  const t = L.typicalBlock(G, { day: "Fri", hour: "19", rules: RULES });
  const s = L.stripBlocks(G, { hour: 18, day: "Fri", rules: RULES })[1];  // the 19:00 block
  for (const k of ["kind", "ride", "gap", "basis", "rough", "lead"]) assert.deepEqual(t[k], s[k], k);
  assert.equal(t.status.key, "slow");
  assert.equal(t.gapStatus.key, "usual");
  assert.equal(t.label, "Typical Friday, 19:00–20:00");
  const none = L.typicalBlock(G, { day: "Sat", hour: "19", rules: RULES });
  assert.deepEqual([none.kind, none.ride, none.basis], ["none", null, "Not enough data yet"]);
});

test("whole week grid: one row per weekday, one cell per hour, each against its own weekday", () => {
  const rules = { min_days: 3 };
  const g = { typical: {
    Mon: { "07": { ride: { median: 27.4, days: 4 } }, "13": { ride: { median: 9.6, days: 2 } },
      "20": { ride: { median: 12, days: 4 } } },
    Sat: { "18": { ride: { median: 12, days: 1 } } },
  } };
  const rows = L.weekGrid(g, rules);
  assert.deepEqual(rows.map(r => r.day), L.WEEKDAYS);
  assert.equal(rows[0].cells.length, L.HOURS.length);
  const mon7 = rows[0].cells.find(c => c.hh === "07");  // Monday's usual 12: 27 is Slower
  assert.equal(mon7.status.key, "slow"); assert.equal(mon7.rough, false);
  assert.equal(mon7.text, "Monday, 07:00–08:00: 27 min, from 4 days");
  const mon13 = rows[0].cells.find(c => c.hh === "13");
  assert.equal(mon13.status.key, "usual");  // 9.6 shows as 10 min: within 3 of 12
  assert.equal(mon13.rough, true);
  assert.match(mon13.text, /from 2 days$/);
  const empty = rows[1].cells[0];
  assert.equal(empty.status, null);
  assert.equal(empty.text, "Tuesday, 05:00–06:00: not enough data yet");
  // Saturday's only hour is its own usual, so the same 12 min that is Usual on Monday is Usual here too
  assert.equal(rows[5].cells.find(c => c.hh === "18").text, "Saturday, 18:00–19:00: 12 min, from 1 day");
  assert.equal(L.weekGrid({}, rules).length, 7);  // no typical yet: empty rows, no crash
});

test("hours list for one day: minutes, bar width on the bus's week scale, status", () => {
  const rules = { min_days: 3 };
  const g = { gap_shown: true, typical: {
    Fri: { "07": { gap: { median: 4, days: 4 } }, "12": { gap: { median: 8, days: 4 } }, "22": { gap: { median: 15, days: 2 } } },
    Sat: { "09": { gap: { median: 20, days: 4 } } } } };
  const d = L.dayHours(g, "Fri", "gap", rules);
  assert.equal(d.rows.length, L.HOURS.length); assert.equal(d.any, true);
  const r = hh => d.rows.find(x => x.hh === hh);
  assert.deepEqual([r("07").value, r("07").width, r("07").status.key], [4, 20, "quick"]);  // 4 of Sat's 20
  assert.deepEqual([r("22").width, r("22").rough], [75, true]);
  assert.deepEqual([r("05").value, r("05").width, r("05").status], [null, 0, null]);  // missing hour: no bar
  assert.equal(r("07").text, "Friday, 07:00–08:00: a bus every 4 min, from 4 days");
  assert.equal(L.dayHours({ ...g, gap_shown: false }, "Fri", "gap", rules).any, false);  // e.g. 950 JB -> SG
  assert.equal(L.dayHours({}, "Mon", "ride", rules).any, false);
});

test("whole week grid for the Waiting tab: the gap between buses, only where it is shown", () => {
  const rules = { min_days: 3 };
  const g = { gap_shown: true, typical: { Fri: { "07": { ride: { median: 30, days: 4 }, gap: { median: 4, days: 4 } },
    "12": { gap: { median: 8, days: 4 } }, "22": { gap: { median: 15, days: 2 } } } } };
  const fri = L.weekGrid(g, rules, "gap")[4].cells;  // Friday's usual gap: 8 (margin 2)
  const c7 = fri.find(c => c.hh === "07"), c22 = fri.find(c => c.hh === "22");
  assert.deepEqual([c7.value, c7.status.key], [4, "quick"]);
  assert.equal(c7.text, "Friday, 07:00–08:00: a bus every 4 min, from 4 days");
  assert.equal(c22.text, "Friday, 22:00–23:00: a bus every 15 min, from 2 days");
  const hidden = L.weekGrid({ ...g, gap_shown: false }, rules, "gap");
  assert.ok(hidden.every(r => r.cells.every(c => c.value === null)));  // e.g. 950 JB -> SG: no gap figures
  assert.equal(L.weekGrid(g, rules)[4].cells.find(c => c.hh === "07").value, 30);  // default: the ride
});

test("weekBlocks: 7 rows of 2-hour blocks, median of the hours, range by hour in the caption", () => {
  const rules = { min_days: 3 };
  const ride = (median, days = 4) => ({ ride: { median, days } });
  const g = { typical: {
    Mon: { "05": ride(6), "06": ride(21), "07": ride(23), "08": ride(23.2), "09": ride(16), "23": ride(3, 2), "00": ride(3, 1), "01": ride(9, 1) },
    Tue: { "11": ride(9) } } };
  const rows = L.weekBlocks(g, rules);
  assert.equal(rows.length, 7); assert.ok(rows.every(r => r.blocks.length === 10));
  assert.deepEqual(rows[0].blocks.flatMap(b => b.hours), L.HOURS);  // every hour once, in order
  const [b5, b7, b9, b11] = rows[0].blocks, b23 = rows[0].blocks[9];
  assert.deepEqual([b5.value, b5.hours, b5.rough], [13.5, ["05", "06"], false]);
  assert.equal(b5.text, "Monday, 05:00–07:00: about 14 min, 6–21 min by hour");
  assert.equal(b7.text, "Monday, 07:00–09:00: about 23 min each hour");  // no spread to show
  assert.equal(b9.text, "Monday, 09:00–11:00: about 16 min (09:00–10:00 only)");  // one hour of two
  assert.equal(b11.value, null);
  assert.equal(b11.text, "Monday, 11:00–13:00: not enough data yet");
  assert.deepEqual([b23.hours, b23.value, b23.rough], [["23", "00", "01"], 3, true]);  // the odd hour joins the last block
  assert.equal(b23.text, "Monday, 23:00–02:00: about 3 min, 3–9 min by hour");  // past midnight
  assert.equal(L.weekBlocks({}, rules).length, 7);  // no typical yet
  const gap = { gap_shown: true, typical: { Fri: { "09": { gap: { median: 6, days: 4 } }, "10": { gap: { median: 9, days: 4 } } } } };
  assert.equal(L.weekBlocks(gap, rules, "gap")[4].blocks[2].text, "Friday, 09:00–11:00: a bus about every 8 min, 6–9 min by hour");
  assert.ok(L.weekBlocks({ ...gap, gap_shown: false }, rules, "gap").every(r => r.blocks.every(b => b.value === null)));
  // tapping a block picks an hour: the picked one if it is inside, else its first hour with data
  assert.equal(L.blockHour(b5, "06"), "06"); assert.equal(L.blockHour(b5, "18"), "05");
  assert.equal(L.blockHour(rows[1].blocks[3], "18"), "11"); assert.equal(L.blockHour(b11, "18"), "11");
});

test("cameraRows: both directions, colours, stale or missing left out", () => {
  const now = Date.parse("2026-12-07T16:00:00+08:00");
  const latest = { slot: "15:50", taken_at: "2026-12-07T15:56:05",
    to_johor: { level: 1, label: "Moderate", score: 1.2 }, to_woodlands: { level: 3, label: "Jammed", score: 2.9 } };
  assert.deepEqual(L.cameraRows(latest, now), [
    { name: "To Johor", label: "Moderate", cls: "quick" }, { name: "To Woodlands", label: "Jammed", cls: "slow" }]);
  assert.deepEqual(L.cameraRows(latest, now + 50 * 60000), []);  // image 54 min old
  assert.deepEqual(L.cameraRows(null, now), []);
});

test("sgtClock: Singapore date and minute whatever the viewer's zone", () => {
  assert.equal(L.CAM_SIDE["jb-sg"].key, "to_woodlands");
  assert.deepEqual(L.sgtClock(Date.parse("2026-12-06T16:30:00Z")), { date: "2026-12-07", min: 30 });
});
test("cameraWeek: 7 rows on the bus grid's hours (05-01, after midnight from the next day); caption", () => {
  const level = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(null)]));
  const days = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(0)]));
  level.Sat[14] = 3; days.Sat[14] = 4; days.Sat[15] = 1; level.Sun[0] = 1; days.Sun[0] = 1;
  const rows = L.cameraWeek({ min_days: 1, to_johor: { level, days } }, "to_johor");
  assert.equal(rows.length, 7);
  assert.equal(rows[5].day, "Sat");
  assert.deepEqual(rows[5].cells.map(c => c.hh), L.HOURS);
  const c14 = rows[5].cells[L.HOURS.indexOf("14")];
  assert.equal(c14.bg, L.camBlend(3));  // no averages in the data (older build): blend from the level
  assert.deepEqual([c14.v, c14.cls, c14.text], [3, "lv3", "Saturday, 14:00–15:00: usually Jammed, from 4 days"]);
  assert.equal(rows[5].cells[L.HOURS.indexOf("15")].text, "Saturday, 15:00–16:00: no reading yet");
  const c00 = rows[5].cells[L.HOURS.indexOf("00")];  // Saturday night = Sunday 00:00 on the calendar
  assert.deepEqual([c00.v, c00.text], [1, "Saturday, 00:00–01:00: usually Moderate, from 1 day"]);
  assert.deepEqual(L.cameraWeek(null, "to_johor"), []);
  assert.deepEqual(L.cameraWeek({ to_johor: { level, days } }, "to_woodlands"), []);
});
test("cameraWeek: a square with a public holiday in it says so", () => {
  const level = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(null)]));
  const days = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(0)]));
  level.Fri[9] = 2; days.Fri[9] = 2; level.Fri[10] = 1; days.Fri[10] = 1;
  const holiday = { Fri: Array(24).fill(null) };
  holiday.Fri[9] = "Christmas Day (25 Dec)";
  const cells = L.cameraWeek({ to_johor: { level, days, holiday } }, "to_johor")[4].cells;
  assert.equal(cells[L.HOURS.indexOf("09")].text, "Friday, 09:00–10:00: usually Busy, from 2 days, incl. Christmas Day (25 Dec)");
  assert.equal(cells[L.HOURS.indexOf("10")].text, "Friday, 10:00–11:00: usually Moderate, from 1 day");
});
test("camBlend / camWords: a colour between the two nearest levels, and words for it", () => {
  assert.equal(L.camBlend(0), "color-mix(in oklab, var(--cam0) 100%, var(--cam1))");
  assert.equal(L.camBlend(2.4), "color-mix(in oklab, var(--cam2) 60%, var(--cam3))");
  assert.equal(L.camBlend(3), "color-mix(in oklab, var(--cam2) 0%, var(--cam3))");
  assert.equal(L.camBlend(3.4), L.camBlend(3));  // clipped
  assert.equal(L.camWords(2.4), "Busy, towards Jammed");
  assert.equal(L.camWords(1.6), "Busy, towards Moderate");
  assert.equal(L.camWords(2.1), "Busy");
  assert.equal(L.camWords(0), "Clear");
});
test("cameraWeek: with averages, the square is blended and the caption follows the average", () => {
  const level = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(null)]));
  const days = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(0)]));
  const score = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(null)]));
  level.Tue[8] = 3; score.Tue[8] = 2.4; days.Tue[8] = 2;
  const c = L.cameraWeek({ to_johor: { level, days, score } }, "to_johor")[1].cells[L.HOURS.indexOf("08")];
  assert.deepEqual([c.v, c.bg, c.text], [2, L.camBlend(2.4), "Tuesday, 08:00–09:00: usually Busy, towards Jammed, from 2 days"]);
  // the line under the cameras says the same as the square, with the same blended dot (Tue 08:30 SGT)
  assert.deepEqual(L.cameraUsualNow({ to_johor: { level, days, score } }, "to_johor", Date.parse("2026-12-08T00:30:00Z")),
    { label: "Busy, towards Jammed", cls: "moderate", bg: L.camBlend(2.4), when: "on Tuesdays at this hour",
      text: "Usually Busy, towards Jammed on Tuesdays at this hour" });
});
test("cameraWeek: an older 10-min week (144 per day) is read per hour too", () => {
  const level = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(144).fill(null)]));
  const days = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(144).fill(0)]));
  [3, 3, 2, 1].forEach((v, i) => { level.Mon[9 * 6 + i] = v; days.Mon[9 * 6 + i] = 2; });
  const c = L.cameraWeek({ to_johor: { level, days } }, "to_johor")[0].cells[L.HOURS.indexOf("09")];
  assert.deepEqual([c.v, c.n], [2, 2]);  // middle of 1, 2, 3, 3 (lower of the two middle ones)
});

test("picked day and hour follow the clock only while they were 'now'", () => {
  const was = { day: "Mon", hh: "17" }, now = { day: "Mon", hh: "18" };
  assert.deepEqual(L.followNow({ day: "Mon", hour: "17" }, was, now), { day: "Mon", hour: "18" });   // untouched: moves on
  assert.deepEqual(L.followNow({ day: "Mon", hour: "09" }, was, now), { day: "Mon", hour: "09" });   // picked: stays
  assert.deepEqual(L.followNow({ day: "Sat", hour: "17" }, was, now), { day: "Sat", hour: "18" });   // picked day, hour still now
  const late = { day: "Mon", hh: "01" }, next = { day: "Tue", hh: "05" };                            // 03:00: new service day
  assert.deepEqual(L.followNow({ day: "Mon", hour: "01" }, late, next), { day: "Tue", hour: "05" });
  assert.deepEqual(L.followNow({ day: "Fri", hour: "01" }, late, next), { day: "Fri", hour: "05" });
  assert.deepEqual(L.followNow({ day: "Mon", hour: "17" }, null, now), { day: "Mon", hour: "17" });   // first render
});

test("data address: same folder on the bucket and locally, the bucket's full URL anywhere else (GitHub Pages)", () => {
  assert.equal(L.dataUrl("storage.googleapis.com"), "data.json");
  assert.equal(L.dataUrl("localhost"), "data.json");
  assert.equal(L.dataUrl("127.0.0.1"), "data.json");
  assert.equal(L.dataUrl(""), "data.json");  // opened as a file
  assert.equal(L.dataUrl("joel-wong0794.github.io"),
    "https://storage.googleapis.com/woodlands-checkpoint-bus-dashboard/v2/data.json");
});
test("cameraUsualNow: the usual level for this weekday and hour, or null", () => {
  const level = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(null)]));
  const days = Object.fromEntries(L.WEEKDAYS.map(d => [d, Array(24).fill(0)]));
  level.Mon[14] = 2; days.Mon[14] = 2;
  const week = { min_days: 1, to_woodlands: { level, days } };
  const mon1434 = Date.parse("2026-12-07T06:34:00Z");  // Mon 14:34 SGT -> the 14:00 hour
  assert.deepEqual(L.cameraUsualNow(week, "to_woodlands", mon1434),
    { label: "Busy", cls: "moderate", bg: L.camBlend(2), when: "on Mondays at this hour",
      text: "Usually Busy on Mondays at this hour" });
  assert.equal(L.cameraUsualNow(week, "to_woodlands", mon1434 + 30 * 60000), null);  // 15:04: no usual
  assert.equal(L.cameraUsualNow(week, "to_johor", mon1434), null);
  assert.equal(L.cameraUsualNow(null, "to_woodlands", mon1434), null);
});
test("cameraToday: today by hour, each the average of its 10-min ratings (blended colour); hours to come dashed", () => {
  const raw = [3, 3, 0, null, 3, 2, null, null, null, null, null, null, 1];  // 05:00-06:59 + one slot of 07:00
  const cells = L.cameraToday({ date: "2026-12-09", start: "05:00", to_woodlands: raw }, "to_woodlands");
  assert.equal(cells.length, 21);
  // 05: average 2.2 (the middle reading would be 3)
  assert.deepEqual(cells.slice(0, 4).map(c => [c.hh, c.v, c.cls, c.bg]),
    [["05", 2, "lv2", L.camBlend(2.2)], ["06", null, "", undefined], ["07", 1, "lv1", L.camBlend(1)], ["08", null, "nil", undefined]]);
  assert.deepEqual(cells.slice(0, 4).map(c => c.text), ["05:00–06:00: Busy", "06:00–07:00: no reading",
    "07:00–08:00: Moderate so far", "08:00–09:00: not yet"]);
  assert.equal(L.cameraToday(null, "to_woodlands"), null);
  assert.equal(L.cameraToday({ date: "2026-12-09", to_woodlands: [null] }, "to_woodlands"), null);
  assert.equal(L.cameraToday({ date: "2026-12-09", to_johor: [1] }, "to_woodlands"), null);  // that side missing
});

test("todayBlock: the headline reads the latest block of today so far (this hour, else the hour before)", () => {
  const t = m => ({ median: m, n: 5, days: 4 });
  const typical = { Fri: Object.fromEntries(["06", "07", "08", "09"].map(hh => [hh, { ride: t(10), gap: t(6) }])) };
  const ride = (left, m) => ({ left, ride: m, service: "170", est: false });
  const g = { gap_shown: true, typical, forecast: { "08": 30 },
    today: [ride("07:00", 4), ride("07:10", 5), ride("07:50", 4), ride("08:01", 14), ride("08:05", 15), ride("08:20", 16)],
    today_gaps: { "07": { median: 6, n: 7 }, "08": { median: 3, n: 4 } } };
  const opts = { day: "Fri", hour: 8, rules: { min_trips: 3 } };
  // this hour has buses: its figures, words as in the blocks (the forecast is not used)
  assert.deepEqual(L.todayBlock(g, opts), { kind: "today", label: "08:00–09:00 so far", lead: "gap",
    gap: 3, gapStatus: { key: "quick", word: "More often" }, ride: 15, status: { key: "slow", word: "Slower" } });
  assert.deepEqual(L.busHeadline(L.todayBlock(g, opts)), { prefix: "08:00–09:00 so far:", main: "a bus every 3 min",
    status: { key: "quick", word: "More often" }, rest: ", 15 min to cross the Causeway" });
  // too few buses yet this hour: the hour before
  const early = { ...g, today_gaps: { "07": g.today_gaps["07"] }, today: g.today.slice(0, 3) };
  assert.deepEqual(L.todayBlock(early, opts), { kind: "today", label: "07:00–08:00", lead: "gap",
    gap: 6, gapStatus: { key: "usual", word: "Usual" }, ride: 4, status: { key: "quick", word: "Quicker" } });
  // no interval shown for this bus: the crossing leads
  assert.equal(L.todayBlock({ ...g, gap_shown: false }, opts).lead, "ride");
  // nothing this hour or the hour before: null (the page falls back to the usual)
  assert.equal(L.todayBlock({ ...g, today: [], today_gaps: {} }, opts), null);
  assert.equal(L.todayBlock(null, opts), null);
});

test("busHeadline: one line from the Now block, lead figure first with its status word", () => {
  const usual = { key: "usual", word: "Usual" }, quick = { key: "quick", word: "Quicker" };
  const live = { kind: "live", lead: "gap", gap: 8.2, ride: 4, gapStatus: usual, status: quick };
  assert.deepEqual(L.busHeadline(live),
    { prefix: "Now", main: "a bus every 8 min", status: usual, rest: ", 4 min to cross the Causeway" });
  assert.deepEqual(L.busHeadline({ ...live, kind: "usual" }),
    { prefix: "Usually", main: "a bus every 8 min", status: usual, rest: " at this hour, 4 min to cross the Causeway" });
  assert.deepEqual(L.busHeadline({ ...live, kind: "expected", gap: null }),   // no gap: the ride leads
    { prefix: "Now", main: "4 min to cross the Causeway", status: quick, rest: "" });
  assert.deepEqual(L.busHeadline({ kind: "live", lead: "ride", gap: null, ride: 3.6, status: quick, gapStatus: null }),
    { prefix: "Now", main: "4 min to cross the Causeway", status: quick, rest: "" });
  assert.equal(L.busHeadline({ kind: "none", lead: "gap", gap: null, ride: null }), null);
  assert.equal(L.busHeadline(undefined), null);
});

test("busToday: measured hours today, later hours the usual (faded); no forecast in the grid", () => {
  const t = m => ({ median: m, n: 5, days: 4 });
  const typical = { Fri: Object.fromEntries(["06", "07", "08", "09"].map(hh => [hh, { ride: t(10), gap: t(6) }])) };
  typical.Fri["10"] = { ride: t(16) };
  const ride = (left, m) => ({ left, ride: m, service: "170", est: false });
  const g = { typical, forecast: {}, today: [ride("06:05", 4), ride("06:20", 5), ride("06:40", 6),
    ride("07:00", 9), ride("07:10", 10), ride("07:50", 11), ride("08:05", 30)],
    today_gaps: { "06": { median: 3, n: 8 }, "07": { median: 6, n: 7 } } };
  const opts = { day: "Fri", hour: 8, rules: { min_trips: 3 } };
  const cells = L.busToday(g, "ride", opts);
  assert.equal(cells.length, L.HOURS.length);
  const at = hh => cells.find(c => c.hh === hh);
  // measured hours: solid, against this weekday's base (median of 10, 10, 10, 10, 16 = 10)
  assert.deepEqual(at("06"), { hh: "06", v: 5, cls: "quick", mode: "seen",
    text: "06:00–07:00: 5 min to cross (usually 10)" });
  assert.equal(at("07").cls, "usual");
  assert.deepEqual(at("05"), { hh: "05", v: null, cls: "", mode: "none", text: "05:00–06:00: too few buses seen" });
  // current hour without a forecast: measured so far (too few here)
  assert.deepEqual(at("08"), { hh: "08", v: null, cls: "", mode: "none", text: "08:00–09:00 so far: too few buses seen" });
  // later hours: the usual, faded; no usual -> dashed
  assert.deepEqual(at("09"), { hh: "09", v: 10, cls: "usual", mode: "ahead", text: "09:00–10:00: usually 10 min to cross" });
  assert.deepEqual(at("10"), { hh: "10", v: 16, cls: "slow", mode: "ahead", text: "10:00–11:00: usually 16 min to cross" });
  assert.deepEqual(at("11"), { hh: "11", v: null, cls: "nil", mode: "ahead", text: "11:00–12:00: not yet" });
  // the current hour is always measured so far: a forecast stays out of the grid (it is in the headline only)
  const fc = { ...g, forecast: { "08": 15.4 } };
  assert.equal(L.busToday(fc, "ride", opts).find(c => c.hh === "08").mode, "none");
  const gaps = L.busToday(g, "gap", opts);
  assert.deepEqual(gaps.find(c => c.hh === "06"), { hh: "06", v: 3, cls: "quick", mode: "seen",
    text: "06:00–07:00: a bus every 3 min (usually 6)" });
  assert.equal(gaps.find(c => c.hh === "09").text, "09:00–10:00: usually a bus every 6 min");
  // after midnight the service day goes on: at 00:30 every hour up to 23 is past
  assert.equal(L.busToday(g, "ride", { ...opts, hour: 0 }).find(c => c.hh === "23").mode, "none");
  assert.equal(L.busToday(null, "ride", opts), null);
});

test("weekly tips: today's day group and short hour ranges", () => {
  assert.deepEqual(["Mon", "Thu", "Fri", "Sat", "Sun"].map(L.dayGroup), ["Mon–Thu", "Mon–Thu", "Fri", "Sat", "Sun"]);
  assert.equal(L.shortHours(["11:00–13:00", "22:00–23:00"]), "11–13, 22–23");
});

test("weekly tips: beside data.json, shown while under 9 days old", () => {
  assert.equal(L.reportUrl("data.json"), "report.json");
  assert.equal(L.reportUrl(L.BUCKET_DATA), L.BUCKET_DATA.replace("data.json", "report.json"));
  const report = { schema_version: 1, made: "2026-12-14T03:00:00+08:00" };
  assert.ok(L.reportFresh(report, new Date("2026-12-21T04:00:00+08:00")));   // next Monday, before the new one
  assert.ok(!L.reportFresh(report, new Date("2026-12-23T04:00:00+08:00")));  // a missed week
  assert.ok(!L.reportFresh({ ...report, schema_version: 2 }, new Date("2026-12-15T00:00:00+08:00")));
  assert.ok(!L.reportFresh(null));
});

test("minScale / minScore: one minutes scale per bus, ends at the week's 5th and 95th percentile", () => {
  const week = v => ({ typical: { Mon: Object.fromEntries(L.HOURS.map((hh, i) => [hh, { ride: { median: v(i) } }])) } });
  const g = week(i => (i === 20 ? 90 : i + 2));  // 2..21 min and one odd 90-min hour
  assert.deepEqual(L.minScale(g, "ride"), { lo: 3, hi: 21 });  // the 90 does not stretch it
  assert.deepEqual([2, 3, 12, 21, 90].map(m => L.minScore(m, { lo: 3, hi: 21 })), [0, 0, 1.5, 3, 3]);
  assert.equal(L.minScore(11.6, { lo: 3, hi: 21 }), L.minScore(12.4, { lo: 3, hi: 21 }));  // both show "12"
  // always 3-4 min: the scale stays 10 min wide, so 4 min does not turn red
  assert.deepEqual(L.minScale(week(i => 3 + i % 2), "ride"), { lo: 3, hi: 13 });
  assert.equal(L.minScale({ typical: {} }, "ride"), null);
  assert.equal(L.minScore(null, { lo: 3, hi: 13 }), null);
});
