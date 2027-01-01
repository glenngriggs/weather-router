# Wind file format, version 1

One file holds the wind of one model run, cropped to the area of a passage. The browser and the Python tools write these files. Only the Rust engine reads them.

Values stay on the model's own grid. The writer does not move or smooth anything, and it turns or scales the wind only to take out two steady habits of HRRR, if the sailor has not switched that off (`docs/DECISIONS.md`). The engine does the map projection, the turn to true north and all interpolation, so that math exists in one place.

## Layout

| Bytes | Content |
| --- | --- |
| 0 to 3 | the letters `WIND` |
| 4 | format version, now 1 |
| 5 to the end | one gzip stream |

The unpacked stream holds, in this order:

1. The header length in bytes, as a 32 bit unsigned integer, little endian.
2. The header, as UTF-8 JSON.
3. The values, as 16 bit signed integers, little endian. The order is variable, then time, then row, then column, with the column changing fastest.

A real value is `integer * scale + offset`. The integer -32768 means the value is missing.

## Header

```json
{
  "model": "HRRR",
  "source": "https://openmeteo.s3.amazonaws.com/data_run/ncep_hrrr_conus/2026/12/30/1800Z/",
  "run_time_unix_s": 1798653600,
  "model_last_time_unix_s": 1798826400,
  "valid_times_unix_s": [1798653600, 1798657200],
  "wind_axes": "grid",
  "grid": { "kind": "lambert", "...": "see below" },
  "variables": [
    { "name": "wind_u", "units": "m/s", "scale": 0.01, "offset": 0 },
    { "name": "wind_v", "units": "m/s", "scale": 0.01, "offset": 0 },
    { "name": "gust", "units": "m/s", "scale": 0.01, "offset": 0 }
  ]
}
```

- `model` is one of `HRRR`, `RRFS`, `RRFS 13 km`, `ECMWF`, `GFS`, `AIFS` or `ECMWF ensemble`. Files with current or waves carry the name of their own model.
- `model_last_time_unix_s` is the last hour of the whole model run, even if the file stops earlier. The engine fades to the next model near the end of the run, not near the end of the file.
- A file of past wind, made with `weather-router-wind past`, takes hour 0 of a new HRRR run for every hour. Its run time is its first hour, and the last hour of the model is its last hour.
- `valid_times_unix_s` must rise. All variables share it. If a variable has no value for a time, such as a gust at hour 0, its values are missing there.
- `wind_axes` is `grid` when u and v follow the model's own map grid, and `true_north` when u points east and v points north.
- `wind_u` and `wind_v` are required and say where the wind goes. A point without wind must be without it at every time and in both variables. `gust` may be left out.
- Gusts mean different things. In HRRR and RRFS the gust is for that moment, and the site writes at least 1.3 times the wind instead. In ECMWF it is the peak over the last 1, 3 or 6 hours. The engine takes the larger of the two values around a time, so it never picks the lower one. The backup ECMWF files have a step every 3 hours up to hour 90, but their gust covers only the last hour of each step. Gusts in the other two hours are not in those files.

## Grids

Every grid describes the whole model grid first, then the part that is in the file. The engine needs both, because it fades to the next model near the edge of the model, not near the edge of the crop.

Row 0 is the row at `first_lat_deg` and column 0 is the column at `first_lon_deg`. Longitudes may be written from -180 to 180 or from 0 to 360.

The crop has `first_row`, `first_column`, `rows` and `columns`, counted from 0 on the whole grid.

`lat_lon` is a plain grid. The latitude step can be negative. If `wraps` is true, the last column is next to the first, and a crop may run past the last column.

```json
{ "kind": "lat_lon",
  "first_lat_deg": 90, "lat_step_deg": -0.25, "first_lon_deg": -180, "lon_step_deg": 0.25,
  "model_rows": 721, "model_columns": 1440, "wraps": true,
  "crop": { "first_row": 160, "first_column": 360, "rows": 40, "columns": 60 } }
```

`rotated_lat_lon` is a plain grid around a moved pole. The south pole of the grid sits at the given point.

