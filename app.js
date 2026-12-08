/* ============ Bath Weather ============ */
"use strict";

const { describe, isSnow, isRain, isFog, forecastUrl, hourLabel, buildSummary, KV } = BW;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const BATH = { name: "Bath", region: "Somerset, England", lat: 51.3811, lon: -2.3590, bath: true };
const BATH_RIVER_STATION = "53127"; // Environment Agency gauge: River Avon at Destructor Bridge, Bath
const EA = "https://environment.data.gov.uk/flood-monitoring";

/* ---------- Preferences ---------- */
function readJSON(s, fallback) { try { return JSON.parse(s) ?? fallback; } catch { return fallback; } }
const prefs = Object.assign({ unit: "C", wind: "mph", theme: "auto", motion: "on" }, readJSON(localStorage.getItem("bw.prefs"), {}));
const savePrefs = () => localStorage.setItem("bw.prefs", JSON.stringify(prefs));

/* ---------- State ---------- */
let place = placeFromURL() || BATH;
const state = { wx: null, aq: null, aqFailed: false, river: null, riverStatus: "loading", alerts: [], events: [], selectedDay: 0, loadedAt: 0, offline: false };

/* ---------- Units ---------- */
const tC = c => prefs.unit === "F" ? c * 9 / 5 + 32 : c;
const deg = c => (c == null || Number.isNaN(c)) ? "–" : `${Math.round(tC(c))}°`;
const WIND = { mph: [1 / 1.609344, "mph"], kmh: [1, "km/h"], ms: [1 / 3.6, "m/s"], kn: [1 / 1.852, "kn"] };
const wind = kmh => `${Math.round(kmh * WIND[prefs.wind][0])} ${WIND[prefs.wind][1]}`;
const compass = d => ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"][Math.round(d / 22.5) % 16];

