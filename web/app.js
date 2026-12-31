// Causeway bus times V2: downloads data.json (written every 15 min by dashboard.py on the VM) and draws the page.
// No framework: plain DOM. All maths is in Python; this file only shows numbers. Text always goes in with
// textContent / text nodes (never innerHTML), so nothing in the data can turn into markup.
import * as L from "./logic.js";

const DATA_URL = L.dataUrl(location.hostname);  // same folder, or the bucket from GitHub Pages
const SCHEMA = 1;  // dashboard.SCHEMA_VERSION this page understands
const CAMERA_API = "https://api.data.gov.sg/v1/transport/traffic-images";
const DEFAULT_DIR = "sg-jb";  // as V1: the day starts by going to JB
const TITLES = { heat: "Last 14 days by hour" };

const $ = sel => document.querySelector(sel);
const store = {  // per-viewer conveniences only; private mode or blocked storage just means no memory
  get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
};

// h("p", {class: "note"}, "text", child): build an element; strings become text nodes
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false)
    el.append(typeof kid === "string" ? document.createTextNode(kid) : kid);
  return el;
}

let data = null, version = null;
const state = { dir: null, grp: null, day: null, hour: null, tab: "wait" };

// ---------- loading ----------

function showMsg(text) {
  const m = $("#msg");
  m.hidden = !text;
  m.textContent = text || "";
}

async function load() {
  if (document.hidden || document.querySelector("dialog[open]")) return;  // don't redraw under the viewer
  let r;
  try { r = await fetch(DATA_URL, { cache: "no-cache" }); } catch (e) {
    if (!data) showMsg("Couldn't load the data. Check your connection; the page retries every minute.");
    return;
  }
  if (!r.ok) { if (!data) showMsg("No data yet."); return; }
  const v = r.headers.get("etag") || r.headers.get("last-modified");
  if (data && v && v === version) {  // unchanged since the last check; a new hour still moves today so far on
    renderStale();  // the data's age keeps growing even when nothing new arrives
    if (nowParts().hour !== renderedHour || isStale() !== renderedStale) render();
    else if (camSlot() !== renderedCamSlot) renderCamRating();  // the usual week outlines the current 10 min
    return;
  }
  let next;
  try { next = await r.json(); } catch (e) { return; }
  if (next.schema_version !== SCHEMA) { showMsg("This page is out of date. Reload to update it."); return; }
  version = v;
  const first = !data;
  data = next;
  if (first) initState();
  render();
}

// ---------- state: from the link, else the last tap, else defaults ----------

const dirKeys = () => Object.keys(data.directions);
const grpKeys = () => data.group_order;  // not Object.keys: JS would put "950" before "160-170-170X"
const nowParts = () => { const p = L.sgtParts(); return { ...p, hh: L.defaultHour(p) }; };

function initState() {
  const link = L.parseHash(location.hash, { dirs: dirKeys(), grps: grpKeys() }), now = nowParts();
  const saved = (k, list) => { const v = store.get(k); return list.includes(v) ? v : null; };
  // same localStorage keys as V1 ("dir", "bus"): both pages live on storage.googleapis.com, so a choice carries over
  state.dir = link.dir || saved("dir", dirKeys()) || (dirKeys().includes(DEFAULT_DIR) ? DEFAULT_DIR : dirKeys()[0]);
  state.grp = link.grp || saved("bus", grpKeys()) || grpKeys()[0];
  state.day = link.day || now.day;      // today unless the link names a day (not remembered)
  state.hour = link.hour || now.hh;     // the current hour unless the link names one (not remembered)
  state.tab = link.tab || "wait";
}

function setState(change, save) {
  Object.assign(state, change);
  if (save) for (const [k, key] of [["dir", "dir"], ["grp", "bus"]]) if (k in change) store.set(key, change[k]);
  const now = nowParts();
  history.replaceState(null, "", L.formatHash(state, { day: now.day, hour: now.hh }));
  render();
}

// ---------- rendering ----------

let renderedNow = null;  // the day and hour "now" was at the last render (see L.followNow)
function render() {
  if (!data) return;
  const now = nowParts();
  Object.assign(state, L.followNow(state, renderedNow, now));
  renderedNow = { day: now.day, hh: now.hh };
  const updated = data.generated_at.slice(11, 16);
  $("#updated").textContent = `JB ⇄ Singapore checkpoints · updated ${updated}`;
  renderStale();
  if (!dirKeys().length) { showMsg("No data yet. The collector hasn't stored any polls in this window."); return; }
  showMsg("");
  const page = data.directions[state.dir], g = page.groups[state.grp];
  renderBar();
  renderStrip(g);
  renderCams();
  renderCamRating();
  renderWeek(g);
  renderPlanControls(page);
  renderHours(page, g);
  renderMore(page, g);
  renderTips();
}

