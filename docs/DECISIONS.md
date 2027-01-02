# Decisions

Each choice, with one line on why.

## Corrections to the first plan (December 31, 2026)

- RRFS files are read from `noaa-rrfs-ops-pds` and Open-Meteo. The bucket in the plan, `noaa-rrfs-pds`, only holds old test runs.
- RRFS at 3 km and hourly covers the mainland US and Alaska. It also reaches Nassau. The southern Bahamas and the Caribbean get the 13 km grid, because Open-Meteo does not carry NOAA's 2.5 km files for Puerto Rico and Hawaii. The site says so there.
- RRFS has no wind at Barbados, so ECMWF is used there.
- HRRR files go back to 2014, but forecasts were 15 to 18 hours long until July 2018 and reached 48 hours in December 2020. Backtests of long passages start after that.
- OpenStreetMap land polygons count the Great Lakes as land. The lakes, tidal rivers and lagoons are cut out before any routing check.
- The Chicago to Mackinac results page blocks scripts, so no script reads it. The times of 2018, 2024, 2025 and 2026 were copied through a normal browser. Other races publish files that a script may read.
- YB Tracking forbids scripts and any use for testing software without written permission. No race tracks are taken from it, so boat tables are checked on elapsed times only, not on speed against wind angle.

## Weather

- The browser reads wind straight from the Open-Meteo bucket. It works in Chromium, Firefox and WebKit and needs no scheduled job.
- Wind comes from the `data_run` folder, where one file holds every hour of one variable. Reading the same HRRR area from the hourly files in `data_spatial` cost about 3 times more per forecast hour, with the same block size.
- Forecast hours are matched by the time written in each file, never by position. Gust files have no hour 0, so counting would put every gust an hour off.
- Gusts of HRRR and RRFS are raised to at least 1.3 times the wind when the file is packed, because they are for one moment and too low over water. The engine and the page see the same number. The wind itself stays as it is, and gusts never change the speed of the boat.
- HRRR wind from Open-Meteo is still turned to its own map grid and is rotated here. RRFS from Open-Meteo is already true north and is left alone.
- The backup for ECMWF wind is ECMWF's own open data from the Google copy. The plan named the 0.1 degree files. We use 0.25 degree, because it arrives 2 hours sooner and is about a fifth of the size. The Amazon copy refused most requests when tested.
- ECMWF runs from 06 and 18 UTC stop at 144 hours, so longer crossings use the 00 and 12 UTC runs.
- Open-Meteo sometimes uploads a finished run again. Every piece we read is checked against the version tag of the file (its ETag), so two versions are never mixed.
- The site corrects two steady habits of HRRR (`web/src/weather/habits.ts`, with the numbers of `weather/corrections/hrrr.json`): on the Great Lakes the wind is turned by -8.4 degrees, and on the West Coast its speed is multiplied by 0.936. Only these two passed the test on new data in `docs/BACKTEST.md`, in 5 of 5 weeks, and that test was on Lake Michigan and from San Francisco to Santa Barbara only. The turn that was learned for the West Coast was not tested, so it stays out, like every other region and model.
- So that the wind does not jump, the correction grows from nothing at hour 0 to all of it at hour 6, and fades to nothing over the last 30 nm inside the edge of a region. Both numbers are our own choice. San Diego is 14 nm inside the east edge, so it gets about half. Where HRRR ends and the next model begins, the engine fades from the corrected wind to the raw wind of that model.
- The raised gusts use the corrected wind. The model's own gusts stay, because no station was compared with them. The switch is on at first, the route shows both winds where they differ, and the comparison with buoys and the backtest read raw wind.
- RRFS has only about 4.6 months of old forecasts, so it cannot get a yearly correction yet.
- The ensemble comes from dynamical.org, read in the browser only when asked for, because an ocean crossing can cost about 190 MB.
- Measured wind comes from NDBC through a scheduled job, since NDBC does not let other websites read it.
- Measured wind is brought to 10 meters with a log profile and a roughness of 0.0001 m. That is within 0.5 percent of the heights NDBC corrects itself.
- The site, the map and the scheduled weather data are published together. GitHub Pages takes one package at a time, and a page cannot read the files of a GitHub release.
- A storm closes its forecast cone and its gale wind areas for the whole passage, because closed areas in the engine have no times. That often closes more water than needed. After 72 hours it can close too little: the forecast then gives only the cone, and strong wind reaches well outside a cone.
- If the storm map is empty while a storm advisory is less than 9 hours old, the site says that storms are not known.
- The check of the models against stations is shown as information. It never changes a forecast.
- Warnings, storms and thunderstorms are looked up again every 10 minutes while the page can be seen. If a look-up fails, the old ones stay with their time. For a day sail without a destination they are checked at places all over the area, none more than 10 miles from the next, and not along lines.
- On a phone the chart comes before the logbook, because the logbook is several screens long and hid it. So that no danger is out of sight, one box above the chart has the worst danger and, in a few words, whether the answer is out of date and what was not checked.
- Day sail uses the loaded table, because its sail limits are the manual's for cruisers.
- The route in the GPX file has more points than the log. Legs that would cross land or a closed area as straight lines are split at the track point furthest from them. The log keeps its few average headings and says so.
- Offshore gale and storm warnings are read from the offshore text forecasts. The NWS alerts feed leaves them out and gives no hint that it does.

