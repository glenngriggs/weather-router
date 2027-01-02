# Weather router

A free web page that finds the fastest route for a sailboat through the forecast wind, waves and current. It was made for light trimarans first.

[Open the weather router](https://glenngriggs.github.io/weather-router/)

![The page with a route from Chicago to Mackinac Island. The chart on the left shows the track over Lake Michigan with wind barbs. The logbook on the right shows the arrival time, the worst wind and a table of other routes.](docs/images/race.webp)

## What it does

You give it a start, a finish, a boat and a time to leave. It reads the newest forecasts, tries the useful courses for every stretch of the way, and draws the fastest route that stays off the land on its map. Next to it you see when you arrive, how strong the wind gets and where, when to change sails, when to turn the bow through the wind (tack) or the stern (gybe), and the official US warnings on the way. It also shows how much the answer changes with another forecast, with more or less wind, or with a slower boat. The track can be saved as a GPX file for a chart plotter. It all runs in your browser. There is no account, and your settings stay on your computer.

Use it to plan, not to navigate. It can keep out of charted shallows in US waters, but check every route on a proper chart before you go.

## How to use it

1. Type a start and a finish, or click on the chart. Choose your boat.
2. Choose a mode and a time to leave.
3. Press Route. Drag the slider under the chart to see the boat and the wind at any hour.
4. Read the warnings and notices in the logbook. Then check every leg on a proper chart.

There are four modes.

Race looks for the fastest way and has no limits, so look at the worst wind yourself. You can add marks to round and areas to keep out of. The picture at the top is a Race.

Passage keeps to limits for wind, gusts and waves. Where the owner's manual of the boat gives one, it is filled in. You set the others.

![Passage from Miami to Nassau. The limits stand under the trip, and the chart shows the route across the Gulf Stream and the Bahamas banks.](docs/images/passage.webp)

Departure tries many times to leave and puts them in a table, so you can pick one.

![Departure from Annapolis to Solomons. A table lists the times to leave, with the arrival, the strongest wind and the limits for each.](docs/images/departure.webp)

Day sail shows how far you can go and still be back in time. If you fill in a place, it plans the way there and back.

![Day sail from Newport, Rhode Island. A line on the chart shows how far the boat gets and is still back in time.](docs/images/day-sail.webp)

## How it works

![Diagram. Wind, waves and current, boat speeds, the coast, and warnings and storms go into your browser. There a search finds a route, a simulator checks it, and the page shows the route.](docs/images/diagram.webp)

### Wind

The page reads the forecasts itself, and only for the area of your trip. In US waters it starts with HRRR, a model of the US weather service with a point every 3 km, which looks 48 hours ahead. Then comes their newer model, RRFS, which looks 84 hours ahead, and after that the European model, ECMWF, which goes up to 15 days. Away from the US the wind comes from ECMWF, and around the Caribbean from RRFS on a coarser grid first. HRRR has two steady habits, which we learned from past years and tested again on autumn 2026: on the Great Lakes its wind is turned a little too far clockwise, and on the West Coast it is a little too strong. The page corrects both, shows the raw wind next to it, and has a switch to turn this off. If you ask for it, the page also tries the route in the 51 forecasts of the ECMWF ensemble. That shows how sure the arrival time is. For an ocean crossing this can be a download of about 190 MB.

### Boat speeds

Boat speeds are worked out from each boat's published specs and checked against public race results where we could find enough. We do not use ORC data or handicap ratings, so real boats may be faster or slower. For each wind speed and angle, a model looks for the speed at which the pull of the sails equals the drag of the boat. The result is a polar, a chart of boat speed by wind angle. This one is the F-27 at racing weight, and each line is one wind speed. The sharp notches come from the model, which takes sails down at a fixed limit. A real boat has no such steps. [docs/BOATS.md](docs/BOATS.md) has the details.

<img src="docs/images/polar.webp" width="420" alt="Polar of the F-27 with four curves, for 6, 10, 16 and 25 knots of wind. The angle to the wind runs from 50 to 180 degrees, and rings mark the boat speed every 5 knots.">

### Routing

The router works with isochrones, which are lines of equal time. From every point the boat can reach, it tries all useful courses for a short step and keeps the best new points. It repeats this until one of them gets to the finish. A first pass does this roughly, and a second one looks closely at the part that can still win. Then a separate simulator sails the route minute by minute, and the arrival time on the page comes from that. [docs/ROUTING.md](docs/ROUTING.md) tells the whole story.

This is an F-27 that leaves Newport, Rhode Island. The lines show how far it can get in 1 to 5 hours, in the forecast of the day when the picture was made.

![Chart of the water south of Newport with five lines around the start, one for each hour. They are further apart where the boat is faster, and bend around islands and headlands.](docs/images/isochrones.webp)

## How accurate it is

### Against races

We took public race results, sent the same type of boat around the same course in the wind of that day, and compared the times. That wind comes from the archive of the models, corrected with buoys where there were any. Real crews do not find the best route, so one number for each boat, how much of its table they reach, was set from the other races first. No boat passes our bar. To pass, the predicted times have to be within 10 percent on average.

| Boat | Races | Average error of the time |
| --- | --- | --- |
| F-27 | 18 | 14.1% |
| F-28R | 19 | 16.2% |
| F-31R | 31 | 16.9% |
| First 36.7 | 74 | 14.2% |
| J/109 | 74 | 11.0% |

![Dot chart of all races of these five boats. More than half of the trimaran races lie outside the band of 10 percent around the middle race.](docs/images/races.webp)

Each dot is one race. At 1 the real boat took as long as the table says, and to the right of it longer.

What you should know about these numbers:

- We only have elapsed times. We have no race tracks, so we cannot tell a wrong speed at one wind angle from a crew that sailed badly.
- Most results are from the Salish Sea, the waters around Seattle and Vancouver, where tide, hills and light wind make the real conditions hard to know. In other waters the two monohulls are within 8 percent, and the trimarans are not.
- The trimarans do worse against their tables when there is more than 6 knots of wind. We do not know why.
- There are few boats behind these numbers. One boat sailed 15 of the 19 F-28R races.
- These times were worked out with the wind of the day itself. With a forecast some days ahead the error is larger.
- Near patches of calm an arrival is only good to about an hour, even if the forecast is right.

### Against old forecasts

The next test asks how wrong the arrival time would have been if you had used the router on a past day. It plans on the forecast of that day and then sails in the wind that came. It covers five weeks of autumn 2026 and four boats: 24 days on each trip, and 14 on the Caribbean loop.

| Trip | Leaving after the forecast | Average error of the time | Within 10 percent |
| --- | --- | --- | --- |
| Chicago to Mackinac, about 36 hours | right away | 2 to 3 hours | 75 to 83% of trips |
| | 1 day | 3 to 4 hours | 59 to 77% |
| | 2 days | 3 to 4 hours | 57 to 67% |
| Marblehead to Halifax, about 38 hours | right away | 2 to 2.3 hours | 85 to 89% |
| | 1 day | 1.9 to 2.1 hours | 85 to 92% |
| | 2 days | 2 to 2.7 hours | 71 to 85% |
| Newport to Bermuda, about 64 hours | right away | 3.6 to 4.3 hours | 84 to 88% |
| | 1 day | 6.6 to 8.2 hours | 55 to 68% |
| | 2 days | 5.8 to 6.1 hours | 68 to 73% |
| Miami to Nassau, about 23 hours | right away | 2.5 to 3.3 hours | 41 to 60% |
| | 1 day | 2.3 to 3.5 hours | 42 to 60% |
| | 2 days | 3 to 4.3 hours | 41 to 61% |
| San Francisco to Santa Barbara, about 39 hours | right away | 4.1 to 6.7 hours | 48 to 58% |
| | 1 day | 4.2 to 6.6 hours | 49 to 54% |
| | 2 days | 3.3 to 5.1 hours | 53 to 72% |
| Caribbean loop from Antigua, about 73 hours | right away | 3.2 to 3.3 hours | 91% |
| Los Angeles to Honolulu, about 10 days | right away | 14 to 16 hours | 76 to 82% |
| | 1 day | 15 to 20 hours | 65 to 76% |
| | 2 days | 15 to 20 hours | 63 to 81% |

Each pair of numbers covers two ways to tell which wind came, and two kinds of crew: one that adapts to the wind and one that keeps close to the planned track. The last two trips have only one such wind, from ECMWF, which also made the forecast. So do not compare them with the others.

- This only shows the error of the forecast. The same table plans and sails, so the error of the boat comes on top.
- On the way to Santa Barbara the planned route was faster than the straight way, by 3 to 129 minutes on average. To Honolulu it was 1 to 5 hours faster on average, but this is only clear when leaving 2 days later. Elsewhere it was not clearly faster.
- The page mixes several models, called Best. On the way to Halifax and to Bermuda, ECMWF alone was mostly 1 to 3 percentage points closer. On the way to Santa Barbara it was up to 7 points closer in the first two days. On Lake Michigan and to Nassau neither was clearly better. On the Caribbean loop ECMWF was 2 points closer, but in its own wind. To Honolulu Best is ECMWF. The page shows both.
- The wind that came is from a model too. It was about 15 percent too light on Lake Michigan and up to 4 percent too light on the way to Halifax and Bermuda, and 5 to 7 percent too light on the way to Santa Barbara, which makes the sailed times too long. Near the way to Nassau there is no station to check it. It was about 3 percent too light at the one buoy near the Caribbean loop and at four buoys around Hawaii. Nothing measures it on most of the ocean.
- Trips where the boat did not get through in the test are left out. That was 16 of 288 on the way to Nassau, where the Gulf Stream pushes hard, and at most 2 in the others. To Honolulu 42 of 288 are missing, nearly all of the slow J/109, because the forecast or the wind that came ended before the boat arrived.
- The plans on Lake Michigan and on the way to Santa Barbara did not have the correction of HRRR that the page uses now. In 20 trips to Santa Barbara planned again with it, the average error fell from 14 to 16 percent to 10 to 12 percent.

We also compared the forecasts alone with buoys and other stations, here on Lake Michigan in five weeks of autumn 2026, 6 to 48 hours ahead. The vector error also counts wrong directions and wrong times.

| On the water, 9824 hours | HRRR | RRFS | ECMWF | Best |
| --- | --- | --- | --- | --- |
| Error of the wind speed | -2% | -4% | -15% | -2% |
| Vector error | 7.1 kn | 7.1 kn | 6.7 kn | 7.1 kn |

So ECMWF had too little wind on the water, most of all off Chicago. At shore stations, with the wind from the lake, Best was 13 percent too strong. This says nothing about other waters or about summer. [docs/BACKTEST.md](docs/BACKTEST.md) has the plan of the test and all numbers so far.

### What it does not know

- Depth is only checked if you choose a least depth in the settings, and only in US waters with a good enough chart. Each route says where it was not checked.
- Even there, rocks between the soundings, shoals that have moved and mistakes of old surveys are not known. There is no margin for tide, waves or the boat.
- The shallow banks of the Bahamas and the Caribbean are only known roughly. The page warns if a route crosses them but does not keep off. The reefs of Bermuda are not known at all.
- The coast is only detailed for the US, the Bahamas, the Caribbean, Bermuda, the Azores, the Canary Islands, and from the English Channel to Lisbon. Everywhere else it is rough, and rocks and piers off the shore are left out.
- Buoys, traffic, fishing gear, cables and bridges are not checked either.
- Forecasts miss squalls and thunderstorms, and those are what capsize multihulls and can knock down a boat with a keel.
- Warnings come from the US weather service only, and storms from the US National Hurricane Center only.
- Surfing is not in the boat speeds. Only waves from ahead count, and they slow the boat.

## Boats

No boat has a grade yet. A boat gets one when its race times are within 10 percent on average over at least 5 races, when we find a route for every race that real boats finished, and when its weight and its board or keel are known well enough. The name of each boat links to its numbers, with every source and the reason for each choice.

| Boat | Version | Grade | Race times | Where its numbers came from |
| --- | --- | --- | --- | --- |
| [F-27](boats/specs/f-27.json) | 1990 sail plan with genoa and symmetric spinnaker | none | 14.1% off in 18 races | Corsair's brochures and spec page, class sail plan, boat-specs.com |
| [F-27 Formula](boats/specs/f-27-formula.json) | 1996 sail plan with screacher and bowsprit | none | not checked, 1 race | Corsair's brochures and spec page, class sail plans, boat-specs.com |
| [F-28](boats/specs/f-28.json) | rotating aluminum mast, aft cockpit | none | not checked | Corsair's 1997 manual, brochures and sail plan |
| [F-28R](boats/specs/f-28r.json) | rotating carbon mast | none | 16.2% off in 19 races | Corsair's 1997 manual, brochures and sail plan |
| [F-31](boats/specs/f-31-fixed-mast.json) | fixed aluminum mast | none | not checked | Corsair's manuals and brochures |
| [F-31R](boats/specs/f-31r.json) | rotating carbon mast | none | 16.9% off in 31 races | Corsair's manuals, sail plan and spec page |
| [Corsair 31](boats/specs/corsair-31-rotating-aluminum-mast.json) | rotating aluminum mast, not the 31RS | none | not checked | Corsair's manuals, sail plan and spec page |
| [Corsair 31 One Design](boats/specs/corsair-31-1d.json) | rotating carbon mast | none | not checked | Class rules, Corsair's manuals and spec page |
| [Corsair 36](boats/specs/corsair-36.json) | rotating aluminum mast | none | not checked | Corsair's sail plan, brochure and manual |
| [Corsair 37](boats/specs/corsair-37-cr.json) | 37CR with rotating carbon mast | none | not checked, 1 race | Corsair's 2014 manual, sail plan and spec page, boat-specs.com |
| [Corsair 37RS](boats/specs/corsair-37-rs.json) | carbon hulls, rotating carbon mast | none | not checked | Corsair's 2014 manual, sail plan and spec page, boat-specs.com |
| [Corsair 970 Cruze](boats/specs/corsair-970-cruze.json) | 12 m rotating aluminum mast | none | not checked | Corsair's 2014 manual, brochure and spec page |
| [Corsair 970 Sport](boats/specs/corsair-970-sport.json) | 13.5 m rotating aluminum mast | none | not checked | Corsair's 2014 manual and spec page, boat-specs.com |
| [Beneteau First 36.7](boats/specs/first-36.7.json) | deep keel | none | 14.2% off in 74 races | Beneteau's brochure, class rules, designer's pages, boat-specs.com |
| [J/109](boats/specs/j-109.json) | standard keel | none | 11.0% off in 74 races | Owner's manual, J/Boats' specs, class rules, boat-specs.com |

Not checked means that we found no race results, or too few. For those boats nobody knows how far off the times are.

The last two have one hull and a fixed keel, and the others are trimarans. The J/109 draws 2.13 m (7.0 ft) and the First 36.7 draws 2.20 m (7.2 ft), so choose 12 ft as the least depth for them. With 3 or 6 ft the route can lead over water where they run aground, and the page says so. The manual of the J/109 only gives a wind for the second reef, and for the First 36.7 we have no manual. So you set the other limits yourself before a passage, a departure or a day sail.

## Run it on your computer

You need [Git](https://git-scm.com/), [Node](https://nodejs.org/) 26 and [Rust](https://rustup.rs/). These commands build the router, get the map and start the page:

```sh
git clone https://github.com/glenngriggs/weather-router.git
cd weather-router
mkdir -p web/public/map
curl -L https://github.com/glenngriggs/weather-router/releases/download/map-3/map.tar.gz | tar xz -C web/public/map
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
cd web
npm ci
npm run engine
npm run dev
```

Then open http://localhost:5173/weather-router/.

The map package holds files made from NOAA's charts. By using them you accept [NOAA's agreement](https://www.charts.noaa.gov/ENCs/ENC_Agreement.shtml), which is also in the package.

The page works without buoy readings and without NOAA's waves for the Great Lakes. To have them too, install [uv](https://docs.astral.sh/uv/) and run this in the folder `weather`. Run it again when they get old.

```sh
uv run weather-router-wind publish ../web/public/data
```

The tests run with `cargo test --release` at the top of the repo, `npm test` in `web`, and `uv run pytest` in `weather`, `boats`, `map` and `backtest`. The test of 140 harbors in `web` needs the map files from above and is skipped without them.

All pictures here come from the real page with the forecast of the moment. To make them again, run this in `web`:

```sh
npx playwright-core install chromium
npm run pictures
```

### If the buoy readings stop

A scheduled job on GitHub brings the buoy readings and the waves of the Great Lakes. GitHub switches such jobs off when a public repo has had no activity for 60 days. The page then says that the readings are old. To start the job again, open the Actions tab of the repo, choose Publish on the left, and press Enable workflow.

## Data sources

The data keeps its own licenses. [docs/SOURCES.md](docs/SOURCES.md) lists every source with its address and license.

- Wind, waves, currents and thunderstorms: [Weather data by Open-Meteo.com](https://open-meteo.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), cut and packed by us. It carries the models of NOAA and ECMWF.
- Based on data and products of the European Centre for Medium-Range Weather Forecasts ([ECMWF](https://www.ecmwf.int/)), CC BY 4.0, changed by us.
- Ensemble: ECMWF IFS ENS forecast data processed by [dynamical.org](https://dynamical.org/) from ECMWF Open Data. Old forecasts: NOAA NWS NCEP HRRR data processed by dynamical.org from NOAA Open Data Dissemination archives. CC BY 4.0, changed by us.
- Ocean currents: Generated using E.U. Copernicus Marine Service Information, [doi.org/10.48670/moi-00016](https://doi.org/10.48670/moi-00016) and [doi.org/10.48670/moi-00017](https://doi.org/10.48670/moi-00017).
- Currents on US coasts and the Great Lakes, waves on the Great Lakes, and buoys: [NOAA](https://www.noaa.gov/). We changed the form of this data. It is not an official NOAA product.
- Warnings and storms: [National Weather Service](https://www.weather.gov/marine/) and [National Hurricane Center](https://www.nhc.noaa.gov/).
- Waves for the race checks: Generated using Copernicus Climate Change Service information 2026, [doi.org/10.24381/cds.adbb2d47](https://doi.org/10.24381/cds.adbb2d47), through Open-Meteo.com, CC BY 4.0, changed by us. Neither the European Commission nor ECMWF is responsible for any use of this information.
- Map and land: [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL, tiles by [Protomaps](https://protomaps.com/). The land file made from it is under the ODbL too.
- Place names by [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), changed by us. Time zones are made from OpenStreetMap, ODbL.
- Magnetic north: World Magnetic Model 2025, NOAA NCEI.

The code is under the [GNU General Public License, version 2](LICENSE).

## Before you go

This is a planning tool. Forecasts and charts can be wrong. It does not replace a proper chart or a lookout.