/* ---------- Time (all forecast times are local to the place) ---------- */
const off = () => (state.wx ? state.wx.utc_offset_seconds : 0) * 1000;
const localToDate = iso => new Date(Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : `${iso.slice(0, 16)}:00Z`) - off());
const hm = date => new Date(date.getTime() + off()).toISOString().slice(11, 16);
const nowLocal = () => new Date(Date.now() + off()).toISOString().slice(0, 16);
const dateLabel = (iso, opts) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
function hourIndex() {
  const key = nowLocal().slice(0, 13);
  const i = state.wx.hourly.time.findIndex(t => t.startsWith(key));
  return i < 0 ? 0 : i;
}
function duration(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
function isDaylightNow() {
  if (!state.wx) return true;
  const d = state.wx.daily, now = Date.now();
  return now >= localToDate(d.sunrise[0]).getTime() && now < localToDate(d.sunset[0]).getTime();
}

/* ---------- Networking ---------- */
async function getJSON(url, ms = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    const json = await res.json();
    Object.defineProperty(json, "__cached", { value: res.headers.get("sw-cache") === "1" });
    Object.defineProperty(json, "__cachedAt", { value: res.headers.get("sw-cached-at") });
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/* ============ Loading ============ */
async function loadAll() {
  const p = place;
  loadWarnings(p);
  loadRiver(p);
  loadAir(p);
  loadPhotosFor(p);
  try {
    const wx = await getJSON(forecastUrl(p.lat, p.lon));
    if (p !== place) return;
    state.wx = wx;
    state.offline = wx.__cached;
    state.loadedAt = wx.__cached && wx.__cachedAt ? Date.parse(wx.__cachedAt) : Date.now();
    renderWeather();
  } catch (err) {
    console.error(err);
    if (p !== place) return;
    if (!state.wx) showFatal();
  }
}

function showFatal() {
  $("#nowDesc").innerHTML = `Couldn't reach the weather service. <button class="chip glass" id="retry" type="button">Try again</button>`;
  $("#retry").onclick = () => { $("#nowDesc").textContent = "Trying again…"; loadAll(); };
  $("#updated").textContent = "";
}

async function loadEvents() {
  try { state.events = await getJSON("data/events.json", 10000); }
  catch { state.events = []; }
  if (state.wx) { renderEvents(); renderHero(); }
}

/* ============ Rendering: weather ============ */
function renderWeather() {
  applyTheme();
  renderHero();
  renderGlance();
  renderWeek();
  renderSun();
  renderEvents();
  renderStatus();
  updatePhotos();
  updateFX();
}

function stat(label, value) { return `<div><span>${label}</span><strong>${value}</strong></div>`; }
function uvText(uv) {
  uv = Math.round(uv ?? 0);
  return `${uv} ${uv < 3 ? "Low" : uv < 6 ? "Moderate" : uv < 8 ? "High" : uv < 11 ? "Very high" : "Extreme"}`;
}

function renderHero() {
  if (!state.wx) return;
  const { current: c, daily: d } = state.wx;
  const w = describe(c.weather_code, c.is_day);
  $("#nowTemp").textContent = deg(c.temperature_2m);
  $("#nowIcon").textContent = w.icon;
  $("#nowDesc").textContent = w.text;
  $("#nowFeels").textContent = `Feels like ${deg(c.apparent_temperature)} · High ${deg(d.temperature_2m_max[0])} · Low ${deg(d.temperature_2m_min[0])}`;
  $("#suggest").textContent = suggestion();
  const stats = $("#nowStats");
  stats.hidden = false;
  stats.innerHTML =
    stat("Wind", `${wind(c.wind_speed_10m)} ${compass(c.wind_direction_10m)}`) +
    stat("Gusts", wind(c.wind_gusts_10m)) +
    stat("Humidity", `${c.relative_humidity_2m}%`) +
    stat("Cloud", `${c.cloud_cover}%`) +
    stat("Pressure", `${Math.round(c.pressure_msl)} hPa`) +
    stat("UV today", uvText(d.uv_index_max[0]));
  $("#hero").style.setProperty("--mood", mood(c.weather_code, isDaylightNow()));
  document.title = `${deg(c.temperature_2m)} ${w.text} · ${place.name} Weather`;
}

function mood(code, day) {
  if (!day) return "rgba(16, 22, 46, .38)";
  if (isSnow(code)) return "rgba(220, 230, 245, .16)";
  if (isRain(code)) return "rgba(38, 58, 84, .32)";
  if (isFog(code)) return "rgba(120, 125, 135, .28)";
  if (code <= 1) return "rgba(255, 180, 90, .12)";
  return "transparent";
}

/* ---------- Suggestions (local to Bath, generic elsewhere) ---------- */
function eventsOn(iso) { return state.events.filter(e => e.start <= iso && (e.end || e.start) >= iso); }
function shortDay(iso) { return dateLabel(iso, { weekday: "short", day: "numeric", month: "short" }); }

function kickoffWeather(dateISO, time) {
  if (!time) return "";
  const h = state.wx.hourly;
  const i = h.time.indexOf(`${dateISO}T${time.slice(0, 2)}:00`);
  if (i < 0) return "";
  const p = h.precipitation_probability[i] ?? 0;
  return `Expect ${deg(h.temperature_2m[i])} and a ${p}% chance of rain at kick-off.${p >= 50 ? " Bring a waterproof, as brollies block the view." : ""}`;
}

function suggestion() {
  const c = state.wx.current;
  const code = c.weather_code, temp = c.temperature_2m, windMph = c.wind_speed_10m / 1.609344;
  const day = isDaylightNow();
  const hour = +nowLocal().slice(11, 13);
  const today = state.wx.daily.time[0];
  const wet = isRain(code) || isSnow(code) || rainingNow();

  const severe = state.alerts.find(a => a.level === "Red" || a.level === "Amber");
  if (severe) return `${severe.title} is in force. Check before you travel.`;

  if (!place.bath) return genericTip(code, temp, windMph, day, wet);

  const evs = eventsOn(today);
  const match = evs.find(e => e.kind === "rugby");
  if (match) {
    const ko = match.time ? localToDate(`${today}T${match.time}`).getTime() : 0;
    if (!ko || Date.now() < ko + 2 * 3600e3) {
      return `Match day: ${match.name} at the Rec${match.time ? `, ${match.time} kick-off` : ""}. ${kickoffWeather(today, match.time)}`.trim();
    }
  }
  const market = evs.find(e => e.kind === "market");
  if (market && hour >= 9 && hour < 20) {
    const until = `The Christmas Market is on until ${shortDay(market.end)}.`;
    if (wet) return `${until} Dodge between the chalets, and bring a brolly.`;
    return temp < 7 ? `${until} Proper mulled wine weather.` : `${until} A dry spell for a browse.`;
  }
  const ice = evs.find(e => e.kind === "skate");
  if (ice && !wet && hour >= 10 && hour < 21) return `Dry for now. Good for a skate at ${ice.name} in ${ice.place}.`;
  const other = evs.find(e => !["rugby", "market", "skate"].includes(e.kind));
  if (other) return `${other.name} is on today. ${wet ? "Pack a waterproof." : "It looks a decent day for it."}`;
  return bathTip(code, temp, windMph, day, wet);
}

function bathTip(code, temp, windMph, day, wet) {
  if (code >= 95) return "Thunder about. The Pump Room is a fine place to wait it out.";
  if (isSnow(code)) return "Snow on Georgian stone. Wrap up and walk the Royal Crescent.";
  if ([63, 65, 81, 82, 66, 67].includes(code)) return "Proper rain. A good day for the Roman Baths or the Holburne.";
  if (wet) return "A soft drizzle. Bring a brolly for Milsom Street.";
  if (isFog(code)) return "Mist over the Avon. Pulteney Bridge looks its moodiest.";
  if (!day) return code <= 1
    ? "Clear skies tonight. Head up to Alexandra Park for the stars."
    : "A quiet evening. Thermae's rooftop pool glows after dark.";
  if (windMph > 25) return "Blustery up high. Keep to the valley and the riverside.";
  if (temp >= 18 && code <= 2) return "Glorious. Picnic in Royal Victoria Park.";
  if (code <= 2) return "Bright skies. Perfect for the Bath Skyline walk.";
  if (temp < 5) return "Crisp and dry. A brisk loop along the Kennet and Avon canal.";
  return "Grey but dry. Good for a wander down Great Pulteney Street.";
}

function genericTip(code, temp, windMph, day, wet) {
  if (code >= 95) return "Thunder about. Best to stay indoors for a while.";
  if (isSnow(code)) return "Snow falling. Wrap up warm and take it slowly.";
  if ([63, 65, 81, 82, 66, 67].includes(code)) return "Proper rain. A museum or café kind of day.";
  if (wet) return "Light rain on and off. Keep a brolly handy.";
  if (isFog(code)) return "Foggy out. Allow extra time if you're driving.";
  if (!day) return code <= 1 ? "Clear skies tonight. Good for stargazing." : "A quiet evening in.";
  if (windMph > 25) return "Blustery out. Hold on to your hat.";
  if (temp >= 18 && code <= 2) return "Glorious. Get outside while it lasts.";
  if (code <= 2) return "Bright skies. A good day for a walk.";
  return "Grey but dry. Fine for getting out and about.";
}

/* ---------- Today at a glance ---------- */
function renderGlance() {
  const s = buildSummary(state.wx, { name: place.name, unit: prefs.unit });
  state.summary = s;
  $("#glanceTitle").textContent = `Today in ${place.name}`;
  $("#summaryText").textContent = s.sentence;
  renderRain();
}

function rainSlots() {
  const m = state.wx.minutely_15;
  if (!m || !m.time || !m.time.length) return [];
  const now = nowLocal();
  let i0 = m.time.findIndex(t => t > now);
  i0 = i0 < 0 ? m.time.length - 1 : Math.max(0, i0 - 1);
  return m.time.slice(i0).map((t, k) => ({ t, mm: m.precipitation[i0 + k] ?? 0 }));
}
function rainingNow() {
  if (!state.wx) return false;
  const s = rainSlots();
  return (s[0] && s[0].mm >= 0.1) || state.wx.current.precipitation > 0;
}

function renderRain() {
  const slots = rainSlots();
  const box = $("#rain");
  if (!slots.length) { box.hidden = true; return; }
  box.hidden = false;
  const WET = 0.1;
  const snowy = isSnow(state.wx.current.weather_code) || state.wx.current.temperature_2m <= 0.5;
  const kind = spell => {
    const mmh = Math.max(...spell.map(s => s.mm)) * 4;
    if (snowy) return mmh >= 2 ? "heavy snow" : "snow";
    return mmh >= 4 ? "heavy rain" : mmh >= 1 ? "rain" : "light rain";
  };
  const at = k => hm(localToDate(slots[k].t));
  let line;
  if (rainingNow()) {
    const end = slots.findIndex((s, j) => j > 0 && s.mm < WET && (slots[j + 1]?.mm ?? 0) < WET);
    const word = cap(kind(slots.slice(0, end < 0 ? 16 : end || 1)));
    line = end < 0 ? `${word} for the next 24 hours.` : end <= 2 ? `${word} stopping within half an hour.` : `${word} until about ${at(end)}, then drier.`;
  } else {
    const k = slots.slice(0, 24).findIndex(s => s.mm >= WET);
    if (k >= 0) {
      const mins = Math.round((localToDate(slots[k].t).getTime() - Date.now()) / 60000);
      const word = kind(slots.slice(k, k + 8));
      line = mins <= 60 ? `${cap(word)} starting in about ${Math.max(5, Math.round(mins / 5) * 5)} minutes.` : `Dry until about ${at(k)}, then ${word}.`;
    } else {
      // Beyond 6 hours, use the same hourly forecast as the summary so the two always agree.
      const h = state.wx.hourly, i0 = hourIndex();
      let later = -1;
      for (let i = i0 + 6; i < Math.min(h.time.length, i0 + 24); i++) {
        if ((h.precipitation_probability[i] ?? 0) >= 50 || (h.precipitation[i] ?? 0) >= 0.3) { later = i; break; }
      }
      const when = later < 0 ? "" : h.time[later].slice(0, 10) === state.wx.daily.time[0] ? `from ${hourLabel(h.time[later])}` : `from ${hourLabel(h.time[later])} tomorrow`;
      line = later < 0 ? "Dry for the next 24 hours." :`Dry for the next 6 hours. ${snowy ? "Snow" : "Rain"} likely ${when}.`;
    }
  }
  $("#rainLine").textContent = line;

  const six = slots.slice(0, 24);
  $("#rainBars").innerHTML = six.map((s, k) => {
    const mmh = s.mm * 4;
    const h = s.mm < 0.02 ? 6 : clamp(16 + Math.sqrt(mmh) * 34, 16, 100);
    return `<div class="rb${s.mm >= WET ? " wet" : ""}${k === 0 ? " now" : ""}" style="--h:${h}%" title="${at(k)}: ${mmh.toFixed(1)} mm/h"></div>`;
  }).join("");
  $("#rainAxis").innerHTML = [0, 4, 8, 12, 16, 20].map(k => `<span>${k === 0 ? "Now" : six[k] ? at(k) : ""}</span>`).join("");
}

/* ---------- Week ahead ---------- */
function renderWeek() {
  const d = state.wx.daily;
  if (state.selectedDay >= d.time.length) state.selectedDay = 0;
  $("#days").innerHTML = d.time.map((iso, i) => {
    const w = describe(d.weather_code[i]);
    const name = i === 0 ? "Today" : dateLabel(iso, { weekday: "short" });
    return `<button class="day" type="button" data-i="${i}" aria-pressed="${i === state.selectedDay}"
        aria-label="${esc(`${i === 0 ? "Today" : dateLabel(iso, { weekday: "long" })}: ${w.text}, high ${deg(d.temperature_2m_max[i])}, low ${deg(d.temperature_2m_min[i])}, ${d.precipitation_probability_max[i] ?? 0}% chance of rain`)}">
      <div class="dname">${name}</div>
      <div class="ddate">${dateLabel(iso, { day: "numeric", month: "short" })}</div>
      <div class="dicon" aria-hidden="true">${w.icon}</div>
      <div class="dtemps"><b>${deg(d.temperature_2m_max[i])}</b> <i>${deg(d.temperature_2m_min[i])}</i></div>
      <div class="drain">💧 ${d.precipitation_probability_max[i] ?? 0}%</div>
    </button>`;
  }).join("");
  $$(".day").forEach(b => b.addEventListener("click", () => {
    state.selectedDay = +b.dataset.i;
    $$(".day").forEach(x => x.setAttribute("aria-pressed", x === b));
    renderDetail();
  }));
  renderDetail();
}

function renderDetail() {
  const d = state.wx.daily, h = state.wx.hourly, i = state.selectedDay;
  $("#detail").hidden = false;
  const w = describe(d.weather_code[i]);
  $("#chartTitle").textContent = `${i === 0 ? "Today" : dateLabel(d.time[i], { weekday: "long", day: "numeric", month: "long" })} · ${w.text}`;
  $("#facts").innerHTML = `
    <div class="fact"><span>High</span><strong>${deg(d.temperature_2m_max[i])}</strong></div>
    <div class="fact"><span>Low</span><strong>${deg(d.temperature_2m_min[i])}</strong></div>
    <div class="fact"><span>Rain chance</span><strong>${d.precipitation_probability_max[i] ?? 0}%</strong></div>
    <div class="fact"><span>Rain total</span><strong>${(d.precipitation_sum[i] ?? 0).toFixed(1)} mm</strong></div>
    <div class="fact"><span>Wind</span><strong>${wind(d.wind_speed_10m_max[i])}</strong></div>
    <div class="fact"><span>Gusts</span><strong>${wind(d.wind_gusts_10m_max[i])}</strong></div>
    <div class="fact"><span>UV max</span><strong>${uvText(d.uv_index_max[i])}</strong></div>
    <div class="fact"><span>Daylight</span><strong>${d.sunrise[i].slice(11, 16)}–${d.sunset[i].slice(11, 16)}</strong></div>`;
  const start = h.time.findIndex(t => t.startsWith(d.time[i]));
  const hours = [];
  for (let k = start; k >= 0 && k < start + 24 && k < h.time.length; k++) {
    hours.push({ iso: h.time[k], temp: h.temperature_2m[k], rain: h.precipitation_probability[k] ?? 0, code: h.weather_code[k], wind: h.wind_speed_10m[k], day: h.is_day[k] });
  }
  if (hours.length > 1) drawChart(hours, i === 0);
}

function drawChart(hours, isToday) {
  const svg = $("#chart");
  const W = Math.max(300, svg.clientWidth || 600), H = 240, padL = 34, padR = 10, padT = 34, padB = 26;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const temps = hours.map(x => tC(x.temp));
  const lo = Math.floor(Math.min(...temps) - 1.5), hi = Math.ceil(Math.max(...temps) + 1.5);
  const x = k => padL + (k / (hours.length - 1)) * (W - padL - padR);
  const y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const bw = (W - padL - padR) / hours.length * 0.6;
  const step = Math.max(1, Math.ceil((hi - lo) / 4));
  let out = "";
  for (let v = lo; v <= hi; v += step) {
    out += `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text class="axis-text" x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${v}°</text>`;
  }
  hours.forEach((hr, k) => {
    const bh = (hr.rain / 100) * (H - padT - padB) * 0.6;
    if (bh > 0) out += `<rect class="rain-bar" x="${x(k) - bw / 2}" y="${H - padB - bh}" width="${bw}" height="${bh}" rx="2"/>`;
  });
  const pts = temps.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  out += `<polygon class="temp-area" points="${x(0)},${H - padB} ${pts} ${x(hours.length - 1)},${H - padB}"/><polyline class="temp-line" points="${pts}"/>`;
  hours.forEach((hr, k) => {
    if (k % 3 === 0) {
      out += `<text class="axis-text" x="${x(k)}" y="${H - 6}" text-anchor="middle">${hr.iso.slice(11, 16)}</text>`;
      out += `<text class="icon-text" x="${x(k)}" y="16" text-anchor="middle">${describe(hr.code, hr.day).icon}</text>`;
    }
  });
  if (isToday) {
    const k = hourIndex() - state.wx.hourly.time.indexOf(hours[0].iso);
    if (k >= 0 && k < hours.length) out += `<line class="now-line" x1="${x(k)}" x2="${x(k)}" y1="${padT - 6}" y2="${H - padB}"/>`;
  }
  out += `<line class="cursor" id="cursor" y1="${padT - 6}" y2="${H - padB}"/><circle class="dot" id="dot" r="5"/>`;
  svg.innerHTML = out;

  const tip = $("#tip"), cursor = $("#cursor"), dot = $("#dot");
  const move = ev => {
    const rect = svg.getBoundingClientRect();
    const cx = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const px = (cx - rect.left) * (W / rect.width);
    const k = clamp(Math.round((px - padL) / (W - padL - padR) * (hours.length - 1)), 0, hours.length - 1);
    const hr = hours[k], w = describe(hr.code, hr.day);
    cursor.setAttribute("x1", x(k)); cursor.setAttribute("x2", x(k)); cursor.style.opacity = ".25";
    dot.setAttribute("cx", x(k)); dot.setAttribute("cy", y(temps[k])); dot.style.opacity = "1";
    tip.innerHTML = `<b>${hr.iso.slice(11, 16)}</b> ${w.icon} ${Math.round(temps[k])}° · 💧${hr.rain}% · ${wind(hr.wind)}`;
    const left = clamp(x(k) / W * rect.width, 90, rect.width - 90);
    tip.style.left = `${left}px`;
    tip.style.top = `${rect.top - svg.parentElement.getBoundingClientRect().top + 2}px`;
    tip.style.opacity = "1";
  };
  const leave = () => { tip.style.opacity = "0"; cursor.style.opacity = "0"; dot.style.opacity = "0"; };
  svg.onmousemove = move; svg.ontouchstart = move; svg.ontouchmove = move;
  svg.onmouseleave = leave; svg.ontouchend = leave;
}

/* ---------- Sun & golden hour ---------- */
function sunElevation(date, lat, lon) {
  const rad = Math.PI / 180;
  const n = date.getTime() / 864e5 + 2440587.5 - 2451545.0;
  const L = (280.460 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
  const eps = (23.439 - 0.0000004 * n) * rad;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const ha = (gmst * 15 + lon) * rad - ra;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
}

const sunCache = new Map();
function sunEvents(dayISO) {
  const key = `${place.lat},${place.lon},${dayISO},${off()}`;
  if (sunCache.has(key)) return sunCache.get(key);
  const start = localToDate(dayISO).getTime();
  const samples = [];
  for (let t = start; t <= start + 864e5; t += 120e3) samples.push([t, sunElevation(new Date(t), place.lat, place.lon)]);
  const cross = (thr, rising) => {
    for (let i = 1; i < samples.length; i++) {
      const [t0, e0] = samples[i - 1], [t1, e1] = samples[i];
      if (rising ? (e0 < thr && e1 >= thr) : (e0 >= thr && e1 < thr)) return new Date(t0 + (thr - e0) / (e1 - e0) * (t1 - t0));
    }
    return null;
  };
  let peak = samples[0];
  for (const s of samples) if (s[1] > peak[1]) peak = s;
  const ev = {
    start, samples, peak,
    blueAM: [cross(-6, true), cross(-4, true)],
    goldAM: [cross(-4, true), cross(6, true)],
    goldPM: [cross(6, false), cross(-4, false)],
    bluePM: [cross(-4, false), cross(-6, false)]
  };
  sunCache.set(key, ev);
  return ev;
}

function cloudAt(date) {
  const key = `${new Date(date.getTime() + off()).toISOString().slice(0, 13)}:00`;
  const i = state.wx.hourly.time.indexOf(key);
  return i >= 0 ? state.wx.hourly.cloud_cover[i] : null;
}

function goldenStatus() {
  const days = state.wx.daily.time;
  const now = Date.now();
  const windows = [];
  for (const iso of days.slice(0, 2)) {
    const ev = sunEvents(iso);
    windows.push(["golden", ...ev.goldAM], ["blue", ...ev.bluePM.slice()], ["golden", ...ev.goldPM]);
  }
  windows.sort((a, b) => (a[1] ? a[1].getTime() : Infinity) - (b[1] ? b[1].getTime() : Infinity));
  for (const [kind, s, e] of windows) {
    if (!s || !e) continue;
    if (now >= s && now < e) return { live: true, kind, start: s, end: e };
  }
  const next = windows.find(([kind, s, e]) => kind === "golden" && s && e && s.getTime() > now);
  return next ? { live: false, kind: "golden", start: next[1], end: next[2] } : null;
}

function goldenLine() {
  const g = goldenStatus();
  if (!g) return { head: "Low sun all day", sub: "" };
  const cloud = cloudAt(g.start);
  const sky = cloud == null ? "" : cloud >= 85 ? "Thick cloud may mute the light." : cloud <= 40 ? "Clear enough to glow nicely." : "Some cloud, so it could be patchy.";
  if (g.live) return { head: `${g.kind === "blue" ? "Blue" : "Golden"} hour now, until ${hm(g.end)}`, sub: sky };
  return { head: `Golden hour in ${duration(g.start - Date.now())}`, sub: `${hm(g.start)}–${hm(g.end)}. ${sky}`.trim() };
}

function renderSun() {
  const d = state.wx.daily;
  const ev = sunEvents(d.time[0]);
  // Scale to the day's sun: a low winter sun fills the chart as well as a high summer one.
  const W = Math.max(280, $("#sun").clientWidth || 340), H = 132;
  const top = Math.max(ev.peak[1] + 6, 14), bottom = -18;
  const y = e => 6 + (top - clamp(e, bottom, top)) / (top - bottom) * (H - 26);
  const HZ = y(0);
  const x = t => (t - ev.start) / 864e5 * W;
  const path = ev.samples.filter((_, i) => i % 5 === 0).map(([t, e], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(e).toFixed(1)}`).join("");
  const now = Date.now();
  const inDay = now >= ev.start && now <= ev.start + 864e5;
  const eNow = sunElevation(new Date(now), place.lat, place.lon);
  const ticks = [6, 12, 18].map(hh => `<text x="${(hh / 24 * W).toFixed(1)}" y="${H - 2}" text-anchor="middle">${String(hh).padStart(2, "0")}:00</text>`).join("");
  const sunrise = localToDate(d.sunrise[0]), sunset = localToDate(d.sunset[0]);
  const gl = goldenLine();
  const fmtRange = r => (r[0] && r[1]) ? `${hm(r[0])}–${hm(r[1])}` : "–";
  const diff = (d.daylight_duration[1] ?? d.daylight_duration[0]) - d.daylight_duration[0];
  const diffText = Math.abs(diff) < 60 ? `${Math.round(Math.abs(diff))} s` : `${Math.round(Math.abs(diff) / 60)} min`;

  $("#sun").innerHTML = `
    <div class="sun-head">
      <div><p class="lead">${esc(gl.head)}</p><div class="muted">${esc(gl.sub)}</div></div>
    </div>
    <svg class="sun-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="The sun's path through today, with golden and blue hour bands">
      <defs>
        <clipPath id="clipAbove"><rect x="0" y="-10" width="${W}" height="${HZ + 10}"/></clipPath>
        <clipPath id="clipBelow"><rect x="0" y="${HZ}" width="${W}" height="${H - HZ}"/></clipPath>
        <radialGradient id="sunGlow"><stop offset="0" stop-color="#ffd27a" stop-opacity=".85"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>
      </defs>
      <rect class="band-gold" x="0" y="${y(6)}" width="${W}" height="${y(-4) - y(6)}"/>
      <rect class="band-blue" x="0" y="${y(-4)}" width="${W}" height="${y(-6) - y(-4)}"/>
      <text class="lbl-gold" x="4" y="${y(6) + 10}">golden</text>
      <text class="lbl-blue" x="4" y="${y(-6) + 9}">blue</text>
      <line class="horizon" x1="0" x2="${W}" y1="${HZ}" y2="${HZ}"/>
      <path class="sun-path" d="${path}" clip-path="url(#clipAbove)"/>
      <path class="sun-path night" d="${path}" clip-path="url(#clipBelow)"/>
      ${inDay ? `<circle cx="${x(now)}" cy="${y(eNow)}" r="18" fill="url(#sunGlow)" opacity="${eNow > -6 ? 1 : 0}"/><circle class="sun-dot ${eNow < 0 ? "below" : ""}" cx="${x(now)}" cy="${y(eNow)}" r="6"/>` : ""}
      ${ticks}
    </svg>
    <div class="rows">
      <div><span>Sunrise · Sunset</span><span>${hm(sunrise)} · ${hm(sunset)}</span></div>
      <div><span>Golden hour</span><span>${fmtRange(ev.goldAM)} and ${fmtRange(ev.goldPM)}</span></div>
      <div><span>Blue hour (evening)</span><span>${fmtRange(ev.bluePM)}</span></div>
      <div><span>Sun's highest</span><span>${Math.round(ev.peak[1])}° at ${hm(new Date(ev.peak[0]))}</span></div>
      <div><span>Daylight</span><span>${duration(d.daylight_duration[0] * 1000)} · tomorrow ${diffText} ${diff < 0 ? "shorter" : "longer"}</span></div>
    </div>`;
}

/* ---------- Air & pollen ---------- */
const aqUrl = p => "https://air-quality-api.open-meteo.com/v1/air-quality"
  + `?latitude=${p.lat.toFixed(4)}&longitude=${p.lon.toFixed(4)}`
  + "&current=european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone"
  + "&hourly=european_aqi,grass_pollen,birch_pollen,alder_pollen,mugwort_pollen,ragweed_pollen"
  + "&forecast_days=3&timezone=auto";

async function loadAir(p) {
  state.aq = null; state.aqFailed = false; renderAir();
  try {
    const j = await getJSON(aqUrl(p));
    if (p !== place) return;
    state.aq = j;
  } catch (e) {
    console.warn("air", e);
    if (p !== place) return;
    state.aqFailed = true;
  }
  renderAir();
}

const AQI_BANDS = [[20, "Good", "#50c878"], [40, "Fair", "#a8d64f"], [60, "Moderate", "#f2c94c"], [80, "Poor", "#f2994a"], [100, "Very poor", "#eb5757"], [Infinity, "Extremely poor", "#b06ad9"]];
const aqiBand = v => AQI_BANDS.find(b => v <= b[0]);
const POLLEN = [
  { label: "Grass", keys: ["grass_pollen"], bands: [30, 50, 150] },
  { label: "Tree", keys: ["birch_pollen", "alder_pollen"], bands: [40, 80, 200] },
  { label: "Weed", keys: ["mugwort_pollen", "ragweed_pollen"], bands: [10, 30, 50] }
];
const POLLEN_WORDS = ["None", "Low", "Moderate", "High", "Very high"];

function renderAir() {
  const el = $("#air");
  if (state.aqFailed) { el.innerHTML = `<p class="muted">Air quality data isn't available right now.</p>`; return; }
  if (!state.aq) { el.innerHTML = `<span class="skeleton w80"></span><span class="skeleton w60"></span>`; return; }
  const c = state.aq.current, h = state.aq.hourly;
  if (c.european_aqi == null) { el.innerHTML = `<p class="muted">Air quality data isn't available for this location.</p>`; return; }
  const band = aqiBand(c.european_aqi);
  const advice = band[0] <= 40 ? "Great for being outdoors." : band[0] <= 60 ? "Fine for most people. Sensitive groups may notice it." : "Consider easing off strenuous exercise outdoors.";

  const today = c.time.slice(0, 10);
  const dayIdx = date => h.time.map((t, i) => t.startsWith(date) ? i : -1).filter(i => i >= 0);
  const tomorrow = h.time.find(t => t.slice(0, 10) > today)?.slice(0, 10);
  const tmrAqi = tomorrow ? Math.max(...dayIdx(tomorrow).map(i => h.european_aqi[i] ?? 0)) : null;

  const pollenCells = POLLEN.map(p => {
    const vals = dayIdx(today).flatMap(i => p.keys.map(k => h[k] ? h[k][i] : null)).filter(v => v != null);
    if (!vals.length) return null;
    const v = Math.max(...vals);
    const lvl = v < 1 ? 0 : 1 + p.bands.filter(b => v >= b).length;
    const bars = lvl ? `<div class="lvl l${lvl}">${[1, 2, 3, 4].map(n => `<i class="${n <= lvl ? "on" : ""}"></i>`).join("")}</div>` : "";
    return `<div><span>${p.label}</span><strong>${POLLEN_WORDS[lvl]}</strong>${bars}</div>`;
  });
  const hasPollen = pollenCells.some(Boolean);
  const allNone = hasPollen && pollenCells.every(cell => !cell || cell.includes("<strong>None</strong>"));

  const pol = (label, v) => `<div><span>${label}</span><strong>${v == null ? "–" : Math.round(v)}</strong></div>`;
  el.innerHTML = `
    <div class="aqi-top">
      <div class="aqi-badge" style="background:${band[2]}">${Math.round(c.european_aqi)}</div>
      <div><p class="lead">${band[1]} air quality</p><div class="muted">${advice}</div></div>
    </div>
    <div class="aqi-scale"><i style="left:${clamp(c.european_aqi, 0, 100)}%"></i></div>
    <div class="aqi-labels"><span>Good</span><span>Fair</span><span>Moderate</span><span>Poor</span><span>Very poor</span></div>
    <div class="pollutants">${pol("PM2.5", c.pm2_5)}${pol("PM10", c.pm10)}${pol("NO₂", c.nitrogen_dioxide)}${pol("Ozone", c.ozone)}</div>
    <div class="rows"><div><span>Tomorrow</span><span>${tmrAqi != null ? `${aqiBand(tmrAqi)[1]} (peak ${Math.round(tmrAqi)})` : "–"}</span></div></div>
    <div class="eyebrow" style="margin-top:14px">Pollen today</div>
    ${!hasPollen ? `<p class="muted">Pollen forecasts aren't available here.</p>`
      : `<div class="pollen">${pollenCells.filter(Boolean).join("")}</div>${allNone ? `<p class="note">Out of season. Counts pick up from late winter (trees) and late spring (grass).</p>` : ""}`}
    <p class="note">European Air Quality Index, 0 to 100+. Pollutants in µg/m³. Pollen levels are approximate.</p>`;
}

/* ---------- River level ---------- */
async function loadRiver(p) {
  state.river = null; state.riverStatus = "loading"; renderRiver();
  try {
    let id = p.bath ? BATH_RIVER_STATION : null;
    if (!id) {
      const s = await getJSON(`${EA}/id/stations?lat=${p.lat.toFixed(4)}&long=${p.lon.toFixed(4)}&dist=8&parameter=level&_limit=10`, 25000);
      const items = s.items || [];
      const st = items.find(x => x.riverName && x.stageScale) || items.find(x => x.riverName) || items[0];
      if (!st) { if (p === place) { state.riverStatus = "none"; renderRiver(); } return; }
      id = st.notation;
    }
    const since = new Date(Date.now() - 864e5).toISOString().slice(0, 19) + "Z";
    const [info, readings] = await Promise.all([
      getJSON(`${EA}/id/stations/${id}`, 25000),
      getJSON(`${EA}/id/stations/${id}/readings?_sorted&parameter=level&since=${since}&_limit=400`, 25000)
    ]);
    const st = Array.isArray(info.items) ? info.items[0] : info.items;
    // A gauge can list several level series; use the river-stage one that actually has readings.
    const counts = {};
    for (const r of readings.items || []) counts[r.measure] = (counts[r.measure] || 0) + 1;
    const stage = [].concat(st.measures || []).filter(x => x.parameter === "level" && /stage/i.test(x.qualifier || "")).map(x => x["@id"]);
    const candidates = Object.keys(counts).sort((a, b) => (stage.includes(b) - stage.includes(a)) || counts[b] - counts[a]);
    const chosen = candidates[0];
    const pts = (readings.items || [])
      .filter(r => r.measure === chosen)
      .map(r => ({ t: Date.parse(r.dateTime), v: +r.value }))
      .filter(r => Number.isFinite(r.v))
      .sort((a, b) => a.t - b.t);
    if (p !== place) return;
    if (!pts.length) throw new Error("no readings");
    state.river = {
      name: st.label, river: st.riverName || "River", pts,
      scale: (st.stageScale && typeof st.stageScale === "object") ? st.stageScale : null,
      url: `https://check-for-flooding.service.gov.uk/station/${id}`
    };
    state.riverStatus = "ok";
  } catch (e) {
    console.warn("river", e);
    if (p !== place) return;
    state.riverStatus = "error";
  }
  renderRiver();
}

function renderRiver() {
  const card = $("#riverCard"), el = $("#river");
  if (state.riverStatus === "none") { card.hidden = true; return; }
  card.hidden = false;
  if (state.riverStatus === "loading") { $("#riverTitle").textContent = place.bath ? "River Avon" : "River level"; el.innerHTML = `<span class="skeleton w80"></span><span class="skeleton w60"></span>`; return; }
  if (state.riverStatus === "error") {
    el.innerHTML = `<p class="muted">River level data isn't available right now. The Environment Agency service can be slow, so it will try again on the next refresh.</p>`;
    return;
  }
  const r = state.river, pts = r.pts, last = pts[pts.length - 1];
  $("#riverTitle").textContent = r.river.startsWith("River") ? r.river : `River ${r.river}`;
  const ago = hours => { const t = last.t - hours * 3600e3; let best = pts[0]; for (const q of pts) if (Math.abs(q.t - t) < Math.abs(best.t - t)) best = q; return best; };
  const d3 = last.v - ago(3).v;
  const trend = Math.abs(d3) < 0.02 ? "Steady over the last 3 hours" : `${d3 > 0 ? "Rising" : "Falling"} ${Math.round(Math.abs(d3) * 100)} cm in 3 hours`;
  const arrow = Math.abs(d3) < 0.02 ? "→" : d3 > 0 ? "↗" : "↘";
  const s = r.scale;
  let status = "", cls = "";
  if (s && s.typicalRangeHigh != null) {
    if (last.v > s.typicalRangeHigh) { status = "Above normal"; cls = "high"; }
    else if (last.v < s.typicalRangeLow) { status = "Below normal"; cls = "low"; }
    else { status = "Normal range"; cls = "normal"; }
  }

  const W = Math.max(260, $("#river").clientWidth || 340), H = 90, pad = 4;
  const vals = pts.map(q => q.v).concat(s ? [s.typicalRangeLow, s.typicalRangeHigh].filter(v => v != null) : []);
  const lo = Math.min(...vals) - 0.05, hi = Math.max(...vals) + 0.05;
  const t0 = pts[0].t, t1 = last.t || t0 + 1;
  const x = t => pad + (t - t0) / Math.max(1, t1 - t0) * (W - pad * 2);
  const y = v => pad + (1 - (v - lo) / (hi - lo)) * (H - 20 - pad);
  const line = pts.map(q => `${x(q.t).toFixed(1)},${y(q.v).toFixed(1)}`).join(" ");
  const band = s && s.typicalRangeHigh != null ? `<rect class="band" x="0" y="${y(s.typicalRangeHigh)}" width="${W}" height="${Math.max(1, y(s.typicalRangeLow) - y(s.typicalRangeHigh))}"/>` : "";
  const localTime = t => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: state.wx?.timezone || "Europe/London" });

  $("#river").innerHTML = `
    <div class="river-top">
      <div><div class="big">${last.v.toFixed(2)} m</div><div class="trend">${arrow} ${trend}</div></div>
      ${status ? `<span class="status ${cls}">${status}</span>` : ""}
    </div>
    <svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="River level over the last 24 hours">
      ${band}
      <polygon class="area" points="${x(t0)},${H - 20} ${line} ${x(last.t)},${H - 20}"/>
      <polyline class="line" points="${line}"/>
      <text x="0" y="${H - 4}">${localTime(t0)}</text>
      <text x="${W}" y="${H - 4}" text-anchor="end">${localTime(last.t)}</text>
    </svg>
    <div class="rows">
      <div><span>Gauge</span><span>${esc(r.name)}</span></div>
      ${s && s.typicalRangeHigh != null ? `<div><span>Typical range</span><span>${s.typicalRangeLow.toFixed(2)}–${s.typicalRangeHigh.toFixed(2)} m</span></div>` : ""}
      ${s && s.maxOnRecord ? `<div><span>Highest on record</span><span>${(+s.maxOnRecord.value).toFixed(2)} m (${new Date(s.maxOnRecord.dateTime).toLocaleDateString("en-GB", { month: "short", year: "numeric" })})</span></div>` : ""}
    </div>
    <p class="note">Shaded band is the typical range. Last reading ${localTime(last.t)}. <a href="${r.url}" target="_blank" rel="noopener">More on GOV.UK</a></p>`;
}