## Current

- NOAA's coastal models come first where they cover the water. Everywhere else the global Copernicus current is read through Open-Meteo.
- RTOFS is not the main ocean current as first planned. Its global surface files cannot be read by a web page, and it showed no tide where another model had almost 2 m/s.
- The plan asked for optional Copernicus keys. They are left out, because Open-Meteo offers the same surface current without an account.
- NOAA plans to replace its Chesapeake, Delaware, New York and Gulf of Maine models with one called NECOFS, with no date yet. The global current is the fallback if those files stop.
- The browser reads NOAA's current with a small table of byte positions instead of an HDF5 library. The files are not compressed, `h5wasm` would add about 1 MB to the site after compression, and `jsfive` needs the whole file, up to 1.7 GB.
- Waves come from ECMWF. On the Great Lakes a scheduled job brings NOAA's lake waves (GLWU), because ECMWF was 0.4 m too low there when it mattered, and ECMWF is the fallback. GFS-Wave would only add wind waves and swell apart, which nothing uses yet, and it has no lakes or bays.

## Code and license

- The repo is under GPL-2.0. The site ships the stable Open-Meteo file reader, which is GPL-2.0 only. A test version under MIT exists, and moving to it is worth another look once it is a normal release.
- Libraries that are only under Apache-2.0 are not shipped with the site, because that license does not fit with GPL-2.0. This rules out the Rust `geo` crate, which pulls in `approx`.
- TypeScript stays at 6.0.3. The ESLint TypeScript rules do not support version 7 yet.
- Node 26 is used, the current long term release. Node 20 stopped getting fixes in April 2026.
- Weather files are compressed with gzip, because every current browser can unpack it without extra code. Chrome cannot do that with brotli or zstd.

## Routing