function pressed(container, attr, value) {
  container.querySelectorAll(`button[data-${attr}]`).forEach(b =>
    b.setAttribute("aria-pressed", String(b.dataset[attr] === value)));
}

function renderBar() {
  const dirs = $("#dirs"), grps = $("#grps");
  if (!dirs.children.length) {
    dirKeys().forEach(d => dirs.append(h("button", { type: "button", "data-dir": d },
      data.directions[d].title, h("small", { text: data.directions[d].name }))));
    grpKeys().forEach(k => grps.append(h("button", { type: "button", "data-grp": k },
      data.directions[dirKeys()[0]].groups[k].name)));
  }
  pressed(dirs, "dir", state.dir);
  pressed(grps, "grp", state.grp);
}


// Bus status: the warning line, today so far (busToday) and the headline. The headline reads the latest block of
// today so far (logic.todayBlock), else the usual for this hour; it is redrawn each new hour even without new data.
let renderedHour = null, renderedStale = null;
const isStale = () => !!(data && L.staleText(L.ageMinutes(data.generated_at)));
function renderStrip(g) {
  const now = nowParts();
  renderedHour = now.hour;
  renderedStale = isStale();
  const warn = L.warningText(data.calendar, state.dir);
  $("#warn").hidden = !warn;
  $("#warn").textContent = warn;
  busToday(g, now);
  // headline under today so far, from its latest block (else the usual), drawn like the camera's usual line
  const opts = { hour: now.hour, day: now.day, rules: data.rules };
  const b = L.todayBlock(g, opts) || L.stripBlocks(g, { ...opts, stale: true })[0];
  const hl = L.busHeadline(b), line = $("#bushead");
  line.hidden = !hl;
  if (hl) {
    const lead = b.gap !== null && b.gap !== undefined ? "gap" : "ride";
    const c = L.camBlend(L.minScore(b[lead], L.minScale(g, lead)) || 0);  // same colour as the block
    line.replaceChildren(h("span", { class: "camdot", style: `background: ${c}` }),
      h("span", {}, `${hl.prefix} `, h("strong", { class: "camlv", style: `text-decoration-color: ${c}`, text: hl.main }),
        hl.status ? h("span", { class: "st", text: ` (${hl.status.word.toLowerCase()})` }) : null, hl.rest));
  }
}

// Today so far for the picked bus, drawn like the camera's today row: one block per hour, a row for the bus interval
// (where shown) and one for the crossing, with the minutes, coloured on the bus's own scale (logic.minScale). Past -> now -> ahead:
// today's hours solid (the current one so far), hours to come faded (the usual).
// The current hour is outlined. Tap a block for its hour.
function busToday(g, now) {
  const box = $("#bustoday"), hh = String(now.hour).padStart(2, "0"), opts = { day: now.day, hour: now.hour, rules: data.rules };
  const rows = [g.gap_shown && ["Bus Interval", L.busToday(g, "gap", opts), L.minScale(g, "gap")], ["Crossing Duration", L.busToday(g, "ride", opts), L.minScale(g, "ride")]].filter(Boolean);
  box.hidden = !rows.some(([, cells]) => cells.some(c => c.v !== null));
  if (box.hidden) return box.replaceChildren();
  const grid = h("div", { class: "heat week bustoday", role: "grid", "aria-label": `${g.name}: today by hour` });
  grid.append(...L.HOURS.map((x, i) => h("span", { class: "hh", text: i % 3 === 0 ? x : "" })));
  rows.forEach(([name, cells, scale]) => {
    grid.append(h("span", { class: "rl", text: name }));
    cells.forEach(c => {
      const m = minCell(c.v, scale);
      grid.append(h("span", { class: ["c", m.cls, c.cls === "nil" && "nil", c.mode, c.hh === hh && "sel"].filter(Boolean).join(" "),
        style: m.style, title: `${name}, ${c.text}`, "data-text": `${name}, ${c.text}` }, c.v === null ? null : String(c.v)));
    });
  });
  const tip = h("p", { class: "camtip", role: "status", text: "" });
  grid.addEventListener("click", e => {
    const c = e.target.closest(".c");
    if (!c) return;
    grid.querySelectorAll(".c.sel").forEach(x => x.classList.remove("sel"));
    c.classList.add("sel");
    tip.textContent = c.dataset.text;
  });
  const how = h("div", { class: "heatkey" }, h("span", { text: "Green = short, red = long" }),
    h("span", { text: "Faded = still to come (usual)" }));
  box.replaceChildren(h("p", { class: "note", text: "Today, minutes by hour · tap a block" }), grid, how, tip);
}