/* ---------- Warnings & flood alerts ---------- */
function inPolygon(lat, lon, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

async function loadWarnings(p) {
  const out = [];
  const tasks = [
    getJSON(`data/warnings.json?t=${Math.floor(Date.now() / 300000)}`, 10000).then(j => {
      const now = Date.now();
      for (const w of j.warnings || []) {
        if (w.expires && Date.parse(w.expires) < now) continue;
        if (!(w.polygons || []).some(poly => inPolygon(p.lat, p.lon, poly))) continue;
        out.push({
          kind: "met", level: w.level, title: `${w.level} warning for ${String(w.type).toLowerCase()}`,
          onset: w.onset, expires: w.expires, text: w.description, impacts: w.impacts || [], link: w.web
        });
      }
    }),
    getJSON(`${EA}/id/floods?lat=${p.lat.toFixed(4)}&long=${p.lon.toFixed(4)}&dist=8`, 25000).then(f => {
      for (const x of f.items || []) {
        if (!(x.severityLevel >= 1 && x.severityLevel <= 3)) continue;
        out.push({
          kind: "flood", level: x.severityLevel === 1 ? "Red" : x.severityLevel === 2 ? "Amber" : "Flood",
          title: `${x.severity}: ${x.description || "nearby river"}`, text: x.message,
          link: "https://check-for-flooding.service.gov.uk/"
        });
      }
    })
  ];
  await Promise.allSettled(tasks);
  if (p !== place) return;
  const rank = { Red: 0, Amber: 1, Yellow: 2, Flood: 3 };
  state.alerts = out.sort((a, b) => (rank[a.level] ?? 4) - (rank[b.level] ?? 4));
  renderAlerts();
  if (state.wx) renderHero();
}

function renderAlerts() {
  const fmt = iso => iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: state.wx?.timezone || "Europe/London" }) : "";
  $("#alerts").innerHTML = state.alerts.map(a => {
    const cls = a.kind === "flood" && a.level === "Flood" ? "flood" : a.level.toLowerCase();
    const when = a.expires ? `until ${fmt(a.expires)}` : "";
    return `<details class="alert ${cls}">
      <summary><span aria-hidden="true">${a.kind === "flood" ? "🌊" : "⚠️"}</span><span>${esc(a.title)}</span><span class="a-when">${esc(when)}</span></summary>
      <div class="a-body">
        ${a.onset ? `<p><b>From</b> ${esc(fmt(a.onset))} <b>until</b> ${esc(fmt(a.expires))}</p>` : ""}
        ${a.text ? `<p>${esc(a.text)}</p>` : ""}
        ${a.impacts && a.impacts.length ? `<p>${a.impacts.map(esc).join(". ")}.</p>` : ""}
        <p><a href="${esc(a.link)}" target="_blank" rel="noopener">Full details</a></p>
      </div>
    </details>`;
  }).join("");
}

