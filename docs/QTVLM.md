# The six cases in qtVlm

qtVlm is a free sailing program with its own router. This guide runs our six real weather cases in it, so that you can compare the arrival times.

**We have not run this ourselves.** The steps come from the qtVlm manual, version 6.1.0 (`https://download.meltemus.com/qtvlm/qtVlm_documentation_en.pdf`). We only checked that our own GRIB reader gets the wind back from the files. If a menu looks different, trust the manual.

## 1. Make the files

From the root of the repo:

```sh
uv run --project weather python tests/fetch_case_weather.py
cargo build --release
uv run --project weather python tests/export_for_qtvlm.py
```

Each case gets a folder in `tests/qtvlm/`:

| File | What it is |
| --- | --- |
| `wind.grb2` | the wind as our own router sees it, with HRRR and ECMWF already joined |
| `course.gpx` | start, marks and finish as waypoints |
| `made-up-trimaran.pol` | the boat. It is not a real one, and has round numbers |

For a real boat, export its `.pol` on the site. No boat has passed our bar of 10 percent yet, but both routers can still be compared on the same table.

| Case | Leaves (UTC) |
| --- | --- |
| miami-nassau | 2026-02-05 18:00 |
| newport-bermuda | 2026-06-19 18:00 |
| los-angeles-honolulu | 2026-07-04 18:00 |
| chicago-mackinac | 2026-07-18 16:00 |
| canary-islands-antigua | 2026-11-22 13:00 |
| caribbean-loop | 2026-12-20 17:00 |

## 2. Set up qtVlm once

1. **Boat:** open Boat, Boat settings, Performance. Press "import a polar" and choose the `.pol` file. Leave all efficiency factors at 100 percent, also the one for night. Use no wave polar and no engine.
2. **Tacks:** our boat loses 30 seconds in each tack and gybe. In qtVlm they cost nothing at first. Check "Manoeuvres" in the boat settings and set 90 percent speed for 1 step, for tacks and for gybes. With steps of 5 minutes that is also 30 seconds.
3. **Step length:** in Configuration, Boat and Instruments, the step ("vacation") should be 5 minutes.

## 3. Run a case

1. Open `wind.grb2` with Data, Slot 1, open. Close all other GRIB files, or qtVlm mixes them in.
2. Import the points of `course.gpx` as POIs.
3. Zoom so that the whole passage is on the screen. qtVlm only sees the coasts that are in view.
4. Create a routing from the start to the finish. Set the start date to the time in the table, in UTC.
5. Check "Avoid coasts". Use no limits for wind, gusts or waves.
6. Run it and write down the hours.

For the loop, make a pathway through all the points in order and route along it. Most of its marks are the middle of an island, and qtVlm cannot sail there. First move each one onto the water, on the outside of the island, so that the island stays on the side that the name says.

Our own time comes from:

```sh
target/release/weather-router route miami-nassau
```

The first number is the time of the boat in our simulator. Compare with that one. The loop does not work in this command yet, because it does not read marks.

## 4. What to expect

Small differences are normal:

- qtVlm uses simpler coastlines (GSHHS) unless you load charts, so it may cut a corner or go around one.
- Our files have a point every 0.05 degree and every hour where HRRR is used, and every 0.25 degree and 3 hours elsewhere. HRRR itself is finer, so near its small features our router sees a little more.
- Between the times and points of the forecast, each program fills in the wind in its own way.

Look closer if the times differ by more than a few percent, or if one program goes another way around. First check the start time and its time zone, then the polar, then the tacks. A route from qtVlm that is clearly faster and clear of land would be a real find. Please keep its GPX file.

If qtVlm refuses the `.pol` file, change its line ends to the Windows kind (CRLF). Its manual does not ask for that, but the guide of Starpath does (`https://www.starpath.com/qtVlm/qtVlm_Cheat_Sheet.pdf`).