// a square's colour for its minutes (logic.minScore), and "hot" (or "mid", dark theme only) where it needs the
// opposite ink for the number on it
function minCell(v, scale) {
  const s = L.minScore(v, scale);
  return s === null ? { cls: "", style: null } : { cls: s >= 0.7 ? "min hot" : s >= 0.4 ? "min mid" : "min", style: `--c: ${L.camBlend(s)}` };
}
// key: the colour bar with its two ends in minutes
function minKey(scale) {
  return h("div", { class: "camkey", role: "img",
    "aria-label": `Colour: from green, ${scale.lo} min or less, to red, ${scale.hi} min or more` },
    h("i", {}), h("div", {}, h("span", { text: `${scale.lo} min or less` }), h("span", { text: `${scale.hi} min or more` })));
}

let camsBuilt = false;
function renderCams() {
  if (camsBuilt) return;
  camsBuilt = true;
  $("#cams").replaceChildren(...data.cameras.map(c => h("figure", { class: "cam", "data-cam": c.id },
    h("button", { type: "button", class: "camopen", "aria-label": `Enlarge: ${c.name}` }, h("img", { alt: c.name })),
    h("figcaption", {}, `${c.name} · `, h("span", { class: "when", text: "loading…" })))));
  loadCams();
  setInterval(loadCams, 60000);
}

function renderPlanControls(page) {
  const days = $("#days");
  if (!days.children.length) {
    L.WEEKDAYS.forEach(w => days.append(h("button", { type: "button", "data-day": w, "aria-label": L.DAY_NAMES[w] }, w)));
  }
  pressed(days, "day", state.day);
  pressed($("#tabs"), "tab", state.tab);
  renderCoverage(page);
}

function renderCoverage(page) {
  const box = $("#cover"), rules = data.rules, ph = new Set(data.ph_dates);
  box.querySelector("summary").textContent = L.coverageSummary(page.coverage, rules);
  const grid = box.querySelector(".covgrid");
  grid.replaceChildren(...L.WEEKDAYS.map(w => h("span", { class: "wd", text: w })),
    ...L.calendarCells(page.coverage, data.service_day).map(c => {
      if (!c) return h("span", { class: "pad" });
      const level = L.coverLevel(c.share, rules), star = ph.has(c.date);
      const label = `${L.dayLabel(c.date)} · ${c.share === null ? "not collected yet"
        : Math.round(c.share * 100) + "% collected"}${star ? " · public holiday" : ""}`;
      return h("span", { class: `cell ${level}${c.date === data.service_day ? " today" : ""}`, title: label,
        "aria-label": label }, `${c.day}${star ? "★" : ""}`);
    }));
}

// ---------- heatmap (plain HTML grid) ----------

function heatmapParts(page, g) {
  const scale = L.minScale(g, "ride"), hm = g.heatmap, ph = new Set(data.ph_dates);
  const cap = h("p", { class: "note", "aria-live": "polite", text: "Tap a square for its figure." });
  const grid = h("div", { class: "heat", role: "grid", "aria-label": TITLES.heat });
  grid.append(h("span", {}), ...hm.hours.map((hh, i) => h("span", { class: "hh", text: i % 3 === 0 ? hh : "" })));
  hm.days.forEach((d, r) => {
    grid.append(h("span", { class: "rl", text: L.dayLabel(d) + (ph.has(d) ? " ★" : "") }));
    hm.hours.forEach((hh, c) => {
      const v = hm.median[r][c], m = minCell(v, scale);
      const text = v === null ? `${L.dayLabel(d)}, ${L.slotLabel(hh)}: no trips`
        : `${L.dayLabel(d)}, ${L.slotLabel(hh)}: ${L.minText(v)}, from ${hm.n[r][c]} trips`;
      grid.append(h("span", { class: `c ${m.cls}`, style: m.style, title: text, "data-t": text }));
    });
  });
  grid.addEventListener("click", e => {
    const c = e.target.closest(".c");
    if (!c) return;
    grid.querySelectorAll(".sel").forEach(x => x.classList.remove("sel"));
    c.classList.add("sel");
    cap.textContent = c.dataset.t;
  });
  return [h("h4", { text: TITLES.heat }),
    h("p", { class: "note", text: "Minutes to cross the Causeway, by day and hour · ★ public holiday" }),
    ...(hm.days.length ? [grid, scale && minKey(scale), cap].filter(Boolean) : [h("p", { class: "note", text: "No trips measured yet." })])];
}