/* ---------- What's on (Bath only) ---------- */
function renderEvents() {
  const card = $("#eventsCard");
  if (!place.bath) { card.hidden = true; return; }
  card.hidden = false;
  if (!state.wx) return;
  const d = state.wx.daily, today = d.time[0];
  const upcoming = state.events
    .filter(e => (e.end || e.start) >= today)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 6);
  if (!upcoming.length) { $("#events").innerHTML = `<p class="muted">Nothing listed right now.</p>`; return; }
  const daysUntil = iso => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  $("#events").innerHTML = `<ul class="events">${upcoming.map(e => {
    const ongoing = e.start <= today;
    const n = daysUntil(e.start);
    const badge = ongoing && e.end && e.end !== e.start ? "On now" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : "";
    const showDate = ongoing ? today : e.start;
    const di = d.time.indexOf(showDate);
    let wx = "";
    if (di >= 0) {
      const w = describe(d.weather_code[di]);
      const ko = e.kind === "rugby" && e.time ? state.wx.hourly.time.indexOf(`${showDate}T${e.time.slice(0, 2)}:00`) : -1;
      wx = ko >= 0
        ? `${describe(state.wx.hourly.weather_code[ko], state.wx.hourly.is_day[ko]).icon} ${deg(state.wx.hourly.temperature_2m[ko])} · 💧${state.wx.hourly.precipitation_probability[ko] ?? 0}%<small>at kick-off</small>`
        : `${w.icon} ${deg(d.temperature_2m_max[di])} · 💧${d.precipitation_probability_max[di] ?? 0}%<small>${ongoing ? "today" : "forecast"}</small>`;
    } else {
      wx = `<small>${n} days away</small>`;
    }
    const range = e.end && e.end !== e.start ? `${shortDay(e.start)} – ${shortDay(e.end)}` : `${shortDay(e.start)}${e.time ? `, ${e.time}` : ""}`;
    return `<li>
      <div class="ev-date"><b>${dateLabel(e.start, { day: "numeric" })}</b><span>${dateLabel(e.start, { month: "short" })}</span></div>
      <div><a class="ev-name" href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.name)}</a>${badge ? `<span class="badge">${badge}</span>` : ""}
        <div class="ev-sub">${esc(range)} · ${esc(e.place)}${e.detail ? ` · ${esc(e.detail)}` : ""}</div></div>
      <div class="ev-wx">${wx}</div>
    </li>`;
  }).join("")}</ul><p class="note">Dates from published listings. Check before you go.</p>`;
}