- Offshore steps go up to 1 hour. The plan said 30 minutes. Four passages on real weather came out within 0.4 percent of the same search with steps and cells half that size, and the longest ones took a third of the time.
- There are two passes, not three. On 134 made up winds, two passes with smaller cells were closer to a second solver than three passes, and took 20 percent less time.
- Steps get short at both ends and in the narrows on the way, not along every coast. Short steps along all of Lake Michigan took 6 times as long, and the route was no better.
- Points in one cell are compared by time sailed plus a guess of the time to go, not by distance. ROUTING.md explains why.
- Taking the guess from the heading the boat sailed was tried and dropped. It put 15 of the 134 winds more than 1 percent off instead of 4.
- Learning that guess from the backward pass was tried and dropped. It was a little better on one passage and worse on three.
- From 500 miles on, the page shows the route of a quick search while the full one runs, and marks it as the first answer. A shorter way is done before anyone could read it.
- A start or a finish on land is moved to the water. A mark is not, because it can be an island, and the boat then passes all of it on the chosen side. Some islands in the list of places have their point on the water, and the page says that the boat then passes only that point.
- Water that is too shallow counts as land, so nothing in the engine had to change. The land is put into the files of shallow water when they are made, and not in the browser. Without that a boat could start in the middle of Toronto, because NOAA's charts end there.
- There are three depths, 3, 6 and 12 feet, and off. They are where areas on NOAA's charts begin, so nothing has to be guessed in between. Three feet are there because the main hulls of the trimarans here draw less than 2 feet with the board up. That is the hull alone: where a drawing shows the rudder in the water, it reaches 0.85 to 1.09 meters deep (2.8 to 3.6 feet), and has to come up too where it would touch. Of the water closed at 6 feet, 3 feet opens 36 percent between Key West and Marathon and 27 percent in Biscayne Bay. Around Key West itself it is 10 percent. Of what stays closed there, 48 percent is charted as 0 to 6 feet, and then nobody knows more, 36 percent are flats that dry at low water, and 15 percent is charted as 0 to 3 feet. In Nantucket Sound it is 1 percent, because most charts there only say 0 to 2 meters. The drafts of the boat with its board up and down stand next to them, and the sailor chooses. The page never goes back to a smaller depth by itself.
- If the chosen depth is less than the draft with the board down, the page says that the board has to be partly up, and that the speeds are for the board down. We have no speeds for a board that is partly up, so there is no number for how much slower the boat is.
- A fixed keel cannot come up. If the chosen depth is less than its draft, the page does not speak of a board. It says as an alarm, above the chart and in the logbook, that the boat can run aground in water that the route allows, and to choose 12 feet. That leaves 1.47 meters under the J/109 and 1.40 under the First 36.7 at low water without waves. The page does not choose the depth by itself, because it is off until the sailor accepts what it can and cannot do.
- Passage needs a limit for wind, gusts and waves, and Departure and Day sail for wind and gusts. If no source gives one, the field is empty and the page asks the sailor first, because a number of ours would look like one of the builder. The J/109 has only a wind limit, where its manual puts in the second reef. The First 36.7 has none.
- With the depth off, a start or finish on land goes to the nearest open water, and the page says how far that is. A town can have water on two sides, so there is no better rule that is also simple.
- With a depth, the page looks for deep water that is the same water as that nearest open water. The way there is at most half a mile, or 1.2 times as long as the straight line, and the straight line crosses less than 0.05 miles of land. The length of the way alone is not enough: next to an inlet, the sea behind a barrier island is near too. Only if the way is as short as the straight line does the land on that line not count, as along the shore at Babylon in New York. If the nearest water that is deep enough is another water, the page tries the nearest that is deep enough for the next greater depth, up to 1.25 miles away. That water is also deep enough here. Without it, Marathon in the Florida Keys would not stay on its side at 3 feet.
- If there is none, it matters what the sailor gave. A position, typed or clicked, says where the boat is. It is not moved across land, and the page refuses it and says what helps. There is one exception. Our map has closed many marinas and some narrow waterways, so a position on water that the map shows no way out of goes to the nearest open water if that is at most half a mile away, and is refused if it is further. A name only stands for a town. It gets the nearest water of that depth, and a warning in bold under the fields and on the answer: the way there from the harbor is not in the route. The same warning always stands there when a name or a position was on water and the map shows no way over water to the place it was moved to, however near that is. For one on land or on a dock there is no such way to look for, so the page only says how far it was moved. That can be to the wrong side: Bahia Mar in Fort Lauderdale is land on our map, and its nearest water is the ocean.
- Water that leads 4 miles away can still be a pool that no boat can leave, as at St. Petersburg and Sarasota in Florida with 6 feet. If there is no way over water between the start and the finish, both get a second choice by the same rules: water that leads 10 miles away. This is not the first choice, because a bay can be shorter than that. If the second choice leads to no route either, the page goes back to the first one and says that there is no way.
- `web/src/page/harbors.test.ts` checks the starts at 140 well known harbors on the real map, and says why some get that warning at 6 feet. GitHub has no map files when it runs the tests, so the file is skipped there. Run it on your own computer before a release.
- A chart coarser than 1:150,000 does not count as a check. NOAA made those for sailing outside the reefs and shoals. The route still keeps out of the shallow water on them.
- For the many quick routes of the departure table and the ensemble the page keeps only the bends of each track. Such a line is at most about 20 meters off, so it can cut a corner of land or shallow water by that much where the boat does not. The engine checks the whole track.
- The banks of the Bahamas and the Caribbean only give a warning. Their depths are from GEBCO, which is too coarse near shore to find a way.
- Next to the full search, the page also tries the straight way, and takes it if it is clearly faster and nothing speaks against it. Between 35 N 74 W and Bermuda the full search once took 1h08 longer than the straight way. Near patchy calms the search is only good to about an hour, so this can also be chance, and the page says so.
- The many small weather reads are not joined into larger ones. Joining those that are close together would cut 3,600 requests to 100, but more than double the download.

## Look

- The wind is shaded from the start, in flat steps at 10, 15, 20, 25, 30, 40 and 50 knots. Under 10 knots the water keeps its color. Everybody gets the shading once, also those who were here while it was off at first. The page had saved "off" for all of them without asking, so the setting has a new name. Who turns it off after that keeps it off.
- By day the steps go from blue over green and yellow to red and violet, as on most wind charts, and each is darker than the one before, so that they can be told apart without seeing colors. The number of each step stands on its edge.
- The edges between the steps follow a smooth curve through the values of the forecast. At each point of its grid the color is exactly the step of its value, and the curve never goes above or below the points around it, so the chart shows no wind that the forecast does not have.
- Around the wind of the route the chart shows coarser wind of the same forecast, loaded after the route is done, so that the route does not wait for it. It is only to look at: no route uses it. The two fade into each other over 30 nautical miles, as the models do in the engine.
- Where there is no forecast the water is gray with a dashed edge. Without that it would look like calm.
- The small graph above the time slider has the wind along the route, in the same steps as the chart, and the gusts as a dashed line. Where the gusts are not known the line has a gap. On paper the graph keeps the width it has on the screen, or is made smaller as a whole, so that it stays under its hours.
- The box that says that depth and bridges were not checked stands at the end of the logbook, under the GPX button, where a route is taken on board. It stays at the top when the sailor asked for a least depth and it could not be checked.
- Shallow water is a dim gray at night. Brown looked like the wind of 30 knots to color blind people. It is not blue, because blue light spoils night vision.
- The boat on the chart and next to its name is its own outline from above. Length, beam, and the length and spacing of the floats come from the specs. The rest is estimated and the same for all trimarans: the main hull is 16 percent of the length wide, and the beams and the cockpit stand where they do on a folding trimaran. All boats are drawn equally long, so the icon says nothing about the size, and the outline is not to the scale of the chart.