// The whole week: the usual figure for every weekday and hour (past 4 weeks), for the choice above it
// (Bus Interval = the gap between buses, Causeway Crossing Duration = the ride), in 3-hour blocks (logic.weekBlocks).
// The outlined block holds the picked day and hour, and the caption under the grid gives its range by hour. Tap a
// block to pick it: the chart below then shows that day.
function renderWeek(g) {
  const kind = state.tab === "ride" ? "ride" : "gap", what = kind === "gap" ? "wait between buses" : "time to cross";
  const today = nowParts().day, rows = L.weekBlocks(g, data.rules, kind), scale = L.minScale(g, kind);
  const grid = h("div", { class: "heat blocks", role: "group", "aria-label": `Usual ${what} by weekday and time of day` });
  grid.append(h("span", {}), ...rows[0].blocks.map(b => h("span", { class: "hh",
    text: `${Number(b.hours[0])}–${(Number(b.hours[b.hours.length - 1]) + 1) % 24}` })));
  let picked = "";
  rows.forEach(r => {
    grid.append(h("span", { class: `rl${r.day === today ? " today" : ""}`, text: r.day }));
    r.blocks.forEach(b => {
      const sel = r.day === state.day && b.hours.includes(state.hour), m = minCell(b.value, scale);
      if (sel) picked = b.text;
      grid.append(h("button", { type: "button", class: ["c", m.cls, b.rough && "rough", sel && "sel"].filter(Boolean).join(" "),
        style: m.style, title: b.text, "aria-label": b.text, "aria-pressed": String(sel),
        "data-wd": r.day, "data-wh": L.blockHour(b, state.hour) },
        b.value === null ? null : String(Math.round(b.value))));
    });
  });
  grid.addEventListener("click", e => {
    const c = e.target.closest(".c");
    if (!c) return;
    setState({ day: c.dataset.wd, hour: c.dataset.wh });
    const again = $("#week .c.sel");  // the grid is rebuilt, so put focus back on the block (keyboard users)
    if (again) again.focus({ preventScroll: true });
  });
  const any = rows.some(r => r.blocks.some(b => b.value !== null));
  $("#week").replaceChildren(h("h4", { text: "The whole week" }),
    h("p", { class: "note", text: `Usual minutes ${kind === "gap" ? "between buses" : "to cross"}, past 4 weeks · tap a block` }),
    ...(any ? [grid, h("p", { class: "axis", text: "Hours you leave (24-h clock) →" }),
      h("p", { class: "note pickcap", "aria-live": "polite", text: picked }), minKey(scale)]
      : [h("p", { class: "note", text: "Not enough data yet." })]));
}

// The picked day hour by hour (logic.dayHours): hour, a bar coloured like the grid (longer = more minutes, one scale
// for the whole week of this bus), the minutes. The picked hour is outlined; tap a row to pick it.
// hour labels under the columns: the picked hour, and every 3rd hour unless it would touch the picked one
const labelled = hh => hh === state.hour || (Number(hh) % 3 === 0 &&
  !(state.hour && Math.abs(L.HOURS.indexOf(hh) - L.HOURS.indexOf(state.hour)) === 1));
function renderHours(page, g) {
  const kind = state.tab === "ride" ? "ride" : "gap", day = state.day, d = L.dayHours(g, day, kind, data.rules),
    scale = L.minScale(g, kind);
  const cap = h("p", { class: "note pickcap", "aria-live": "polite",
    text: (d.rows.find(r => r.hh === state.hour) || {}).text || "" });
  // the whole day across the screen (like "popular times"): one column per hour, minutes on top, the hour
  // underneath (every 3 hours and the picked one), so the current hour is in view without scrolling
  const list = h("div", { class: "hours across", role: "list" }, ...d.rows.map(r => h("button", {
    type: "button", class: ["hr", r.hh === state.hour && "sel", r.rough && "rough"].filter(Boolean).join(" "),
    "data-hr": r.hh, title: r.text, "aria-label": r.text },
    h("span", { class: "track" }, h("span", { class: "v", text: r.value === null ? "—" : String(Math.round(r.value)) }),
      h("span", { class: "fill", style: `height:calc((100% - 16px) * ${r.width / 100})`
        + (r.value === null ? "" : `;background:${L.camBlend(L.minScore(r.value, scale))}`) })),
    h("span", { class: ["hh", labelled(r.hh) && "lab"].filter(Boolean).join(" "),
      text: r.hh }))));
  const axis = h("p", { class: "axis across", text: "Hour you leave (24-h clock) →" });
  $("#hours").replaceChildren(...[h("h4", { text: `${L.DAY_NAMES[day]}, hour by hour` }),
    h("p", { class: "note", text: kind === "gap" ? `Minutes between buses at the ${page.berth} berth`
      : "Minutes across the Causeway" }),
    ...(d.any ? [list, axis, cap, minKey(scale)] : [h("p", { class: "note", text: "Not enough data yet." })])]);
}