/* ---------- Status ---------- */
function renderStatus() {
  if (!state.wx) return;
  const mins = Math.round((Date.now() - state.loadedAt) / 60000);
  const ago = mins < 1 ? "just now" : mins === 1 ? "1 min ago" : mins < 60 ? `${mins} min ago` : `at ${new Date(state.loadedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  $("#updated").textContent = `Updated ${ago} · tap a day for hourly detail`;
  const off = $("#offline");
  off.hidden = !state.offline;
  off.textContent = state.offline ? `Offline · saved ${ago}` : "";
}

/* ============ Theme ============ */
function applyTheme() {
  let t = prefs.theme;
  if (t === "auto") t = state.wx && !isDaylightNow() ? "dark" : "light";
  if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
  $('meta[name="theme-color"]').content = t === "dark" ? "#14110d" : "#f5efe4";
}

/* ============ Photos ============ */
const COMMONS = "https://upload.wikimedia.org/wikipedia/commons/";
function photo(name, path, width, credit) {
  const file = path.split("/").pop();
  return {
    name, credit,
    src: width ? `${COMMONS}thumb/${path}/${width}px-${file}` : COMMONS + path,
    page: `https://commons.wikimedia.org/wiki/File:${decodeURIComponent(file)}`
  };
}
const PH = {
  crescent: photo("The Royal Crescent", "b/b0/Royal_Crescent%2C_Bath_2014_10.jpg", 1920, "Mike Peel, CC BY-SA 4.0"),
  pulteney: photo("Pulteney Bridge & Weir", "2/24/Bath_2014_02_-_Pulteney_Bridge_and_Bath_Weir.jpg", 1920, "Mike Peel, CC BY-SA 4.0"),
  abbey: photo("Bath Abbey", "2/2a/Bath_Abbey_2024_01.jpg", 1920, "Julian Herzog, CC BY 4.0"),
  romanBaths: photo("The Roman Baths", "1/14/Roman_Baths_with_Bath_Abbey_20140310.jpg", 1920, "Suicasmo, CC BY-SA 4.0"),
  circus: photo("The Circus", "a/a9/The_Circus_in_Bath_-_geograph.org.uk_-_2066880.jpg", 0, "Steve Daniels, CC BY-SA 2.0"),
  avonRain: photo("The Avon in the rain", "4/4e/The_River_Avon_in_rain_-_geograph.org.uk_-_5186779.jpg", 1920, "Bill Boaden, CC BY-SA 2.0"),
  bridgeNight: photo("Pulteney Bridge by night", "a/ab/Pulteney_Bridge_and_Weir_at_night_-_geograph.org.uk_-_7597477.jpg", 1280, "Anthony Parkes, CC BY-SA 2.0"),
  abbeyNight: photo("Bath Abbey at night", "8/80/Bath_Abbey_at_night_-_geograph.org.uk_-_2166913.jpg", 1920, "Neil Owen, CC BY-SA 2.0"),
  archesNight: photo("Pulteney Bridge arches at night", "f/f0/Pulteney_Bridge_by_night_-_geograph.org.uk_-_6344906.jpg", 1920, "Derek Harper, CC BY-SA 2.0"),
  weirNight: photo("Pulteney Weir at night", "d/db/Pulteney_Weir_at_night_-_geograph.org.uk_-_7676496.jpg", 1920, "Neil Owen, CC BY-SA 2.0"),
  bridgeColour: photo("Pulteney Bridge lit up", "b/be/Pulteney_Bridge_in_full_colour_-_geograph.org.uk_-_7676493.jpg", 1920, "Neil Owen, CC BY-SA 2.0"),
  kingsmeadTree: photo("Kingsmead Square at Christmas", "b/be/Kingsmead_Square%2C_Bath%2C_tree_lit_at_night.jpg", 1920, "Rwendland, CC BY-SA 4.0"),
  bridgeStreet: photo("Bridge Street lights", "8/86/Bridge_Street%2C_Bath%2C_by_night_-_geograph.org.uk_-_6344949.jpg", 1920, "Derek Harper, CC BY-SA 2.0"),
  yorkSnow: photo("Royal York Crescent in snow", "5/5d/Royal_York_Crescent_in_snow_-_geograph.org.uk_-_7433374.jpg", 1920, "Neil Owen, CC BY-SA 2.0"),
  canalSnow: photo("The canal in snow", "f/f5/Canal_in_snow_-_geograph.org.uk_-_1931127.jpg", 1920, "Neil Owen, CC BY-SA 2.0"),
  valleyFog: photo("Mist in the Avon Valley", "7/74/Shallow_fog_%5E_hot_air_balloons_over_the_Avon_Valley_as_seen_from_Kelston_Park_-_geograph.org.uk_-_7678669.jpg", 1920, "Colin Park, CC BY-SA 2.0"),
  weirMist: photo("Saltford Weir in mist", "d/d7/Saltford_weir_in_September_mist_-_geograph.org.uk_-_1962045.jpg", 1920, "Neil Owen, CC BY-SA 2.0"),
  lansdownSunset: photo("Lansdown Crescent at sunset", "a/aa/Lansdown_Crescent%2C_Bath%2C_sunset.jpg", 1920, "Rwendland, CC BY-SA 3.0"),
  crescentSunset: photo("Sunset over the Royal Crescent", "c/c4/Sunset_Over_Royal_Circle_Bath_Uk_%28127860657%29.jpeg", 1920, "Ilya Grigorik, CC BY-SA 3.0")
};
const SETS = {
  sunny: { label: "sunshine", list: ["crescent", "circus", "pulteney", "abbey", "romanBaths"] },
  day: { label: "a grey day", list: ["abbey", "romanBaths", "circus", "crescent", "pulteney"] },
  rain: { label: "rain", list: ["avonRain", "romanBaths", "abbey"] },
  night: { label: "night", list: ["bridgeNight", "abbeyNight", "archesNight", "weirNight", "bridgeColour"] },
  festive: { label: "a festive night", list: ["kingsmeadTree", "bridgeStreet", "bridgeNight", "abbeyNight", "archesNight"] },
  snow: { label: "snow", list: ["yorkSnow", "canalSnow", "crescent"] },
  fog: { label: "mist", list: ["valleyFog", "weirMist", "pulteney"] },
  golden: { label: "golden hour", list: ["lansdownSunset", "crescentSunset", "crescent"] }
};