## Libraries

- Rust `flate2` unpacks the wind files, `serde` and `serde_json` read their headers, and `thiserror` writes the error messages without repeated code.
- Rust `rstar` finds the coastline near a leg, and `rustc-hash` makes the lookups of cells several times faster than the standard hash.
- Python `eccodes` and `eccodeslib` decode the weather files. The first is the Python side and the second is the C library it needs. `numpy` holds the grids.
- The Python downloads use the standard library, since range requests are all they need.
- The browser uses three names of the same weather bucket at once and skips its own cache. A browser opens at most 6 connections per name, and a forecast takes hundreds of small reads. This cut 48 hours of HRRR for Lake Michigan from 9.6 to 3.6 seconds.
- The site reads only the exact bytes it needs. Whole rows are faster on a very fast line but use 12 times more data.
- The ensemble is unpacked with `zstddec` (MIT and BSD-3-Clause, 29 KB). `icechunk-js` needs `flatbuffers`, which is only under Apache-2.0, and the plain JavaScript `fzstd` took 13 times longer.
- `@openmeteo/file-reader` unpacks the weather files in the browser. Vitest runs the tests, and ESLint and Prettier check the code.
- `@fontsource/b612` (OFL-1.1, 34 KB for the two weights in use) has the font of the page as files, because the page may not ask a font server.
- `d3-contour` (ISC, 4 KB) turns the grid of wind speeds into the flat shapes of the wind shading, because holes and edges of the forecast are hard to get right by hand. `@types/d3-contour` (MIT) has its types and is not shipped.
- `npm run example` makes the example of the first visit with the real planner, so nobody writes its numbers by hand. It is run again when the format of a route changes. The trip is Palm Beach to Hope Town in the Bahamas, around a mark at the southern tip of Abaco, so that it stays in deep water. The mark goes away when the sailor changes the start or the finish.
- `playwright-core` (Apache-2.0) opens the site in Chromium, so that `npm run pictures` can make the pictures of the README from the real page. It is a development package and is not shipped.
- `@photostructure/tz-lookup` (CC0, 29 KB) finds the time zone of a point clicked on the chart. It is rough, and near borders it can give the zone of the neighbor, so places from the list use the zone that GeoNames has. `geo-tz` is exact but takes 74 MB.
- Map: `shapely` cuts, joins and simplifies the coast. It can put every point on a fixed grid, so tiles next to each other fit without gaps.
- Map: `pyogrio` reads the land polygons and the NOAA charts, because it brings a reader for both formats and needs nothing installed on the system.
- Map: `osmium` reads the OpenStreetMap extracts piece by piece. They are 10 GB and do not fit in memory.
- Map: `tippecanoe` cuts the land into map tiles for every zoom, and leaves out detail that is too small to see.
- Map: `pmtiles` packs all map tiles into one file, which the page reads in parts from a plain web server.
- Map: `mapbox-vector-tile` opens the Protomaps tiles, so that only names, lakes and borders are kept.
- Map: `fontnik` turns the B612 font into the glyph files that MapLibre needs. It only runs during the build.
- `omfiles` (GPL-2.0) reads the long series of past wind from Open-Meteo in Python. It is their own reader for their own format.
- `icechunk` (Apache-2.0) and `zarr` (MIT) read old HRRR forecasts from dynamical.org in Python. They only run on our side and are not part of the site. The archive is in that format, and NOAA's own files would take 300 MB a passage instead of 40.

## Backtest

- Past forecasts are downloaded in Node with the code of the site itself (`backtest/fetchForecasts.ts`), so that the test uses exactly the wind that the site would have used. Writing that a second time in Python could differ without anybody noticing.
- What really came is read in Python, because the site has no code for the long series.
- Older days start in September 2024, so that every season comes twice and all weather fits in 8 GB.