// More detail (folded, Crossing tab only): the last 14 days. Filled when open (a closed fold has no width for the
// chart); the fold itself stays put between renders, so it stays open.
let moreKey = "";  // what the fold shows; redrawn only when that changes, so a tapped square keeps its caption
function renderMore(page, g) {
  const fold = $("#more"), box = $("#more .morebody");
  fold.hidden = state.tab !== "ride";
  if (fold.hidden || !fold.open) { box.replaceChildren(); moreKey = ""; return; }
  const key = [state.dir, state.grp, state.day, state.tab, version].join("|");
  if (key === moreKey) return;
  moreKey = key;
  box.replaceChildren(...heatmapParts(page, g));
}

// ---------- weekly tips ----------

// report.json is rewritten on Mondays (weekly.py), from the past weeks: its own figures, not the live ones above.
let report = null, tipsKey = "";  // redrawn only when the direction or the report changes, so its fold stays open
async function loadReport() {
  try {
    const r = await fetch(L.reportUrl(DATA_URL), { cache: "no-cache" });
    if (r.ok) report = await r.json();
  } catch (e) { return; }  // offline or not written yet: keep what is shown
  renderTips();
}

function renderTips() {
  const btn = $("#tipsbtn"), dlg = $("#tipsdlg"), box = $("#tips");
  btn.hidden = !data || !L.reportFresh(report);
  if (btn.hidden) { if (dlg.open) dlg.close(); box.replaceChildren(); tipsKey = ""; return; }
  const today = L.dayGroup(nowParts().day), key = `${state.dir}|${report.made}|${today}`;
  if (key === tipsKey) return;
  tipsKey = key;
  const back = state.dir === "jb-sg", date = iso => L.dayLabel(iso).slice(4);
  box.replaceChildren(h("p", { class: "note", text: `${back ? "Back to Singapore" : "Into JB"} · bus ${report.group} · ${report.weeks} wks data (${date(report.from)} to ${date(report.to)})` }),
    ...(back ? tipsBack(today, date) : tipsInto(today, date)));
}

const noteLines = lines => h("p", { class: "note" }, ...lines.flatMap((t, i) => (i ? [h("br"), t] : [t])));
const tipsTable = (head, rows) => h("table", {},
  h("thead", {}, h("tr", {}, ...head.map(([text, cls]) => h("th", { scope: "col", class: cls || "", text })))),
  h("tbody", {}, ...rows.map(([first, ...cells]) =>
    h("tr", {}, h("th", { scope: "row" }, ...first), ...cells.map(c => h("td", {}, ...c))))));
const dayCell = (day, today) => [h("b", { text: day }), day === today && h("small", { class: "today", text: "today" })].filter(Boolean);
const warn = text => h("small", { class: "late", text: `⚠︎ ${text}` });
const minSpan = v => (v[0] === v[1] ? v[0] : v.join("–"));

function tipCell(r, key) {
  if (!r[key]) return [h("small", { text: "About the same all day" })];
  const road = r[`${key}_road`];
  return [h("b", { text: L.shortHours(r[key]) }),
    h("small", { text: `${minSpan(r[`${key}_min`])} min${road ? ` · ${road}` : ""}` }),
    ...(r[`${key}_late`] || []).map(l => warn(`${String(l.hour).padStart(2, "0")}: lately ${l.min} min`))];
}

// today's single quickest and slowest hour (reports written before these existed have none)
function todayTable(today) {
  const r = report.back.find(x => x.day === today);
  if (!r || !r.best) return [];
  const row = (name, cls, one) => [[h("b", { class: cls, text: name })],
    [h("b", { class: "big", text: `${String(one.hour).padStart(2, "0")}:00` }), one.lately && warn(`lately ${one.lately} min`)].filter(Boolean),
    [h("b", { class: "big", text: `${one.min} min` })], [one.road || "—"]];
  return [h("h3", { text: `Today (${today})` }),
    tipsTable([["", ""], ["Leave JB"], ["Crossing"], ["Road"]], [row("Quickest", "go", r.best), row("Slowest", "avoid", r.worst)])];
}