let photos = { key: "", list: [], idx: 0, timer: 0 };

function pickSet() {
  if (!state.wx) return "day";
  const c = state.wx.current, code = c.weather_code;
  const day = isDaylightNow();
  if (isSnow(code)) return "snow";
  if (!day) {
    const md = nowLocal().slice(5, 10);
    return (md >= "11-20" || md <= "01-06") ? "festive" : "night";
  }
  if (isFog(code)) return "fog";
  if (isRain(code) || rainingNow()) return "rain";
  const g = goldenStatus();
  if (g && g.live && g.kind === "golden" && c.cloud_cover < 80) return "golden";
  if (code <= 2) return "sunny";
  return "day";
}

function updatePhotos() {
  if (!place.bath) return;
  const key = pickSet();
  const set = SETS[key];
  showPhotoSet(`bath:${key}`, set.list.map(k => PH[k]), set.label);
}

function showPhotoSet(key, list, label) {
  if (key === photos.key) return;
  clearInterval(photos.timer);
  photos = { key, list, label, idx: 0, timer: 0 };
  const box = $("#slides"), nav = $("#photoNav");
  const old = $$(".slide", box);
  old.forEach(o => o.classList.add("leaving"));
  nav.innerHTML = "";
  if (!list.length) {
    old.forEach(o => o.classList.remove("active"));
    setTimeout(() => old.forEach(o => o.remove()), 1700);
    $("#caption").textContent = "";
    renderCredits();
    return;
  }
  list.forEach((p, i) => {
    const img = document.createElement("img");
    img.className = "slide";
    img.alt = "";
    img.decoding = "async";
    img.dataset.src = p.src;
    img.onerror = () => {
      img.dataset.failed = "1";
      if (photos.list !== list) return;
      if (slides().every(s => s.dataset.failed)) { old.forEach(o => o.remove()); $("#caption").textContent = ""; return; }
      if (photos.idx === i) advancePhoto();
    };
    box.appendChild(img);
    if (list.length > 1) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", `Show ${p.name}`);
      b.onclick = () => { showPhoto(i); restartPhotoTimer(); };
      nav.appendChild(b);
    }
  });
  showPhoto(0, () => old.forEach(o => o.remove()));
  restartPhotoTimer();
  renderCredits();
}

function slides() { return $$(".slide:not(.leaving)", $("#slides")); }

function showPhoto(i, done) {
  const list = photos.list, imgs = slides();
  const img = imgs[i];
  if (!img) return;
  photos.idx = i;
  if (!img.src) img.src = img.dataset.src;
  const next = imgs[(i + 1) % imgs.length];
  const activate = () => {
    if (photos.list !== list || photos.idx !== i) return;
    $$(".slide", $("#slides")).forEach(s => s.classList.toggle("active", s === img));
    $$("#photoNav button").forEach((b, j) => b.classList.toggle("active", j === i));
    const p = list[i];
    $("#caption").innerHTML = `<a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.name)}</a>${photos.label ? ` <span class="set">· photos for ${esc(photos.label)}</span>` : ""}`;
    if (next && !next.src) setTimeout(() => { next.src = next.dataset.src; }, 1500);
    if (done) setTimeout(done, 1700);
  };
  if (img.complete && img.naturalWidth) activate();
  else { img.addEventListener("load", activate, { once: true }); }
}

function advancePhoto() {
  const n = photos.list.length;
  if (n < 2) return;
  let j = photos.idx;
  for (let k = 0; k < n; k++) { j = (j + 1) % n; if (!slides()[j]?.dataset.failed) break; }
  showPhoto(j);
}
function restartPhotoTimer() {
  clearInterval(photos.timer);
  if (photos.list.length > 1) photos.timer = setInterval(advancePhoto, 9000);
}

function renderCredits() {
  const all = place.bath ? Object.values(PH) : photos.list;
  $("#credits").innerHTML = all.length
    ? all.map(p => `<a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.name)}</a>${p.credit ? ` (${esc(p.credit)})` : ""}`).join(", ") + "."
    : "No photo for this place.";
}

// For other towns, use the main photo from the town's Wikipedia article.
async function loadPhotosFor(p) {
  if (p.bath) { photos.key = ""; updatePhotos(); return; }
  const titles = [p.admin2 && `${p.name}, ${p.admin2}`, p.admin1 && `${p.name}, ${p.admin1}`, p.name].filter(Boolean);
  for (const title of titles) {
    try {
      const s = await getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, 10000);
      if (p !== place) return;
      if (s.type !== "standard" || !(s.originalimage || s.thumbnail)) continue;
      if (s.coordinates && distanceKm(p.lat, p.lon, s.coordinates.lat, s.coordinates.lon) > 30) continue;
      const orig = s.originalimage || s.thumbnail;
      const src = (s.thumbnail && orig.width > 1280) ? s.thumbnail.source.replace(/\/\d+px-/, "/1280px-") : orig.source;
      const file = decodeURIComponent(orig.source.split("/").pop().split("?")[0]);
      const ph = { name: s.title, src, page: `https://en.wikipedia.org/wiki/File:${file}`, credit: "" };
      showPhotoSet(`wiki:${p.lat},${p.lon}`, [ph], "");
      fetchCredit(file, ph);
      return;
    } catch { /* try the next title */ }
  }
  if (p !== place) return;
  showPhotoSet(`none:${p.lat},${p.lon}`, [], "");
  $("#caption").textContent = "";
}

async function fetchCredit(file, ph) {
  try {
    const j = await getJSON(`https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&prop=imageinfo&iiprop=extmetadata&iiextmetadatafilter=Artist|LicenseShortName&titles=File:${encodeURIComponent(file)}`, 10000);
    const page = Object.values(j.query.pages)[0];
    const meta = page && page.imageinfo && page.imageinfo[0].extmetadata;
    if (!meta) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = meta.Artist ? meta.Artist.value : "";
    ph.credit = [tmp.textContent.trim().slice(0, 60), meta.LicenseShortName && meta.LicenseShortName.value].filter(Boolean).join(", ");
    ph.page = `https://commons.wikimedia.org/wiki/File:${file}`;
    renderCredits();
  } catch { /* credit stays as a link to the file page */ }
}

function distanceKm(a, b, c, d) {
  const r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r;
  return Math.sqrt(x * x + y * y) * 6371;
}

