#!/usr/bin/env python3
"""Fetch current UK Met Office weather warnings and write data/warnings.json.

Browsers can't read the warnings feeds directly (they don't allow cross-site
requests), so the GitHub Action runs this every 30 minutes and publishes the
result alongside the site. Each warning keeps its map polygons, so the page can
check whether a warning actually covers the town being viewed.

Source: Met Office warnings as published through MeteoAlarm.
Uses only the Python standard library.
"""
import datetime
import json
import pathlib
import sys
import urllib.request

FEED = "https://feeds.meteoalarm.org/api/v1/warnings/feeds-united-kingdom"
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "warnings.json"


def parse_time(value):
    try:
        return datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


def main():
    now = datetime.datetime.now(datetime.timezone.utc)
    request = urllib.request.Request(FEED, headers={"User-Agent": "bath-weather-site/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            feed = json.load(response)
    except Exception as error:  # keep the last good file if the feed is down
        print(f"Warnings feed failed: {error}", file=sys.stderr)
        if OUT.exists():
            return
        feed = {"warnings": []}

    alerts = [w.get("alert", {}) for w in feed.get("warnings", [])]

    # Updates and cancellations reference the alerts they replace: drop those.
    replaced = set()
    for alert in alerts:
        for ref in str(alert.get("references") or "").split():
            parts = ref.split(",")
            if len(parts) >= 2:
                replaced.add(parts[1])

    warnings = []
    for alert in alerts:
        if alert.get("identifier") in replaced or alert.get("msgType") == "Cancel":
            continue
        infos = alert.get("info") or []
        info = next((i for i in infos if str(i.get("language", "")).lower().startswith("en")),
                    infos[0] if infos else None)
        if not info or "Met Office" not in str(info.get("senderName", "")):
            continue
        expires = parse_time(info.get("expires"))
        if expires and expires < now:
            continue

        params = {}
        for p in info.get("parameter") or []:
            params.setdefault(p.get("valueName"), []).append(str(p.get("value", "")))
        level_bits = (params.get("awareness_level") or ["; ; "])[0].split(";")
        type_bits = (params.get("awareness_type") or ["; "])[0].split(";")
        level = level_bits[1].strip().title() if len(level_bits) > 1 else "Yellow"
        kind = type_bits[1].strip().title() if len(type_bits) > 1 else str(info.get("event", "Weather"))

        polygons = []
        for area in info.get("area") or []:
            for poly in area.get("polygon") or []:
                points = []
                for pair in str(poly).split():
                    try:
                        lat, lon = pair.split(",")
                        points.append([round(float(lat), 4), round(float(lon), 4)])
                    except ValueError:
                        continue
                if len(points) >= 3:
                    polygons.append(points)
        if not polygons:
            continue

        warnings.append({
            "level": level,
            "type": kind,
            "event": info.get("event"),
            "headline": info.get("headline"),
            "description": info.get("description"),
            "instruction": info.get("instruction"),
            "impacts": params.get("impacts", []),
            "onset": info.get("onset"),
            "expires": info.get("expires"),
            "web": info.get("web") or "https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings",
            "polygons": polygons,
        })

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "updated": now.isoformat(timespec="seconds"),
        "source": "Met Office via MeteoAlarm",
        "warnings": warnings,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(warnings)} warning(s) to {OUT}")


if __name__ == "__main__":
    main()