function tipsBack(today, date) {
  const t = report.trust, levels = Object.entries(t.cam).map(([k, v]) => `${k} ${v} min`).join(", ");
  return [...todayTable(today), h("h3", { text: "The whole week" }),
    tipsTable([["Day"], ["Quickest", "go"], ["Slowest", "avoid"]],
      report.back.map(r => [dayCell(r.day, today), tipCell(r, "go"), tipCell(r, "avoid")])),
    noteLines(["Minutes = bus time across the Causeway.", "Hours = when you leave JB (24-hour).",
      "⚠︎ = slower in the last 2 weeks, so allow extra time."]),
    noteLines(["Road = camera rating of traffic towards Woodlands. It counts all vehicles, so it can read Busy while buses cross quickly."]),
    h("details", {}, h("summary", { text: "How reliable is this?" }),
      h("p", { class: "note", text: `${t.clean}% of trips pass every GPS check; ${t.gap}% had a signal gap over 2 min.` }),
      levels && h("p", { class: "note", text: `Typical bus ride for each camera reading: ${levels}.` }),
      report.cam_from && h("p", { class: "note", text: `Camera ratings start ${date(report.cam_from)}.` }))];
}

function tipsInto(today, date) {
  if (!report.into.length) return [h("p", { class: "note", text: "No camera ratings yet." })];
  return [tipsTable([["Day"], ["Lightest road", "go"], ["Heaviest road", "avoid"]],
    report.into.map(r => [dayCell(r.day, today), [L.shortHours(r.light)], [L.shortHours(r.heavy)]])),
    noteLines(["Hours = when you leave Singapore (24-hour).", "The bus takes about 3 min at any hour, so these go by the camera's rating of traffic towards JB.",
      `Camera ratings start ${date(report.cam_from)}.`])];
}

// ---------- cameras ----------

async function loadCams() {
  let cams = [];
  try { cams = (await (await fetch(CAMERA_API, { cache: "no-store" })).json()).items[0].cameras; } catch (e) { /* offline */ }
  document.querySelectorAll(".cam").forEach(box => {
    const c = cams.find(x => x.camera_id === box.dataset.cam), when = box.querySelector(".when");
    if (!c) { when.textContent = "not available right now"; return; }
    const img = box.querySelector("img");
    if (img.getAttribute("src") !== c.image) img.src = c.image;
    when.textContent = "taken " + c.timestamp.slice(11, 16);
  });
}