/* ============ Weather animation ============ */
const FX = (() => {
  const cv = $("#fx"), ctx = cv.getContext("2d");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let mode = "none", level = 1, slant = 0, parts = [], raf = 0, last = 0, W = 0, H = 0, onScreen = true, flash = 0, nextFlash = 0;
  const rnd = (a, b) => a + Math.random() * (b - a);

  function resize() {
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed();
  }
  const counts = () => ({
    rain: 70 + 170 * level, drizzle: 110, snow: 60 + 90 * level, fog: 8, clouds: 7, stars: 110, sun: 26, thunder: 260
  })[mode] || 0;
  function seed() { parts = Array.from({ length: Math.round(counts() * Math.min(1, W / 1200 + 0.3)) }, () => make(true)); }
  function make(initial) {
    const y0 = initial ? rnd(-H, H) : rnd(-60, -10);
    switch (mode) {
      case "rain": case "thunder":
        return { x: rnd(-200, W + 200), y: y0, len: rnd(12, 24), v: rnd(800, 1200), a: rnd(.18, .42) };
      case "drizzle":
        return { x: rnd(-100, W + 100), y: y0, len: rnd(5, 9), v: rnd(320, 460), a: rnd(.15, .3) };
      case "snow":
        return { x: rnd(0, W), y: initial ? rnd(0, H) : -8, r: rnd(1, 3.3), v: rnd(22, 60), sway: rnd(8, 26), ph: rnd(0, 6.3), a: rnd(.5, .95) };
      case "fog":
        return { x: rnd(-300, W), y: rnd(H * .2, H), r: rnd(200, 420), v: rnd(6, 18), a: rnd(.11, .2) };
      case "clouds":
        return { x: rnd(-300, W), y: rnd(-40, H * .45), r: rnd(140, 280), v: rnd(4, 12), a: rnd(.06, .12) };
      case "stars":
        return { x: rnd(0, W), y: rnd(0, H * .6), r: rnd(.4, 1.4), ph: rnd(0, 6.3), sp: rnd(.6, 2), a: rnd(.35, .9) };
      case "sun":
        return { x: rnd(0, W), y: initial ? rnd(0, H) : H + 10, r: rnd(.8, 2.2), v: rnd(6, 16), ph: rnd(0, 6.3), a: rnd(.15, .45) };
      default: return {};
    }
  }
  function frame(t) {
    const dt = Math.min(.05, (t - last) / 1000 || .016);
    last = t;
    ctx.clearRect(0, 0, W, H);
    const sx = Math.sin(slant), cy = Math.cos(slant);
    if (mode === "rain" || mode === "drizzle" || mode === "thunder") {
      ctx.lineCap = "round";
      ctx.lineWidth = mode === "drizzle" ? 1 : 1.2;
      for (const p of parts) {
        p.x += p.v * sx * dt; p.y += p.v * cy * dt;
        ctx.strokeStyle = `rgba(230,238,248,${p.a})`;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - sx * p.len, p.y - cy * p.len); ctx.stroke();
        if (p.y > H + 30 || p.x < -260 || p.x > W + 260) Object.assign(p, make(false));
      }
      if (mode === "thunder") {
        if (t > nextFlash) { flash = 1; nextFlash = t + rnd(6000, 15000); }
        if (flash > .01) { ctx.fillStyle = `rgba(235,240,255,${flash * .32})`; ctx.fillRect(0, 0, W, H); flash *= Math.pow(.02, dt); }
      }
    } else if (mode === "snow") {
      ctx.fillStyle = "#fff";
      for (const p of parts) {
        p.y += p.v * dt; p.ph += dt;
        const x = p.x + Math.sin(p.ph) * p.sway + slant * p.y * .3;
        ctx.globalAlpha = p.a; ctx.beginPath(); ctx.arc(x, p.y, p.r, 0, 6.283); ctx.fill();
        if (p.y > H + 10) Object.assign(p, make(false));
      }
      ctx.globalAlpha = 1;
    } else if (mode === "fog" || mode === "clouds") {
      for (const p of parts) {
        p.x += p.v * dt;
        if (p.x - p.r > W) { p.x = -p.r * 2; }
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        g.addColorStop(0, `rgba(255,255,255,${p.a})`); g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r * 1.6, p.r * .7, 0, 0, 6.283); ctx.fill();
      }
    } else if (mode === "stars") {
      ctx.fillStyle = "#fff";
      for (const p of parts) {
        p.ph += p.sp * dt;
        ctx.globalAlpha = p.a * (.55 + .45 * Math.sin(p.ph));
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (mode === "sun") {
      const pulse = .12 + .04 * Math.sin(t / 2200);
      const g = ctx.createRadialGradient(W * .84, H * .08, 0, W * .84, H * .08, Math.max(W, H) * .55);
      g.addColorStop(0, `rgba(255,214,140,${pulse})`); g.addColorStop(1, "rgba(255,214,140,0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#fff6dc";
      for (const p of parts) {
        p.y -= p.v * dt; p.ph += dt * .8;
        ctx.globalAlpha = p.a * (.6 + .4 * Math.sin(p.ph));
        ctx.beginPath(); ctx.arc(p.x + Math.sin(p.ph) * 6, p.y, p.r, 0, 6.283); ctx.fill();
        if (p.y < -10) Object.assign(p, make(false));
      }
      ctx.globalAlpha = 1;
    }
    raf = requestAnimationFrame(frame);
  }
  const enabled = () => prefs.motion !== "off" && !reduce.matches && onScreen && !document.hidden && mode !== "none";
  function start() {
    cancelAnimationFrame(raf); raf = 0;
    if (!enabled()) { ctx.clearRect(0, 0, W, H); return; }
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function set(m, opts = {}) {
    const changed = m !== mode || opts.level !== level;
    mode = m; level = opts.level ?? 1; slant = opts.slant ?? 0;
    if (changed) seed();
    start();
  }
  document.addEventListener("visibilitychange", start);
  reduce.addEventListener?.("change", start);
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; start(); }).observe(cv);
  new ResizeObserver(resize).observe(cv);
  return { set, refresh: start };
})();

function updateFX() {
  const c = state.wx.current, code = c.weather_code;
  const slots = rainSlots();
  const mmh = (slots[0]?.mm ?? 0) * 4;
  const toward = ((c.wind_direction_10m + 180) % 360) * Math.PI / 180;
  const slant = clamp(c.wind_speed_10m / 60, 0, 1) * .45 * Math.sin(toward);
  const day = isDaylightNow();
  let mode = "none", level = 1;
  if (code >= 95) mode = "thunder";
  else if (isSnow(code)) { mode = "snow"; level = code === 75 || code === 86 ? 1.5 : code === 71 || code === 85 ? .6 : 1; }
  else if ([65, 82].includes(code) || mmh >= 4) { mode = "rain"; level = 1.4; }
  else if ([61, 63, 66, 67, 80, 81].includes(code) || mmh >= 0.6) { mode = "rain"; level = code === 61 || code === 80 ? .6 : 1; }
  else if ((code >= 51 && code <= 57) || mmh >= 0.1) mode = "drizzle";
  else if (isFog(code)) mode = "fog";
  else if (!day && code <= 1) mode = "stars";
  else if (!day) mode = code === 2 ? "stars" : "clouds";
  else if (code <= 1) mode = "sun";
  else mode = "clouds";
  FX.set(mode, { level, slant });
}

