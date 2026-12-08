# Bath Weather

A weather site for Bath, Somerset, that works for any town.

- **Now:** current conditions over photos of Bath matched to the weather (night, festive, rain, mist, snow, sunshine, golden hour), with animated rain, snow, mist, cloud, stars and lightning.
- **Today:** a plain-English summary, and a 15-minute rain timeline for the next 6 hours.
- **Week ahead:** 8 days, with an hourly chart for any day.
- **Sun:** golden hour and blue hour countdown, calculated from the sun's position.
- **Air and pollen:** European Air Quality Index, pollutants, and grass, tree and weed pollen.
- **River:** live level from the nearest Environment Agency gauge (the Avon at Bath), with the typical range and a 24-hour chart.
- **Warnings:** Met Office weather warnings and Environment Agency flood alerts that cover the place you're viewing.
- **What's on in Bath:** upcoming events with their forecast, and kick-off weather for Bath Rugby home games.
- **Other towns:** search any town or use your location. Bath stays the home page.
- **App:** installable, works offline with the last saved forecast, dark mode after sunset, and an optional morning summary notification.

## Updating

- **Events:** edit `data/events.json`. Dates come from published listings, so check them now and then.
- **Warnings:** `scripts/fetch_warnings.py` writes `data/warnings.json`. The GitHub Action in `.github/workflows/deploy.yml` runs it every 30 minutes and republishes the site.
- **After changing files:** bump `VERSION` in `sw.js` so installed copies pick up the change straight away.

## Data sources

- Forecast, air quality, pollen and place search: [Open-Meteo](https://open-meteo.com/)
- Weather warnings: Met Office, via [MeteoAlarm](https://meteoalarm.org/)
- River levels and flood alerts: [Environment Agency](https://environment.data.gov.uk/flood-monitoring/doc/reference), Open Government Licence v3.0
- Photos: Wikimedia Commons; each photographer and licence is credited on the page
