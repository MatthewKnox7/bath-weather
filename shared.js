/* Bath Weather: code shared by the page (app.js) and the service worker (sw.js). */
(function (root) {
  "use strict";

  const CODES = {
    0: ["Clear sky", "☀️", "🌙"], 1: ["Mainly clear", "🌤️", "🌙"], 2: ["Partly cloudy", "⛅", "☁️"], 3: ["Overcast", "☁️"],
    45: ["Fog", "🌫️"], 48: ["Freezing fog", "🌫️"],
    51: ["Light drizzle", "🌦️"], 53: ["Drizzle", "🌦️"], 55: ["Heavy drizzle", "🌧️"],
    56: ["Freezing drizzle", "🌧️"], 57: ["Freezing drizzle", "🌧️"],
    61: ["Light rain", "🌦️"], 63: ["Rain", "🌧️"], 65: ["Heavy rain", "🌧️"],
    66: ["Freezing rain", "🌧️"], 67: ["Freezing rain", "🌧️"],
    71: ["Light snow", "🌨️"], 73: ["Snow", "🌨️"], 75: ["Heavy snow", "❄️"], 77: ["Snow grains", "🌨️"],
    80: ["Light showers", "🌦️"], 81: ["Showers", "🌧️"], 82: ["Heavy showers", "🌧️"],
    85: ["Snow showers", "🌨️"], 86: ["Heavy snow showers", "❄️"],
    95: ["Thunderstorm", "⛈️"], 96: ["Thunderstorm with hail", "⛈️"], 99: ["Thunderstorm with hail", "⛈️"]
  };

  function describe(code, isDay = 1) {
    const c = CODES[code] || ["Unknown", "❔"];
    return { text: c[0], icon: (!isDay && c[2]) ? c[2] : c[1] };
  }
  const isSnow = c => (c >= 71 && c <= 77) || c === 85 || c === 86;
  const isRain = c => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;
  const isFog = c => c === 45 || c === 48;

  // One forecast request serves the whole page (and the morning notification).
  // Temperatures come in °C and wind in km/h; the page converts for display.
  function forecastUrl(lat, lon) {
    return "https://api.open-meteo.com/v1/forecast"
      + `?latitude=${(+lat).toFixed(4)}&longitude=${(+lon).toFixed(4)}`
      + "&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day"
      + "&minutely_15=precipitation&forecast_minutely_15=96"
      + "&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,cloud_cover,wind_speed_10m,is_day"
      + "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,uv_index_max,sunrise,sunset,daylight_duration"
      + "&timezone=auto&forecast_days=8";
  }

  // "2026-12-08T16:00" -> "4pm"
  function hourLabel(iso) {
    const h = +iso.slice(11, 13);
    if (h === 0) return "midnight";
    if (h === 12) return "midday";
    return (h % 12) + (h < 12 ? "am" : "pm");
  }

  // A plain-English summary of the rest of today.
  function buildSummary(wx, opts = {}) {
    const d = wx.daily, h = wx.hourly, c = wx.current;
    const T = v => Math.round(opts.unit === "F" ? v * 9 / 5 + 32 : v);
    const today = d.time[0];
    let i0 = h.time.findIndex(t => t.slice(0, 13) === c.time.slice(0, 13));
    if (i0 < 0) i0 = 0;

    const wetAt = i => (h.precipitation_probability[i] ?? 0) >= 50 || (h.precipitation[i] ?? 0) >= 0.3;
    let start = -1, end = -1;
    for (let i = i0; i < h.time.length && h.time[i].startsWith(today); i++) {
      if (wetAt(i)) { if (start < 0) start = i; end = i; }
    }

    const code = d.weather_code[0];
    const w = describe(code);
    const bits = [`High ${T(d.temperature_2m_max[0])}°, low ${T(d.temperature_2m_min[0])}°.`];

    if (start < 0) {
      bits.push(i0 >= 18 ? "Dry for the rest of the evening." : "Staying dry.");
    } else {
      const next = h.time[end + 1];
      const until = (!next || !next.startsWith(today)) ? "for the rest of the day" : `until about ${hourLabel(next)}`;
      const word = isSnow(code) ? "Snow" : "Rain";
      bits.push(start === i0 ? `${word} on and off ${until}.` : `${word} likely from ${hourLabel(h.time[start])} ${until}.`);
      if (!isSnow(code)) bits.push("Take a brolly.");
    }

    const gustMph = (d.wind_gusts_10m_max[0] ?? 0) / 1.609344;
    if (gustMph >= 45) bits.push(`Very windy, with gusts near ${Math.round(gustMph)} mph.`);
    else if (gustMph >= 32) bits.push(`Breezy, with gusts up to ${Math.round(gustMph)} mph.`);

    if (i0 < 11 && d.temperature_2m_min[0] <= 0) bits.push("A frosty start.");
    else if (d.temperature_2m_min[1] !== undefined && d.temperature_2m_min[1] <= 0) bits.push("Frost likely tonight.");
    if ((d.uv_index_max[0] ?? 0) >= 6) bits.push("High UV, so wear suncream if you're out.");

    return {
      title: `${w.icon} ${opts.name || "Bath"}: ${T(d.temperature_2m_max[0])}° and ${w.text.toLowerCase()}`,
      body: bits.join(" "),
      sentence: `${w.text}. ${bits.join(" ")}`
    };
  }

  // A tiny IndexedDB key-value store (the service worker can't use localStorage).
  const KV = (() => {
    let dbp;
    const open = () => dbp || (dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open("bath-weather", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
    const run = (mode, fn) => open().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction("kv", mode);
      const req = fn(tx.objectStore("kv"));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    }));
    return {
      get: key => run("readonly", s => s.get(key)),
      set: (key, value) => run("readwrite", s => s.put(value, key))
    };
  })();

  root.BW = { CODES, describe, isSnow, isRain, isFog, forecastUrl, hourLabel, buildSummary, KV };
})(typeof self !== "undefined" ? self : window);
