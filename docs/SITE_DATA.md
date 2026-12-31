# Files the scheduled job makes

Some sources do not let web pages read them. `weather-router-wind publish OUT_FOLDER` reads those and writes small files for the site. `.github/workflows/weather.yml` runs it every 3 hours and puts the files in `data/` next to the site.

To have them on your own computer, run this in `weather/`:

```
uv run weather-router-wind publish ../web/public/data
```

All times are in seconds since 1970, UTC.

## status.json

```json
{
  "observations": { "newest_data_unix_s": 1798704000, "problem": null },
  "lake_waves": {
    "newest_data_unix_s": 1798614000, "problem": "DownloadError: ...",
    "areas": { "erie": { "south_deg": 41.2, "west_deg": -83.6, "north_deg": 43.0, "east_deg": -78.8 } }
  }
}
```

- `newest_data_unix_s` is the newest hour with a reading, or the start of the wave model run. The site shows how old it is.
- A `problem` with a time means that the data is older or has gaps. If NOAA's lake waves cannot be read, the ones on the site stay for up to 48 hours.
- Without a time there is no file, and `problem` says why. The other files are still written.
- `areas` has only the lakes with a file. A lake that is covered with ice has none.
- If the job itself stops, these files stay as they were and only get older. So the page has to work out their age from its own clock.
- GitHub stops scheduled jobs in a public repo after 60 days without a commit. Then the data gets old, and the owner has to switch the job on again on the Actions page.

## observations.json

```json
{
  "first_hour_unix_s": 1798534800,
  "stations": [
    { "id": "44013", "name": "BOSTON 16 NM East of Boston, MA", "lat_deg": 42.346, "lon_deg": -70.651,
      "anemometer_height_m": 3.2, "speed_kn": [21.6, null], "from_deg": [310, null] }
  ],
  "left_out": [ { "id": "SBLM4", "reason": "its reading never changes" } ]
}
```

- Both lists have one value for each of 48 hours in a row, starting at `first_hour_unix_s`. Each is the reading nearest to the full hour, at most 15 minutes from it, or null.
- The speed is brought to 10 m with the log profile for neutral air over water, `speed * ln(10 / 0.0001) / ln(height / 0.0001)`. At three buoys this is within 0.5 percent of NDBC's own wind at 10 m.
- The direction is where the wind comes from, in degrees from true north. It is null in a calm, and at stations that measure no direction.
- It has every station of NDBC, which includes NOAA's tide stations (CO-OPS), Canada and some of Europe.
- Stations are left out if NDBC gives no height for the wind sensor, if that height is over 60 m, or if 12 readings in a row or more were the same.
- NDBC has files with all stations for the last 24 hours only. The day before is taken from the file that is on the site. The first file, and the first one after a failure, has one day.

## lake-waves/

`superior.wind`, `michigan.wind`, `huron.wind`, `erie.wind` and `ontario.wind` are wave files as described in [WIND_FILE.md](WIND_FILE.md), from NOAA's lake wave model (GLWU) at 2.5 km. They are hourly for 48 hours and then every 3 hours up to 120. Lake St. Clair is in the file of Lake Erie. The areas overlap, so for the Straits of Mackinac load both Michigan and Huron. On flat water the arrow has length 0.