/* ============ Search & places ============ */
function placeFromURL() {
  const q = new URLSearchParams(location.search);
  const lat = parseFloat(q.get("lat")), lon = parseFloat(q.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return makePlace({ name: q.get("place") || "Here", region: q.get("region") || "", lat, lon, admin1: q.get("a1") || "", admin2: q.get("a2") || "" });
}
function makePlace(p) {
  if (Math.abs(p.lat - BATH.lat) < 0.04 && Math.abs(p.lon - BATH.lon) < 0.06 && (p.name === "Bath" || p.name === "Here" || p.name === "Your location")) return BATH;
  return { ...p, bath: false };
}
const recent = () => readJSON(localStorage.getItem("bw.recent"), []);
function addRecent(p) {
  if (p.bath || p.name === "Your location") return;
  const list = [p, ...recent().filter(r => !(Math.abs(r.lat - p.lat) < 0.01 && Math.abs(r.lon - p.lon) < 0.01))].slice(0, 5);
  localStorage.setItem("bw.recent", JSON.stringify(list.map(({ name, region, lat, lon, admin1, admin2 }) => ({ name, region, lat, lon, admin1, admin2 }))));
}

function setPlace(p, push = true) {
  place = p;
  state.wx = null; state.aq = null; state.river = null; state.alerts = []; state.selectedDay = 0;
  addRecent(p);
  if (push) {
    const url = p.bath ? location.pathname : `?${new URLSearchParams({ place: p.name, region: p.region || "", lat: p.lat.toFixed(4), lon: p.lon.toFixed(4), a1: p.admin1 || "", a2: p.admin2 || "" })}`;
    history.pushState(null, "", url);
  }
  $("#brandName").innerHTML = `${esc(p.name)} <em>Weather</em>`;
  $("#homeBtn").hidden = p.bath;
  $("#region").textContent = p.region || "";
  $("#nowTemp").textContent = "–";
  $("#nowIcon").textContent = "";
  $("#nowDesc").textContent = `Loading the skies over ${p.name}…`;
  $("#nowFeels").textContent = ""; $("#suggest").textContent = ""; $("#nowStats").hidden = true;
  $("#alerts").innerHTML = "";
  $("#summaryText").innerHTML = `<span class="skeleton w80"></span><span class="skeleton w60"></span>`;
  $("#days").innerHTML = ""; $("#detail").hidden = true;
  $("#sun").innerHTML = `<span class="skeleton w80"></span>`;
  window.scrollTo({ top: 0, behavior: "smooth" });
  renderEvents();
  loadAll();
  syncNotifyPlace();
}

const search = { input: $("#q"), list: $("#results"), items: [], active: -1, timer: 0, seq: 0 };

function openResults(items, note) {
  search.items = items; search.active = -1;
  search.list.innerHTML = items.map((it, i) => `<li role="option" id="opt${i}" data-i="${i}" aria-selected="false">
      <span class="r-icon" aria-hidden="true">${it.type === "loc" ? "📍" : it.bath ? "🏛️" : it.recent ? "🕘" : "📌"}</span>
      <span><div class="r-name">${esc(it.type === "loc" ? "Use my location" : it.name)}${it.bath ? " (home)" : ""}</div>${it.region ? `<div class="r-sub">${esc(it.region)}</div>` : ""}</span>
    </li>`).join("") + (note ? `<li class="r-note" aria-disabled="true">${esc(note)}</li>` : "");
  search.list.hidden = false;
  search.input.setAttribute("aria-expanded", "true");
  $$("li[data-i]", search.list).forEach(li => li.addEventListener("mousedown", e => { e.preventDefault(); choose(search.items[+li.dataset.i]); }));
}
function closeResults() {
  search.list.hidden = true;
  search.input.setAttribute("aria-expanded", "false");
  search.input.removeAttribute("aria-activedescendant");
}
function highlight(i) {
  search.active = i;
  $$("li[data-i]", search.list).forEach((li, j) => li.setAttribute("aria-selected", j === i));
  if (i >= 0) { search.input.setAttribute("aria-activedescendant", `opt${i}`); $(`#opt${i}`)?.scrollIntoView({ block: "nearest" }); }
}

async function runSearch() {
  const q = search.input.value.trim();
  const seq = ++search.seq;
  const loc = "geolocation" in navigator ? [{ type: "loc" }] : [];
  if (q.length < 2) {
    openResults([...loc, { ...BATH, type: "place" }, ...recent().map(r => ({ ...r, type: "place", recent: true }))]);
    return;
  }
  try {
    // UK places first (it's a UK site), then the rest of the world.
    const base = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&language=en&format=json`;
    const [uk, world] = await Promise.all([
      getJSON(`${base}&count=6&countryCode=GB`, 10000).catch(() => ({})),
      getJSON(`${base}&count=8`, 10000)
    ]);
    if (seq !== search.seq) return;
    const seen = new Set();
    const merged = [...(uk.results || []), ...(world.results || [])].filter(r => !seen.has(r.id) && seen.add(r.id)).slice(0, 9);
    const items = merged.map(r => ({
      type: "place", name: r.name, lat: r.latitude, lon: r.longitude, admin1: r.admin1, admin2: r.admin2,
      region: [r.admin2 && r.admin2 !== r.name ? r.admin2 : null, r.admin1, r.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ")
    }));
    openResults([...loc, ...items], items.length ? "" : "No places found. Try another spelling.");
  } catch {
    if (seq === search.seq) openResults(loc, "Search isn't available right now.");
  }
}

function choose(item) {
  closeResults();
  search.input.value = "";
  search.input.blur();
  if (item.type === "loc") return useMyLocation();
  setPlace(makePlace(item));
}

function useMyLocation() {
  $("#nowDesc").textContent = "Finding you…";
  navigator.geolocation.getCurrentPosition(
    pos => setPlace(makePlace({ name: "Your location", region: "", lat: pos.coords.latitude, lon: pos.coords.longitude })),
    () => { $("#nowDesc").textContent = state.wx ? describe(state.wx.current.weather_code, state.wx.current.is_day).text : ""; toast("Couldn't get your location. Check that location access is allowed."); },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
  );
}

search.input.addEventListener("input", () => { clearTimeout(search.timer); search.timer = setTimeout(runSearch, 220); });
search.input.addEventListener("focus", runSearch);
search.input.addEventListener("blur", () => setTimeout(closeResults, 120));
search.input.addEventListener("keydown", e => {
  const n = search.items.length;
  if (e.key === "ArrowDown") { e.preventDefault(); if (search.list.hidden) runSearch(); else highlight((search.active + 1) % n); }
  else if (e.key === "ArrowUp") { e.preventDefault(); highlight((search.active - 1 + n) % n); }
  else if (e.key === "Enter") { e.preventDefault(); const it = search.items[search.active >= 0 ? search.active : search.items.findIndex(x => x.type === "place")]; if (it) choose(it); }
  else if (e.key === "Escape") { closeResults(); search.input.blur(); }
});
$("#homeBtn").addEventListener("click", () => setPlace(BATH));
$("#brand").addEventListener("click", e => { e.preventDefault(); if (!place.bath) setPlace(BATH); });
window.addEventListener("popstate", () => setPlace(placeFromURL() || BATH, false));

/* ============ Toast ============ */
function toast(msg) {
  let t = $("#toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    t.setAttribute("role", "status");
    t.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:12px;font-size:.88rem;z-index:50;box-shadow:0 12px 30px -10px rgba(0,0,0,.5);transition:opacity .3s;max-width:calc(100vw - 32px)";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.opacity = "1";
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.style.opacity = "0"; }, 3200);
}

/* ============ Copy / share ============ */
$("#copyBtn").addEventListener("click", async () => {
  if (!state.summary) return;
  try {
    await navigator.clipboard.writeText(`${state.summary.title}\n${state.summary.sentence}`);
    const b = $("#copyBtn"); b.textContent = "Copied ✓"; setTimeout(() => { b.textContent = "Copy"; }, 1800);
  } catch { toast("Couldn't copy. Your browser blocked it."); }
});
if (navigator.share) {
  $("#shareBtn").hidden = false;
  $("#shareBtn").addEventListener("click", () => {
    if (state.summary) navigator.share({ title: `${place.name} Weather`, text: `${state.summary.title}\n${state.summary.sentence}`, url: location.href }).catch(() => {});
  });
}

/* ============ Settings ============ */
const dlg = $("#settings");
function syncSettingsUI() {
  $$(".seg", dlg).forEach(seg => {
    const key = seg.dataset.pref;
    $$("button", seg).forEach(b => b.setAttribute("aria-pressed", String(prefs[key]) === b.dataset.v));
  });
}
$$(".seg", dlg).forEach(seg => seg.addEventListener("click", e => {
  const b = e.target.closest("button[data-v]");
  if (!b) return;
  prefs[seg.dataset.pref] = b.dataset.v;
  savePrefs();
  syncSettingsUI();
  if (seg.dataset.pref === "motion") FX.refresh();
  if (state.wx) renderWeather();
  renderAir(); renderAlerts();
  if (seg.dataset.pref === "unit") syncNotifyPlace();
}));
$("#settingsBtn").addEventListener("click", () => { syncSettingsUI(); updateInstallUI(); refreshNotifyUI(); dlg.showModal(); });
$("#notifyBtn").addEventListener("click", () => {
  syncSettingsUI(); updateInstallUI(); refreshNotifyUI(); dlg.showModal();
  setTimeout(() => $("#notifySection").scrollIntoView({ block: "center" }), 50);
});
dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });

/* ---------- Morning summary notifications ---------- */
const timeSel = $("#notifyTime");
for (let m = 5 * 60; m <= 10 * 60; m += 30) {
  const v = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  timeSel.add(new Option(v, v, false, v === "07:30"));
}

async function notifySettings() { try { return (await KV.get("notify")) || null; } catch { return null; } }

async function refreshNotifyUI() {
  const n = await notifySettings();
  $("#notifyOn").checked = !!(n && n.enabled && "Notification" in window && Notification.permission === "granted");
  if (n && n.time) timeSel.value = n.time;
  $("#notifyTest").hidden = !$("#notifyOn").checked;
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    $("#notifyOn").disabled = true;
    $("#notifyHint").textContent = "This browser can't show notifications. On iPhone or iPad, add Bath Weather to your Home Screen first.";
  } else if (Notification.permission === "denied") {
    $("#notifyHint").textContent = "Notifications are blocked for this site. Allow them in your browser's site settings, then turn this on.";
  } else if (n && n.enabled) {
    $("#notifyHint").textContent = n.mode === "background"
      ? `On, for ${n.name}. Your browser checks in the background and picks the exact moment, so it may arrive a little after ${n.time}.`
      : `On, for ${n.name}. This browser only allows it while Bath Weather is open, so it arrives the first time you open it after ${n.time}. Installing the app lets it arrive in the background on Chrome and Edge.`;
  } else {
    $("#notifyHint").textContent = "A one-line forecast for the day, like \"11° and cloudy. Rain likely from 4pm, take a brolly.\"";
  }
}

async function registerPeriodic() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!("periodicSync" in reg)) return "foreground";
    const st = await navigator.permissions.query({ name: "periodic-background-sync" });
    if (st.state !== "granted") return "foreground";
    await reg.periodicSync.register("morning-summary", { minInterval: 4 * 3600e3 });
    return "background";
  } catch { return "foreground"; }
}

async function saveNotify(enabled) {
  const prev = (await notifySettings()) || {};
  const data = {
    ...prev, enabled, time: timeSel.value,
    lat: place.lat, lon: place.lon, name: place.name, unit: prefs.unit,
    timezone: state.wx ? state.wx.timezone : "Europe/London",
    url: location.href
  };
  if (enabled) data.mode = await registerPeriodic();
  else {
    try { const reg = await navigator.serviceWorker.ready; await reg.periodicSync?.unregister("morning-summary"); } catch { /* not supported */ }
  }
  await KV.set("notify", data);
}

async function syncNotifyPlace() {
  const n = await notifySettings();
  if (n && n.enabled) await saveNotify(true);
}

$("#notifyOn").addEventListener("change", async e => {
  if (e.target.checked) {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { e.target.checked = false; refreshNotifyUI(); return; }
    await saveNotify(true);
    toast(`Morning summary on, at ${timeSel.value}.`);
  } else {
    await saveNotify(false);
  }
  refreshNotifyUI();
});
timeSel.addEventListener("change", async () => { const n = await notifySettings(); if (n && n.enabled) { await saveNotify(true); refreshNotifyUI(); } });
$("#notifyTest").addEventListener("click", async () => {
  if (!state.wx) return;
  const s = buildSummary(state.wx, { name: place.name, unit: prefs.unit });
  const reg = await navigator.serviceWorker.ready;
  reg.showNotification(s.title, { body: s.body, icon: "icons/icon-192.png", badge: "icons/badge-96.png", tag: "morning-summary" });
});

async function notifyTick() {
  const n = await notifySettings();
  if (!n || !n.enabled || !("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  reg.active?.postMessage("morning-check");
}

/* ---------- Install ---------- */
let installEvent = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvent = e; updateInstallUI(); });
window.addEventListener("appinstalled", () => { installEvent = null; updateInstallUI(); toast("Installed. Bath Weather is on your device."); syncNotifyPlace(); });
function updateInstallUI() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  $("#installBtn").hidden = !installEvent;
  $("#installChip").hidden = !installEvent;
  $("#installHint").textContent = standalone ? "Installed. You're using the app."
    : installEvent ? "Adds Bath Weather to your home screen or Start menu. It opens in its own window and works offline."
    : ios ? "On iPhone or iPad: tap Share, then Add to Home Screen."
    : "Use your browser's menu and look for Install app or Add to Home screen.";
}
async function doInstall() {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice.catch(() => {});
  installEvent = null;
  updateInstallUI();
}
$("#installBtn").addEventListener("click", doInstall);
$("#installChip").addEventListener("click", doInstall);

/* ============ Clock ============ */
let tickCount = 0;
function tick() {
  tickCount++;
  if (!state.wx) return;
  applyTheme();
  renderStatus();
  renderSun();
  if (tickCount % 2 === 0) { renderHero(); updatePhotos(); updateFX(); }
  if (tickCount % 10 === 0) notifyTick();
  if (Date.now() - state.loadedAt > 10 * 60e3 && navigator.onLine !== false) loadAll();
}
setInterval(tick, 30e3);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
window.addEventListener("online", () => loadAll());
window.addEventListener("resize", () => {
  clearTimeout(window._rz);
  window._rz = setTimeout(() => { if (state.wx) { renderDetail(); renderSun(); } if (state.river) renderRiver(); }, 150);
});

/* ============ Start ============ */
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").then(() => notifyTick()).catch(err => console.warn("SW", err));
}
if (!place.bath) {
  $("#brandName").innerHTML = `${esc(place.name)} <em>Weather</em>`;
  $("#homeBtn").hidden = false;
  $("#region").textContent = place.region || "";
  $("#nowDesc").textContent = `Loading the skies over ${place.name}…`;
}
applyTheme();
renderEvents();
renderCredits();
loadEvents();
loadAll();