// traffic on the Causeway, rated from camera 2701 every 10 min by camera.py on the VM, for the selected direction
// only (going to JB = to Johor, returning = to Woodlands): the latest reading, then the usual week by hour (logic.cameraWeek)
const camSlot = () => Math.floor(L.sgtClock(Date.now()).min / 10);
let renderedCamSlot = -1;
// The latest reading sits on the Causeway picture (camera 2701) as a label; hidden when over 45 min old.
// The usual week lives in a fold under the cameras, closed on every page load (not remembered), like every fold on the page.
function renderCamRating() {
  const cam = data.camera, side = L.CAM_SIDE[state.dir] || L.CAM_SIDE["sg-jb"];
  renderedCamSlot = camSlot();
  const fig = $('#cams .cam[data-cam="2701"]');
  if (fig) {
    const r = L.cameraRows(cam && cam.latest, Date.now()).find(x => x.name === side.name);
    let lab = fig.querySelector(".camlabel");  // one label, updated in place
    if (!lab) fig.append(lab = h("span", {}));
    lab.hidden = !r;
    if (r) {
      lab.className = `camlabel ${r.cls}`;
      lab.textContent = `${r.name}: ${r.label} · ${cam.latest.taken_at.slice(11, 16)}`;
    }
  }
  const usual = L.cameraUsualNow(cam && cam.week, side.key, Date.now()), line = $("#camusual");
  line.hidden = !usual;
  // the level words stand out: larger, underlined in the same blended colour as the grid square
  if (usual) line.replaceChildren(h("span", { class: `camdot ${usual.cls}`, style: `background: ${usual.bg}` }),
    h("span", {}, "Usually ", h("strong", { class: "camlv", style: `text-decoration-color: ${usual.bg}`, text: usual.label }),
      ` ${usual.when}`));
  camToday(L.cameraToday(cam && cam.today, side.key), side);
  const fold = $("#camfold"), week = camWeek(cam && cam.week, side);
  fold.hidden = !week.length;
  $("#camrate").replaceChildren(...week,
    ...(week.length ? [h("p", { class: "note", text: "General traffic, rated by this site's own model from LTA's live camera. Buses can differ: see 'Bus Status' section." })] : []));
}
// today so far for one side, in the usual week's hour blocks (each hour's average, as a blended colour; hours still
// to come dashed); the current hour is outlined. Tap a block for its hour.
function camToday(cells, side) {
  const box = $("#camtoday");
  box.hidden = !cells;
  if (!cells) return box.replaceChildren();
  const hh = String(nowParts().hour).padStart(2, "0");
  const grid = h("div", { class: "heat week today", role: "grid", "aria-label": `${side.name}: traffic today by hour` });
  grid.append(...L.HOURS.map((x, i) => h("span", { class: "hh", text: i % 3 === 0 ? x : "" })),
    ...cells.map(c => h("span", { class: ["c", c.cls, c.mode, c.hh === hh && "sel"].filter(Boolean).join(" "),
      style: c.bg && `background: ${c.bg}`, title: c.text, "data-text": c.text })));
  const tip = h("p", { class: "camtip", role: "status", text: "" });
  grid.addEventListener("click", e => {
    const c = e.target.closest(".c");
    if (!c) return;
    grid.querySelectorAll(".c.sel").forEach(x => x.classList.remove("sel"));
    c.classList.add("sel");
    tip.textContent = c.dataset.text;
  });
  box.replaceChildren(h("p", { class: "note", text: "Today so far, by hour · tap a block" }), grid, camKey(), tip);
}
// the usual week for one side, drawn like the bus grid (The whole week): a row per weekday, a square per hour
// (05 -> 01), coloured by the usual level (past 2 weeks, holidays in); the current hour is outlined.
// Tap a square for its hour and level.
function camWeek(week, side) {
  const rows = L.cameraWeek(week, side.key);
  if (!rows.some(r => r.cells.some(c => c.v !== null))) return [];
  const p = nowParts(), hh = String(p.hour).padStart(2, "0");
  const grid = h("div", { class: "heat week", role: "grid", "aria-label": `${side.name}: usual traffic by weekday and hour` });
  grid.append(h("span", {}), ...L.HOURS.map((x, i) => h("span", { class: "hh", text: i % 3 === 0 ? x : "" })));
  rows.forEach(r => {
    grid.append(h("span", { class: `rl${r.day === p.day ? " today" : ""}`, text: r.day }));
    r.cells.forEach(c => grid.append(h("span", { class: ["c", c.cls, r.day === p.day && c.hh === hh && "sel"]
      .filter(Boolean).join(" "), style: c.bg && `background: ${c.bg}`, title: c.text, "data-text": c.text })));
  });
  const tip = h("p", { class: "camtip", role: "status", text: "" });
  grid.addEventListener("click", e => {
    const c = e.target.closest(".c");
    if (!c) return;
    grid.querySelectorAll(".c.sel").forEach(x => x.classList.remove("sel"));
    c.classList.add("sel");
    tip.textContent = c.dataset.text;
  });
  return [h("p", { class: "note", text: `Usual traffic ${side.name.replace("To ", "to ")}: a typical week, past 2 weeks · tap a square` }),
    grid, h("p", { class: "axis", text: "Hour of the day (24-h clock) →" }), camKey(), tip];
}
// key for the blended camera colours: one bar sliding from Clear to Jammed
function camKey() {
  return h("div", { class: "camkey", "aria-hidden": "true" }, h("i"),
    h("div", {}, ...L.CAM_LEVELS.map(w => h("span", { text: w }))));
}