```json
{ "kind": "rotated_lat_lon",
  "south_pole_lat_deg": -35, "south_pole_lon_deg": 247,
  "first_lat_deg": -36.9303, "lat_step_deg": 0.1083, "first_lon_deg": -61, "lon_step_deg": 0.1083,
  "model_rows": 683, "model_columns": 1127, "crop": { "...": "as above" } }
```

`lambert` is a cone map that touches the earth along one latitude. The earth is a ball with the given radius.

```json
{ "kind": "lambert",
  "earth_radius_m": 6371229, "tangent_lat_deg": 38.5, "central_lon_deg": -97.5,
  "first_lat_deg": 21.138123, "first_lon_deg": -122.719528, "step_m": 3000,
  "model_rows": 1059, "model_columns": 1799, "crop": { "...": "as above" } }
```

`reduced_gaussian` has fewer points in rows near the poles. Rows run from north to south and points run east from longitude 0. The real rows sit at Gaussian latitudes. The engine spaces them evenly, 180 / (2N + 0.5) degrees apart, which is off by at most 0.0011 degrees for N = 1280. The number N gives 2N rows. Row `r` of the northern half, counted from 0, has `20 + 4r` points, and the southern half mirrors it. Each cropped row has its own first point and count, so there is a list instead of a crop. A row may run past its last point, which continues at its first.

```json
{ "kind": "reduced_gaussian", "n": 1280, "first_row": 620,
  "row_crops": [ { "first_point": 1880, "points": 27 }, { "first_point": 1883, "points": 27 } ] }
```

## Current

A file with current has the same form. It has the variables `current_u` and `current_v`, going east and north, instead of wind, and `wind_axes` is always `true_north`. A point on land has no value. Between a point on land and one on the water only the one on the water counts. The engine refuses a current above 15 m/s and an hour without any current.

The browser makes two kinds. They are handed over with the best one first, and at each place the engine takes the first that has a value.

| Model | Grid | Hours |
| --- | --- | --- |
| NOAA coastal and Great Lakes models (OFS) | `lat_lon` without `wraps`, 0.0025 to 0.04 degrees, scale 0.001 | every hour, or every second or third if more would be over 40 MB for the passage. Three of the models have only every third hour. Runs end after 48, 72 or 120 hours |
| Global current from Copernicus | `lat_lon`, 1/12 degree, or every third point of it for an ocean | every hour, from one day before the run to 239 hours after it |

NOAA's files are HDF5, but nothing in them is compressed and all files of one model have the same layout. `web/src/water/coastalModels.json` lists where the surface current sits in each, so the browser reads those bytes without an HDF5 library. It checks the length of every file and the time written in it first. When NOAA changes a layout, that model is left out with a notice until `make_coastal_models.py` has been run again.

## Waves

A file with waves has four variables, and `wind_axes` is always `true_north`:

| Name | Units | Meaning |
| --- | --- | --- |
| `wave_height` | m | significant height, the average of the highest third |
| `wave_period` | s | peak period, the time between crests of the strongest waves |
| `wave_east`, `wave_north` | m | the height times the direction the waves travel to |

ECMWF and NOAA both give the direction waves come from, so the writer turns it around. We checked this on December 31, 2026, one day ahead over the North Atlantic: where NOAA had more than 10 m/s of wind, the waves in our file ran within 90 degrees of the way the wind blew at 99 percent of 524 points.

The files come from ECMWF on its 9 km grid, or on its 0.25 degree grid for an ocean. A point on land has no value in any of the four.

ECMWF has waves on all five Great Lakes. We compared them with NOAA's lake model (GLWU) for the runs of December 31, 2026, at 70,600 points and hours. Heights went up and down together (correlation 0.87) and were 0.22 m apart on average. Where NOAA had more than 1 m, ECMWF was 0.39 m lower on average, so the site says that lake waves can be rougher. That was one run in winter.

## Checks

The engine refuses a file with a wrong start, an unknown version, times that do not rise or run past the end of the model run, a missing wind variable, unknown units, a scale that is not above 0, a value above 150 m/s, a crop with fewer than 2 rows or columns or one that does not fit on its grid, wind that is missing only part of the time, or a number of values that does not match the header. It says which one it was.