// camera viewer: tap to open, pinch / wheel / buttons to zoom, drag to pan (as V1)
function lightbox() {
  const lb = $("dialog.lb"), img = lb.querySelector("img"), stage = lb.querySelector(".stage");
  let s = 1, tx = 0, ty = 0, startDist = 0, startS = 1, last = null;
  const pts = new Map();
  const apply = () => { img.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`; };
  const zoomTo = z => { s = Math.min(6, Math.max(1, z)); if (s === 1) { tx = 0; ty = 0; } apply(); };
  $("#cams").addEventListener("click", e => {
    const b = e.target.closest(".camopen");
    if (!b) return;
    const src = b.querySelector("img").getAttribute("src");
    if (!src) return;  // not loaded yet
    img.src = src;
    img.alt = b.querySelector("img").alt;
    lb.querySelector(".cap").textContent = b.closest(".cam").querySelector("figcaption").textContent;
    zoomTo(1);
    lb.showModal();
  });
  lb.querySelector(".close").addEventListener("click", () => lb.close());
  lb.addEventListener("click", e => { if (e.target === lb || (e.target === stage && s === 1)) lb.close(); });
  lb.querySelector(".tools").addEventListener("click", e => {
    const z = e.target.dataset.zoom;
    if (z) zoomTo(z === "in" ? s * 1.5 : z === "out" ? s / 1.5 : 1);
  });
  img.addEventListener("dblclick", () => zoomTo(s > 1 ? 1 : 2.5));
  stage.addEventListener("wheel", e => { e.preventDefault(); zoomTo(s * (e.deltaY < 0 ? 1.2 : 1 / 1.2)); }, { passive: false });
  stage.addEventListener("pointerdown", e => {
    pts.set(e.pointerId, e); stage.setPointerCapture(e.pointerId); last = { x: e.clientX, y: e.clientY };
    if (pts.size === 2) { const [a, b] = [...pts.values()]; startDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); startS = s; }
  });
  stage.addEventListener("pointermove", e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, e);
    if (pts.size === 2) { const [a, b] = [...pts.values()]; zoomTo(startS * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / startDist); }
    else if (s > 1 && last) { tx += e.clientX - last.x; ty += e.clientY - last.y; apply(); }
    last = { x: e.clientX, y: e.clientY };
  });
  const up = e => { pts.delete(e.pointerId); last = null; };
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
}

// ---------- theme ----------

// "Data is 47 min old": the VM builds every 15 min, so older data means collection or the upload has stalled
function renderStale() {
  const text = data ? L.staleText(L.ageMinutes(data.generated_at)) : "";
  $("#stale").hidden = !text;
  $("#stale").textContent = text;
}

// ---------- share ----------

// the link to exactly this view (direction, bus, and day / tab / hour when not the defaults); the phone's share
// sheet where there is one, else copy to the clipboard
function shareButton() {
  const btn = $("#share");
  btn.addEventListener("click", async () => {
    const now = nowParts();
    const url = location.origin + location.pathname + (data ? L.formatHash(state, { day: now.day, hour: now.hh }) : "");
    try {
      if (navigator.share) { await navigator.share({ title: "JB or Not?", url }); return; }
      await navigator.clipboard.writeText(url);
      btn.textContent = "Copied";
      setTimeout(() => { btn.textContent = "Share"; }, 2000);
    } catch (e) {
      if (e && e.name === "AbortError") return;  // the share sheet was closed
      showMsg(`Copy this link: ${url}`);
    }
  });
}

function themeButton() {
  const btn = $("#theme"), root = document.documentElement;
  const label = () => {
    const dark = root.dataset.theme !== "light";
    btn.textContent = dark ? "Light" : "Dark";
    btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  };
  label();
  btn.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
    store.set("theme", root.dataset.theme);
    label();
    render();
  });
}

// ---------- events ----------

document.addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b || !data) return;
  if (b.dataset.dir) setState({ dir: b.dataset.dir }, true);
  else if (b.dataset.grp) setState({ grp: b.dataset.grp }, true);
  else if (b.dataset.day) setState({ day: b.dataset.day });
  else if (b.dataset.tab) setState({ tab: b.dataset.tab });
  else if (b.dataset.hr) {  // the list is rebuilt, so put focus back on the same hour (keyboard users)
    setState({ hour: b.dataset.hr });
    const again = $(`#hours [data-hr="${b.dataset.hr}"]`);
    if (again) again.focus({ preventScroll: true });
  }
});
$("#more").addEventListener("toggle", () => {
  if (data && dirKeys().length) { const page = data.directions[state.dir]; renderMore(page, page.groups[state.grp]); }
});
// a share link opened in a tab that already shows the page: apply it (replaceState in setState doesn't fire this)
window.addEventListener("hashchange", () => {
  if (!data) return;
  Object.assign(state, L.parseHash(location.hash, { dirs: dirKeys(), grps: grpKeys() }));
  render();
});

// the floating buttons each open a window: its close button, Esc or a tap outside shuts it
function popup(button, dialog, close) {
  const d = $(dialog);
  $(button).addEventListener("click", () => d.showModal());
  $(close).addEventListener("click", () => d.close());
  d.addEventListener("click", e => {  // the backdrop counts as the dialog itself: close only outside its box
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });
}

themeButton();
shareButton();
popup("#aboutbtn", "#about", "#aboutclose");
popup("#tipsbtn", "#tipsdlg", "#tipsclose");
// the bus picker pins just under the direction bar while Bus status is on screen: track that bar's height
{ const bar = $("#bar"); new ResizeObserver(() => document.documentElement.style.setProperty("--barh", `${bar.offsetHeight}px`)).observe(bar); }
lightbox();
load();
loadReport();
setInterval(loadReport, 3600000);  // it changes on Mondays only
setInterval(load, 60000);  // a new data.json is uploaded every 15 min; checking every minute keeps "now" fresh
document.addEventListener("visibilitychange", load);
