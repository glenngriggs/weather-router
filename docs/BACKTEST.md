# Backtest

This test asks one question. If you had used the router on a past day, how wrong would its arrival time have been?

For each day we plan a route on the forecast that existed then. Then the boat sails in the wind that really came, close to the planned track and past the same marks, and we compare the two times.

This plan was written on December 31, 2026, before any route was run on real weather. Later changes are listed under "Changes to this plan", with the reason. There are results for all seven regions, for the open weeks of autumn 2026. The older days have not been run, and the held back days are still closed.

## What this test cannot show

- **Errors of the boat tables do not show.** The same table plans the route and sails it. If a table is 15 percent too fast, both times are too short and the test still looks fine. **No boat has passed our own bar of 10 percent yet** (docs/BOATS.md). So a small error here is no promise for a real boat.
- **The wind that really came is itself from a model.** It is the start of later model runs, not a measurement. A model agrees more with itself than with the sea. So the HRRR forecast must look too good when HRRR also gives the truth, and ECMWF the same with ECMWF.
- **Errors of waves and current do not show.** The same forecast of waves and current is used on both sides. The older days have none at all.
- **The boat knows the real wind ahead.** Inside a strip around its plan (see below) it picks the best angles and tacks for wind that no crew could know yet. So its sailed time is a bit too short. That moves the error in arrival up, makes the time lost against a perfect forecast too small, and hides part of the difference between two routes.
- **Nobody plans only once.** A real crew would look at new forecasts on the way and could leave the strip for a better route. That would make the sailed time shorter than ours. So this moves the error in arrival down and makes the time lost too large. The two effects work against each other, and we do not know which one is larger.
- **The Caribbean loop is tested less.** One search takes about ten times as long there. So on recent days the boat only leaves on Mondays, Wednesdays and Fridays, and never 1 or 2 days after the forecast. For the loop we cannot say how the error grows with days ahead.
- **Gusts and limits are left out.** No passage has a limit for wind or waves. But in a gale a boat table can have courses without any sails that the boat could safely carry. The router keeps off them where it can.

## Regions and courses

| Region | Course | Wind on the site | Days | Longest passage |
| --- | --- | --- | --- | --- |
| Lake Michigan | Chicago to Mackinac | HRRR, RRFS, ECMWF | recent and older | 84 h |
| New England | Marblehead to Halifax | HRRR, RRFS 13 km, ECMWF | recent and older | 96 h |
| Newport to Bermuda | Newport to Bermuda | HRRR, RRFS 13 km, ECMWF | recent and older | 144 h |
| Florida and Bahamas | Miami to Nassau | HRRR, RRFS, ECMWF | recent and older | 48 h |
| US West Coast | San Francisco to Santa Barbara | HRRR, RRFS, ECMWF | recent and older | 84 h |
| Caribbean | loop from Antigua, like the Caribbean 600 | RRFS 13 km, ECMWF | recent and older | 144 h |
| Ocean | Los Angeles to Honolulu | ECMWF 0.25 degree | recent | 300 h |

The exact places and marks are in `backtest/plan.json`. The longest passage is how long weather is kept. A boat that is still at sea then counts as "did not arrive".

## Days

The days follow from fixed rules. Nobody looked at the weather to choose them.

- **Recent days:** Monday to Friday of the 13 weeks from September 28 to December 25, 2026. For these days the files that the site reads still exist, so its own "Best" wind can be made again exactly. The files of September 28 were deleted before we could save them, so 64 of the 65 days are left.
- **Older days:** the 15th of each month from September 2024 to August 2026. These 24 days bring every season twice.

That makes 88 start days per region, and 64 for the ocean. The Caribbean loop has 62: 38 recent and 24 older ones.

The sailor looks at the forecast at 22 UTC. We only use model runs that were ready by then, with the delays measured in docs/SOURCES.md. The boat leaves 2 hours later. On recent days it also leaves 1 and 2 days later on the same forecast, which shows how the error grows with days ahead. The Caribbean loop leaves these out.

Days next to each other have similar weather, so 64 recent days are worth less than 64 separate ones. Errors are therefore given with a range that counts whole weeks, not days.

**Held back:** every third week and every third month, so 20 recent and 8 older days. The program refuses them without the flag `--held-back`. Nobody runs them until all changes are done. The final numbers come from them.

## Boats

F-27, F-31R, Corsair 36 and J/109, each with its light table. **None of them has passed our bar of 10 percent.** docs/BOATS.md says how far each one is off. For the Corsair 36 we found no race result that could be used.

## Forecasts

| Source | Recent days | Older days |
| --- | --- | --- |
| HRRR | as on the site | the same model, from dynamical.org |
| RRFS | as on the site | none, it only started in August 2026 |
| ECMWF | 9 km, as on the site | member 0 of the ensemble, 0.25 degree, run of 00 UTC |
| Best | HRRR, then RRFS, then ECMWF, as on the site | HRRR, then ECMWF |
| Waves | ECMWF, as on the site | none |
| Current | NOAA's coastal models (Lakes Michigan and Huron, Gulf of Maine, San Francisco Bay, West Coast), then Copernicus, as on the site | none |
| 51 members | Monday, Wednesday and Friday, not on the ocean | all days |

**A model that is too old:** the site uses an older run if it still reaches into the passage, and leaves the model out if it does not. Then "Best" goes on with the other models. The backtest does the same, because it loads the files with the code of the site. On October 19 and 20 the newest RRFS runs in the bucket were 103 and 127 hours old, so "Best" is HRRR and ECMWF there, and only ECMWF in the Caribbean. RRFS alone has no answer on these days. Every line of the results names the models that were left out, and the report counts the days.

So on older days "Best" is not the Best of the site. It has no RRFS, and its ECMWF wind is coarser and 12 hours older. Recent and older days are reported apart.

## The wind that really came

Each passage is sailed twice, in two versions of what came:

- **HRRR:** hour 0 of the run of every hour. Outside its area, ECMWF takes over.
- **ECMWF 9 km:** hours 0 to 5 of the four runs of each day.

The Caribbean has only the second. The ocean has the same kind of ECMWF wind at 0.25 degree, every 3 hours.

We checked on October 1, 2026 that these long series hold the same numbers as the model runs. At two times, in 2023 and 2026, the HRRR series was also within 0.05 m/s of NOAA's own files.

How good are they? Past races showed that HRRR at hour 0 has been about 6 percent too light since December 2020 (docs/BOATS.md). Before any result is trusted, both versions are compared with NDBC buoys in each region, and the error is written here. The Great Lakes buoys are out of the water in winter, and the Caribbean and the open Pacific have few. In a later step, measured wind replaces the model wind where there are buoys.

**The rule for reading results:** a source is only called better if it wins in both versions. A forecast that wins only against its own model proves nothing. On Lake Michigan even both versions are not enough for the error in arrival, as the stations showed (see "A trap for the backtest").

### The first question: Lake Michigan

On December 31, 2026, the site gave 34 hours with "Best" and 40 hours with ECMWF alone, for the same trip from Chicago to Mackinac. HRRR and RRFS had more wind over the lake than ECMWF, 14.2 against 13.1 knots along the track. Both cannot be right, and our two versions of the wind that came may differ in the same way. So the lake is the first region that is run, on the recent days that are not held back. Its answer only counts together with measured wind.

This is what NDBC has there (looked up on December 31, 2026):

- **Buoy 45002, in the middle of the northern half:** its last wind is from November 11, 2026. It covers the open weeks of September 28, October 5, 19 and 26, and three days of November 9.
- **Buoy 45007, in the middle of the southern half:** NDBC has no files from it for September to November 2026.
- **Harrison-Dever Crib, on the water off Chicago:** it had wind on December 31, measured at 26 m.
- **Other buoys, most of them near the shore:** 15 in the open weeks. They are small and measure at about 1.5 to 3 m.
- **On shore and on piers:** 12 stations that pass the rules in `boats/races/tools/ndbc_stations.py`. Harbors and narrow bays are left out, and so are Green Bay, Lake Huron and the St. Marys River.

So after November 11 nothing measures the wind in the middle of the lake. What is left is the crib and the shore. Land slows the wind, so a shore station only counts when its wind comes over 10 miles of open water. The buoy, the crib and the shore are reported apart. If only the shore can decide between the two versions, we say that the question is still open for the middle of the lake.

#### What the stations say about the wind that came

This was measured on December 31, 2026, with `backtest/check_wind.py came`. Its rules were fixed before the first comparison. It covers the five open weeks of September 28, October 5, 19 and 26, and November 9. No route was involved. Measured wind is brought to 10 m, and both versions are compared in the same hours. An error below zero means that the model has too little wind. In brackets is the range in which 9 of 10 values lie if the days are drawn again and again. The vector error also counts wrong directions and wrong times.

| Stations | Hours | Measured | HRRR speed | ECMWF speed | HRRR vector | ECMWF vector |
| --- | --- | --- | --- | --- | --- | --- |
| Buoy 45002, middle of the lake | 622 | 13.2 kn | -1.4 kn (-1.6 to -1.1), -10 % | -0.4 kn (-0.7 to -0.1), -3 % | 3.2 kn | 4.6 kn |
| Harrison-Dever Crib, off Chicago | 720 | 10.9 kn | -1.2 kn (-1.6 to -0.8), -11 % | -3.4 kn (-3.9 to -3.0), -31 % | 4.7 kn | 5.4 kn |
| 15 other buoys | 6428 | 10.0 kn | -1.6 kn (-1.8 to -1.4), -16 % | -1.6 kn (-2.0 to -1.1), -16 % | 4.7 kn | 5.9 kn |
| **All on the water** | 7770 | 10.4 kn | -1.5 kn (-1.7 to -1.3), -15 % | -1.7 kn (-2.0 to -1.3), -16 % | 4.6 kn | 5.7 kn |
| **12 on the shore, wind from the lake** | 2776 | 8.9 kn | +0.2 kn (-0.2 to +0.5), +2 % | +0.3 kn (-0.1 to +0.7), +3 % | 5.6 kn | 5.8 kn |

By wind speed, which is the mean of the measurement and both versions:

| Wind | On the water: hours | HRRR speed | ECMWF speed | On the shore: hours | HRRR speed | ECMWF speed |
| --- | --- | --- | --- | --- | --- | --- |
| 0 to 7 kn | 2637 | -13 % | -2 % | 1161 | +16 % | +23 % |
| 7 to 14 kn | 4026 | -16 % | -19 % | 1137 | 0 % | +2 % |
| 14 to 21 kn | 987 | -15 % | -19 % | 442 | -4 % | -5 % |
| 21 kn or more | 120 | -6 % | -16 % | 36 | -7 % | -20 % |

What this means:

- **Neither version has too much wind on the water.** Both have about 15 percent too little. So the sailed times will be too long in both. That moves the error in arrival down: a plan looks more hopeful than it was.
- **Where the wind is missing differs.** ECMWF lacks a third of it off Chicago, where the race starts, but it is nearly right in the middle of the northern half. HRRR lacks about a tenth in both places.
- **HRRR fits the hours and directions better** on the water: its vector error is about a fifth smaller.
- The stations do not support the idea that HRRR has too much wind. But this checks the wind that came. The forecasts follow below.

What this check cannot show:

- Weather models read many of these stations when they start. HRRR does so every hour. So hour 0 fits best where there is a station, and we do not know how good it is between them.
- The small buoys measure so low that their wind is raised by 11 to 20 percent to get to 10 m. The formula is for air as warm as the water. In autumn the air is often colder, and then it raises the wind too much. So part of the 16 percent at these buoys can come from that.
- The shore stations differ a lot, from 25 percent too little to 59 percent too much. One of them, on a pier at Death's Door, has only two thirds of the wind of HRRR. It passed the rules, so it stays in.
- Five autumn weeks say nothing about summer, and little about the lake after November 11.

#### What the stations say about the forecasts

The same script then compared the forecasts, with the same stations and rules, on December 31, 2026. It takes every hour from 6 to 48 hours ahead, counted from the HRRR run of 18 UTC. The sailor sees that run together with the RRFS and ECMWF runs of 12 UTC, which are 6 hours older. "Best" is made as on the site, with its fade from one model into the next.

There are 20 forecast days in the five open weeks, September 29 to November 11. All sources are compared in the same station hours. Of 15,010 measured ones, 2034 were left out for all: on October 19 and 20 there was no RRFS, and for September 28 the files of HRRR and RRFS are gone. The range in brackets comes from drawing whole weeks. With only five of them it is itself uncertain, and rather too narrow.

| Stations | Hours | HRRR | RRFS | ECMWF | Best |
| --- | --- | --- | --- | --- | --- |
| Buoy 45002, speed | 796 | +2 % | +1 % | -3 % | +2 % |
| Harrison-Dever Crib, speed | 860 | 0 % | -4 % | -31 % | 0 % |
| **All on the water, speed** | 9824 | -0.2 kn (-0.4 to +0.2), -2 % | -0.4 kn (-0.7 to 0.0), -4 % | -1.7 kn (-1.9 to -1.3), -15 % | -0.2 kn (-0.5 to +0.2), -2 % |
| All on the water, vector error | 9824 | 7.1 kn | 7.1 kn | 6.7 kn | 7.1 kn |
| **On the shore, wind from the lake, speed** | 3152 | +1.3 kn (+1.0 to +1.7), +14 % | +0.2 kn (-0.6 to +0.8), +2 % | +0.3 kn (-0.7 to +1.1), +3 % | +1.2 kn (+0.8 to +1.5), +13 % |
| On the shore, vector error | 3152 | 7.9 kn | 7.2 kn | 6.8 kn | 7.8 kn |

By hours ahead, speed error and vector error:

| Hours ahead | Hours | HRRR | RRFS | ECMWF | Best |
| --- | --- | --- | --- | --- | --- |
| Water, 6 | 229 | -3 %, 6.1 kn | +2 %, 6.0 kn | -2 %, 6.0 kn | -3 %, 6.1 kn |
| Water, 12 | 235 | -1 %, 6.2 kn | -6 %, 6.5 kn | -14 %, 6.5 kn | -1 %, 6.2 kn |
| Water, 24 | 230 | -5 %, 6.2 kn | -6 %, 6.8 kn | -14 %, 6.5 kn | -5 %, 6.2 kn |
| Water, 36 | 221 | +1 %, 8.3 kn | 0 %, 8.2 kn | -16 %, 7.3 kn | +1 %, 8.3 kn |
| Water, 48 | 215 | 0 %, 8.3 kn | -3 %, 7.8 kn | -19 %, 6.6 kn | -3 %, 7.8 kn |
| Shore, 6 | 70 | +10 %, 7.2 kn | 0 %, 6.4 kn | +7 %, 7.0 kn | +10 %, 7.2 kn |
| Shore, 12 | 61 | +12 %, 6.9 kn | +4 %, 6.5 kn | +6 %, 6.4 kn | +12 %, 6.9 kn |
| Shore, 24 | 109 | +5 %, 6.6 kn | +1 %, 6.9 kn | -3 %, 6.2 kn | +5 %, 6.6 kn |
| Shore, 36 | 63 | +16 %, 9.0 kn | -1 %, 8.1 kn | +4 %, 7.6 kn | +16 %, 9.0 kn |
| Shore, 48 | 114 | +13 %, 8.9 kn | -2 %, 7.6 kn | -8 %, 6.6 kn | -2 %, 7.6 kn |

By wind speed, all hours ahead together:

| Wind | Hours | HRRR | RRFS | ECMWF | Best |
| --- | --- | --- | --- | --- | --- |
| Water, 0 to 7 kn | 2232 | -1 %, 5.4 kn | -3 %, 5.9 kn | -3 %, 5.9 kn | -2 %, 5.4 kn |
| Water, 7 to 14 kn | 5785 | -2 %, 7.0 kn | -4 %, 7.0 kn | -16 %, 6.5 kn | -3 %, 7.0 kn |
| Water, 14 to 21 kn | 1639 | -2 %, 8.8 kn | -3 %, 8.4 kn | -18 %, 7.8 kn | -2 %, 8.8 kn |
| Water, 21 kn or more | 168 | +3 %, 12.0 kn | -2 %, 10.1 kn | -16 %, 10.9 kn | +3 %, 11.3 kn |
| Shore, 0 to 7 kn | 950 | +30 %, 5.8 kn | +20 %, 5.6 kn | +22 %, 5.1 kn | +27 %, 5.7 kn |
| Shore, 7 to 14 kn | 1621 | +16 %, 7.7 kn | +6 %, 7.0 kn | +7 %, 6.4 kn | +14 %, 7.6 kn |
| Shore, 14 to 21 kn | 544 | +7 %, 10.2 kn | -9 %, 9.1 kn | -9 %, 9.2 kn | +5 %, 10.0 kn |
| Shore, 21 kn or more | 37 | -3 %, 18.8 kn | -23 %, 15.8 kn | -19 %, 13.7 kn | -4 %, 18.4 kn |

**The answer for these five weeks:**

- **On the water ECMWF had too little wind, and HRRR and RRFS did not have too much.** ECMWF was between 8 and 18 percent too light in each of the five weeks. HRRR was within 5 percent in four of them and 15 percent too strong in the short last one.
- **The gap is near the shore, above all off Chicago.** At the buoy in the middle of the northern half, all three were within 3 percent.
- **Against the shore stations HRRR was too strong,** and RRFS and ECMWF about right. These stations differ a lot from each other, so they weigh less than the water.
- **ECMWF did not miss the direction and the time of the wind more than the others.** Its vector error is even a bit smaller. A model with less wind gets a smaller vector error when a front comes at the wrong time, so this does not show that ECMWF is better.
- **How sure is it?** It depends in part on how the wind of the low buoys is raised to 10 m. With half of that raise HRRR would be 5 percent too strong on the water, RRFS 3 percent too strong and ECMWF 9 percent too light. The Crib measures from above and does not depend on this, and there ECMWF lacks a third.
- **For the 34 or 40 hours** this speaks against the 40, because ECMWF lacks wind in the first part of the trip. It does not prove the 34. It was measured in autumn, and that forecast was made in winter.

**A trap for the backtest:** in the same hours the forecasts of HRRR had 2 percent too little wind on the water, but its hour 0, which we use as the wind that came, had 15 percent too little. The ECMWF wind that came had 16 percent too little, the same as the ECMWF forecast. So a plan with HRRR, RRFS or "Best" will look too hopeful in both versions, and a plan with ECMWF will look right, although the stations say the opposite. For the error in arrival it is therefore not enough that a source wins in both versions.

#### Should HRRR be corrected?

`weather/corrections/hrrr.json` holds steady corrections of HRRR that were learned from 2015 to 2025. The site uses the two that passed the test below. They had looked solid before it: on the Great Lakes the forecast wind is turned by -8.4 degrees, and on the West Coast its speed is multiplied by 0.936. The autumn of 2026 is new to them.

This rule was written down on December 31, 2026, before the first result:

- A correction goes into the site only if it lowers the vector error of HRRR over all stations together, and in at least 4 of the 5 open weeks. The speed factor must also make the size of the mean speed error smaller, over all stations and in the same 4 weeks.
- The weeks are the five of the forecast check above, all their days with an HRRR forecast. Later open weeks are not added. HRRR without and with the correction is compared in the same hours at the same stations.
- The rule is meant for 1 to 48 hours ahead. Our files begin 6 hours after the start of the forecast, so 6 to 48 hours are tested.
- On the West Coast only the speed factor is tested, not the turn that the file also has there from 12 hours on.
- The West Coast uses the HRRR forecasts for San Francisco to Santa Barbara. Its stations were fixed before any score was seen, and none is dropped afterwards. They follow the rules of the lake: inside the box of the region, a known height of the wind sensor, not on a hill, open water around them, and measured wind brought to 10 m. NDBC must list a file for September, October or November 2026. That gives 15: the buoys 46011, 46012, 46013, 46025, 46026, 46028, 46042, 46053, 46054, 46069 and 46092, and the shore stations mlsc1, ntbc1, pryc1 and tibc1. As on the lake, a shore station only counts in hours when its wind comes over 10 miles of open water.
- With fewer than 5 weeks or 5 stations the answer is "cannot tell", and the correction stays out.
- No other region, hours or numbers are tried afterwards.

The result of December 31, 2026, with `backtest/check_wind.py correction`. Each pair is HRRR without and with the correction, in knots:

| | Stations | Hours | Lake Michigan, turned by -8.4 degrees: vector error | Stations | Hours | California, speed times 0.936: vector error | California: mean speed error |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **All stations** | 29 | 14,576 | **7.22, 6.90** | 12 | 11,279 | **7.28, 6.99** | **+0.92, +0.19** |
| Week of September 28 | | 3,451 | 7.22, 6.93 | | 1,865 | 4.66, 4.49 | +0.31, -0.24 |
| Week of October 5 | | 3,895 | 7.84, 7.37 | | 2,257 | 5.38, 5.20 | +0.45, -0.33 |
| Week of October 19 | | 2,979 | 5.31, 5.14 | | 2,410 | 8.85, 8.54 | +0.66, -0.06 |
| Week of October 26 | | 2,876 | 6.43, 6.05 | | 2,376 | 7.82, 7.42 | +1.99, +1.21 |
| Week of November 9 | | 1,375 | 10.03, 9.87 | | 2,371 | 8.17, 7.85 | +1.03, +0.25 |
| On the water, for information | | 10,888 | 6.98, 6.68 | | 10,939 | 7.32, 7.03 | +0.96, +0.22 |
| On the shore, for information | | 3,688 | 7.89, 7.53 | | 340 | 5.85, 5.72 | -0.50, -0.83 |

**Both corrections pass the rule**, in all 5 weeks. The gain is small, about 4 percent of the vector error. The turn leaves the mean speed error on the lake as it was, +0.18 knots. Of the 15 stations in California, mlsc1, pryc1 and tibc1 had no usable hour. September 28 has no HRRR forecast.

What this does not show: only Lake Michigan and the coast from San Francisco to Santa Barbara were tested, in five weeks of one autumn. The corrections are meant for all the Great Lakes and the whole West Coast. The site lets them grow over the first 6 hours and fade near the edges of the regions, so that the wind does not jump (`docs/DECISIONS.md`). That fade was not part of this test. The results of the open weeks go on with raw wind. Only the plans for the held back weeks have the correction.

### New England and Newport to Bermuda

The wind that came was compared with stations there too. The rule was written down on January 1, 2027, before any score of these stations and before the results of the two regions were read:

- **Stations:** all that NDBC lists inside the box of the region with a file for September, October or November 2026, a known height of the wind sensor, not on a hill, and with open water around them. None is dropped afterwards.
  - New England: the buoys 44007, 44013, 44020 and 44027, and the light stations buzm3, iosn3 and mdrm1.
  - Newport to Bermuda: the buoys 41048, 44008, 44011 and 44020, and the stations buzm3 and bepb6, which is on Bermuda.
- **Hours:** the same five open weeks as on the lake. Stations that are not buoys only count when their wind comes over 10 miles of open water.
- **Wind:** measured wind is brought to 10 m. The HRRR version goes on with ECMWF outside the area of HRRR, just as the boat sailed it.
- **What follows:** the error over all buoys becomes the note next to the results of the region. Nothing is corrected.
- **The forecasts** are compared with the same stations, 6 to 48 hours ahead, as on the lake. This part was added after the results of the two regions were read, because ECMWF alone did better than "Best" there, and our rule then asks for the stations. What counts as pointing the same way was written down before any score of a station: over all buoys together, ECMWF must have a lower vector error than "Best" and a smaller mean speed error, and the lower vector error in at least 4 of the 5 weeks.

The wind that came, compared on January 1, 2027 in all hours of the five weeks:

| Stations | Hours | Measured | HRRR speed | ECMWF speed | HRRR vector | ECMWF vector |
| --- | --- | --- | --- | --- | --- | --- |
| New England, 4 buoys | 2877 | 13.5 kn | -0.6 kn (-0.7 to -0.5), -4 % | -0.6 kn (-0.9 to -0.3), -4 % | 2.9 kn | 3.9 kn |
| New England, 3 light stations | 760 | 13.9 kn | -0.3 kn (-0.6 to 0.0), -2 % | -1.1 kn (-1.3 to -0.8), -8 % | 3.3 kn | 3.8 kn |
| Newport to Bermuda, 4 buoys | 2876 | 14.8 kn | -0.5 kn (-0.6 to -0.4), -4 % | -0.2 kn (-0.4 to +0.1), -1 % | 2.8 kn | 3.8 kn |
| Newport to Bermuda, buzm3 | 406 | 13.4 kn | -0.5 kn (-0.7 to -0.2), -3 % | -1.2 kn (-1.5 to -0.9), -9 % | 3.2 kn | 3.4 kn |
| Bermuda, bepb6 | 242 | 10.6 kn | no HRRR there | +2.5 kn (+1.7 to +3.3), +24 % | no HRRR there | 6.5 kn |

**On these waters the wind that came is far better than on the lake,** where it was 15 percent too light. So these results can be trusted more. Weather models also read large buoys like these when they start, so places without a buoy may be worse. The last miles to Bermuda have only one station, which is close to land.

The forecasts, in the hours 6 to 48, at the buoys:

| Region | Hours | HRRR | RRFS | ECMWF | Best |
| --- | --- | --- | --- | --- | --- |
| New England, speed | 3781 | +0.9 kn, +6 % | +1.0 kn, +7 % | -0.3 kn, -2 % | +0.8 kn, +6 % |
| New England, vector error | | 5.9 kn | 5.7 kn | 5.0 kn | 5.8 kn |
| Newport to Bermuda, speed | 3780 | +0.9 kn, +6 % | +1.0 kn, +7 % | 0.0 kn, 0 % | +0.8 kn, +6 % |
| Newport to Bermuda, vector error | | 7.4 kn | 6.4 kn | 6.1 kn | 7.3 kn |

**Here the stations point the same way as the routes: ECMWF was better than "Best".** It had the lower vector error and the smaller speed error, and the lower vector error in 4 of 5 weeks in New England and in 5 of 5 on the way to Bermuda. The two regions share buoy 44020 and the same five weeks, so they are not two separate proofs.

### Florida and the Bahamas

The rule was written down on January 1, 2027, before any reading of these stations was fetched or compared. By then we had seen in the results that ECMWF alone mostly had a smaller error than "Best" right after the forecast.

- **Stations:** the same rule as for New England. Only three are left, and no buoy: lkwf1 at Lake Worth, lonf1 in Florida Bay and spgf1 at the west end of Grand Bahama. Vaca Key and Port Everglades are sheltered, and 41122 has no known sensor height.
- **Where they are:** none is on the course from Miami to Nassau. The nearest, lkwf1, is about 50 miles north of Miami. So they test the wind of the region and not the wind on the way.
- **Hours and wind:** as before. None of the three is a buoy, so an hour only counts when the wind comes over 10 miles of open water.
- **What follows:** the error over all three together becomes the note next to the results. Nothing is corrected.
- **The forecasts:** ECMWF "points the same way" if over all three together it has a lower vector error than "Best" and a smaller mean speed error, and the lower vector error in at least 4 of the 5 weeks. But three stations away from the course are too few to carry a change. Whatever they show, this region alone is no reason to change "Best".

The wind that came, compared on January 1, 2027 in all hours of the five weeks:

| Stations | Hours | Measured | HRRR speed | ECMWF speed | HRRR vector | ECMWF vector |
| --- | --- | --- | --- | --- | --- | --- |
| All three | 1354 | 13.6 kn | -0.8 kn (-0.9 to -0.6), -6 % | -2.4 kn (-2.9 to -2.0), -18 % | 3.8 kn | 6.6 kn |
| lkwf1, Lake Worth | 508 | 15.3 kn | -1.8 kn (-2.2 to -1.5), -12 % | -6.9 kn (-7.7 to -6.1), -45 % | 4.6 kn | 8.6 kn |
| lonf1, Florida Bay | 308 | 11.7 kn | -0.7 kn (-1.1 to -0.3), -6 % | +0.3 kn (-0.2 to +0.8), +3 % | 3.4 kn | 4.8 kn |
| spgf1, Grand Bahama | 538 | 13.0 kn | +0.2 kn (-0.1 to +0.5), +2 % | +0.2 kn (-0.3 to +0.8), +2 % | 3.1 kn | 5.1 kn |

The large error of ECMWF comes from one station. Lake Worth stands right on the coast, and there ECMWF has only about half of the wind. Probably its grid square is partly land. At the other two ECMWF is close. So the 18 percent say little about the open water, and **how good the wind that came is on the way to Nassau is not known.**

The forecasts, in the hours 6 to 48, at all three:

| | Hours | HRRR | RRFS | ECMWF | Best |
| --- | --- | --- | --- | --- | --- |
| Speed | 1762 | -1.2 kn, -9 % | -0.9 kn, -7 % | -2.2 kn, -17 % | -1.3 kn, -10 % |
| Vector error | | 7.5 kn | 6.8 kn | 7.0 kn | 7.3 kn |

**The stations do not point to ECMWF by our rule.** Its vector error was lower than that of "Best", and in 4 of the 5 weeks too. But its mean speed error was larger, and the rule asks for both.

### San Francisco to Santa Barbara

The rule was written down on January 1, 2027, before the wind that came, or any forecast but HRRR's, was compared with these stations. Two things were known by then. The test of the correction above had shown that the HRRR forecast has 0.92 knots too much wind here. And we had seen the errors of one single day, September 29.

- **Stations:** the 15 that were fixed for the correction on December 31: 11 buoys and the shore stations mlsc1, ntbc1, pryc1 and tibc1. None is dropped.
- **Hours and wind:** as for New England. The correction is used nowhere, because the plans and the wind that came are both raw.
- **What follows:** the error over all buoys becomes the note next to the results. Nothing is corrected.
- **The forecasts:** ECMWF "points the same way" if over all buoys together it has a lower vector error than "Best" and a smaller mean speed error, and the lower vector error in at least 4 of the 5 weeks. The site now takes 6.4 percent off the wind of HRRR here, and this "Best" does not have that. So even then it would only be shown that ECMWF beats the old "Best".

The wind that came, compared on January 1, 2027 in all hours of the five weeks:

| Stations | Hours | Measured | HRRR speed | ECMWF speed | HRRR vector | ECMWF vector |
| --- | --- | --- | --- | --- | --- | --- |
| 11 buoys | 7646 | 11.1 kn | -0.7 kn (-0.8 to -0.6), -7 % | -0.6 kn (-0.7 to -0.4), -5 % | 3.5 kn | 4.4 kn |
| ntbc1, Santa Barbara | 270 | 5.9 kn | -1.4 kn (-1.8 to -1.0), -24 % | -2.0 kn (-2.4 to -1.5), -34 % | 4.0 kn | 4.7 kn |

The other three shore stations had no usable hour.

The forecasts, in the hours 6 to 48, at the buoys:

| | Hours | HRRR | RRFS | ECMWF | Best |
| --- | --- | --- | --- | --- | --- |
| Speed | 9993 | +1.0 kn, +9 % | +0.6 kn, +5 % | -0.3 kn, -3 % | +0.9 kn, +9 % |
| Vector error | | 6.8 kn | 6.1 kn | 5.5 kn | 6.6 kn |

**The stations point to ECMWF.** It had the lower vector error and the smaller speed error, and the lower vector error in all 5 weeks. The correction of HRRR would repair the speed, but only about 4 percent of its vector error. So ECMWF would stay ahead there.

**HRRR is too strong here as a forecast and too light as the wind that came.** The same model is 9 percent above the buoys 6 to 48 hours ahead and 7 percent below them at hour 0. So a plan with HRRR has about 15 percent more wind than the boat then gets. What that does to the results stands with the results below.

### The Caribbean loop and the ocean

The rule was written down on January 1, 2027, before any result of these two regions was looked at, and before their winds were compared with any station. Eight of the buoys off California had already been used for San Francisco to Santa Barbara.

**These two regions have other winds than the rest, so their numbers can not be set next to the others:**

| Region | "Best" is made of | Wind that came |
| --- | --- | --- |
| Caribbean loop | RRFS 13 km, then ECMWF 9 km. HRRR does not reach there | ECMWF 9 km only |
| Los Angeles to Honolulu | ECMWF at 0.25 degree only, so "Best" and ECMWF are the same | ECMWF at 0.25 degree only, every 3 hours |

- **Stations in the Caribbean:** the same rule as for New England leaves one, the buoy 42060 west of Guadeloupe and Montserrat.
- **Stations on the ocean:** the same rule leaves 14 buoys and 5 shore stations. Ten of the buoys and all the shore stations are off California, and most of them are not near the course. So the four buoys around Hawaii, 51000, 51002, 51003 and 51004, are also reported apart. Nothing measures the wind on the long way in between.
- **Hours:** as before, and the forecasts 6 to 48 hours ahead. The trip to Honolulu takes many days more than that, so this check says nothing about most of its forecast.
- **What follows:** the error at the buoy, and on the ocean at the four buoys around Hawaii, becomes the note next to the results. Nothing is corrected.
- **"Best" against ECMWF:** our rule asks for a win in both versions of the wind that came. Here there is only one, and it is ECMWF's own. So in the Caribbean the rule can not be met for ECMWF, whatever comes out, and one buoy is too few to carry a change. A win of "Best" there would count for more, because it would be a win in the wind of the other model. On the ocean there is nothing to compare.

The wind that came, compared on January 1, 2027 in all hours of the five weeks:

| Stations | Hours | Measured | Speed of the wind that came | Vector error |
| --- | --- | --- | --- | --- |
| 42060, the only buoy near the loop | 719 | 12.4 kn | -0.4 kn (-0.5 to -0.3), -3 % | 3.2 kn |
| 4 buoys around Hawaii | 2877 | 13.8 kn | -0.4 kn (-0.5 to -0.3), -3 % | 3.0 kn |
| all 14 buoys in the box of the ocean | 9793 | 11.7 kn | -0.7 kn (-0.8 to -0.6), -6 % | 3.9 kn |
| icac1, ljac1 and ntbc1, shore of California | 793 | 6.0 kn | -0.7 kn (-1.0 to -0.4), -12 % | 5.0 kn |

The shore stations ljpc1 and mlsc1 had no usable hour.

The forecasts, in the hours 6 to 48:

| | Hours | RRFS | ECMWF | Best |
| --- | --- | --- | --- | --- |
| 42060, speed | 945 | -0.1 kn, -1 % | -0.9 kn, -7 % | -0.1 kn, -1 % |
| 42060, vector error | | 5.5 kn | 4.4 kn | 5.5 kn |
| Hawaii, speed | 4125 | | -0.6 kn, -5 % | the same |
| Hawaii, vector error | | | 5.2 kn | the same |
| All buoys of the ocean, speed | 14,017 | | -0.8 kn, -7 % | the same |
| All buoys of the ocean, vector error | | | 5.6 kn | the same |

**In the Caribbean the one buoy does not point to ECMWF by our rule.** ECMWF had the lower vector error, in all 5 weeks, but "Best" had the smaller speed error. That small number hides a lot: RRFS was 5 to 13 percent too light in three of the weeks and 16 percent too strong in the other two. For two days up to 48 hours ahead "Best" and RRFS are the same there, because RRFS comes first.

**The small errors of the wind that came do not prove that it is good on the whole way.** ECMWF takes in the readings of such buoys, so it must be good next to them. Behind the high islands of the Caribbean and on more than 1500 miles of ocean nothing was measured.

## How the boat sails in the real wind

The boat cannot follow the plan point by point. In another wind it cannot hold the same angles, and it would tack to and fro for hours to get back to the line. A crew would not do that. They would keep to the route they chose and sail the angles that fit the wind they get.

So the router plans again in the real wind, but only inside a strip around the planned track. The marks and their sides stay the same. The straight way is sailed by the same rule.

**Two widths:** each plan is made once and then sailed in two strips. They reach 10 percent and 3 percent of the length of the straight way to each side. All plans for the same course get the same widths.

- **10 percent** is a crew that adapts well. It is the widest strip that the site uses when it sails one choice of route through the 51 members, and the 8 in 10 time is worked out in it.
- **3 percent** is a crew that follows the plan strictly. It is the site's strip around the straight way, with just enough room to tack.

A real crew is somewhere between the two. So every number is given for both, and neither of them is the result.

The width matters. We measured how much before any result was known. These are only differences between widths, for the four boats:

| Strip to each side | Sailed time, made-up changes | Sailed time, 3 real days | Straight way, 3 real days |
| --- | --- | --- | --- |
| 3 percent | 1.7 percent longer | 3.3 percent longer | 3.6 percent longer |
| 5 percent | 0.8 percent longer | 1.2 percent longer | 1.8 percent longer |
| 10 percent | compared with this | compared with this | compared with this |
| 20 percent | 0.3 percent shorter | 0.2 percent shorter | 0.8 percent shorter |

These are averages. A single passage can differ far more: in the 3 percent strip one took 30 percent longer. The made-up changes turn a stored forecast by 10 or 20 degrees, make it 10 percent weaker, or shift it by 6 or 12 hours, on four courses. The real days are September 15 and December 15, 2024, and June 15, 2025, which are not held back. The Caribbean loop was only run on the first of them.

**What follows from the widths:**

- In the made-up changes the boat was on average 0.3 percent slower than on the best route of all in the 10 percent strip, and 2.0 percent in the 3 percent strip. So in the wide strip a wrong choice of route costs little, and the time lost against a perfect forecast is a lower limit.
- The straight way is planned in a strip of 3 percent. The boat then sails in a strip around that track, so it has more room than the plan had and gets faster even if the forecast was perfect. In the made-up test this was 1.3 percent on average and up to 5 in the wide strip, and 0.7 percent and up to 4 in the narrow one. So the time gained against the straight way is a bit too small.
- With the same wind on both sides the error of a normal plan is not always 0, because the search takes slightly other steps inside the strip. In the made-up test it was between -0.6 and 0.3 percent in the wide strip, and between -0.2 and 1.0 percent in the narrow one. Smaller differences than that mean nothing.

A sailing that touches land, passes a mark on the wrong side or needs sails that the boat does not have is no real passage. It gets no error and is counted apart.

## Numbers to report

By region, by days ahead, for each source and "Best", and always for both strips. The main table has these columns, so that nobody can read one strip without the other:

| Source | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost, crew adapts (10 %): **at least this much** | Time lost, strict crew (3 %) | Time gained against the straight way (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- |

1. **Error in arrival:** planned hours divided by sailed hours, minus 1. Above zero the boat was faster than planned. We give the middle value, the average size, and minutes.
2. **Time lost against a perfect forecast:** sailed hours of the plan, minus the hours of a route planned on the wind that came.
3. **Time gained against the straight way:** sailed hours of the straight way, minus those of the plan. The straight way is planned on the shortest way over water, with room to tack, as on the site.
4. **8 in 10 time:** how often the boat really arrived within it. It should be about 8 times in 10. If it is not, we say so. The members are sailed in the 10 percent strip, so in the 3 percent strip fewer arrivals in time are to be expected.
5. **Passages without an answer:** how many, and why. Sources are only compared on passages where all of them have an answer. HRRR ends after 48 hours, so alone it has none for long passages.
6. **Passages that no crew would sail:** how many touch land, pass a mark on the wrong side, or need a course in a gale that the boat has no sails for. This is counted for the plan and for each sailing in the real wind.

**This note stands next to every result for Lake Michigan that uses the wind that came:** "On the water both versions of the wind that came are about 15 percent too light. So the sailed times are too long, and plans look too hopeful." The other regions have their own notes.

We do not correct for it. A correction chosen now would be chosen after seeing data. The difference between two sources that are sailed in the same wind should suffer less, because the missing wind makes both slower. That is a reason and not a proof. It does not hold for the error in arrival, which compares a planned time with a sailed one.

If a single model beats "Best" in a region, "Best" is changed there.

The 8 in 10 time is made a bit simpler than on the site. The site first looks for different choices of route and sails each through all members. Here only the water around the best route is used. One of the four boats does it each day, in turn, because it takes 51 searches.

## Results: Lake Michigan, recent days

These are the first results, from January 1, 2027. They cover the open weeks of September 28, October 5, 19 and 26, and November 9, 2026: 24 days, 96 passages for each day ahead. On September 28 itself the files were already gone. The boats planned about 36 hours on average, and sailed between 19 and 62. All tables come from `weather-router-backtest report`, and the long ones are at the end of this document.

**On the water both versions of the wind that came are about 15 percent too light. So the sailed times are too long, and plans look too hopeful.**

### How wrong is the arrival time?

**With "Best" the arrival was wrong by about 2 to 3 hours on average when the boat left right after the forecast, and by 3 to 4 hours when it left 1 or 2 days later.** In percent that is 5 to 7, 8 to 10, and 8 to 10. Each pair covers both crews and both versions of the wind that came.

| Leaving | Average size of the error | In minutes | Within 10 percent |
| --- | --- | --- | --- |
| right after the forecast | 5.4 to 7.4 % | 119 to 172 | 75 to 83 % of passages |
| 1 day later | 8.2 to 9.8 % | 179 to 236 | 59 to 77 % |
| 2 days later | 8.5 to 10.1 % | 188 to 237 | 57 to 67 % |

There is nothing for 3 days ahead, because the plan has no such departures.

The middle error of "Best" lies between -6 and +1 percent. Below zero the boat was slower than planned. That is what the light wind in both versions does, so it does not prove that "Best" is too hopeful.

### Is "Best" better than ECMWF alone?

**These weeks do not decide it.** The tables are at the end of this document. The numbers in brackets there hold 9 of 10 draws of whole weeks. With five weeks they are themselves uncertain, and rather too narrow.

- **Leaving right after the forecast, each source wins in the wind of its own model.** In the HRRR wind the error of "Best" is smaller by 2.0 points if the crew adapts, in the ECMWF wind it is larger by 0.8. By our rule that proves nothing.
- **1 and 2 days later the size of the error is about the same.** Every range of the difference includes zero. At 1 day, fewer passages of "Best" were within 10 percent, most clearly with the strict crew: 11 points fewer in both winds.
- **The routes were about equally fast.** With the strict crew the route of "Best" was 17 and 1 minutes faster right after the forecast. Later ECMWF's was faster, by 18 and 10 minutes at 1 day and by 8 and 13 at 2 days. All of that is less than 1 percent of the trip, which is as small as the error of the method itself. If the crew adapts, the difference is at most 3 minutes.
- **The stations do not point one way either.** ECMWF had 15 percent too little wind on the water and "Best" only 2 percent, but the vector error of ECMWF was a bit smaller, 6.7 against 7.1 knots. Because the wind that came is as light as the ECMWF forecast, ECMWF looks better here than it is.

So "Best" stays as it is. A change needs a win in both versions of the wind and in the check with stations.

Against RRFS alone "Best" had the smaller error, in both winds and with both crews: by 0.9 to 1.9 points right after the forecast (88 passages) and by 1.0 to 1.4 points a day later (79 passages). Most ranges only just leave out zero, and two of the eight touch it. HRRR alone gives nearly the same numbers as "Best", because "Best" starts with HRRR. It only has an answer for the faster passages right after the forecast.

### Did the route help?

**In these weeks the planned route was not clearly faster than the straight way.** If the crew adapts, the two differ by 2 minutes or less on average. With the strict crew "Best" gained 21 and 7 minutes right after the forecast, and was between 2 minutes faster and 13 slower a day or two later. Our method makes this gain a bit too small, and in the wide strip it hides most of it, because the boat there finds the good angles in the real wind by itself. Against a route planned on the wind that came, "Best" lost at least 1 to 9 minutes in the wide strip, and 30 to 76 in the narrow one.

### Does the 8 in 10 time hold?

**Partly. If the crew adapts, the boat arrived within it in 69 percent of passages in the HRRR wind and in 90 percent in the ECMWF wind.** It should be 80. There are only 42 passages with such a time, and the ranges include 80 or touch it. So we cannot say yet that the time is wrong, or that it is right. The light wind that came makes boats late, which lowers these numbers.

### What was counted apart

No plan and no sailing touched land, passed a mark on the wrong side or needed sails that the boat does not have, and every boat arrived. HRRR alone had no answer for 27 of 96 passages right after the forecast and for all of them later, because it ends after 48 hours. RRFS alone had none for 8, 17 and 86 of 96. On October 19 and 20 its newest run was too old, and the other times its forecast ended too soon.

### What these results do not show

- **One lake, one course, five weeks of one autumn.** Nothing here is about summer, winter or other waters. The held back weeks are still closed.
- **The real arrival.** The wind that came is from a model and too light on the water, and nobody measured the boats.
- **The boat.** The same table plans and sails. None of the four boats has passed our bar of 10 percent, so a real boat can be wrong by more than this.
- **The site as it is now.** These plans use the raw wind of HRRR. The site now turns it by -8.4 degrees on the Great Lakes, which was not in this run.

## Results: New England and Newport to Bermuda, recent days

These results are from January 1, 2027, for the same five weeks, boats and rules as on the lake. Each region has 24 days and 96 passages for each day ahead. A trip takes about 38 hours from Marblehead to Halifax and about 64 from Newport to Bermuda.

### How wrong is the arrival time there?

The numbers are for "Best". Each pair covers both crews and both versions of the wind that came.

| Region | Leaving | Average size of the error | In minutes | Within 10 percent |
| --- | --- | --- | --- | --- |
| New England | right after the forecast | 4.9 to 5.6 % | 121 to 137 | 85 to 89 % of passages |
| | 1 day later | 4.9 to 5.5 % | 112 to 128 | 85 to 92 % |
| | 2 days later | 5.5 to 7.0 % | 119 to 159 | 71 to 85 % |
| Newport to Bermuda | right after the forecast | 4.9 to 5.7 % | 218 to 260 | 84 to 88 % |
| | 1 day later | 8.9 to 10.7 % | 393 to 489 | 55 to 68 % |
| | 2 days later | 8.5 to 8.8 % | 346 to 364 | 68 to 73 % |

- **In New England the arrival was wrong by about 2 hours, and by 2 to 3 hours 2 days ahead.** Unlike on the lake, the error hardly grows after one day.
- **To Bermuda it was wrong by about 4 hours right after the forecast, and by 6 to 8 hours later.** The trip is longer, so in percent this is like the lake. That 1 day ahead looks worse than 2 is most likely chance: a few passages at the end of October missed by more than 30 hours.
- **The boats were a little slower than planned.** The middle error is between -4 and -1 percent in New England and between -7 and -1 on the way to Bermuda. The forecasts of "Best" had 6 percent too much wind at the buoys, and the wind that came up to 4 percent too little. Both work in this direction.

### Is "Best" better than ECMWF alone there?

**No. In these five weeks ECMWF alone was better in both regions.** Its average error was smaller for every day ahead, for both crews and in both versions of the wind that came.

| Region | Leaving | "Best" minus ECMWF, in points | Cases out of 4 whose range leaves out zero |
| --- | --- | --- | --- |
| New England | right after the forecast | +1.2 to +2.3 | 3 |
| | 1 day later | +0.6 to +1.1 | 0 |
| | 2 days later | +0.3 to +2.0 | 1 |
| Newport to Bermuda | right after the forecast | +0.8 to +1.2 | 0 |
| | 1 day later | +1.5 to +2.8 | 4 |
| | 2 days later | +0.5 to +1.0 | 2 |

The stations say the same (see "New England and Newport to Bermuda" above). So our rule is met: a win in both versions of the wind, and in the check with stations. By the rule, "Best" is to be changed in these two regions. On the lake it is not met. What follows from that stands under "Best against ECMWF in all regions" below. The win is clear right after the forecast in New England and 1 day later to Bermuda. In the other rows most ranges include zero.

Three things to keep in mind. It is one autumn, and the two regions had the same weather. HRRR and RRFS show more small detail than ECMWF, and detail at the wrong time or place costs them in the vector error. And the held back weeks are still closed, so they can test a change.

RRFS alone had a smaller error than "Best" in New England right after the forecast, by 0.5 to 1.0 points, and about the same a day later. On the way to Bermuda it was the other way round right after the forecast. HRRR alone has no answer to Bermuda, because the island is outside its area.

### Did the route help there?

**Not clearly.** In New England "Best" was between 3 minutes faster and 15 slower than the straight way, on average. ECMWF was between 6 minutes slower and 21 faster. On the way to Bermuda "Best" was between 36 minutes slower and 39 faster. The ranges are mostly wider than these numbers. Against a route planned on the wind that came, "Best" lost at least 4 to 12 minutes in New England and 24 to 48 on the way to Bermuda. With the strict crew it lost 20 to 59 and 76 to 153.

### Does the 8 in 10 time hold there?

**About as it should, if the crew adapts.** It held in 71 percent (HRRR wind) and 81 percent (ECMWF wind) of 42 passages in New England, and in 81 and 76 percent to Bermuda. With the strict crew it was 67 to 76 and 67 to 71 percent. It should be 80, and with so few passages these numbers are not far from it.

### What was counted apart there

No plan and no sailing touched land, passed a mark on the wrong side or needed sails that the boat does not have. One plan of "Best" in New England had no answer, because the forecast ended before the boat had sailed the route. Three sailings of the strict crew never got away from the start, two in New England and one to Bermuda. That is most likely a fault of our search and not weather, see below.

## Results: Florida and the Bahamas, recent days

These results are from January 1, 2027, for the same five weeks, boats and rules: 24 days, 96 passages for each day ahead. The trip from Miami to Nassau takes about 23 hours. It crosses the Gulf Stream right after the start.

### How wrong is the arrival time there?

The numbers are for "Best". Each pair covers both crews and both versions of the wind that came.

| Leaving | Average size of the error | In minutes | Within 10 percent |
| --- | --- | --- | --- |
| right after the forecast | 10.9 to 12.5 % | 150 to 199 | 41 to 60 % of passages |
| 1 day later | 10.4 to 13.3 % | 140 to 211 | 42 to 60 % |
| 2 days later | 12.4 to 14.5 % | 177 to 257 | 41 to 61 % |

**The arrival was wrong by about 2 to 4 hours on a trip of 23 hours. In percent this is the worst region so far,** and it is as bad right after the forecast as a day later. The middle error is between -11 and -1 percent, so the boats were mostly slower than planned. The trip is the shortest one, so each hour counts for more percent. And the Gulf Stream pushes a strict crew out of its strip, see below.

### Is "Best" better than ECMWF alone there?

**These weeks do not decide it.**

| Leaving | "Best" minus ECMWF, HRRR wind | "Best" minus ECMWF, ECMWF wind | Cases out of 4 whose range leaves out zero |
| --- | --- | --- | --- |
| right after the forecast | +0.4 and +1.3 points | +2.8 and +3.4 | 2 |
| 1 day later | -5.1 and -1.5 | 0.0 and +2.1 | 1, for "Best" |
| 2 days later | +0.8 and +2.9 | +1.0 and +2.4 | 0 |

Right after the forecast and 2 days later ECMWF had the smaller error in both winds. 1 day later "Best" was better in the HRRR wind. The stations do not point to ECMWF by our rule, and they are too few to carry a change. So nothing here asks for a change of "Best".

"Best" had a smaller error than RRFS alone, by 2.6 to 3.8 points right after the forecast (79 passages) and 1.7 to 4.1 a day later (86). HRRR alone gives nearly the same numbers as "Best" right after the forecast.

### Did the route help there?

**With "Best" not clearly, with ECMWF's route a little.** On average "Best" was between 32 minutes slower and 34 faster than the straight way. ECMWF's route was 6 to 48 minutes faster in all 12 cases, but 8 of the 12 ranges include zero. Against a route planned on the wind that came, "Best" lost at least 50 to 58 minutes, and 124 to 159 with the strict crew. On a trip of 23 hours that is a lot.

### Does the 8 in 10 time hold there?

**If the crew adapts, about as it should:** in 74 percent of 42 passages in the HRRR wind and in 81 percent in the ECMWF wind. With the strict crew only in 54 and 60 percent, and there the ranges leave out 80.

### What was counted apart there

- **16 sailings of the strict crew never got away from the start,** and so did 11 plans of the straight way. In the wide strip every boat arrived.
- **3 sailings of the strict crew touched land.** We sailed two of them again in a strip of nearly the same width, and they did not touch it. We do not know yet why they did.
- HRRR alone had no answer for 4, 72 and 96 of 96 passages, because it ends after 48 hours. RRFS had none for 8, 8 and 46, either because its newest run was too old or because its forecast ended too soon.

## Results: San Francisco to Santa Barbara, recent days

These results are from January 1, 2027, for the same five weeks, boats and rules: 24 days, 96 passages for each day ahead. The trip takes about 39 hours.

### How wrong is the arrival time there?

The numbers are for "Best". Each pair covers both crews and both versions of the wind that came.

| Leaving | Average size of the error | In minutes | Within 10 percent |
| --- | --- | --- | --- |
| right after the forecast | 10.2 to 14.1 % | 249 to 400 | 48 to 58 % of passages |
| 1 day later | 10.6 to 14.0 % | 253 to 394 | 49 to 54 % |
| 2 days later | 7.9 to 11.4 % | 200 to 307 | 53 to 72 % |

**The arrival was wrong by about 4 to 7 hours, and by 3 to 5 when the boat left 2 days later.** Trips 2 days later probably did better because they have no HRRR in them. It ends after 48 hours, and it was too strong here.

### What HRRR does to these numbers

**The plans do not have the correction of HRRR that the site uses on the West Coast now.** The whole run used raw wind, the plans as well as the wind that came. The middle error is between -10 and +1 percent, so most boats were slower than planned. Two things push that way:

- The HRRR forecast in "Best" was 9 percent too strong at the buoys. That is a real error of the old "Best", and the site now takes 6.4 percent off.
- The wind that came is 5 to 7 percent too light. That is an error of our test, and it makes the sailed times too long for every source.

How much does the correction change? We planned the Wednesdays of the five weeks again with it, 20 passages right after the forecast. This is a side look after the results were known, and it is not in any table. The plans became 5 percent longer, 1 hour and 40 minutes on average. Against the old sailed times the average error of "Best" falls from 14 to 16 percent to 10 to 12. On the same passages ECMWF had 5 to 7. In four passages from September 29 that we also sailed again, the sailed times in the wide strip changed by less than 1 percent. **So the site's "Best" should be closer here than the table says, but probably still behind ECMWF.**

### Is "Best" better than ECMWF alone there?

**No, not in the first two days. ECMWF alone was better right after the forecast and 1 day later.**

| Leaving | "Best" minus ECMWF, HRRR wind | "Best" minus ECMWF, ECMWF wind | Cases out of 4 whose range leaves out zero |
| --- | --- | --- | --- |
| right after the forecast | +0.3 and +2.0 points | +5.0 and +7.0 | 2 |
| 1 day later | +1.2 and +2.9 | +5.8 and +6.0 | 3 |
| 2 days later | -1.9 and -1.2 | +1.0 and +1.0 | 2, for "Best" |

ECMWF won in both winds on those two days, and the stations point the same way. So the rule is met here for the old "Best", as in New England and on the way to Bermuda. It is not shown for the "Best" that the site has now. The light wind that came also helps ECMWF, which has the least wind of all.

RRFS alone had a slightly smaller error than "Best", by 0.3 to 1.1 points right after the forecast (88 passages) and by 1.4 to 2.1 a day later (71). Most of these ranges include zero.

### Did the route help there?

**Yes, this is the first region where it did.** "Best" was faster than the straight way in all 12 cases, by 3 to 60 minutes on average if the crew adapts and by 38 to 129 with the strict crew. In 9 of the 12 the range leaves out zero. ECMWF's route was between 27 minutes slower and 190 faster. Against a route planned on the wind that came, "Best" lost at least 12 to 30 minutes, and 90 to 133 with the strict crew.

### Does the 8 in 10 time hold there?

**If the crew adapts, about as it should:** in 86 percent of 42 passages in the HRRR wind and in 76 percent in the ECMWF wind. With the strict crew it was 76 and 60 percent.

### What was counted apart there

No plan and no sailing touched land, passed a mark on the wrong side or needed sails that the boat does not have. One passage of "Best" was lost, because the strict crew never got away from the start on November 13. HRRR alone had no answer for 33, 96 and 96 of 96 passages, and RRFS for 8, 24 and 90.

## Results: the Caribbean loop, recent days

These results are from January 1, 2027, for the same five weeks and boats. The boat only leaves on Mondays, Wednesdays and Fridays and only right after the forecast. That is 15 days. On September 28 the files were already gone, so 14 days and 56 passages are left. The loop takes about 73 hours, between 54 and 100.

**Do not compare these numbers with the other regions.** HRRR does not reach there, so "Best" is RRFS at 13 km and then ECMWF. The boat sails only in ECMWF's wind, so ECMWF is judged by its own model. In the other regions there is a second wind that came, from HRRR.

### How wrong is the arrival time on the loop?

| | Average size of the error | In minutes | Within 10 percent |
| --- | --- | --- | --- |
| "Best" | 4.6 % (3.8 to 5.5) | 195 to 196 | 91 % of passages |
| ECMWF alone | 2.5 % (1.9 to 3.2) | 108 | 100 % |

**With "Best" the arrival was wrong by a little more than 3 hours.** The boats were mostly slower than planned, by 3 percent in the middle. Both crews have nearly the same numbers, because the 13 marks of the course leave little room for another way. This looks better than in the other regions, and two reasons have nothing to do with a better forecast: the trade wind is steady, and the truth comes from a model that is also part of the forecast.

### Is "Best" better than ECMWF alone on the loop?

**ECMWF was better by 2.0 and 2.1 points, and both ranges leave out zero. But the truth here is ECMWF's own wind, so this proves little.** The buoy does not point to ECMWF by our rule either. "Best" and RRFS alone are the same here, within 0.1 points.

### What else came out on the loop

- **Route:** the same as the straight way from mark to mark, within 2 minutes on average.
- **8 in 10 time:** it held in 11 of 14 passages.
- **Counted apart:** every boat with a forecast arrived, and nothing touched land. On October 19 RRFS was too old, so "Best" is only ECMWF on that day. RRFS alone ended too soon for 16 of 56 passages.

## Results: Los Angeles to Honolulu, recent days

These results are from January 1, 2027, for the same five weeks and boats: 24 days, 96 passages for each day ahead. The trip takes about 10 days, between 7 and 15.

**Do not compare these numbers with the other regions either.** There is one source, ECMWF at 0.25 degree, so "Best" is ECMWF. The wind that came is from the same model, every 3 hours. There are no waves and no current in this test, and no ensemble, so there is no 8 in 10 time.

### How wrong is the arrival time on the ocean?

| Leaving | Passages | Average size of the error | In hours | Within 10 percent |
| --- | --- | --- | --- | --- |
| right after the forecast | 91 | 5.8 to 6.1 % | 14 to 16 | 76 to 82 % of passages |
| 1 day later | 82 | 6.1 to 8.0 % | 15 to 20 | 65 to 76 % |
| 2 days later | 73 | 6.4 to 8.4 % | 15 to 20 | 63 to 81 % |

Each pair covers the two crews, and only one wind that came. **On a trip of about 10 days the arrival was wrong by 14 to 20 hours on average.** The middle error goes from about zero to between -3 and -8 percent when the boat leaves later, so late starts were mostly slower than planned.

Three things make these numbers look better or surer than they are:

- **The slow boat is missing.** The forecast ends after 15 days, and 42 of 288 passages were left out because a boat, or a route that we compare with, did not arrive before that. 40 of them are the J/109. So the rows do not hold the same boats. For the other three boats the error was 6.2 to 6.5 percent on all three days if the crew adapts, and 6.7, 8.3 and 8.4 percent with the strict crew.
- **The trips overlap.** A trip of 10 days sails into the weather of the next week. So these are more like three pieces of weather than five, and the ranges in the tables are too narrow.
- **The model is compared with itself.** Only the buoys near the two ends can check it.

### Did the route help on the ocean?

**On average yes, but it is only clear 2 days later.** The planned route was faster than the straight way by 3 and 5 hours right after the forecast, by less than 1 hour when leaving 1 day later, and by about 2 hours when leaving 2 days later. Only in the last case do the ranges leave out zero. Against a route planned on the wind that came it lost at least 2 to 4 hours, and 10 to 13 with the strict crew.

### What was counted apart on the ocean

No plan and no sailing touched land or needed sails that the boat does not have, and no boat got stuck at the start. "Best" had no plan for 1, 11 and 20 of 96 passages, and 1 and 2 more did not arrive, all because the forecast or the wind that came ended too soon.

## "Best" against ECMWF in all regions

On December 31, 2026 we said that one source is only called better if it wins in both versions of the wind that came. A change of "Best" also needs the stations to point the same way. Here are all regions together. The points are the average size of the error of "Best" minus that of ECMWF alone, so above zero ECMWF was closer. Each cell has the crew that adapts and then the strict crew. "Clear" counts how many of the four ranges leave out zero on the side of ECMWF, and how many on the side of "Best".

| Region | Leaving | In the HRRR wind | In the ECMWF wind | Clear for ECMWF / for "Best" | Wins in both winds | Stations point to | Rule met |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Lake Michigan, old "Best" | right away | -2.0, -1.6 | +0.8, +0.6 | 0 / 2 | neither | neither | no |
| | 1 day later | +0.5, +1.1 | +2.1, +2.2 | 0 / 0 | ECMWF | neither | no |
| | 2 days later | -0.6, +0.4 | -0.2, +0.2 | 0 / 0 | neither | neither | no |
| New England | right away | +1.4, +1.2 | +2.3, +2.1 | 3 / 0 | ECMWF | ECMWF | **for ECMWF** |
| | 1 day later | +1.1, +0.9 | +0.9, +0.6 | 0 / 0 | ECMWF | ECMWF | for ECMWF |
| | 2 days later | +1.0, +2.0 | +0.3, +1.1 | 1 / 0 | ECMWF | ECMWF | for ECMWF |
| Newport to Bermuda | right away | +0.8, +0.8 | +1.2, +0.8 | 0 / 0 | ECMWF | ECMWF | for ECMWF |
| | 1 day later | +2.3, +2.8 | +1.5, +2.5 | 4 / 0 | ECMWF | ECMWF | **for ECMWF** |
| | 2 days later | +0.9, +0.6 | +1.0, +0.5 | 2 / 0 | ECMWF | ECMWF | for ECMWF |
| Florida and Bahamas | right away | +0.4, +1.3 | +2.8, +3.4 | 2 / 0 | ECMWF | neither | no |
| | 1 day later | -5.1, -1.5 | -0.0, +2.1 | 0 / 1 | neither | neither | no |
| | 2 days later | +0.8, +2.9 | +1.0, +2.4 | 0 / 0 | ECMWF | neither | no |
| US West Coast, old "Best" | right away | +0.3, +2.0 | +5.0, +7.0 | 2 / 0 | ECMWF | ECMWF | for ECMWF |
| | 1 day later | +1.2, +2.9 | +5.8, +6.0 | 3 / 0 | ECMWF | ECMWF | **for ECMWF** |
| | 2 days later | -1.9, -1.2 | +1.0, +1.0 | 0 / 2 | neither | ECMWF | no |
| Caribbean loop | right away | none | +2.0, +2.1 | 2 of 2 / 0 | can not be said | neither | no |
| Ocean | all | none | "Best" is ECMWF | | | | nothing to compare |

What the stations said about the forecasts, 6 to 48 hours ahead:

| Region | On the water | ECMWF, speed and vector error | "Best", speed and vector error | Weeks with a lower vector error of ECMWF |
| --- | --- | --- | --- | --- |
| Lake Michigan, old "Best" | buoys and stations over the lake | -15 %, 6.7 kn | -2 %, 7.1 kn | 5 of 5 |
| New England | buoys | -2 %, 5.0 kn | +6 %, 5.8 kn | 4 of 5 |
| Newport to Bermuda | buoys | 0 %, 6.1 kn | +6 %, 7.3 kn | 5 of 5 |
| Florida and Bahamas | 3 stations, all far from the course | -17 %, 7.0 kn | -10 %, 7.3 kn | 4 of 5 |
| US West Coast, old "Best" | 11 buoys | -3 %, 5.5 kn | +9 %, 6.6 kn | 5 of 5 |
| Caribbean loop | 1 buoy | -7 %, 4.4 kn | -1 %, 5.5 kn | 5 of 5 |

**The rule is met in New England, on the way to Bermuda, and on the first two days on the West Coast. Each time it is met for ECMWF. "Best" did not win in both winds anywhere.** On Lake Michigan, off Florida and in the Caribbean the rule is not met, and "Best" stays there.

This is less than it looks. In the 8 rows where the rule is met the differences outside the West Coast are between 0.3 and 2.8 points, and in 3 of these rows most ranges hold zero. New England and the way to Bermuda had the same weather and share a buoy, so they are not two separate proofs. All of it is five weeks of one autumn.

### Two things that blur this

- **The site has another "Best" now.** It turns the wind of HRRR by -8.4 degrees on the Great Lakes and multiplies its speed by 0.936 on the West Coast. No plan in these tables has that. So the rows of Lake Michigan and the West Coast judge a "Best" that is gone. In our side look at 20 passages on the West Coast the correction took away part of the gap to ECMWF, but not all. New England, Bermuda, Florida and the Caribbean have no correction, so there it is the "Best" of the site.
- **The wind that came is a model too.** The HRRR version favors "Best", which starts with HRRR, and the ECMWF version favors ECMWF. That is why we ask for both. But both versions are too light in every region where they could be checked, and a light truth favors the source with the least wind. At the stations that was always ECMWF. So a win in both winds alone is not enough, and the stations have to agree. Even they are not neutral: a smooth forecast gets a smaller vector error than one with much detail at the wrong time or place.

### The question for the held back weeks

This was written on January 1, 2027, before any result of a held back day was looked at. The four weeks of October 12, November 2, November 23 and December 14 are opened once, after the engine is final. They have 20 days, so 240 passages in each region.

**The question: in this region, was the arrival time of ECMWF alone closer than the one of the "Best" that the site uses today?**

- **Where:** New England, Newport to Bermuda, and San Francisco to Santa Barbara. Each gets its own answer. The other regions are reported too, but change nothing, whatever comes out.
- **Which "Best":** the one of the site on the day the weeks are opened, with the HRRR correction on the West Coast and on Lake Michigan. So those plans have to be made with it first. The wind that came stays raw. The held back months of the older days do not count here, because "Best" has no RRFS there.
- **One number in each region:** the average size of the error over all passages that both sources answer, with the departures 0, 1 and 2 days after the forecast together. The site makes one "Best" for a place and not one for each day of leaving, so there is one answer.
- **Yes means:** ECMWF has the smaller number in all four cases, for both crews and in both versions of the wind that came. And over all buoys of the region together, 6 to 48 hours ahead, it has the lower vector error and the smaller mean speed error, and the lower vector error in at least 3 of the 4 weeks. The stations are the ones in this document.
- **Anything else means no,** and "Best" stays in that region. No other source, mix, day or boat is tried on these weeks afterwards.
- **The numbers of both sources are published,** whatever the answer is. The ranges are given too, but they do not decide, because four weeks are too few for them.

What the open weeks would have answered to the part about the arrival, with the old "Best":

| Region | Passages | Four cases, in points: HRRR wind, then ECMWF wind | How often 4 weeks drawn from the 5 say yes |
| --- | --- | --- | --- |
| New England | 285 | +1.2, +1.4, +1.2, +1.3 | 97 in 100 |
| Newport to Bermuda | 287 | +1.3, +1.4, +1.2, +1.2 | 89 in 100 |
| US West Coast | 287 | -0.1, +1.2, +3.9, +4.6 | 43 in 100 |

So on the West Coast a no is likely even if ECMWF is a little better, and the correction makes the gap smaller still. A no does not prove that "Best" is better. A yes alone would not prove much either, because the four cases are not independent and can agree by chance. It counts because the open weeks said the same before.

**It is decided that "Best" follows the answer.** Where it is yes, ECMWF alone takes its place. Where it is no, "Best" stays. Until the weeks are opened it stays as it is everywhere. They are opened only when the engine is final, because they also give the final numbers.

## Boats that never got away from the start

The program then says "the boat cannot get out of the narrow water around the start in this wind". In all these cases the narrow water is not a harbor. It is our own strip. This is how many passages it took out of the tables of "Best" and ECMWF, each out of 288, and out of 56 for the Caribbean loop:

| Region | Left out for this reason | Left out for other reasons |
| --- | --- | --- |
| Lake Michigan | 0 | 0 |
| New England | 2 | 1, the forecast ended too soon |
| Newport to Bermuda | 1 | 0 |
| Florida and Bahamas | 16 | 2, the boat touched land |
| US West Coast | 1 | 0 |
| Caribbean loop | 0 | 0 |
| Los Angeles to Honolulu | 0 | 42, the forecast or the wind that came ended too soon |

**Why so many off Miami? The Gulf Stream.** The strict strip is less than 5 miles wide to each side. In a light or foul wind the Stream carries the boat north out of it. We planned five of these trips again without the current, and every one got through. A real crew would let itself be carried and would not fight to stay in the strip. In New England and on the way to Bermuda the boat had to beat to windward. There it stayed stuck without the current too, but a strip of 5 percent was enough.

**Do the results look better without these passages? No.** Most of them have a sailed time in the wide strip, and many in the narrow one. With all of these put back, the average error of "Best" in Florida moves by 0.4 points or less, up in some rows and down in others. In New England, to Bermuda and on the West Coast it moves by 0.1 or less. Three things stay open:

- The stuck sailings themselves have no time, so they are missing even then. For "Best" these are 2 in Florida, 2 in New England, 1 to Bermuda and 1 on the West Coast.
- The comparison with the straight way lacks 11 trips in Florida in which the straight way was hardest. So it probably shows too little gain for the route.
- The same push makes some of the strict sailings slow that did arrive. On October 7 a trip took 38 hours in the narrow strip and 24 without the current. So the numbers of the strict crew are too bad in Florida, and the ones of the crew that adapts are the better guide.

The site has the same strip of 3 percent around the straight way, so it can give the same message off Miami.

## The largest errors, one by one

For the 5 largest errors of "Best" in each region, counting each day and departure once, we planned the route again and looked at the track and the wind along it. We also sailed each in strips of 3 to 20 percent and without a strip. On the ocean we did that for two of the five. On the Caribbean loop it was not needed, because both crews took the same time.

**All 35 come from the weather, but in three of them most of it comes from the narrow strip.** The track is sensible in each, and the forecast wind was clearly different from the wind that came, or a small delay ran into a calm:

- **Lake Michigan:** on October 28 and 29 the forecast had 2 to 7 knots in the northern half, and 10 to 14 came. So 46 hours became 30. On November 9 the forecast had 17 to 21 knots and 10 to 14 came, so 23 hours became 41 for the strict crew. On October 19 and 20 the boat met 2 to 8 knots where 8 to 13 were forecast.
- **New England:** on October 8 and 9 and November 9 the wind died off Halifax, and a boat that was a little late got caught in it. So 34 hours became 46. On November 9 most of the error comes from the narrow strip: 25 hours became 27 for the crew that adapts and 36 for the strict one. On September 29 there were only 2 to 5 knots at Halifax for more than half a day. On October 29 there was more wind than forecast, so 30 hours became 25.
- **Newport to Bermuda:** on October 22, 23 and 26 a good northeast wind was blowing 100 miles south of Newport, with light air in between for more than a day. The plan got through in time. The real start was lighter, the boat was some hours late, and it was caught there. So 49 hours became 84, and on October 26 even 98. For October 23 and 26 we checked this by planning to places on the way: no other way was faster. On October 7 the forecast had 17 to 20 knots and 10 to 13 came. There 56 hours became 64 to 68 for the crew that adapts and 88 for the strict one. On October 2 the forecast had 6 to 11 knots before Bermuda and 12 to 24 came, so 70 hours became 48.
- **Florida and the Bahamas:** "Best" takes HRRR first, and on October 22 and 23 HRRR had a hole with 5 to 9 knots before Nassau, where 13 to 17 came. So 21 hours became 14, and 16 became 11. On October 27 HRRR had 6 to 12 knots after the first hours, and 13 to 26 came over the first 70 miles. There 33 hours became 21. On October 26 the forecast had 10 to 13 knots in the middle of the trip and 1 to 5 came, so 21 hours became 37 to 40. On October 7 the plan went south first. The wind came from the south-southeast and not from the east, so this became a beat in the Gulf Stream. There 19 hours became 24 for the crew that adapts and 42 for the strict one, mostly because of the Gulf Stream.
- **San Francisco to Santa Barbara:** on November 13 HRRR had 18 to 22 knots over the first 80 miles, and 8 to 14 came. So 21 hours became 29 for the crew that adapts and 39 for the strict one. On October 19 HRRR had 10 to 16 knots from the south over the last 200 miles and 3 to 5 came, so 38 hours became 52 to 62. On October 28 HRRR was too strong again: 12 knots at the end of one trip, where 2 to 8 came, and 14 to 18 at the start of the next, where 9 to 12 came. There 33 and 34 hours became 52 to 54. On October 22 the plan had almost no wind before Santa Barbara and 4 to 9 knots came, so 41 hours became 30.
- **Caribbean loop:** RRFS, which "Best" uses first there, had another strength of the trade wind than ECMWF. On October 2 it had about 3 knots more on the first 100 miles, and 9 knots behind Guadeloupe where ECMWF had almost calm. So 54 hours became 63. On October 7 RRFS had 17 knots behind Guadeloupe and 6 came, which cost about half of the 6 hours. On November 9 the boat lost nearly all of its 10 hours before Guadeloupe, with mostly 6 to 10 knots forecast and 3 to 7 that came. On October 28 it lost 10 hours, spread over the whole loop. On October 5 it was the other way round: RRFS had 11 to 12 knots in the northwest of the loop and 14 to 15 came, so 74 hours became 68. Nobody measured the wind behind Guadeloupe, so we do not know which model is right there.
- **Los Angeles to Honolulu:** four of the five are the Corsair 36 on trips that began between October 28 and 30. The plan went to the north to use a front. Between about 1100 and 1800 miles it had 16 to 25 knots, and 5 to 15 came. So 183 to 208 hours became 222 to 257 if the crew adapts and 245 to 296 with the strict crew. **On these four trips the straight way was 3 to 21 hours faster than the planned route if the crew adapts.** The fifth is the F-31R that left on November 14. The last 600 miles had 12 to 17 knots in the plan. Only 5 to 14 came, for the strict crew partly from ahead, so 206 hours became 232 and 265.

Such errors matter to a sailor: when the plan just gets through a gap before the wind dies, a small delay can cost a day. The arrival time alone does not show that.

**But the search itself has a fault in narrow strips.** We found it by asking for something impossible: a boat in a strip of 3 percent can not be faster than one in a strip of 10 percent, because the wide strip contains the narrow one.

- In 9 of 23,080 sailings in the seven regions the narrow strip was faster by more than 2 percent. The worst is New England, October 20, F-31R with ECMWF's route: 55.7 hours in the strip of 10 percent, 47.8 in the one of 3 percent and 46.0 without a strip.
- On the ocean the search in the narrow strip is not exact. We asked for one of the largest errors again in a slightly different way, and the strict crew took 279 hours and not 288. In a strip of 5 percent it took 248.
- In New England and on the way to Bermuda 3 sailings of the strict crew "cannot get out of the narrow water around the start", although a wider strip gives a normal time. Two are from October 20 in New England and one from October 9 on the way to Bermuda. In all three the boat had to beat to windward from the start.

The fault is rare and hardly moves the averages: the worst case adds about 6 minutes to one average of ECMWF. But it can only be seen when the narrow strip wins, so there may be more such cases. The site uses strips too, for the straight way and for the 8 in 10 time.

## Where the error comes from

After the first results, one input at a time is replaced and everything is run again: measured wind, then measured current, then the high and low boat tables, then finer steps. Each gives a number of minutes by region and days ahead. The largest one is worked on first.

## What the archives do not have

- The files that the site reads are kept for about 93 days. RRFS has no older archive at all, so "Best" can only be tested in autumn and early winter. It has not been tested in spring and summer.
- HRRR has nothing for the Caribbean and the ocean.
- Older days have no waves, because we found no archive of past forecasts of them. They have no current either. NOAA has old forecasts of its coastal models from March 2026 on, but not for the months before, so we leave it out on all older days.
- The coastal models end early. As on the site, the hours of a long passage are read 3 hours apart and only up to a fixed size, so the current of Lake Michigan stops about 3 days after the start. After that the boat sails without current.
- HYCOM has past current for the open ocean, but its server tells programs to stay out of the data folders. We do not use it.

## How to run it

All weather goes to `backtest/weather/`, which is not in git. Run these in `backtest/`, with Node 26 or newer:

```sh
uv run weather-router-backtest forecast-jobs recent > weather/recent-jobs.jsonl
node fetchForecasts.ts < weather/recent-jobs.jsonl
uv run weather-router-backtest forecast-jobs ensemble > weather/ensemble-jobs.jsonl
node fetchForecasts.ts < weather/ensemble-jobs.jsonl
uv run weather-router-backtest forecast-jobs coastal-current > weather/coastal-current-jobs.jsonl
node fetchForecasts.ts < weather/coastal-current-jobs.jsonl
uv run weather-router-backtest fetch-past older-hrrr
uv run weather-router-backtest fetch-past came
uv run --script check_wind.py came
uv run --script check_wind.py forecasts
uv run --script check_wind.py correction
uv run --script check_wind.py came --region new-england
taskset -c 0-3 uv run weather-router-backtest run --processes 1
```

Every step skips what is already there, so it can be stopped and started again. `check_wind.py` compares the wind that came and the forecasts with the stations on Lake Michigan, or in another region with `--region`. Its command `correction` tests the corrections of HRRR on the lake and in California. The last command of all writes one line for each passage and source to `backtest/results/`. It finishes one region after the other and starts with Lake Michigan, the recent days first.

The held back weeks are run once, with the correction of HRRR that the site has. It needs Node on the `PATH`, because the site's own code makes the correction:

```sh
taskset -c 4-9 uv run weather-router-backtest run --held-back --corrected --processes 2 --program PROGRAM
uv run --script check_wind.py answer --held-back --program PROGRAM
uv run weather-router-backtest report --held-back --corrected
```

The first command leaves out a week whose wind that came is not there yet, and says so. Run it again later and it only does what is missing. The second one prints yes or no for each region of the question. It waits until all days are sailed and NDBC has the December files of all buoys.

`uv run weather-router-backtest report` prints the tables of all results so far. With `--held-back` it prints only those of the held back days.

`taskset` says how many processor cores it may use, and `--processes` how many days it works on side by side. Each process gets an equal part of the cores. For 20 cores use `taskset -c 0-19` and `--processes 2`, because one process never uses more than 16. One process took 0.4 GB of memory with 1 core and 0.65 GB with 4, so two with 10 cores each should stay near 2.5 GB. One recent day on Lake Michigan took 3700 seconds of processor time, on a computer that was busy with other work.

## Changes to this plan

- December 31, 2026, before any result: the current of NOAA's coastal models was added, and gales without sails are counted apart.
- December 31, 2026, before any result: the boat no longer follows the plan point by point through the real wind. It sails freely in a strip around the planned track, past the same marks. A review had tried the old rule with made-up changes of the wind. On the Caribbean loop, with the wind turned by 10 degrees, a plan of 63.5 hours took 137.8 hours, while the best route took 61.8. The boat tacked 1498 times on one leg of 0.1 miles and crossed land 46 times. In open water, 9 of 106 passages passed the mark on the wrong side. Passages that touch land or pass a mark on the wrong side in the real wind now get no error either.
- December 31, 2026, before any result:
  - Each plan is sailed in two strips, 10 and 3 percent wide, and neither is called the result. The width changes the numbers too much to choose one.
  - The Caribbean loop has fewer passages, because one search there takes about ten times as long.
  - "Best" goes on without a model that the site leaves out too. Before, such a day had no answer.
  - Lake Michigan is run first, together with a check against its buoy and shore stations.
  - A route planned on the wind that came is no longer sailed once more in that wind. Its own time is what we need.
- **How "Best" is judged, decided on December 31, 2026, before any real run:** the error of the arrival time alone never decides which wind the site uses. On Lake Michigan the wind that came is about 15 percent too light on the water, and so are ECMWF's forecasts there. So ECMWF would look better than it is. A change needs the check against stations to point the same way.
- January 1, 2027, while the real run was going. These choices were made before its errors were read for the tables, except that all days ahead now share one table. How the tables of `weather-router-backtest report` are built, where the plan had left it open:
  - "Passages where all of them have an answer" means that each source in the table has a plan, arrives in both strips and both kinds of wind, and has no fault. The straight way and the routes on the wind that came must be there too.
  - HRRR ends after 48 hours, so it almost never has an answer 1 or 2 days ahead. A table of all sources is then empty. So "Best" is also compared with each single model, on the passages where these two have an answer.
  - Time lost and time gained are averages. The share of passages within 10 percent was added.
  - A boat that does not arrive before the weather ends was too late for its 8 in 10 time. One with a fault does not count.
  - Ranges come from drawing whole weeks 1000 times, and hold 9 of 10 draws. With fewer than 3 weeks there is no range.
  - Nothing can be said about 3 days ahead. The plan only has departures 0, 1 and 2 days after the forecast.
- January 1, 2027: "Best" is not changed in any region before all regions are in, whatever the rule says for a single one.
- January 1, 2027, when all regions were in:
  - In the Caribbean there is only one version of the wind that came, so the rule "wins in both versions" can not be used there. On the ocean "Best" is one model, so there is nothing to compare. The tables there show "Best" alone.
  - There is no 8 in 10 time on the ocean, because we have no ensemble for it.
  - The question for the held back weeks was fixed before they were opened. It stands at the end of "Best against ECMWF in all regions". It is decided that the weeks are opened once, when the engine is final, and that "Best" follows the answer.
  - The plans for the held back weeks use HRRR with the correction of the site, made by the code of the site. On November 12 the result was the same as what the site loads, number for number, on the West Coast and on Lake Michigan. The results of raw HRRR stay as they are and are kept apart.
  - The answer counts passages as all tables here do. So the straight way and the routes on the wind that came must have an answer too, and not only "Best" and ECMWF.
- January 1, 2027, after the results of New England and Newport to Bermuda were read: the forecasts were compared with stations there too, because our rule about "Best" asks for it. What counts as pointing the same way was written down before those stations were looked at.

## All tables

This is what `weather-router-backtest report` prints for the regions that are complete.

### Lake Michigan, Chicago to Mackinac

**On the water both versions of the wind that came are about 15 percent too light. So the sailed times are too long, and plans look too hopeful.**

#### Lake Michigan, Chicago to Mackinac: Recent days

25 days in 5 weeks or months.

RRFS was too old on 2 of these days, so the boat was planned without it.

##### Best, HRRR, RRFS and ECMWF, where all of them have an answer

1 days ahead there is no such passage.

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 69 | -5.0% (-6.2% to -2.3%) | -6.4% (-7.1% to -5.4%) | +2 (+1 to +4) | +33 (+25 to +44) | -0 (-3 to +2) / +19 (+10 to +33) |
| 0 | HRRR | HRRR | 69 | -5.0% (-6.2% to -3.0%) | -6.5% (-7.2% to -5.3%) | +2 (-0 to +5) | +33 (+24 to +45) | -0 (-3 to +2) / +18 (+10 to +32) |
| 0 | RRFS | HRRR | 69 | -5.3% (-8.8% to -2.5%) | -5.7% (-10.4% to -3.7%) | +3 (+1 to +5) | +44 (+33 to +57) | -1 (-3 to +1) / +8 (-2 to +21) |
| 0 | ECMWF | HRRR | 69 | -3.7% (-6.1% to +1.6%) | -5.6% (-9.2% to +0.5%) | +4 (+2 to +5) | +48 (+32 to +70) | -2 (-4 to +0) / +4 (-3 to +11) |
| 0 | Best | ECMWF | 69 | -1.5% (-5.8% to +0.4%) | -2.7% (-7.1% to +0.3%) | +2 (+0 to +4) | +28 (+17 to +42) | -0 (-1 to +1) / +3 (-6 to +11) |
| 0 | HRRR | ECMWF | 69 | -1.4% (-6.0% to +0.4%) | -2.7% (-7.1% to -0.1%) | +2 (+1 to +4) | +27 (+17 to +40) | -0 (-1 to +1) / +4 (-5 to +12) |
| 0 | RRFS | ECMWF | 69 | -0.7% (-3.9% to +1.3%) | -0.9% (-5.3% to +1.1%) | +2 (+0 to +4) | +28 (+18 to +41) | -0 (-0 to +0) / +3 (-9 to +12) |
| 0 | ECMWF | ECMWF | 69 | +1.2% (+0.7% to +3.0%) | +0.7% (-0.3% to +1.3%) | +1 (-0 to +2) | +19 (+9 to +35) | +1 (-0 to +2) / +12 (-8 to +25) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 6.6% (5.7% to 7.8%) | 7.8% (6.6% to 9.5%) | 129 (102 to 158) | 155 (123 to 197) | 77% (66% to 84%) | 72% (61% to 80%) |
| 0 | HRRR | HRRR | 6.7% (5.8% to 7.8%) | 7.9% (6.7% to 9.6%) | 131 (104 to 161) | 158 (125 to 200) | 77% (66% to 84%) | 72% (61% to 80%) |
| 0 | RRFS | HRRR | 8.8% (7.6% to 10.6%) | 9.2% (7.6% to 11.4%) | 171 (136 to 221) | 184 (147 to 243) | 68% (52% to 78%) | 64% (48% to 74%) |
| 0 | ECMWF | HRRR | 8.1% (6.9% to 9.6%) | 8.4% (7.4% to 9.7%) | 158 (131 to 193) | 166 (141 to 210) | 70% (53% to 82%) | 65% (49% to 80%) |
| 0 | Best | ECMWF | 5.3% (3.6% to 7.1%) | 5.9% (3.8% to 8.0%) | 102 (66 to 142) | 116 (70 to 168) | 84% (75% to 91%) | 83% (70% to 93%) |
| 0 | HRRR | ECMWF | 5.4% (3.7% to 7.2%) | 5.9% (3.9% to 8.1%) | 104 (66 to 146) | 118 (70 to 170) | 84% (75% to 91%) | 83% (70% to 93%) |
| 0 | RRFS | ECMWF | 6.7% (4.4% to 9.0%) | 7.0% (4.7% to 9.4%) | 126 (79 to 172) | 136 (85 to 195) | 77% (60% to 89%) | 77% (60% to 89%) |
| 0 | ECMWF | ECMWF | 4.1% (3.4% to 4.9%) | 4.2% (3.4% to 5.4%) | 76 (62 to 100) | 80 (60 to 116) | 91% (81% to 98%) | 91% (81% to 98%) |

##### Best and HRRR, where all of them have an answer

1 days ahead there is no such passage.

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 69 | -5.0% (-6.2% to -2.3%) | -6.4% (-7.1% to -5.4%) | +2 (+1 to +4) | +33 (+25 to +44) | -0 (-3 to +2) / +19 (+10 to +33) |
| 0 | HRRR | HRRR | 69 | -5.0% (-6.2% to -3.0%) | -6.5% (-7.2% to -5.3%) | +2 (-0 to +5) | +33 (+24 to +45) | -0 (-3 to +2) / +18 (+10 to +32) |
| 0 | Best minus HRRR | HRRR | 69 | -0.0% (-1.0% to +0.7%) | +0.0% (-0.0% to +0.1%) | +0 (-1 to +2) | -1 (-2 to +0) | -0 (-2 to +1) / +1 (-0 to +2) |
| 0 | Best | ECMWF | 69 | -1.5% (-5.8% to +0.4%) | -2.7% (-7.1% to +0.3%) | +2 (+0 to +4) | +28 (+17 to +42) | -0 (-1 to +1) / +3 (-6 to +11) |
| 0 | HRRR | ECMWF | 69 | -1.4% (-6.0% to +0.4%) | -2.7% (-7.1% to -0.1%) | +2 (+1 to +4) | +27 (+17 to +40) | -0 (-1 to +1) / +4 (-5 to +12) |
| 0 | Best minus HRRR | ECMWF | 69 | -0.1% (-0.1% to +0.8%) | +0.0% (-0.1% to +0.5%) | +0 (-0 to +0) | +0 (-0 to +1) | -0 (-0 to +0) / -0 (-1 to +0) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 6.6% (5.7% to 7.8%) | 7.8% (6.6% to 9.5%) | 129 (102 to 158) | 155 (123 to 197) | 77% (66% to 84%) | 72% (61% to 80%) |
| 0 | HRRR | HRRR | 6.7% (5.8% to 7.8%) | 7.9% (6.7% to 9.6%) | 131 (104 to 161) | 158 (125 to 200) | 77% (66% to 84%) | 72% (61% to 80%) |
| 0 | Best minus HRRR | HRRR | -0.1% (-0.2% to +0.0%) | -0.1% (-0.2% to -0.0%) | -2 (-5 to +0) | -3 (-5 to -1) | +0% (+0% to +0%) | +0% (+0% to +0%) |
| 0 | Best | ECMWF | 5.3% (3.6% to 7.1%) | 5.9% (3.8% to 8.0%) | 102 (66 to 142) | 116 (70 to 168) | 84% (75% to 91%) | 83% (70% to 93%) |
| 0 | HRRR | ECMWF | 5.4% (3.7% to 7.2%) | 5.9% (3.9% to 8.1%) | 104 (66 to 146) | 118 (70 to 170) | 84% (75% to 91%) | 83% (70% to 93%) |
| 0 | Best minus HRRR | ECMWF | -0.1% (-0.1% to -0.0%) | -0.1% (-0.1% to -0.0%) | -2 (-4 to -1) | -2 (-3 to -0) | +0% (+0% to +0%) | +0% (+0% to +0%) |

##### Best and RRFS, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 88 | -3.2% (-5.8% to -1.7%) | -5.9% (-6.6% to -4.2%) | +6 (+2 to +16) | +41 (+31 to +55) | +2 (-0 to +4) / +22 (+11 to +37) |
| 0 | RRFS | HRRR | 88 | -2.5% (-5.3% to -1.3%) | -3.5% (-5.7% to -2.8%) | +6 (+2 to +12) | +47 (+36 to +61) | +2 (+0 to +5) / +15 (+1 to +30) |
| 0 | Best minus RRFS | HRRR | 88 | -0.7% (-3.2% to +1.2%) | -2.4% (-2.9% to -0.0%) | +1 (-1 to +3) | -6 (-12 to +0) | -1 (-3 to +1) / +6 (-0 to +12) |
| 0 | Best | ECMWF | 88 | -1.1% (-2.9% to +0.4%) | -2.3% (-5.2% to +0.5%) | +2 (-0 to +3) | +28 (+19 to +38) | +0 (-1 to +1) / +6 (-4 to +15) |
| 0 | RRFS | ECMWF | 88 | +0.4% (-2.1% to +1.3%) | -0.4% (-3.4% to +1.1%) | +1 (-0 to +3) | +35 (+20 to +55) | +0 (-0 to +1) / -1 (-18 to +11) |
| 0 | Best minus RRFS | ECMWF | 88 | -1.5% (-2.1% to -0.3%) | -1.9% (-3.0% to -0.3%) | +0 (-0 to +1) | -7 (-24 to +3) | -0 (-1 to +0) / +7 (-3 to +24) |
| 1 | Best | HRRR | 79 | -3.4% (-6.2% to +0.2%) | -5.3% (-8.3% to -4.0%) | +6 (+2 to +10) | +72 (+55 to +95) | +1 (-1 to +2) / -6 (-9 to -3) |
| 1 | RRFS | HRRR | 79 | -1.7% (-6.0% to +0.1%) | -5.5% (-8.8% to -3.2%) | +7 (+2 to +14) | +71 (+54 to +90) | -1 (-5 to +3) / -4 (-12 to +5) |
| 1 | Best minus RRFS | HRRR | 79 | -1.7% (-2.9% to +1.1%) | +0.2% (-1.3% to +1.4%) | -1 (-6 to +3) | +1 (-8 to +12) | +1 (-3 to +6) / -1 (-12 to +8) |
| 1 | Best | ECMWF | 79 | +0.4% (-5.5% to +3.3%) | -1.2% (-6.2% to +1.8%) | +1 (-0 to +3) | +31 (+18 to +48) | +1 (-0 to +2) / +2 (-4 to +8) |
| 1 | RRFS | ECMWF | 79 | +0.4% (-3.3% to +2.4%) | -1.4% (-4.7% to +1.8%) | +2 (+0 to +4) | +35 (+25 to +43) | +0 (-1 to +1) / -2 (-18 to +14) |
| 1 | Best minus RRFS | ECMWF | 79 | -0.0% (-2.5% to +2.2%) | +0.2% (-3.0% to +1.2%) | -1 (-2 to -0) | -4 (-17 to +10) | +1 (+0 to +2) / +4 (-10 to +17) |
| 2 | Best | HRRR | 10 | -15.5% (-16.7% to +6.4%) | -16.9% (-18.2% to +4.1%) | -0 (-1 to +0) | +41 (+39 to +45) | +1 (+0 to +1) / -10 (-22 to -1) |
| 2 | RRFS | HRRR | 10 | -15.8% (-17.5% to +6.0%) | -16.7% (-18.7% to +2.7%) | -1 (-1 to +0) | +40 (+35 to +50) | +1 (+0 to +2) / -9 (-31 to +3) |
| 2 | Best minus RRFS | HRRR | 10 | +0.3% (+0.0% to +0.8%) | -0.2% (-0.5% to +1.4%) | +0 (+0 to +1) | +1 (-9 to +5) | -0 (-1 to +0) / -1 (-5 to +9) |
| 2 | Best | ECMWF | 10 | -5.4% (-5.9% to +5.9%) | -5.4% (-6.2% to +5.9%) | +0 (+0 to +0) | +8 (+7 to +10) | +0 (+0 to +0) / -1 (-4 to +5) |
| 2 | RRFS | ECMWF | 10 | -5.5% (-6.9% to +6.3%) | -5.6% (-7.3% to +5.2%) | +0 (+0 to +0) | +10 (+8 to +12) | +0 (+0 to +0) / -2 (-4 to +3) |
| 2 | Best minus RRFS | ECMWF | 10 | +0.2% (-0.4% to +0.9%) | +0.2% (+0.1% to +1.0%) | +0 (+0 to +0) | -1 (-2 to -1) | +0 (+0 to +0) / +1 (+1 to +2) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 5.9% (5.3% to 6.5%) | 7.0% (6.2% to 7.8%) | 122 (102 to 141) | 151 (122 to 175) | 80% (72% to 85%) | 76% (68% to 83%) |
| 0 | RRFS | HRRR | 7.7% (6.9% to 8.8%) | 8.0% (7.1% to 9.0%) | 160 (131 to 194) | 166 (139 to 199) | 74% (63% to 81%) | 70% (61% to 78%) |
| 0 | Best minus RRFS | HRRR | -1.9% (-2.5% to -1.3%) | -0.9% (-1.4% to -0.4%) | -38 (-60 to -20) | -16 (-31 to -3) | +6% (+0% to +12%) | +6% (-2% to +13%) |
| 0 | Best | ECMWF | 5.2% (4.1% to 6.2%) | 5.5% (4.0% to 6.8%) | 109 (77 to 140) | 117 (82 to 149) | 84% (80% to 88%) | 84% (76% to 92%) |
| 0 | RRFS | ECMWF | 6.7% (4.5% to 8.7%) | 6.5% (4.7% to 8.3%) | 140 (90 to 195) | 137 (92 to 184) | 76% (62% to 89%) | 80% (69% to 89%) |
| 0 | Best minus RRFS | ECMWF | -1.5% (-2.8% to -0.4%) | -1.0% (-2.2% to -0.0%) | -31 (-61 to -9) | -20 (-47 to +3) | +8% (-1% to +19%) | +5% (+1% to +9%) |
| 1 | Best | HRRR | 7.9% (6.3% to 9.6%) | 9.0% (7.8% to 10.1%) | 161 (119 to 206) | 194 (152 to 244) | 75% (65% to 85%) | 63% (53% to 72%) |
| 1 | RRFS | HRRR | 8.9% (7.0% to 11.0%) | 10.0% (8.3% to 11.6%) | 185 (140 to 230) | 219 (179 to 263) | 65% (57% to 72%) | 63% (54% to 76%) |
| 1 | Best minus RRFS | HRRR | -1.0% (-1.9% to -0.1%) | -1.0% (-1.8% to -0.1%) | -24 (-42 to -2) | -25 (-43 to -3) | +10% (+6% to +13%) | +0% (-12% to +9%) |
| 1 | Best | ECMWF | 7.1% (5.7% to 8.6%) | 7.2% (5.6% to 8.9%) | 139 (106 to 172) | 147 (105 to 192) | 82% (76% to 90%) | 81% (69% to 91%) |
| 1 | RRFS | ECMWF | 8.5% (6.2% to 10.9%) | 8.6% (6.5% to 10.6%) | 166 (125 to 206) | 177 (132 to 216) | 66% (54% to 81%) | 67% (54% to 83%) |
| 1 | Best minus RRFS | ECMWF | -1.4% (-2.5% to -0.1%) | -1.4% (-2.6% to +0.0%) | -27 (-49 to -1) | -30 (-54 to +0) | +16% (+6% to +29%) | +14% (-3% to +32%) |
| 2 | Best | HRRR | 14.6% (11.5% to 16.8%) | 15.7% (10.0% to 19.0%) | 220 (169 to 264) | 246 (160 to 308) | 40% (20% to 67%) | 20% (0% to 67%) |
| 2 | RRFS | HRRR | 14.8% (11.8% to 17.1%) | 15.5% (9.5% to 19.0%) | 223 (174 to 269) | 243 (154 to 309) | 30% (17% to 40%) | 20% (0% to 67%) |
| 2 | Best minus RRFS | HRRR | -0.2% (-0.4% to -0.2%) | +0.2% (-0.1% to +0.5%) | -3 (-7 to -2) | +3 (-1 to +7) | +10% (+0% to +33%) | +0% (+0% to +0%) |
| 2 | Best | ECMWF | 5.5% (4.6% to 7.7%) | 6.0% (5.1% to 8.1%) | 73 (57 to 110) | 80 (64 to 117) | 90% (67% to 100%) | 90% (67% to 100%) |
| 2 | RRFS | ECMWF | 5.8% (4.8% to 8.2%) | 6.3% (5.3% to 8.6%) | 77 (59 to 117) | 84 (66 to 125) | 90% (67% to 100%) | 90% (67% to 100%) |
| 2 | Best minus RRFS | ECMWF | -0.3% (-0.5% to -0.2%) | -0.3% (-0.5% to -0.1%) | -4 (-7 to -2) | -4 (-7 to -2) | +0% (+0% to +0%) | +0% (+0% to +0%) |

##### Best and ECMWF, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 96 | -3.9% (-5.8% to -1.8%) | -6.2% (-7.3% to -4.2%) | +6 (+2 to +12) | +47 (+31 to +65) | +2 (-0 to +4) / +21 (+11 to +34) |
| 0 | ECMWF | HRRR | 96 | -4.4% (-8.0% to -1.4%) | -6.2% (-9.8% to -2.5%) | +6 (+2 to +10) | +63 (+36 to +96) | +2 (-1 to +5) / +4 (-8 to +16) |
| 0 | Best minus ECMWF | HRRR | 96 | +0.6% (-2.1% to +4.0%) | -0.0% (-3.1% to +3.4%) | +0 (-1 to +2) | -17 (-32 to -4) | -0 (-2 to +1) / +17 (+4 to +32) |
| 0 | Best | ECMWF | 96 | -1.4% (-3.4% to +0.4%) | -2.6% (-5.2% to -0.1%) | +1 (+0 to +3) | +30 (+20 to +39) | -0 (-1 to +1) / +7 (-2 to +15) |
| 0 | ECMWF | ECMWF | 96 | +0.3% (-1.8% to +2.1%) | -0.5% (-5.4% to +1.3%) | +1 (-1 to +2) | +31 (+12 to +53) | +1 (+0 to +2) / +6 (-7 to +18) |
| 0 | Best minus ECMWF | ECMWF | 96 | -1.7% (-3.8% to +0.6%) | -2.1% (-4.4% to +1.7%) | +1 (+1 to +1) | -1 (-14 to +10) | -1 (-1 to -1) / +1 (-10 to +14) |
| 1 | Best | HRRR | 96 | -4.0% (-7.6% to +0.4%) | -5.4% (-10.4% to -3.6%) | +9 (+4 to +15) | +76 (+55 to +97) | -0 (-2 to +1) / -12 (-19 to -6) |
| 1 | ECMWF | HRRR | 96 | -4.2% (-6.6% to +1.3%) | -6.2% (-8.9% to -1.0%) | +7 (+2 to +12) | +58 (+40 to +75) | +3 (-1 to +6) / +7 (-5 to +18) |
| 1 | Best minus ECMWF | HRRR | 96 | +0.2% (-2.3% to +2.2%) | +0.8% (-2.8% to +1.5%) | +3 (-1 to +7) | +18 (+9 to +27) | -3 (-7 to +1) / -18 (-27 to -9) |
| 1 | Best | ECMWF | 96 | +0.1% (-5.8% to +3.6%) | -1.8% (-7.2% to +2.1%) | +1 (-0 to +4) | +39 (+21 to +57) | +1 (+0 to +1) / +2 (-6 to +11) |
| 1 | ECMWF | ECMWF | 96 | +1.3% (-1.7% to +3.0%) | +0.8% (-3.1% to +2.4%) | +1 (-0 to +2) | +29 (+18 to +40) | +1 (-0 to +3) / +12 (+5 to +20) |
| 1 | Best minus ECMWF | ECMWF | 96 | -1.2% (-4.7% to +0.8%) | -2.7% (-6.4% to +0.5%) | +0 (-1 to +2) | +10 (+2 to +18) | -0 (-2 to +1) / -10 (-18 to -2) |
| 2 | Best | HRRR | 96 | -1.6% (-9.8% to +2.9%) | -4.2% (-12.2% to +1.2%) | +6 (+3 to +9) | +63 (+52 to +73) | +2 (-2 to +6) / -10 (-20 to +0) |
| 2 | ECMWF | HRRR | 96 | +2.4% (-3.9% to +4.2%) | +1.0% (-4.2% to +3.0%) | +7 (+2 to +12) | +55 (+42 to +70) | +1 (-2 to +5) / -2 (-12 to +8) |
| 2 | Best minus ECMWF | HRRR | 96 | -4.0% (-8.7% to -0.7%) | -5.2% (-8.5% to -1.6%) | -0 (-3 to +2) | +8 (-9 to +23) | +0 (-2 to +3) / -8 (-23 to +9) |
| 2 | Best | ECMWF | 96 | +0.5% (-5.4% to +4.5%) | -0.2% (-6.7% to +2.3%) | +2 (+1 to +3) | +45 (+33 to +56) | -0 (-2 to +1) / -13 (-20 to -5) |
| 2 | ECMWF | ECMWF | 96 | +2.8% (+0.1% to +4.7%) | +2.3% (+0.1% to +4.1%) | +1 (+0 to +4) | +32 (+22 to +44) | +0 (+0 to +1) / -0 (-12 to +13) |
| 2 | Best minus ECMWF | ECMWF | 96 | -2.3% (-6.8% to -0.2%) | -2.5% (-7.1% to -1.6%) | +1 (-1 to +2) | +13 (+5 to +21) | -1 (-2 to +1) / -13 (-21 to -5) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 6.1% (5.4% to 6.8%) | 7.4% (6.5% to 8.5%) | 136 (105 to 170) | 172 (129 to 220) | 79% (73% to 85%) | 75% (67% to 82%) |
| 0 | ECMWF | HRRR | 8.1% (6.7% to 9.5%) | 9.0% (7.2% to 11.3%) | 185 (131 to 242) | 217 (142 to 309) | 71% (60% to 83%) | 61% (47% to 76%) |
| 0 | Best minus ECMWF | HRRR | -2.0% (-3.3% to -0.5%) | -1.6% (-3.0% to -0.1%) | -49 (-80 to -12) | -45 (-87 to +1) | +8% (-3% to +19%) | +14% (-1% to +25%) |
| 0 | Best | ECMWF | 5.4% (4.1% to 6.4%) | 5.7% (4.3% to 6.9%) | 119 (83 to 154) | 128 (89 to 165) | 83% (79% to 88%) | 82% (75% to 91%) |
| 0 | ECMWF | ECMWF | 4.5% (3.6% to 5.4%) | 5.0% (3.6% to 6.6%) | 102 (70 to 140) | 120 (71 to 177) | 90% (81% to 98%) | 86% (75% to 98%) |
| 0 | Best minus ECMWF | ECMWF | +0.8% (-0.3% to +2.0%) | +0.6% (-1.0% to +2.2%) | +17 (-6 to +41) | +8 (-28 to +43) | -6% (-12% to +1%) | -4% (-12% to +3%) |
| 1 | Best | HRRR | 8.7% (6.5% to 10.7%) | 9.8% (8.1% to 11.4%) | 198 (133 to 266) | 236 (172 to 302) | 70% (57% to 83%) | 59% (48% to 71%) |
| 1 | ECMWF | HRRR | 8.2% (5.8% to 11.3%) | 8.8% (6.1% to 12.0%) | 195 (126 to 310) | 217 (138 to 342) | 75% (54% to 90%) | 71% (59% to 82%) |
| 1 | Best minus ECMWF | HRRR | +0.5% (-1.9% to +3.0%) | +1.1% (-1.1% to +3.1%) | +3 (-50 to +58) | +18 (-39 to +75) | -5% (-15% to +5%) | -11% (-20% to -3%) |
| 1 | Best | ECMWF | 8.2% (6.4% to 9.9%) | 8.6% (6.7% to 10.4%) | 179 (132 to 223) | 197 (136 to 258) | 77% (73% to 82%) | 74% (65% to 83%) |
| 1 | ECMWF | ECMWF | 6.1% (4.1% to 9.2%) | 6.4% (4.3% to 9.9%) | 151 (87 to 259) | 164 (87 to 283) | 88% (77% to 95%) | 85% (74% to 95%) |
| 1 | Best minus ECMWF | ECMWF | +2.1% (-0.8% to +4.9%) | +2.2% (-0.6% to +4.9%) | +28 (-43 to +94) | +33 (-36 to +94) | -10% (-15% to -3%) | -11% (-18% to -5%) |
| 2 | Best | HRRR | 10.0% (7.5% to 12.4%) | 10.1% (7.0% to 13.0%) | 225 (165 to 286) | 237 (162 to 313) | 57% (42% to 73%) | 58% (41% to 76%) |
| 2 | ECMWF | HRRR | 10.6% (8.1% to 12.9%) | 9.7% (6.7% to 12.4%) | 238 (175 to 310) | 226 (150 to 303) | 52% (38% to 67%) | 61% (47% to 76%) |
| 2 | Best minus ECMWF | HRRR | -0.6% (-1.5% to +0.3%) | +0.4% (-0.8% to +1.3%) | -13 (-31 to +4) | +11 (-6 to +31) | +5% (+0% to +10%) | -3% (-7% to +1%) |
| 2 | Best | ECMWF | 8.5% (7.3% to 9.7%) | 8.5% (7.0% to 10.4%) | 188 (161 to 229) | 194 (152 to 255) | 67% (59% to 73%) | 66% (57% to 75%) |
| 2 | ECMWF | ECMWF | 8.6% (5.8% to 11.0%) | 8.3% (5.5% to 10.7%) | 189 (131 to 243) | 189 (122 to 256) | 70% (56% to 85%) | 73% (62% to 85%) |
| 2 | Best minus ECMWF | ECMWF | -0.2% (-1.9% to +1.9%) | +0.2% (-1.9% to +2.5%) | -1 (-35 to +44) | +5 (-37 to +56) | -3% (-14% to +6%) | -7% (-18% to +1%) |

##### How often the boat arrived within the 8 in 10 time

It should be 80%.

| Days after the forecast | Sailed in | crew adapts (10 %) | strict crew (3 %) |
| --- | --- | --- | --- |
| 0 | HRRR | 9 of 14, 64% (43% to 87%) | 8 of 14, 57% (38% to 79%) |
| 0 | ECMWF | 14 of 14, 100% (100% to 100%) | 14 of 14, 100% (100% to 100%) |
| 1 | HRRR | 10 of 14, 71% (53% to 87%) | 8 of 14, 57% (33% to 85%) |
| 1 | ECMWF | 11 of 14, 79% (57% to 100%) | 11 of 14, 79% (57% to 100%) |
| 2 | HRRR | 10 of 14, 71% (47% to 100%) | 10 of 14, 71% (47% to 100%) |
| 2 | ECMWF | 13 of 14, 93% (80% to 100%) | 12 of 14, 86% (73% to 100%) |
| all | HRRR | 29 of 42, 69% (52% to 87%) | 26 of 42, 62% (42% to 83%) |
| all | ECMWF | 38 of 42, 90% (80% to 100%) | 37 of 42, 88% (78% to 100%) |

##### Counted apart

| Days after the forecast | Source | What happened | Passages |
| --- | --- | --- | --- |
| 0 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | HRRR | no answer: the boat does not reach the finish before the forecast ends | 27 of 100 |
| 0 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 0 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | HRRR | no answer: the boat does not reach the finish before the forecast ends | 96 of 100 |
| 1 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 1 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 9 of 100 |
| 1 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | HRRR | no answer: there is no wind forecast at the start at that time | 96 of 100 |
| 2 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 2 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 78 of 100 |
| 2 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |

### New England, Marblehead to Halifax

**At the buoys both versions of the wind that came are about 4 percent too light. So plans look a little too hopeful.**

#### New England, Marblehead to Halifax: Recent days

25 days in 5 weeks or months.

RRFS was too old on 2 of these days, so the boat was planned without it.

##### Best, HRRR, RRFS and ECMWF, where all of them have an answer

1 days ahead there is no such passage.

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 59 | -2.4% (-3.0% to +0.5%) | -2.6% (-3.3% to +0.4%) | +3 (+1 to +6) | +30 (+11 to +60) | -2 (-6 to +1) / -7 (-29 to +9) |
| 0 | HRRR | HRRR | 59 | -2.4% (-3.0% to +0.4%) | -2.5% (-3.6% to +0.2%) | +3 (+0 to +6) | +21 (+9 to +38) | -2 (-6 to +1) / +2 (-10 to +12) |
| 0 | RRFS | HRRR | 59 | -2.1% (-2.8% to +0.5%) | -2.1% (-3.0% to +0.3%) | +1 (+0 to +1) | +17 (+12 to +24) | +0 (-1 to +2) / +6 (-1 to +14) |
| 0 | ECMWF | HRRR | 59 | -0.1% (-2.8% to +1.2%) | -0.7% (-3.3% to +1.5%) | +0 (-1 to +2) | +22 (+10 to +40) | +0 (-2 to +2) / +1 (-13 to +14) |
| 0 | Best | ECMWF | 59 | -1.5% (-2.1% to +0.2%) | -1.9% (-2.7% to -0.2%) | +1 (+0 to +1) | +13 (+5 to +25) | +2 (-0 to +5) / +9 (+5 to +13) |
| 0 | HRRR | ECMWF | 59 | -1.3% (-2.0% to +0.6%) | -1.8% (-3.0% to +0.8%) | +1 (+0 to +1) | +11 (+6 to +18) | +2 (-0 to +5) / +11 (+4 to +21) |
| 0 | RRFS | ECMWF | 59 | -1.9% (-2.7% to -0.9%) | -2.1% (-2.9% to -1.1%) | -0 (-1 to +0) | +10 (+5 to +17) | +3 (+1 to +6) / +12 (+4 to +24) |
| 0 | ECMWF | ECMWF | 59 | -0.7% (-1.3% to +0.0%) | -0.8% (-1.6% to -0.3%) | +0 (-0 to +1) | +2 (+0 to +5) | +2 (+0 to +5) / +20 (+9 to +34) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 5.3% (3.6% to 7.5%) | 5.6% (3.8% to 8.3%) | 102 (68 to 144) | 114 (72 to 170) | 85% (69% to 97%) | 85% (69% to 97%) |
| 0 | HRRR | HRRR | 5.4% (3.6% to 7.6%) | 5.4% (3.8% to 7.3%) | 104 (68 to 147) | 108 (72 to 148) | 88% (75% to 97%) | 85% (69% to 97%) |
| 0 | RRFS | HRRR | 5.1% (3.3% to 7.3%) | 5.4% (3.7% to 7.3%) | 100 (63 to 146) | 108 (71 to 151) | 80% (60% to 94%) | 78% (59% to 90%) |
| 0 | ECMWF | HRRR | 3.9% (2.4% to 5.8%) | 4.4% (2.5% to 7.1%) | 76 (46 to 116) | 91 (48 to 147) | 92% (81% to 98%) | 90% (80% to 97%) |
| 0 | Best | ECMWF | 4.7% (3.7% to 5.8%) | 4.5% (3.6% to 5.6%) | 90 (67 to 115) | 87 (67 to 111) | 88% (78% to 97%) | 92% (86% to 97%) |
| 0 | HRRR | ECMWF | 4.7% (3.7% to 6.1%) | 4.6% (3.8% to 5.8%) | 92 (68 to 119) | 90 (70 to 114) | 88% (78% to 97%) | 88% (80% to 95%) |
| 0 | RRFS | ECMWF | 4.1% (3.2% to 5.2%) | 4.4% (3.5% to 5.5%) | 78 (59 to 103) | 83 (63 to 109) | 92% (81% to 100%) | 90% (78% to 100%) |
| 0 | ECMWF | ECMWF | 2.7% (1.9% to 3.6%) | 2.8% (2.0% to 3.8%) | 52 (36 to 70) | 54 (37 to 73) | 97% (93% to 100%) | 97% (93% to 100%) |

##### Best and HRRR, where all of them have an answer

1 days ahead there is no such passage.

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 61 | -1.9% (-2.6% to +0.2%) | -2.4% (-3.1% to +0.3%) | +3 (+1 to +6) | +30 (+11 to +58) | -2 (-6 to +1) / -6 (-26 to +9) |
| 0 | HRRR | HRRR | 61 | -2.2% (-2.9% to +0.0%) | -2.5% (-3.4% to +0.2%) | +3 (+0 to +6) | +21 (+9 to +38) | -2 (-6 to +1) / +2 (-10 to +12) |
| 0 | Best minus HRRR | HRRR | 61 | +0.2% (-0.1% to +0.4%) | +0.2% (-0.3% to +0.6%) | +0 (-1 to +1) | +9 (-1 to +21) | -0 (-1 to +1) / -9 (-21 to +1) |
| 0 | Best | ECMWF | 61 | -1.4% (-2.1% to +1.7%) | -1.6% (-2.7% to +0.5%) | +1 (+0 to +1) | +13 (+5 to +24) | +2 (-0 to +5) / +8 (+5 to +13) |
| 0 | HRRR | ECMWF | 61 | -1.3% (-2.0% to +1.9%) | -1.8% (-3.0% to +1.6%) | +1 (+0 to +1) | +11 (+6 to +18) | +2 (-0 to +5) / +10 (+4 to +21) |
| 0 | Best minus HRRR | ECMWF | 61 | -0.1% (-0.4% to +0.1%) | +0.1% (-0.8% to +0.3%) | +0 (+0 to +0) | +2 (-1 to +7) | -0 (-0 to -0) / -2 (-7 to +1) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 5.1% (3.5% to 7.1%) | 5.5% (3.7% to 7.8%) | 99 (66 to 138) | 111 (72 to 160) | 85% (69% to 97%) | 85% (69% to 97%) |
| 0 | HRRR | HRRR | 5.2% (3.6% to 7.2%) | 5.3% (3.7% to 7.1%) | 101 (66 to 142) | 106 (72 to 143) | 89% (75% to 97%) | 85% (69% to 97%) |
| 0 | Best minus HRRR | HRRR | -0.1% (-0.2% to -0.0%) | +0.2% (-0.3% to +0.8%) | -2 (-4 to -0) | +5 (-6 to +19) | -3% (-7% to +0%) | +0% (+0% to +0%) |
| 0 | Best | ECMWF | 4.6% (3.7% to 5.7%) | 4.4% (3.6% to 5.4%) | 89 (67 to 112) | 85 (67 to 107) | 89% (79% to 97%) | 92% (87% to 97%) |
| 0 | HRRR | ECMWF | 4.7% (3.7% to 6.0%) | 4.6% (3.7% to 5.5%) | 91 (68 to 116) | 89 (70 to 110) | 89% (79% to 97%) | 89% (81% to 95%) |
| 0 | Best minus HRRR | ECMWF | -0.1% (-0.2% to +0.0%) | -0.1% (-0.3% to -0.0%) | -2 (-5 to +1) | -3 (-6 to -1) | +0% (+0% to +0%) | +3% (+0% to +9%) |

##### Best and RRFS, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 88 | -2.1% (-3.1% to +1.3%) | -2.7% (-3.8% to +0.4%) | +7 (+2 to +13) | +34 (+14 to +59) | -6 (-12 to -1) / -9 (-27 to +4) |
| 0 | RRFS | HRRR | 88 | -0.8% (-2.5% to +1.1%) | -1.4% (-2.4% to +0.3%) | +5 (+1 to +8) | +27 (+14 to +42) | -4 (-8 to -1) / -2 (-12 to +7) |
| 0 | Best minus RRFS | HRRR | 88 | -1.3% (-2.1% to +0.5%) | -1.3% (-2.5% to +0.2%) | +3 (+0 to +6) | +8 (-1 to +17) | -3 (-6 to -0) / -8 (-17 to +1) |
| 0 | Best | ECMWF | 88 | -1.6% (-3.5% to +0.4%) | -2.2% (-3.8% to +0.4%) | +3 (+0 to +7) | +19 (+6 to +34) | -2 (-5 to +0) / +0 (-6 to +5) |
| 0 | RRFS | ECMWF | 88 | -1.0% (-2.7% to +0.3%) | -1.5% (-2.9% to -0.4%) | +1 (-0 to +2) | +19 (+7 to +33) | +0 (-1 to +2) / -0 (-12 to +13) |
| 0 | Best minus RRFS | ECMWF | 88 | -0.7% (-1.8% to +0.8%) | -0.7% (-1.5% to +0.8%) | +2 (-0 to +5) | -1 (-10 to +11) | -2 (-5 to +0) / +1 (-11 to +10) |
| 1 | Best | HRRR | 72 | -2.2% (-4.3% to +1.6%) | -2.9% (-5.8% to +0.5%) | +5 (-0 to +9) | +39 (+17 to +74) | +7 (-2 to +21) / -2 (-14 to +7) |
| 1 | RRFS | HRRR | 72 | -1.9% (-2.9% to -0.1%) | -3.0% (-4.4% to -0.6%) | +0 (-1 to +1) | +33 (+14 to +59) | +11 (+1 to +29) / +3 (-2 to +8) |
| 1 | Best minus RRFS | HRRR | 72 | -0.3% (-2.1% to +2.5%) | +0.1% (-1.5% to +2.6%) | +5 (-1 to +9) | +5 (-5 to +15) | -5 (-9 to +1) / -5 (-15 to +5) |
| 1 | Best | ECMWF | 72 | -2.0% (-4.0% to -0.8%) | -3.4% (-5.0% to -1.8%) | +3 (-0 to +6) | +25 (+16 to +36) | +1 (-3 to +6) / +1 (-9 to +13) |
| 1 | RRFS | ECMWF | 72 | -2.3% (-3.0% to -1.6%) | -3.0% (-4.3% to -2.0%) | +2 (+1 to +3) | +31 (+18 to +43) | +2 (-2 to +6) / -5 (-15 to +7) |
| 1 | Best minus RRFS | ECMWF | 72 | +0.3% (-1.2% to +0.8%) | -0.4% (-0.8% to +0.9%) | +1 (-2 to +4) | -6 (-16 to +5) | -1 (-4 to +2) / +6 (-5 to +16) |
| 2 | Best | HRRR | 4 | -4.2% | -3.9% | +1 | +1 | -2 / +3 |
| 2 | RRFS | HRRR | 4 | -4.2% | -4.1% | -2 | +1 | +0 / +2 |
| 2 | Best minus RRFS | HRRR | 4 | +0.0% | +0.2% | +2 | -0 | -2 / +0 |
| 2 | Best | ECMWF | 4 | -4.5% | -4.5% | +0 | +8 | +0 / -1 |
| 2 | RRFS | ECMWF | 4 | -4.6% | -4.5% | +0 | +7 | +0 / +1 |
| 2 | Best minus RRFS | ECMWF | 4 | +0.0% | +0.0% | +0 | +1 | +0 / -1 |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 5.4% (4.0% to 7.2%) | 5.8% (4.1% to 7.9%) | 127 (86 to 178) | 141 (95 to 201) | 84% (70% to 95%) | 84% (70% to 95%) |
| 0 | RRFS | HRRR | 4.9% (3.5% to 6.7%) | 4.9% (3.7% to 6.3%) | 113 (80 to 158) | 114 (86 to 148) | 81% (66% to 92%) | 81% (69% to 89%) |
| 0 | Best minus RRFS | HRRR | +0.5% (+0.0% to +1.1%) | +0.9% (+0.2% to +1.7%) | +14 (-1 to +39) | +27 (+5 to +55) | +3% (+1% to +6%) | +3% (-3% to +11%) |
| 0 | Best | ECMWF | 5.2% (4.1% to 6.6%) | 5.0% (4.1% to 6.2%) | 125 (89 to 170) | 123 (90 to 163) | 86% (76% to 95%) | 89% (83% to 94%) |
| 0 | RRFS | ECMWF | 4.2% (3.0% to 5.7%) | 4.2% (3.2% to 5.3%) | 95 (64 to 137) | 94 (70 to 124) | 89% (77% to 98%) | 89% (77% to 98%) |
| 0 | Best minus RRFS | ECMWF | +1.0% (+0.2% to +2.2%) | +0.9% (+0.2% to +1.9%) | +30 (+5 to +63) | +29 (+6 to +62) | -2% (-6% to +1%) | +0% (-7% to +7%) |
| 1 | Best | HRRR | 5.7% (4.3% to 7.2%) | 5.6% (4.2% to 7.1%) | 126 (90 to 162) | 125 (91 to 161) | 86% (79% to 93%) | 89% (85% to 92%) |
| 1 | RRFS | HRRR | 5.5% (4.0% to 7.0%) | 5.9% (4.3% to 7.5%) | 121 (87 to 156) | 132 (95 to 172) | 85% (77% to 91%) | 82% (75% to 88%) |
| 1 | Best minus RRFS | HRRR | +0.3% (-1.1% to +1.1%) | -0.3% (-1.4% to +0.4%) | +5 (-23 to +23) | -7 (-31 to +8) | +1% (-9% to +12%) | +7% (+2% to +14%) |
| 1 | Best | ECMWF | 5.4% (4.0% to 6.5%) | 5.4% (3.9% to 6.8%) | 115 (83 to 144) | 116 (79 to 148) | 89% (82% to 96%) | 90% (83% to 97%) |
| 1 | RRFS | ECMWF | 5.5% (4.6% to 6.3%) | 5.8% (4.7% to 6.9%) | 119 (97 to 138) | 131 (102 to 157) | 88% (80% to 94%) | 86% (77% to 94%) |
| 1 | Best minus RRFS | ECMWF | -0.1% (-0.8% to +0.4%) | -0.4% (-0.9% to -0.1%) | -4 (-18 to +7) | -15 (-22 to -9) | +1% (-5% to +10%) | +4% (+1% to +8%) |
| 2 | Best | HRRR | 5.2% | 5.2% | 76 | 77 | 100% | 75% |
| 2 | RRFS | HRRR | 4.9% | 5.2% | 73 | 76 | 100% | 100% |
| 2 | Best minus RRFS | HRRR | +0.2% | +0.0% | +4 | +0 | +0% | -25% |
| 2 | Best | ECMWF | 5.2% | 5.7% | 77 | 86 | 100% | 75% |
| 2 | RRFS | ECMWF | 4.9% | 5.3% | 74 | 81 | 100% | 75% |
| 2 | Best minus RRFS | ECMWF | +0.2% | +0.3% | +3 | +5 | +0% | +0% |

##### Best and ECMWF, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 94 | -2.1% (-3.1% to +0.5%) | -2.6% (-3.4% to +0.0%) | +8 (+4 to +13) | +34 (+15 to +58) | -4 (-11 to +2) / -5 (-21 to +7) |
| 0 | ECMWF | HRRR | 94 | -0.4% (-3.0% to +0.7%) | -1.1% (-3.6% to +0.1%) | +6 (+2 to +10) | +28 (+13 to +46) | -2 (-7 to +2) / +1 (-14 to +12) |
| 0 | Best minus ECMWF | HRRR | 94 | -1.6% (-2.8% to +1.6%) | -1.5% (-2.9% to +1.8%) | +2 (-1 to +5) | +6 (-1 to +14) | -2 (-5 to +1) / -6 (-14 to +1) |
| 0 | Best | ECMWF | 94 | -1.5% (-3.5% to +0.9%) | -2.0% (-3.7% to +0.5%) | +4 (+1 to +7) | +20 (+9 to +34) | -2 (-5 to +0) / -0 (-6 to +4) |
| 0 | ECMWF | ECMWF | 94 | -0.7% (-2.7% to +0.5%) | -0.7% (-3.1% to +0.3%) | +1 (-0 to +2) | +5 (+3 to +9) | +1 (+0 to +2) / +14 (+8 to +22) |
| 0 | Best minus ECMWF | ECMWF | 94 | -0.8% (-2.7% to +2.3%) | -1.3% (-2.8% to +2.0%) | +3 (+0 to +7) | +14 (+6 to +25) | -3 (-7 to -0) / -14 (-25 to -6) |
| 1 | Best | HRRR | 95 | -1.2% (-3.3% to +1.3%) | -2.6% (-4.5% to +0.5%) | +9 (+5 to +12) | +49 (+30 to +73) | +3 (-6 to +15) / -7 (-21 to +5) |
| 1 | ECMWF | HRRR | 95 | +0.2% (-0.6% to +1.6%) | -0.0% (-0.9% to +1.2%) | +8 (+1 to +17) | +25 (+15 to +36) | +5 (+2 to +9) / +16 (+5 to +29) |
| 1 | Best minus ECMWF | HRRR | 95 | -1.4% (-3.7% to +1.4%) | -2.6% (-4.5% to +0.7%) | +1 (-6 to +8) | +24 (+7 to +43) | -1 (-8 to +6) / -24 (-43 to -7) |
| 1 | Best | ECMWF | 95 | -1.5% (-3.7% to -0.2%) | -2.7% (-5.0% to -0.6%) | +5 (+2 to +7) | +35 (+21 to +53) | -1 (-6 to +4) / +0 (-24 to +25) |
| 1 | ECMWF | ECMWF | 95 | +0.4% (-2.4% to +1.5%) | -0.5% (-2.7% to +1.4%) | +1 (+1 to +2) | +15 (+7 to +24) | +2 (-0 to +7) / +21 (+2 to +43) |
| 1 | Best minus ECMWF | ECMWF | 95 | -1.9% (-4.3% to +0.8%) | -2.3% (-4.4% to +0.9%) | +3 (+1 to +6) | +20 (+2 to +42) | -3 (-6 to -1) / -20 (-42 to -2) |
| 2 | Best | HRRR | 96 | -2.2% (-4.1% to +0.0%) | -3.4% (-5.6% to -0.5%) | +12 (+3 to +22) | +59 (+35 to +85) | -4 (-14 to +3) / -15 (-33 to +1) |
| 2 | ECMWF | HRRR | 96 | +0.7% (-0.0% to +1.8%) | -0.3% (-1.1% to +0.7%) | +8 (+1 to +16) | +50 (+25 to +81) | +0 (-8 to +6) / -6 (-29 to +13) |
| 2 | Best minus ECMWF | HRRR | 96 | -2.9% (-4.4% to -0.2%) | -3.1% (-5.3% to +0.0%) | +4 (+1 to +6) | +9 (-1 to +20) | -4 (-6 to -1) / -9 (-20 to +1) |
| 2 | Best | ECMWF | 96 | -2.1% (-4.1% to -1.5%) | -3.7% (-5.8% to -1.9%) | +10 (+2 to +19) | +50 (+24 to +79) | -4 (-14 to +4) / -7 (-30 to +12) |
| 2 | ECMWF | ECMWF | 96 | -1.0% (-1.4% to +0.1%) | -1.3% (-2.2% to -0.7%) | +6 (+1 to +12) | +41 (+16 to +69) | -0 (-8 to +6) / +2 (-22 to +15) |
| 2 | Best minus ECMWF | ECMWF | 96 | -1.1% (-3.5% to -0.2%) | -2.4% (-4.7% to -0.4%) | +4 (+1 to +7) | +8 (+2 to +15) | -4 (-7 to -1) / -8 (-15 to -2) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 5.2% (3.9% to 6.9%) | 5.6% (4.1% to 7.5%) | 124 (86 to 171) | 136 (95 to 192) | 85% (71% to 95%) | 85% (71% to 95%) |
| 0 | ECMWF | HRRR | 3.8% (2.7% to 5.0%) | 4.4% (2.8% to 6.0%) | 89 (62 to 122) | 106 (68 to 147) | 95% (90% to 99%) | 93% (86% to 98%) |
| 0 | Best minus ECMWF | HRRR | +1.4% (+0.1% to +2.6%) | +1.2% (+0.0% to +2.3%) | +35 (-1 to +70) | +31 (-6 to +69) | -10% (-24% to +1%) | -7% (-20% to +3%) |
| 0 | Best | ECMWF | 5.1% (4.1% to 6.4%) | 4.9% (4.1% to 6.0%) | 123 (90 to 165) | 121 (91 to 160) | 87% (79% to 95%) | 89% (84% to 94%) |
| 0 | ECMWF | ECMWF | 2.7% (2.0% to 3.5%) | 2.8% (2.0% to 3.6%) | 64 (44 to 82) | 65 (43 to 85) | 98% (96% to 100%) | 98% (96% to 100%) |
| 0 | Best minus ECMWF | ECMWF | +2.3% (+1.6% to +3.2%) | +2.1% (+1.5% to +2.7%) | +60 (+35 to +89) | +56 (+32 to +82) | -11% (-18% to -5%) | -9% (-12% to -4%) |
| 1 | Best | HRRR | 5.5% (4.5% to 6.6%) | 5.3% (4.1% to 6.7%) | 128 (106 to 153) | 124 (97 to 156) | 85% (81% to 89%) | 88% (84% to 93%) |
| 1 | ECMWF | HRRR | 4.4% (3.6% to 5.5%) | 4.4% (3.4% to 5.8%) | 103 (85 to 129) | 104 (80 to 135) | 89% (81% to 97%) | 89% (81% to 97%) |
| 1 | Best minus ECMWF | HRRR | +1.1% (-0.6% to +2.8%) | +0.9% (-1.0% to +2.9%) | +25 (-13 to +62) | +21 (-17 to +64) | -4% (-12% to +4%) | -1% (-5% to +4%) |
| 1 | Best | ECMWF | 5.2% (4.0% to 6.3%) | 4.9% (3.7% to 6.1%) | 119 (89 to 148) | 112 (81 to 142) | 87% (80% to 94%) | 92% (87% to 96%) |
| 1 | ECMWF | ECMWF | 4.2% (3.3% to 5.3%) | 4.3% (3.4% to 5.4%) | 100 (75 to 124) | 101 (76 to 126) | 92% (82% to 100%) | 92% (81% to 99%) |
| 1 | Best minus ECMWF | ECMWF | +0.9% (-0.8% to +2.5%) | +0.6% (-1.3% to +2.4%) | +19 (-20 to +53) | +10 (-29 to +49) | -4% (-16% to +9%) | +0% (-9% to +11%) |
| 2 | Best | HRRR | 6.2% (4.7% to 8.1%) | 7.0% (5.7% to 8.3%) | 140 (107 to 185) | 158 (138 to 193) | 79% (73% to 86%) | 71% (65% to 77%) |
| 2 | ECMWF | HRRR | 5.2% (3.9% to 6.8%) | 5.0% (4.3% to 5.7%) | 121 (86 to 164) | 118 (97 to 144) | 84% (74% to 93%) | 86% (82% to 93%) |
| 2 | Best minus ECMWF | HRRR | +1.0% (-0.3% to +2.0%) | +2.0% (+1.0% to +2.8%) | +18 (-5 to +38) | +40 (+24 to +53) | -5% (-11% to +2%) | -16% (-22% to -8%) |
| 2 | Best | ECMWF | 5.5% (4.0% to 7.1%) | 5.9% (4.8% to 7.1%) | 119 (86 to 160) | 132 (106 to 162) | 85% (79% to 92%) | 80% (75% to 86%) |
| 2 | ECMWF | ECMWF | 5.2% (3.9% to 6.7%) | 4.8% (4.1% to 5.6%) | 120 (85 to 159) | 114 (90 to 136) | 79% (70% to 89%) | 83% (77% to 90%) |
| 2 | Best minus ECMWF | ECMWF | +0.3% (-1.0% to +1.3%) | +1.1% (-0.3% to +2.3%) | -2 (-27 to +20) | +18 (-8 to +41) | +6% (-3% to +17%) | -3% (-15% to +9%) |

##### How often the boat arrived within the 8 in 10 time

It should be 80%.

| Days after the forecast | Sailed in | crew adapts (10 %) | strict crew (3 %) |
| --- | --- | --- | --- |
| 0 | HRRR | 10 of 14, 71% (53% to 92%) | 9 of 14, 64% (47% to 80%) |
| 0 | ECMWF | 12 of 14, 86% (73% to 100%) | 11 of 14, 79% (67% to 92%) |
| 1 | HRRR | 10 of 14, 71% (62% to 86%) | 10 of 14, 71% (62% to 86%) |
| 1 | ECMWF | 12 of 14, 86% (73% to 100%) | 11 of 14, 79% (67% to 92%) |
| 2 | HRRR | 10 of 14, 71% (53% to 91%) | 9 of 14, 64% (46% to 80%) |
| 2 | ECMWF | 10 of 14, 71% (53% to 91%) | 10 of 14, 71% (53% to 91%) |
| all | HRRR | 30 of 42, 71% (58% to 79%) | 28 of 42, 67% (54% to 78%) |
| all | ECMWF | 34 of 42, 81% (69% to 92%) | 32 of 42, 76% (67% to 85%) |

##### Counted apart

| Days after the forecast | Source | What happened | Passages |
| --- | --- | --- | --- |
| 0 | Best | did not arrive, strict crew (3 %), ECMWF | 2 of 100 |
| 0 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | HRRR | no answer: the boat does not reach the finish before the forecast ends | 35 of 100 |
| 0 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS 13 km run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS 13 km run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 0 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | Best | no answer: the forecast ends before the boat has sailed the route | 1 of 100 |
| 1 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | HRRR | no answer: the boat does not reach the finish before the forecast ends | 96 of 100 |
| 1 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS 13 km run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS 13 km run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 1 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 16 of 100 |
| 1 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | HRRR | no answer: there is no wind forecast at the start at that time | 96 of 100 |
| 2 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS 13 km run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS 13 km run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 2 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 84 of 100 |
| 2 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |

### Newport to Bermuda

**At the buoys the HRRR version of the wind that came is about 4 percent too light and the ECMWF version 1 percent. So plans look a little too hopeful.**

#### Newport to Bermuda: Recent days

25 days in 5 weeks or months.

RRFS was too old on 2 of these days, so the boat was planned without it.

##### Best, HRRR, RRFS and ECMWF, where all of them have an answer

0 days ahead there is no such passage.

1 days ahead there is no such passage.

2 days ahead there is no such passage.

##### Best and HRRR, where all of them have an answer

0 days ahead there is no such passage.

1 days ahead there is no such passage.

2 days ahead there is no such passage.

##### Best and RRFS, where all of them have an answer

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 54 | -1.4% (-4.0% to +0.8%) | -1.3% (-5.0% to +0.5%) | +30 (+1 to +57) | +56 (+16 to +99) | -3 (-12 to +2) / +11 (-9 to +29) |
| 0 | RRFS | HRRR | 54 | -1.3% (-5.0% to +1.5%) | -1.5% (-7.7% to -0.1%) | +43 (+1 to +79) | +86 (+26 to +160) | -17 (-46 to +1) / -19 (-69 to +15) |
| 0 | Best minus RRFS | HRRR | 54 | -0.2% (-1.0% to +1.0%) | +0.2% (-0.7% to +2.7%) | -13 (-34 to -0) | -30 (-60 to -6) | +13 (+0 to +34) / +30 (+6 to +60) |
| 0 | Best | ECMWF | 54 | -1.6% (-3.8% to -0.3%) | -1.9% (-4.8% to -0.4%) | +5 (-3 to +17) | +33 (+5 to +75) | +6 (-3 to +13) / +59 (-4 to +105) |
| 0 | RRFS | ECMWF | 54 | -1.4% (-5.5% to +0.4%) | -1.8% (-6.6% to -0.5%) | +21 (-1 to +54) | +66 (+13 to +143) | -10 (-41 to +10) / +27 (-57 to +83) |
| 0 | Best minus RRFS | ECMWF | 54 | -0.2% (-1.1% to +1.7%) | -0.1% (-0.7% to +2.5%) | -16 (-37 to -0) | -32 (-69 to -7) | +16 (+0 to +37) / +32 (+7 to +69) |
| 1 | Best | HRRR | 19 | -4.7% (-9.5% to -2.2%) | -5.5% (-9.9% to -2.5%) | +1 (-4 to +2) | +27 (+5 to +44) | +3 (+1 to +5) / +22 (+3 to +36) |
| 1 | RRFS | HRRR | 19 | -1.5% (-8.0% to -1.2%) | -3.4% (-8.8% to -2.1%) | +3 (-1 to +6) | +43 (+9 to +70) | +0 (-0 to +3) / +6 (-10 to +11) |
| 1 | Best minus RRFS | HRRR | 19 | -3.2% (-3.7% to -0.6%) | -2.1% (-2.4% to -0.2%) | -3 (-5 to +0) | -16 (-29 to -4) | +3 (-0 to +5) / +16 (+4 to +29) |
| 1 | Best | ECMWF | 19 | -6.3% (-10.3% to -2.8%) | -7.9% (-10.8% to -2.7%) | +0 (-2 to +1) | +40 (+7 to +76) | +9 (+1 to +15) / +26 (-12 to +44) |
| 1 | RRFS | ECMWF | 19 | -2.9% (-8.8% to -1.8%) | -4.9% (-9.2% to -2.1%) | +1 (-4 to +3) | +72 (+13 to +147) | +8 (+2 to +13) / -6 (-85 to +11) |
| 1 | Best minus RRFS | ECMWF | 19 | -3.4% (-3.9% to -0.1%) | -3.0% (-3.2% to +0.1%) | -1 (-2 to +2) | -32 (-70 to -6) | +1 (-2 to +2) / +32 (+6 to +70) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 5.2% (3.6% to 7.9%) | 5.6% (3.5% to 8.9%) | 196 (118 to 337) | 215 (117 to 383) | 83% (71% to 90%) | 87% (74% to 95%) |
| 0 | RRFS | HRRR | 6.5% (4.3% to 10.2%) | 6.8% (3.8% to 11.7%) | 248 (151 to 400) | 269 (138 to 489) | 81% (63% to 93%) | 80% (59% to 93%) |
| 0 | Best minus RRFS | HRRR | -1.3% (-2.4% to -0.3%) | -1.3% (-2.8% to +0.1%) | -52 (-96 to -8) | -54 (-115 to +1) | +2% (-4% to +10%) | +7% (+0% to +17%) |
| 0 | Best | ECMWF | 5.2% (3.7% to 7.8%) | 5.6% (3.5% to 9.0%) | 193 (109 to 336) | 211 (105 to 372) | 83% (71% to 90%) | 87% (74% to 95%) |
| 0 | RRFS | ECMWF | 6.0% (3.4% to 9.9%) | 6.6% (3.3% to 11.4%) | 221 (109 to 406) | 251 (106 to 487) | 83% (66% to 96%) | 80% (56% to 96%) |
| 0 | Best minus RRFS | ECMWF | -0.8% (-2.4% to +0.6%) | -1.0% (-2.9% to +0.5%) | -29 (-97 to +23) | -40 (-123 to +21) | +0% (-6% to +9%) | +7% (-3% to +21%) |
| 1 | Best | HRRR | 6.2% (4.6% to 7.6%) | 6.8% (5.2% to 8.0%) | 175 (129 to 214) | 197 (146 to 250) | 79% (60% to 91%) | 74% (60% to 83%) |
| 1 | RRFS | HRRR | 4.8% (3.5% to 7.2%) | 6.0% (4.6% to 8.6%) | 139 (97 to 219) | 177 (132 to 295) | 79% (60% to 91%) | 79% (60% to 91%) |
| 1 | Best minus RRFS | HRRR | +1.4% (-0.4% to +2.1%) | +0.9% (-1.0% to +1.5%) | +36 (-18 to +56) | +21 (-45 to +40) | +0% (+0% to +0%) | -5% (-9% to +0%) |
| 1 | Best | ECMWF | 6.9% (5.2% to 7.9%) | 8.1% (5.9% to 9.7%) | 197 (148 to 231) | 235 (154 to 293) | 68% (47% to 83%) | 58% (46% to 75%) |
| 1 | RRFS | ECMWF | 5.5% (3.7% to 7.3%) | 7.5% (5.3% to 9.7%) | 159 (100 to 217) | 228 (158 to 349) | 74% (60% to 83%) | 63% (55% to 75%) |
| 1 | Best minus RRFS | ECMWF | +1.4% (-0.3% to +2.1%) | +0.6% (-1.8% to +1.2%) | +38 (-14 to +58) | +7 (-87 to +28) | -5% (-13% to +0%) | -5% (-13% to +0%) |

##### Best and ECMWF, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 96 | -1.5% (-4.1% to +0.0%) | -1.7% (-5.1% to -0.1%) | +37 (+10 to +65) | +76 (+36 to +118) | -14 (-30 to -0) / -5 (-28 to +17) |
| 0 | ECMWF | HRRR | 96 | -0.7% (-2.4% to +0.9%) | -1.0% (-3.3% to +0.1%) | +19 (+6 to +34) | +68 (+24 to +128) | +4 (-18 to +23) / +3 (-45 to +37) |
| 0 | Best minus ECMWF | HRRR | 96 | -0.8% (-2.8% to +0.9%) | -0.7% (-2.8% to +1.2%) | +18 (-1 to +39) | +8 (-21 to +33) | -18 (-39 to +1) / -8 (-33 to +21) |
| 0 | Best | ECMWF | 96 | -1.6% (-3.8% to -0.2%) | -2.6% (-5.0% to -0.4%) | +24 (+5 to +42) | +88 (+37 to +148) | -1 (-10 to +6) / +39 (-8 to +88) |
| 0 | ECMWF | ECMWF | 96 | -0.3% (-2.0% to +1.0%) | -1.1% (-3.0% to +0.9%) | +22 (+4 to +41) | +84 (+22 to +169) | +1 (-12 to +8) / +43 (-13 to +91) |
| 0 | Best minus ECMWF | ECMWF | 96 | -1.4% (-2.8% to +0.6%) | -1.5% (-3.2% to +0.6%) | +2 (-3 to +8) | +4 (-16 to +21) | -2 (-8 to +3) / -4 (-21 to +16) |
| 1 | Best | HRRR | 95 | -4.0% (-4.2% to -2.7%) | -5.4% (-7.4% to -3.4%) | +47 (+20 to +73) | +133 (+72 to +199) | -15 (-37 to +4) / -36 (-79 to +5) |
| 1 | ECMWF | HRRR | 95 | -0.4% (-3.3% to +1.0%) | -1.9% (-5.1% to +0.4%) | +75 (+23 to +135) | +138 (+63 to +208) | -43 (-80 to -7) / -40 (-89 to +13) |
| 1 | Best minus ECMWF | HRRR | 95 | -3.6% (-4.5% to -0.3%) | -3.4% (-5.2% to -2.1%) | -28 (-80 to +3) | -5 (-31 to +17) | +28 (-3 to +80) / +5 (-17 to +31) |
| 1 | Best | ECMWF | 95 | -5.5% (-6.0% to -3.3%) | -7.0% (-7.7% to -4.0%) | +48 (+16 to +79) | +153 (+83 to +227) | -15 (-39 to +5) / -21 (-83 to +31) |
| 1 | ECMWF | ECMWF | 95 | -1.1% (-3.3% to +1.1%) | -1.9% (-5.2% to +0.7%) | +47 (+12 to +82) | +115 (+65 to +167) | -14 (-31 to +2) / +17 (-41 to +70) |
| 1 | Best minus ECMWF | ECMWF | 95 | -4.3% (-5.6% to -2.2%) | -5.0% (-6.4% to -2.1%) | +1 (-9 to +11) | +38 (+5 to +67) | -1 (-11 to +9) / -38 (-67 to -5) |
| 2 | Best | HRRR | 96 | -1.5% (-3.1% to +0.9%) | -2.4% (-4.1% to -0.7%) | +37 (+21 to +54) | +103 (+70 to +138) | -13 (-28 to +1) / +8 (-33 to +49) |
| 2 | ECMWF | HRRR | 96 | -0.1% (-1.0% to +1.0%) | -1.5% (-2.7% to +0.5%) | +44 (+25 to +63) | +98 (+66 to +127) | -20 (-36 to -2) / +14 (-37 to +65) |
| 2 | Best minus ECMWF | HRRR | 96 | -1.4% (-2.4% to +0.1%) | -0.9% (-2.2% to -0.0%) | -7 (-15 to -0) | +5 (-9 to +23) | +7 (+0 to +15) / -5 (-23 to +9) |
| 2 | Best | ECMWF | 96 | -2.4% (-3.9% to +0.7%) | -3.2% (-5.6% to -0.3%) | +37 (+16 to +58) | +86 (+56 to +118) | -14 (-30 to +1) / +28 (-22 to +77) |
| 2 | ECMWF | ECMWF | 96 | -1.4% (-2.3% to +1.5%) | -2.0% (-3.9% to +0.3%) | +30 (+7 to +54) | +86 (+52 to +126) | -6 (-28 to +14) / +29 (-37 to +95) |
| 2 | Best minus ECMWF | ECMWF | 96 | -1.0% (-1.7% to +0.0%) | -1.2% (-1.8% to +0.1%) | +8 (-8 to +26) | +1 (-20 to +22) | -8 (-26 to +8) / -1 (-22 to +20) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 4.9% (3.3% to 6.6%) | 5.4% (3.6% to 7.5%) | 218 (118 to 337) | 250 (128 to 393) | 88% (81% to 93%) | 85% (73% to 95%) |
| 0 | ECMWF | HRRR | 4.1% (2.2% to 7.3%) | 4.6% (2.3% to 8.4%) | 199 (76 to 437) | 237 (78 to 531) | 91% (69% to 100%) | 86% (62% to 100%) |
| 0 | Best minus ECMWF | HRRR | +0.8% (-0.6% to +2.1%) | +0.8% (-1.2% to +2.3%) | +20 (-78 to +89) | +13 (-120 to +100) | -3% (-11% to +9%) | -1% (-7% to +7%) |
| 0 | Best | ECMWF | 5.4% (3.7% to 7.2%) | 5.7% (3.9% to 7.9%) | 239 (126 to 364) | 260 (134 to 397) | 84% (76% to 91%) | 84% (74% to 94%) |
| 0 | ECMWF | ECMWF | 4.2% (2.6% to 6.4%) | 4.9% (2.8% to 8.1%) | 201 (93 to 366) | 253 (102 to 503) | 92% (76% to 100%) | 84% (62% to 98%) |
| 0 | Best minus ECMWF | ECMWF | +1.2% (-0.0% to +2.4%) | +0.8% (-1.2% to +2.4%) | +38 (-20 to +100) | +7 (-105 to +97) | -7% (-13% to -1%) | +0% (-7% to +10%) |
| 1 | Best | HRRR | 8.9% (6.8% to 11.0%) | 10.2% (8.2% to 11.8%) | 406 (277 to 527) | 478 (349 to 591) | 68% (59% to 80%) | 62% (54% to 72%) |
| 1 | ECMWF | HRRR | 6.6% (4.8% to 8.8%) | 7.4% (5.5% to 9.3%) | 299 (203 to 395) | 343 (240 to 448) | 78% (65% to 89%) | 73% (61% to 82%) |
| 1 | Best minus ECMWF | HRRR | +2.3% (+0.4% to +4.2%) | +2.8% (+0.5% to +5.0%) | +107 (-3 to +216) | +134 (+5 to +267) | -9% (-22% to +6%) | -11% (-20% to +2%) |
| 1 | Best | ECMWF | 9.1% (7.4% to 10.6%) | 10.7% (9.2% to 12.0%) | 393 (315 to 467) | 489 (400 to 565) | 65% (56% to 75%) | 55% (51% to 59%) |
| 1 | ECMWF | ECMWF | 7.5% (5.9% to 9.3%) | 8.2% (6.8% to 9.8%) | 327 (245 to 410) | 370 (287 to 462) | 74% (62% to 85%) | 73% (62% to 83%) |
| 1 | Best minus ECMWF | ECMWF | +1.5% (+0.2% to +2.5%) | +2.5% (+0.6% to +3.9%) | +67 (-13 to +118) | +118 (+13 to +213) | -8% (-18% to +5%) | -18% (-27% to -5%) |
| 2 | Best | HRRR | 8.5% (6.7% to 10.2%) | 8.5% (6.7% to 10.4%) | 346 (262 to 414) | 351 (282 to 419) | 69% (61% to 78%) | 68% (63% to 73%) |
| 2 | ECMWF | HRRR | 7.6% (5.7% to 9.4%) | 7.9% (6.2% to 9.6%) | 311 (223 to 390) | 333 (246 to 405) | 76% (70% to 85%) | 73% (67% to 81%) |
| 2 | Best minus ECMWF | HRRR | +0.9% (+0.6% to +1.2%) | +0.6% (-0.3% to +1.4%) | +34 (+19 to +49) | +18 (-15 to +50) | -7% (-11% to -3%) | -5% (-10% to +0%) |
| 2 | Best | ECMWF | 8.8% (7.3% to 10.2%) | 8.8% (7.2% to 10.5%) | 359 (292 to 413) | 363 (307 to 422) | 73% (67% to 81%) | 72% (63% to 81%) |
| 2 | ECMWF | ECMWF | 7.8% (6.3% to 9.4%) | 8.3% (6.9% to 9.8%) | 316 (243 to 383) | 347 (273 to 408) | 78% (70% to 86%) | 75% (66% to 83%) |
| 2 | Best minus ECMWF | ECMWF | +1.0% (+0.5% to +1.3%) | +0.5% (-0.2% to +1.1%) | +44 (+23 to +62) | +17 (-7 to +40) | -5% (-9% to -1%) | -3% (-6% to +0%) |

##### How often the boat arrived within the 8 in 10 time

It should be 80%.

| Days after the forecast | Sailed in | crew adapts (10 %) | strict crew (3 %) |
| --- | --- | --- | --- |
| 0 | HRRR | 11 of 14, 79% (62% to 93%) | 10 of 14, 71% (62% to 85%) |
| 0 | ECMWF | 11 of 14, 79% (62% to 93%) | 10 of 14, 71% (62% to 85%) |
| 1 | HRRR | 11 of 14, 79% (64% to 93%) | 10 of 14, 71% (62% to 86%) |
| 1 | ECMWF | 10 of 14, 71% (62% to 85%) | 8 of 14, 57% (46% to 67%) |
| 2 | HRRR | 12 of 14, 86% (73% to 100%) | 10 of 14, 71% (53% to 92%) |
| 2 | ECMWF | 11 of 14, 79% (60% to 100%) | 10 of 14, 71% (53% to 92%) |
| all | HRRR | 34 of 42, 81% (74% to 87%) | 30 of 42, 71% (62% to 80%) |
| all | ECMWF | 32 of 42, 76% (69% to 82%) | 28 of 42, 67% (62% to 72%) |

##### Counted apart

| Days after the forecast | Source | What happened | Passages |
| --- | --- | --- | --- |
| 0 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | HRRR | no answer: there is no wind forecast at the finish | 96 of 100 |
| 0 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS 13 km run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS 13 km run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 0 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 34 of 100 |
| 0 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | 8 in 10 | did not arrive, strict crew (3 %), ECMWF | 1 of 14 |
| 1 | Best | did not arrive, strict crew (3 %), ECMWF | 1 of 100 |
| 1 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | HRRR | no answer: there is no wind forecast at the finish | 96 of 100 |
| 1 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS 13 km run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS 13 km run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 1 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 69 of 100 |
| 1 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | HRRR | no answer: there is no wind forecast at the start at that time | 96 of 100 |
| 2 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS 13 km run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS 13 km run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 2 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 88 of 100 |
| 2 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |

### Florida and Bahamas, Miami to Nassau

**At three stations, all more than 50 miles from the course, the HRRR version of the wind that came is about 6 percent too light and the ECMWF version 18 percent. Nothing measured the wind on the way.**

#### Florida and Bahamas, Miami to Nassau: Recent days

25 days in 5 weeks or months.

RRFS was too old on 2 of these days, so the boat was planned without it.

##### Best, HRRR, RRFS and ECMWF, where all of them have an answer

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 75 | -1.2% (-3.3% to +1.4%) | -5.0% (-8.6% to -0.8%) | +57 (+21 to +94) | +155 (+110 to +204) | +6 (-38 to +37) / +9 (-43 to +58) |
| 0 | HRRR | HRRR | 75 | -1.2% (-3.3% to +1.4%) | -5.0% (-8.6% to -0.8%) | +57 (+21 to +94) | +152 (+103 to +202) | +5 (-39 to +37) / +12 (-42 to +60) |
| 0 | RRFS | HRRR | 75 | -2.8% (-7.3% to +5.7%) | -6.7% (-9.1% to +1.7%) | +72 (+39 to +109) | +173 (+125 to +227) | -10 (-34 to +17) / -9 (-46 to +36) |
| 0 | ECMWF | HRRR | 75 | +3.7% (+1.2% to +5.5%) | -0.7% (-1.3% to +0.1%) | +39 (+24 to +58) | +123 (+87 to +164) | +24 (+6 to +41) / +41 (+9 to +72) |
| 0 | Best | ECMWF | 75 | -5.4% (-7.2% to +6.2%) | -10.0% (-12.7% to +2.0%) | +55 (+19 to +91) | +164 (+111 to +217) | -10 (-41 to +22) / -28 (-54 to -4) |
| 0 | HRRR | ECMWF | 75 | -5.4% (-7.2% to +6.2%) | -10.0% (-12.7% to +3.3%) | +55 (+19 to +91) | +160 (+106 to +206) | -10 (-41 to +21) / -24 (-55 to +7) |
| 0 | RRFS | ECMWF | 75 | -2.7% (-11.3% to +3.8%) | -10.2% (-13.8% to -1.3%) | +50 (+30 to +68) | +147 (+103 to +186) | -4 (-22 to +14) / -11 (-43 to +22) |
| 0 | ECMWF | ECMWF | 75 | +0.9% (-1.3% to +5.9%) | -1.4% (-6.8% to +3.4%) | +39 (+25 to +49) | +120 (+79 to +151) | +6 (-15 to +24) / +17 (-16 to +45) |
| 1 | Best | HRRR | 20 | -5.7% (-19.6% to -3.9%) | -9.4% (-21.2% to -4.3%) | +50 (+23 to +122) | +86 (+51 to +145) | -39 (-123 to -3) / -42 (-110 to +4) |
| 1 | HRRR | HRRR | 20 | -9.0% (-19.4% to -7.0%) | -10.8% (-23.9% to -7.7%) | +49 (+23 to +124) | +93 (+57 to +157) | -37 (-124 to -4) / -48 (-117 to -2) |
| 1 | RRFS | HRRR | 20 | -1.1% (-3.6% to +28.1%) | -3.1% (-4.6% to +21.3%) | +43 (+20 to +52) | +95 (+60 to +113) | -31 (-37 to -20) / -51 (-74 to -11) |
| 1 | ECMWF | HRRR | 20 | +12.5% (+5.0% to +80.6%) | +9.1% (+1.0% to +58.1%) | +48 (+11 to +76) | +128 (+63 to +211) | -36 (-69 to -11) / -83 (-147 to -33) |
| 1 | Best | ECMWF | 20 | -13.3% (-19.8% to -3.1%) | -13.9% (-24.3% to -3.8%) | +13 (-0 to +33) | +68 (+20 to +171) | -10 (-26 to +1) / -18 (-47 to +11) |
| 1 | HRRR | ECMWF | 20 | -17.8% (-23.9% to -0.1%) | -18.2% (-26.3% to -1.3%) | +11 (+1 to +27) | +70 (+24 to +159) | -8 (-20 to +0) / -19 (-47 to +17) |
| 1 | RRFS | ECMWF | 20 | -12.8% (-15.4% to +20.4%) | -13.5% (-26.8% to +14.6%) | +36 (+26 to +64) | +119 (+76 to +270) | -32 (-53 to -25) / -69 (-108 to -50) |
| 1 | ECMWF | ECMWF | 20 | +9.6% (-2.6% to +63.8%) | +6.6% (-3.6% to +51.7%) | +15 (+2 to +24) | +75 (+34 to +133) | -12 (-23 to +6) / -25 (-63 to +33) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 11.8% (7.8% to 16.8%) | 12.4% (10.6% to 14.3%) | 161 (113 to 213) | 193 (159 to 221) | 56% (36% to 78%) | 53% (43% to 65%) |
| 0 | HRRR | HRRR | 11.7% (7.8% to 16.5%) | 12.6% (10.6% to 14.5%) | 160 (113 to 210) | 195 (158 to 226) | 56% (36% to 78%) | 53% (43% to 65%) |
| 0 | RRFS | HRRR | 14.6% (10.7% to 18.9%) | 15.2% (12.8% to 17.5%) | 205 (169 to 243) | 248 (215 to 279) | 45% (33% to 56%) | 51% (46% to 56%) |
| 0 | ECMWF | HRRR | 11.9% (10.6% to 13.2%) | 11.2% (10.2% to 12.5%) | 148 (137 to 160) | 157 (142 to 176) | 61% (50% to 71%) | 59% (52% to 64%) |
| 0 | Best | ECMWF | 11.9% (9.5% to 14.9%) | 13.3% (11.1% to 15.1%) | 161 (140 to 182) | 208 (162 to 253) | 49% (38% to 59%) | 37% (26% to 49%) |
| 0 | HRRR | ECMWF | 11.8% (9.5% to 14.9%) | 13.4% (11.1% to 15.2%) | 160 (140 to 181) | 211 (165 to 258) | 49% (38% to 59%) | 36% (26% to 46%) |
| 0 | RRFS | ECMWF | 14.0% (10.9% to 16.7%) | 15.9% (14.0% to 18.4%) | 197 (165 to 227) | 254 (201 to 304) | 45% (36% to 59%) | 33% (23% to 43%) |
| 0 | ECMWF | ECMWF | 9.5% (5.6% to 13.2%) | 10.2% (5.9% to 13.8%) | 122 (72 to 166) | 150 (92 to 204) | 64% (49% to 80%) | 60% (44% to 79%) |
| 1 | Best | HRRR | 14.3% (10.4% to 19.6%) | 13.8% (11.2% to 18.0%) | 143 (101 to 207) | 151 (115 to 234) | 40% (0% to 67%) | 35% (0% to 58%) |
| 1 | HRRR | HRRR | 15.6% (12.5% to 20.2%) | 15.1% (12.0% to 21.5%) | 160 (123 to 265) | 170 (108 to 297) | 35% (15% to 50%) | 30% (15% to 50%) |
| 1 | RRFS | HRRR | 26.3% (17.2% to 34.3%) | 23.1% (15.7% to 29.4%) | 265 (186 to 348) | 246 (177 to 317) | 30% (0% to 50%) | 30% (0% to 50%) |
| 1 | ECMWF | HRRR | 26.7% (11.8% to 80.6%) | 20.8% (10.1% to 58.1%) | 302 (122 to 1053) | 260 (106 to 889) | 45% (0% to 56%) | 45% (0% to 56%) |
| 1 | Best | ECMWF | 14.9% (13.4% to 19.6%) | 15.6% (10.2% to 23.1%) | 164 (120 to 259) | 193 (114 to 334) | 30% (0% to 43%) | 35% (0% to 54%) |
| 1 | HRRR | ECMWF | 16.5% (13.8% to 22.5%) | 16.6% (9.8% to 25.6%) | 184 (125 to 297) | 209 (107 to 370) | 30% (0% to 43%) | 40% (0% to 64%) |
| 1 | RRFS | ECMWF | 23.8% (21.9% to 25.0%) | 22.6% (20.2% to 27.3%) | 253 (220 to 300) | 268 (208 to 406) | 5% (0% to 8%) | 0% (0% to 0%) |
| 1 | ECMWF | ECMWF | 21.6% (9.8% to 63.8%) | 16.9% (8.1% to 51.7%) | 265 (103 to 849) | 220 (84 to 743) | 45% (0% to 56%) | 55% (0% to 69%) |

##### Best and HRRR, where all of them have an answer

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 83 | -1.2% (-3.3% to +1.4%) | -4.3% (-7.9% to -0.8%) | +51 (+17 to +90) | +141 (+89 to +201) | +5 (-32 to +37) / +8 (-39 to +51) |
| 0 | HRRR | HRRR | 83 | -1.2% (-3.3% to +1.4%) | -4.3% (-7.9% to -0.8%) | +52 (+17 to +91) | +138 (+86 to +198) | +5 (-33 to +37) / +10 (-38 to +55) |
| 0 | Best minus HRRR | HRRR | 83 | +0.0% (+0.0% to +0.0%) | +0.0% (+0.0% to +0.0%) | -0 (-1 to +0) | +3 (-0 to +8) | +0 (+0 to +1) / -3 (-8 to +0) |
| 0 | Best | ECMWF | 83 | -3.8% (-7.2% to +5.8%) | -8.1% (-12.7% to +2.0%) | +50 (+16 to +86) | +148 (+90 to +212) | -9 (-38 to +20) / -25 (-49 to -4) |
| 0 | HRRR | ECMWF | 83 | -3.7% (-7.2% to +5.8%) | -7.9% (-12.7% to +2.5%) | +50 (+17 to +87) | +144 (+86 to +206) | -9 (-38 to +19) / -21 (-50 to +7) |
| 0 | Best minus HRRR | ECMWF | 83 | -0.0% (-0.2% to +0.0%) | -0.2% (-1.6% to +0.1%) | -0 (-1 to -0) | +4 (-1 to +12) | +0 (+0 to +1) / -4 (-12 to +1) |
| 1 | Best | HRRR | 23 | -3.6% (-14.7% to +6.4%) | -5.0% (-16.0% to +4.4%) | +44 (+23 to +114) | +76 (+51 to +145) | -34 (-114 to -3) / -37 (-95 to +4) |
| 1 | HRRR | HRRR | 23 | -8.5% (-19.4% to +6.4%) | -10.5% (-21.0% to +4.4%) | +43 (+21 to +113) | +81 (+55 to +157) | -32 (-113 to -4) / -42 (-106 to -2) |
| 1 | Best minus HRRR | HRRR | 23 | +4.9% (-0.2% to +5.6%) | +5.5% (+0.0% to +5.5%) | +1 (-1 to +3) | -6 (-11 to -2) | -1 (-3 to +1) / +6 (+2 to +11) |
| 1 | Best | ECMWF | 23 | -6.4% (-19.8% to +8.9%) | -10.2% (-24.3% to +1.7%) | +11 (-0 to +25) | +60 (+20 to +164) | -8 (-19 to +1) / -16 (-34 to +11) |
| 1 | HRRR | ECMWF | 23 | -6.2% (-23.9% to +8.9%) | -10.6% (-26.3% to +2.5%) | +10 (+1 to +23) | +61 (+24 to +155) | -7 (-15 to +0) / -17 (-36 to +17) |
| 1 | Best minus HRRR | ECMWF | 23 | -0.1% (-0.6% to +6.8%) | +0.4% (-0.8% to +6.6%) | +2 (-1 to +4) | -1 (-5 to +9) | -2 (-4 to +1) / +1 (-9 to +5) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 11.1% (7.5% to 14.7%) | 11.8% (10.2% to 13.1%) | 149 (106 to 196) | 179 (144 to 221) | 59% (45% to 79%) | 57% (46% to 68%) |
| 0 | HRRR | HRRR | 11.0% (7.5% to 14.4%) | 11.9% (10.2% to 13.4%) | 148 (106 to 193) | 180 (144 to 224) | 59% (45% to 79%) | 57% (46% to 68%) |
| 0 | Best minus HRRR | HRRR | +0.1% (-0.0% to +0.3%) | -0.1% (-0.4% to +0.0%) | +1 (-0 to +4) | -2 (-5 to +1) | +0% (+0% to +0%) | +0% (+0% to +0%) |
| 0 | Best | ECMWF | 11.2% (9.5% to 12.7%) | 12.4% (10.4% to 14.4%) | 149 (132 to 168) | 191 (138 to 251) | 53% (48% to 59%) | 42% (27% to 55%) |
| 0 | HRRR | ECMWF | 11.2% (9.5% to 12.7%) | 12.6% (10.6% to 14.6%) | 148 (132 to 167) | 194 (139 to 254) | 53% (48% to 59%) | 41% (27% to 54%) |
| 0 | Best minus HRRR | ECMWF | +0.0% (-0.0% to +0.1%) | -0.2% (-0.4% to -0.0%) | +1 (-0 to +1) | -3 (-7 to -0) | +0% (+0% to +0%) | +1% (+0% to +3%) |
| 1 | Best | HRRR | 13.6% (10.4% to 17.1%) | 13.1% (11.1% to 18.0%) | 133 (101 to 207) | 139 (104 to 227) | 43% (21% to 67%) | 39% (21% to 58%) |
| 1 | HRRR | HRRR | 14.8% (12.5% to 19.9%) | 14.2% (10.9% to 20.4%) | 147 (110 to 251) | 155 (93 to 287) | 35% (21% to 50%) | 30% (19% to 50%) |
| 1 | Best minus HRRR | HRRR | -1.2% (-3.4% to +0.3%) | -1.1% (-3.6% to +0.5%) | -15 (-44 to +3) | -17 (-53 to +4) | +9% (+0% to +17%) | +9% (+0% to +17%) |
| 1 | Best | ECMWF | 14.3% (12.3% to 19.6%) | 14.8% (10.1% to 23.1%) | 151 (106 to 259) | 176 (100 to 334) | 35% (0% to 49%) | 39% (0% to 57%) |
| 1 | HRRR | ECMWF | 15.6% (12.7% to 22.5%) | 15.8% (9.9% to 25.6%) | 169 (110 to 297) | 191 (95 to 370) | 35% (0% to 49%) | 43% (0% to 65%) |
| 1 | Best minus HRRR | ECMWF | -1.4% (-3.0% to -0.4%) | -0.9% (-2.9% to +0.3%) | -18 (-41 to -4) | -14 (-39 to +1) | +0% (+0% to +0%) | -4% (-9% to +0%) |

##### Best and RRFS, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 79 | -1.1% (-2.7% to +1.4%) | -5.0% (-7.9% to -0.7%) | +63 (+27 to +104) | +166 (+115 to +217) | -1 (-45 to +35) / +1 (-48 to +49) |
| 0 | RRFS | HRRR | 79 | -3.4% (-8.1% to +4.5%) | -7.8% (-10.3% to +0.8%) | +69 (+36 to +108) | +176 (+133 to +227) | -6 (-29 to +17) / -8 (-41 to +24) |
| 0 | Best minus RRFS | HRRR | 79 | +2.3% (-4.2% to +8.7%) | +2.8% (-2.6% to +7.4%) | -5 (-45 to +36) | -9 (-62 to +41) | +5 (-36 to +45) / +9 (-41 to +62) |
| 0 | Best | ECMWF | 79 | -5.1% (-7.2% to +6.4%) | -9.4% (-12.4% to +2.1%) | +61 (+20 to +103) | +175 (+114 to +226) | -17 (-52 to +14) / -35 (-74 to -3) |
| 0 | RRFS | ECMWF | 79 | -4.4% (-12.0% to +3.2%) | -11.8% (-14.9% to -1.3%) | +63 (+34 to +85) | +163 (+109 to +206) | -19 (-30 to -7) / -24 (-42 to -9) |
| 0 | Best minus RRFS | ECMWF | 79 | -0.7% (-5.4% to +12.7%) | +2.5% (-5.8% to +8.4%) | -2 (-43 to +43) | +12 (-23 to +51) | +2 (-43 to +43) / -12 (-51 to +23) |
| 1 | Best | HRRR | 86 | -4.5% (-7.2% to -0.5%) | -10.3% (-12.1% to -4.7%) | +49 (+40 to +57) | +137 (+116 to +158) | +25 (-16 to +62) / +42 (-18 to +98) |
| 1 | RRFS | HRRR | 86 | -1.6% (-3.6% to +7.3%) | -4.7% (-6.3% to -0.4%) | +59 (+45 to +74) | +146 (+132 to +161) | +14 (-33 to +54) / +34 (-50 to +109) |
| 1 | Best minus RRFS | HRRR | 86 | -2.9% (-11.3% to -1.5%) | -5.6% (-7.9% to -1.5%) | -10 (-27 to +9) | -9 (-33 to +15) | +10 (-9 to +27) / +9 (-15 to +33) |
| 1 | Best | ECMWF | 86 | -7.0% (-10.5% to -2.8%) | -9.8% (-15.6% to -4.7%) | +57 (+20 to +93) | +134 (+70 to +192) | -2 (-41 to +35) / +5 (-48 to +57) |
| 1 | RRFS | ECMWF | 86 | -4.1% (-6.6% to +5.8%) | -7.2% (-11.2% to +2.6%) | +71 (+39 to +97) | +174 (+119 to +219) | -16 (-45 to +22) / -35 (-71 to +11) |
| 1 | Best minus RRFS | ECMWF | 86 | -2.9% (-9.7% to -0.2%) | -2.7% (-8.5% to +0.3%) | -14 (-37 to +7) | -40 (-72 to -10) | +14 (-7 to +37) / +40 (+10 to +72) |
| 2 | Best | HRRR | 50 | -7.2% (-9.6% to -3.4%) | -10.5% (-13.0% to -6.2%) | +61 (+32 to +115) | +152 (+86 to +283) | -21 (-43 to +11) / -35 (-92 to +22) |
| 2 | RRFS | HRRR | 50 | -7.2% (-9.7% to -3.2%) | -10.3% (-13.1% to -7.1%) | +61 (+30 to +118) | +147 (+82 to +274) | -21 (-45 to +12) / -30 (-87 to +30) |
| 2 | Best minus RRFS | HRRR | 50 | +0.0% (-0.2% to +0.9%) | -0.2% (-1.1% to +0.6%) | +0 (-3 to +3) | +5 (+3 to +9) | -0 (-3 to +3) / -5 (-9 to -3) |
| 2 | Best | ECMWF | 50 | -10.9% (-14.6% to -0.2%) | -14.5% (-18.5% to -1.2%) | +54 (+18 to +109) | +156 (+54 to +328) | -17 (-53 to +22) / -57 (-178 to +35) |
| 2 | RRFS | ECMWF | 50 | -9.9% (-14.4% to -1.7%) | -14.3% (-17.9% to -1.6%) | +53 (+16 to +110) | +155 (+51 to +327) | -16 (-54 to +23) / -56 (-177 to +38) |
| 2 | Best minus RRFS | ECMWF | 50 | -1.0% (-2.3% to +1.3%) | -0.2% (-1.0% to +1.0%) | +1 (-1 to +3) | +1 (-1 to +5) | -1 (-3 to +1) / -1 (-5 to +1) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 11.5% (7.7% to 15.8%) | 12.1% (10.5% to 13.9%) | 161 (114 to 209) | 192 (166 to 214) | 57% (38% to 79%) | 54% (46% to 65%) |
| 0 | RRFS | HRRR | 15.0% (11.0% to 19.2%) | 15.9% (13.2% to 18.5%) | 221 (178 to 263) | 271 (224 to 318) | 43% (33% to 54%) | 48% (43% to 54%) |
| 0 | Best minus RRFS | HRRR | -3.5% (-6.3% to -1.1%) | -3.8% (-5.6% to -1.7%) | -59 (-99 to -25) | -79 (-116 to -44) | +14% (-1% to +31%) | +6% (-1% to +15%) |
| 0 | Best | ECMWF | 12.1% (9.6% to 15.1%) | 13.3% (11.2% to 15.2%) | 171 (143 to 198) | 216 (167 to 262) | 48% (36% to 59%) | 37% (26% to 47%) |
| 0 | RRFS | ECMWF | 14.7% (11.2% to 17.5%) | 16.7% (14.1% to 19.9%) | 221 (167 to 278) | 283 (204 to 360) | 43% (33% to 56%) | 32% (21% to 43%) |
| 0 | Best minus RRFS | ECMWF | -2.6% (-5.1% to +0.2%) | -3.4% (-7.1% to +0.5%) | -50 (-90 to -4) | -67 (-146 to +6) | +5% (-11% to +17%) | +5% (-10% to +20%) |
| 1 | Best | HRRR | 10.8% (8.1% to 13.9%) | 12.7% (9.8% to 15.1%) | 148 (112 to 180) | 199 (133 to 262) | 59% (43% to 76%) | 40% (22% to 57%) |
| 1 | RRFS | HRRR | 14.9% (9.8% to 20.3%) | 14.3% (10.6% to 17.8%) | 202 (134 to 247) | 215 (151 to 273) | 50% (29% to 72%) | 49% (31% to 67%) |
| 1 | Best minus RRFS | HRRR | -4.1% (-7.6% to -0.7%) | -1.7% (-4.1% to +0.9%) | -54 (-94 to -12) | -16 (-44 to +12) | +9% (-5% to +24%) | -9% (-17% to -2%) |
| 1 | Best | ECMWF | 11.9% (9.0% to 15.2%) | 13.5% (10.4% to 18.0%) | 174 (124 to 237) | 220 (138 to 327) | 49% (37% to 60%) | 43% (31% to 55%) |
| 1 | RRFS | ECMWF | 14.8% (10.7% to 18.2%) | 15.5% (11.9% to 19.3%) | 212 (153 to 266) | 251 (166 to 352) | 43% (28% to 63%) | 38% (31% to 46%) |
| 1 | Best minus RRFS | ECMWF | -3.0% (-5.4% to -0.6%) | -2.0% (-4.2% to -0.2%) | -38 (-67 to -9) | -31 (-53 to -7) | +6% (-8% to +21%) | +5% (-7% to +17%) |
| 2 | Best | HRRR | 13.4% (10.5% to 17.2%) | 14.8% (9.9% to 23.0%) | 189 (110 to 307) | 243 (115 to 471) | 68% (50% to 79%) | 44% (23% to 59%) |
| 2 | RRFS | HRRR | 13.7% (10.7% to 17.7%) | 15.0% (10.3% to 23.2%) | 193 (110 to 316) | 245 (116 to 472) | 62% (50% to 70%) | 44% (23% to 59%) |
| 2 | Best minus RRFS | HRRR | -0.4% (-0.5% to -0.2%) | -0.2% (-0.5% to -0.0%) | -5 (-9 to -1) | -2 (-5 to +1) | +6% (+0% to +12%) | +0% (+0% to +0%) |
| 2 | Best | ECMWF | 13.9% (10.6% to 16.1%) | 16.3% (9.3% to 22.2%) | 179 (118 to 238) | 259 (117 to 452) | 42% (29% to 62%) | 42% (23% to 70%) |
| 2 | RRFS | ECMWF | 14.1% (10.5% to 16.5%) | 16.5% (9.5% to 22.6%) | 181 (120 to 243) | 262 (121 to 460) | 42% (29% to 62%) | 40% (20% to 70%) |
| 2 | Best minus RRFS | ECMWF | -0.2% (-0.5% to +0.1%) | -0.2% (-0.5% to -0.0%) | -2 (-7 to +3) | -3 (-8 to +0) | +0% (+0% to +0%) | +2% (+0% to +4%) |

##### Best and ECMWF, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 87 | -1.1% (-2.7% to +1.4%) | -4.3% (-7.9% to -0.7%) | +58 (+22 to +100) | +152 (+93 to +213) | -1 (-37 to +32) / +1 (-44 to +46) |
| 0 | ECMWF | HRRR | 87 | +2.3% (+1.0% to +5.2%) | -0.7% (-1.6% to -0.3%) | +37 (+22 to +55) | +116 (+76 to +162) | +20 (+8 to +33) / +37 (+15 to +61) |
| 0 | Best minus ECMWF | HRRR | 87 | -3.4% (-5.9% to -0.0%) | -3.7% (-6.5% to -0.5%) | +21 (-9 to +59) | +36 (-2 to +70) | -21 (-59 to +9) / -36 (-70 to +2) |
| 0 | Best | ECMWF | 87 | -3.7% (-7.2% to +6.2%) | -7.9% (-12.4% to +2.1%) | +55 (+18 to +97) | +159 (+93 to +226) | -15 (-48 to +13) / -32 (-70 to -3) |
| 0 | ECMWF | ECMWF | 87 | +1.4% (-0.9% to +5.5%) | -0.2% (-6.7% to +3.0%) | +34 (+18 to +46) | +107 (+64 to +146) | +6 (-11 to +23) / +20 (-9 to +50) |
| 0 | Best minus ECMWF | ECMWF | 87 | -5.2% (-9.0% to +2.4%) | -7.8% (-10.1% to +1.2%) | +21 (-9 to +60) | +52 (+14 to +86) | -21 (-60 to +9) / -52 (-86 to -14) |
| 1 | Best | HRRR | 93 | -4.2% (-7.0% to +0.6%) | -9.0% (-12.1% to -3.6%) | +50 (+41 to +58) | +134 (+114 to +155) | +19 (-20 to +61) / +34 (-24 to +95) |
| 1 | ECMWF | HRRR | 93 | +2.1% (-0.2% to +4.2%) | -1.8% (-4.3% to +0.6%) | +46 (+32 to +61) | +146 (+91 to +183) | +23 (-14 to +64) / +21 (-34 to +76) |
| 1 | Best minus ECMWF | HRRR | 93 | -6.3% (-10.3% to -1.6%) | -7.2% (-12.0% to -1.5%) | +4 (-15 to +22) | -12 (-44 to +25) | -4 (-22 to +15) / +12 (-25 to +44) |
| 1 | Best | ECMWF | 93 | -5.6% (-10.5% to +0.0%) | -8.2% (-14.7% to -0.0%) | +54 (+19 to +92) | +124 (+64 to +191) | -3 (-39 to +36) / +6 (-42 to +60) |
| 1 | ECMWF | ECMWF | 93 | +0.4% (-1.7% to +6.5%) | -2.0% (-6.4% to +2.0%) | +44 (+17 to +74) | +122 (+65 to +179) | +6 (-17 to +34) / +8 (-21 to +42) |
| 1 | Best minus ECMWF | ECMWF | 93 | -6.1% (-12.8% to -1.1%) | -6.2% (-13.0% to -0.4%) | +9 (-15 to +29) | +2 (-41 to +42) | -9 (-29 to +15) / -2 (-42 to +41) |
| 2 | Best | HRRR | 90 | -6.3% (-7.4% to -3.5%) | -10.6% (-12.4% to -7.6%) | +50 (+29 to +83) | +142 (+82 to +219) | +20 (-9 to +51) / +19 (-20 to +65) |
| 2 | ECMWF | HRRR | 90 | +1.7% (+0.2% to +4.2%) | -2.6% (-5.5% to -0.8%) | +36 (+15 to +61) | +114 (+65 to +175) | +34 (+7 to +63) / +48 (+8 to +90) |
| 2 | Best minus ECMWF | HRRR | 90 | -7.9% (-10.8% to -5.3%) | -7.9% (-10.0% to -3.5%) | +14 (+5 to +25) | +29 (+12 to +49) | -14 (-25 to -5) / -29 (-49 to -12) |
| 2 | Best | ECMWF | 90 | -4.2% (-13.9% to +0.5%) | -7.3% (-17.1% to -1.6%) | +50 (+23 to +76) | +146 (+74 to +237) | +10 (-20 to +60) / -7 (-72 to +67) |
| 2 | ECMWF | ECMWF | 90 | +3.9% (-4.8% to +6.9%) | -1.4% (-7.5% to +5.7%) | +33 (+15 to +57) | +115 (+55 to +186) | +27 (-8 to +65) / +24 (-33 to +96) |
| 2 | Best minus ECMWF | ECMWF | 90 | -8.0% (-15.3% to -2.3%) | -5.8% (-13.6% to -2.4%) | +17 (+3 to +30) | +31 (+9 to +51) | -17 (-30 to -3) / -31 (-51 to -9) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 10.9% (7.5% to 13.9%) | 11.5% (10.3% to 12.4%) | 150 (107 to 194) | 178 (145 to 214) | 60% (46% to 79%) | 57% (49% to 67%) |
| 0 | ECMWF | HRRR | 10.6% (9.4% to 11.7%) | 10.2% (9.4% to 11.1%) | 134 (119 to 150) | 147 (128 to 167) | 67% (57% to 76%) | 61% (58% to 63%) |
| 0 | Best minus ECMWF | HRRR | +0.4% (-4.1% to +4.3%) | +1.3% (+0.3% to +2.3%) | +16 (-35 to +63) | +31 (+16 to +45) | -7% (-27% to +15%) | -3% (-10% to +5%) |
| 0 | Best | ECMWF | 11.4% (9.6% to 13.1%) | 12.5% (10.5% to 14.5%) | 159 (132 to 186) | 199 (142 to 259) | 52% (45% to 59%) | 41% (27% to 54%) |
| 0 | ECMWF | ECMWF | 8.7% (5.0% to 12.4%) | 9.1% (5.3% to 12.6%) | 113 (59 to 163) | 135 (77 to 191) | 68% (52% to 83%) | 66% (50% to 81%) |
| 0 | Best minus ECMWF | ECMWF | +2.8% (-1.3% to +6.8%) | +3.4% (+0.2% to +6.7%) | +46 (+7 to +87) | +65 (+24 to +114) | -16% (-32% to -1%) | -24% (-40% to -11%) |
| 1 | Best | HRRR | 10.4% (8.0% to 12.7%) | 12.2% (9.7% to 14.4%) | 140 (110 to 170) | 189 (132 to 253) | 60% (46% to 77%) | 42% (29% to 58%) |
| 1 | ECMWF | HRRR | 15.5% (9.5% to 20.3%) | 13.7% (8.6% to 18.6%) | 213 (122 to 297) | 211 (132 to 278) | 61% (51% to 78%) | 51% (36% to 65%) |
| 1 | Best minus ECMWF | HRRR | -5.1% (-10.6% to -0.1%) | -1.5% (-6.2% to +1.7%) | -72 (-135 to -9) | -22 (-75 to +27) | -1% (-10% to +8%) | -9% (-22% to +5%) |
| 1 | Best | ECMWF | 12.0% (9.1% to 14.9%) | 13.3% (10.4% to 17.8%) | 172 (126 to 237) | 211 (134 to 317) | 47% (36% to 58%) | 45% (31% to 55%) |
| 1 | ECMWF | ECMWF | 12.0% (6.1% to 17.0%) | 11.1% (7.6% to 14.7%) | 170 (76 to 261) | 175 (110 to 245) | 66% (53% to 81%) | 63% (52% to 77%) |
| 1 | Best minus ECMWF | ECMWF | -0.0% (-5.6% to +4.7%) | +2.1% (-1.3% to +4.5%) | +2 (-85 to +64) | +36 (-20 to +91) | -18% (-30% to +0%) | -18% (-28% to -8%) |
| 2 | Best | HRRR | 12.6% (9.3% to 15.4%) | 14.5% (11.2% to 18.1%) | 196 (127 to 263) | 257 (157 to 368) | 61% (50% to 72%) | 41% (26% to 56%) |
| 2 | ECMWF | HRRR | 11.8% (7.5% to 16.3%) | 11.6% (6.7% to 16.6%) | 167 (106 to 236) | 182 (108 to 274) | 60% (47% to 74%) | 63% (52% to 74%) |
| 2 | Best minus ECMWF | HRRR | +0.8% (-1.9% to +3.2%) | +2.9% (-1.6% to +6.7%) | +29 (-11 to +73) | +74 (+11 to +142) | +1% (-6% to +9%) | -22% (-43% to -2%) |
| 2 | Best | ECMWF | 12.4% (8.6% to 15.6%) | 14.2% (9.2% to 18.9%) | 177 (112 to 239) | 237 (133 to 357) | 49% (36% to 66%) | 49% (28% to 70%) |
| 2 | ECMWF | ECMWF | 11.5% (7.8% to 14.9%) | 11.8% (7.7% to 15.5%) | 156 (99 to 222) | 178 (111 to 279) | 58% (44% to 72%) | 59% (45% to 74%) |
| 2 | Best minus ECMWF | ECMWF | +1.0% (-1.9% to +3.6%) | +2.4% (-1.9% to +5.9%) | +21 (-8 to +49) | +59 (+4 to +115) | -9% (-19% to +1%) | -10% (-28% to +6%) |

##### How often the boat arrived within the 8 in 10 time

It should be 80%.

| Days after the forecast | Sailed in | crew adapts (10 %) | strict crew (3 %) |
| --- | --- | --- | --- |
| 0 | HRRR | 10 of 14, 71% (53% to 93%) | 7 of 13, 54% (38% to 73%) |
| 0 | ECMWF | 11 of 14, 79% (62% to 93%) | 8 of 14, 57% (38% to 79%) |
| 1 | HRRR | 12 of 14, 86% (69% to 100%) | 7 of 14, 50% (20% to 79%) |
| 1 | ECMWF | 12 of 14, 86% (60% to 100%) | 8 of 14, 57% (23% to 87%) |
| 2 | HRRR | 9 of 14, 64% (58% to 67%) | 8 of 14, 57% (46% to 67%) |
| 2 | ECMWF | 11 of 14, 79% (57% to 100%) | 9 of 14, 64% (46% to 80%) |
| all | HRRR | 31 of 42, 74% (62% to 84%) | 22 of 41, 54% (42% to 66%) |
| all | ECMWF | 34 of 42, 81% (73% to 90%) | 25 of 42, 60% (46% to 71%) |

##### Counted apart

| Days after the forecast | Source | What happened | Passages |
| --- | --- | --- | --- |
| 0 | 8 in 10 | the boat touches land, strict crew (3 %), HRRR | 1 of 14 |
| 0 | Best | did not arrive, strict crew (3 %), HRRR | 1 of 100 |
| 0 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | Best | the boat touches land, strict crew (3 %), HRRR | 1 of 100 |
| 0 | ECMWF | did not arrive, strict crew (3 %), ECMWF | 2 of 100 |
| 0 | ECMWF | no answer: There is no file ECMWF.wind. | 4 of 100 |
| 0 | HRRR | did not arrive, strict crew (3 %), HRRR | 1 of 100 |
| 0 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | HRRR | no answer: the boat does not reach the finish before the forecast ends | 4 of 100 |
| 0 | HRRR | the boat touches land, strict crew (3 %), HRRR | 1 of 100 |
| 0 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | RRFS | did not arrive, strict crew (3 %), ECMWF | 4 of 100 |
| 0 | RRFS | did not arrive, strict crew (3 %), HRRR | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 0 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | Straight | no answer: the boat cannot get out of the narrow water around the start in this wind | 7 of 100 |
| 1 | Best | did not arrive, strict crew (3 %), HRRR | 1 of 100 |
| 1 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | ECMWF | did not arrive, strict crew (3 %), HRRR | 1 of 100 |
| 1 | ECMWF | no answer: There is no file ECMWF.wind. | 4 of 100 |
| 1 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | HRRR | no answer: the boat does not reach the finish before the forecast ends | 72 of 100 |
| 1 | HRRR | the boat touches land, strict crew (3 %), HRRR | 1 of 100 |
| 1 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 1 | Straight | did not arrive, strict crew (3 %), HRRR | 1 of 100 |
| 1 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | ECMWF | did not arrive, strict crew (3 %), HRRR | 1 of 100 |
| 2 | ECMWF | no answer: There is no file ECMWF.wind. | 4 of 100 |
| 2 | ECMWF | the boat touches land, strict crew (3 %), HRRR | 1 of 100 |
| 2 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | HRRR | no answer: there is no wind forecast at the start at that time | 96 of 100 |
| 2 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 2 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 38 of 100 |
| 2 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | Straight | no answer: the boat cannot get out of the narrow water around the start in this wind | 4 of 100 |

### US West Coast, San Francisco to Santa Barbara

**At the buoys the HRRR version of the wind that came is about 7 percent too light and the ECMWF version 5 percent. The plans use HRRR without the correction that the site has here now, and its forecast was 9 percent too strong. Both make plans look too hopeful.**

#### US West Coast, San Francisco to Santa Barbara: Recent days

25 days in 5 weeks or months.

RRFS was too old on 2 of these days, so the boat was planned without it.

##### Best, HRRR, RRFS and ECMWF, where all of them have an answer

1 days ahead there is no such passage.

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 59 | -10.0% (-11.5% to -7.8%) | -11.4% (-13.6% to -10.4%) | +17 (+8 to +26) | +90 (+76 to +107) | +40 (+18 to +77) / +78 (+35 to +158) |
| 0 | HRRR | HRRR | 59 | -10.0% (-11.5% to -7.5%) | -11.3% (-13.7% to -9.8%) | +18 (+7 to +29) | +87 (+69 to +105) | +39 (+16 to +77) / +81 (+38 to +167) |
| 0 | RRFS | HRRR | 59 | -7.6% (-11.8% to -5.2%) | -11.2% (-13.5% to -7.5%) | +11 (+6 to +16) | +81 (+68 to +94) | +46 (+23 to +84) / +87 (+42 to +163) |
| 0 | ECMWF | HRRR | 59 | -3.2% (-4.6% to -2.3%) | -4.9% (-6.7% to -3.7%) | +8 (-1 to +17) | +73 (+53 to +88) | +49 (+26 to +89) / +95 (+47 to +182) |
| 0 | Best | ECMWF | 59 | -10.8% (-15.3% to -8.3%) | -12.5% (-17.0% to -9.6%) | +23 (+12 to +35) | +100 (+75 to +122) | +76 (+42 to +130) / +157 (+89 to +259) |
| 0 | HRRR | ECMWF | 59 | -11.0% (-14.7% to -8.3%) | -12.1% (-15.9% to -9.7%) | +21 (+11 to +36) | +93 (+68 to +117) | +78 (+42 to +132) / +164 (+97 to +265) |
| 0 | RRFS | ECMWF | 59 | -7.7% (-16.3% to -1.7%) | -7.8% (-16.9% to -2.1%) | +24 (+7 to +41) | +83 (+59 to +109) | +75 (+48 to +126) / +175 (+121 to +270) |
| 0 | ECMWF | ECMWF | 59 | -1.6% (-4.4% to +0.4%) | -3.6% (-4.6% to -0.1%) | +8 (-1 to +23) | +35 (+15 to +54) | +91 (+56 to +143) / +223 (+168 to +332) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 11.5% (10.5% to 12.4%) | 14.0% (12.4% to 15.2%) | 259 (234 to 282) | 328 (291 to 363) | 49% (39% to 60%) | 39% (33% to 46%) |
| 0 | HRRR | HRRR | 11.5% (10.4% to 12.5%) | 13.9% (12.2% to 15.3%) | 259 (236 to 283) | 326 (287 to 363) | 51% (40% to 60%) | 42% (32% to 53%) |
| 0 | RRFS | HRRR | 9.5% (7.8% to 11.4%) | 11.7% (9.7% to 13.7%) | 211 (166 to 260) | 271 (218 to 322) | 58% (45% to 68%) | 47% (36% to 60%) |
| 0 | ECMWF | HRRR | 7.7% (4.7% to 10.5%) | 8.7% (6.5% to 10.9%) | 167 (100 to 231) | 194 (144 to 245) | 69% (56% to 89%) | 71% (63% to 83%) |
| 0 | Best | ECMWF | 13.5% (11.9% to 15.5%) | 15.4% (13.7% to 17.4%) | 324 (266 to 397) | 393 (338 to 459) | 46% (37% to 55%) | 46% (37% to 55%) |
| 0 | HRRR | ECMWF | 13.6% (12.0% to 15.6%) | 15.4% (13.7% to 17.2%) | 326 (270 to 397) | 391 (333 to 454) | 46% (37% to 55%) | 44% (37% to 52%) |
| 0 | RRFS | ECMWF | 10.9% (6.6% to 15.4%) | 12.4% (7.8% to 17.4%) | 270 (158 to 392) | 318 (188 to 466) | 61% (47% to 74%) | 59% (43% to 74%) |
| 0 | ECMWF | ECMWF | 6.2% (5.0% to 7.7%) | 6.6% (5.2% to 8.2%) | 147 (107 to 189) | 156 (113 to 206) | 76% (62% to 91%) | 80% (65% to 93%) |

##### Best and HRRR, where all of them have an answer

1 days ahead there is no such passage.

2 days ahead there is no such passage.

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 63 | -10.0% (-11.5% to -7.8%) | -12.1% (-13.6% to -10.4%) | +27 (+8 to +46) | +116 (+78 to +157) | +27 (-2 to +69) / +48 (-9 to +135) |
| 0 | HRRR | HRRR | 63 | -10.0% (-11.5% to -7.5%) | -12.0% (-13.7% to -10.0%) | +28 (+8 to +47) | +112 (+73 to +154) | +26 (-2 to +70) / +52 (-6 to +144) |
| 0 | Best minus HRRR | HRRR | 63 | -0.0% (-0.5% to +0.3%) | -0.1% (-1.0% to +0.1%) | -1 (-3 to +1) | +4 (+1 to +8) | +1 (-1 to +3) / -4 (-8 to -1) |
| 0 | Best | ECMWF | 63 | -11.8% (-15.3% to -9.1%) | -13.9% (-17.2% to -9.9%) | +27 (+12 to +43) | +118 (+79 to +153) | +67 (+34 to +121) / +130 (+52 to +245) |
| 0 | HRRR | ECMWF | 63 | -11.4% (-15.4% to -9.2%) | -13.5% (-17.3% to -10.5%) | +25 (+11 to +42) | +114 (+68 to +156) | +69 (+34 to +124) / +134 (+53 to +245) |
| 0 | Best minus HRRR | ECMWF | 63 | -0.3% (-0.9% to +0.3%) | -0.4% (-1.4% to +0.6%) | +2 (-0 to +4) | +3 (-4 to +10) | -2 (-4 to +0) / -3 (-10 to +4) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 11.9% (10.6% to 13.0%) | 14.6% (12.9% to 16.3%) | 275 (234 to 312) | 361 (298 to 422) | 49% (40% to 59%) | 37% (29% to 44%) |
| 0 | HRRR | HRRR | 11.9% (10.6% to 13.1%) | 14.6% (12.8% to 16.3%) | 275 (237 to 315) | 359 (296 to 422) | 51% (41% to 60%) | 40% (28% to 52%) |
| 0 | Best minus HRRR | HRRR | +0.0% (-0.3% to +0.4%) | +0.1% (-0.1% to +0.2%) | -0 (-9 to +8) | +2 (-3 to +6) | -2% (-4% to +0%) | -3% (-8% to +1%) |
| 0 | Best | ECMWF | 14.1% (12.5% to 16.1%) | 16.4% (14.5% to 18.2%) | 348 (293 to 414) | 431 (371 to 494) | 43% (34% to 53%) | 43% (34% to 53%) |
| 0 | HRRR | ECMWF | 14.2% (12.6% to 16.2%) | 16.4% (14.5% to 18.3%) | 351 (297 to 416) | 433 (375 to 498) | 43% (34% to 53%) | 41% (34% to 49%) |
| 0 | Best minus HRRR | ECMWF | -0.1% (-0.3% to +0.0%) | -0.1% (-0.4% to +0.2%) | -3 (-10 to +1) | -2 (-13 to +7) | +0% (+0% to +0%) | +2% (+0% to +4%) |

##### Best and RRFS, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 88 | -6.4% (-8.8% to -4.2%) | -9.6% (-10.4% to -8.1%) | +21 (+12 to +29) | +122 (+78 to +166) | +28 (+12 to +46) / +74 (+32 to +121) |
| 0 | RRFS | HRRR | 88 | -6.5% (-7.9% to -4.1%) | -8.4% (-11.6% to -6.8%) | +24 (+7 to +47) | +112 (+70 to +168) | +26 (+7 to +47) / +84 (+33 to +143) |
| 0 | Best minus RRFS | HRRR | 88 | +0.1% (-3.1% to +2.9%) | -1.2% (-3.5% to +2.7%) | -2 (-29 to +16) | +10 (-35 to +57) | +2 (-16 to +29) / -10 (-57 to +35) |
| 0 | Best | ECMWF | 88 | -7.6% (-8.9% to -6.2%) | -9.9% (-12.8% to -7.5%) | +20 (+13 to +29) | +110 (+86 to +131) | +70 (+40 to +103) / +151 (+70 to +227) |
| 0 | RRFS | ECMWF | 88 | -6.5% (-10.8% to -1.7%) | -8.0% (-13.1% to -4.4%) | +27 (+15 to +42) | +115 (+67 to +170) | +63 (+46 to +80) / +145 (+131 to +162) |
| 0 | Best minus RRFS | ECMWF | 88 | -1.1% (-5.8% to +3.3%) | -1.9% (-6.4% to +3.8%) | -7 (-23 to +7) | -6 (-70 to +59) | +7 (-7 to +23) / +6 (-59 to +70) |
| 1 | Best | HRRR | 71 | -8.9% (-12.2% to -1.7%) | -10.3% (-14.1% to -2.4%) | +7 (+4 to +15) | +73 (+46 to +99) | +28 (+7 to +45) / +86 (+49 to +136) |
| 1 | RRFS | HRRR | 71 | -6.6% (-10.6% to -0.1%) | -9.3% (-12.8% to -3.2%) | +9 (+5 to +13) | +83 (+61 to +96) | +27 (+10 to +45) / +77 (+26 to +132) |
| 1 | Best minus RRFS | HRRR | 71 | -2.2% (-6.4% to +1.5%) | -1.0% (-5.5% to +3.0%) | -1 (-7 to +6) | -9 (-25 to +7) | +1 (-6 to +7) / +9 (-7 to +25) |
| 1 | Best | ECMWF | 71 | -8.2% (-16.4% to -0.9%) | -9.7% (-17.9% to -1.9%) | +7 (+1 to +11) | +84 (+57 to +114) | +58 (+38 to +81) / +107 (+35 to +181) |
| 1 | RRFS | ECMWF | 71 | -6.7% (-10.3% to -2.9%) | -8.6% (-12.0% to -4.0%) | +8 (+4 to +11) | +77 (+46 to +105) | +56 (+37 to +80) / +115 (+53 to +184) |
| 1 | Best minus RRFS | ECMWF | 71 | -1.5% (-7.2% to +2.6%) | -1.0% (-7.3% to +3.9%) | -1 (-9 to +3) | +8 (-2 to +17) | +1 (-3 to +9) / -8 (-17 to +2) |
| 2 | Best | HRRR | 6 | -5.8% | -7.0% | +4 | +20 | -2 / +19 |
| 2 | RRFS | HRRR | 6 | -5.8% | -6.9% | +3 | +26 | -1 / +13 |
| 2 | Best minus RRFS | HRRR | 6 | +0.0% | -0.1% | +1 | -5 | -1 / +5 |
| 2 | Best | ECMWF | 6 | -4.5% | -5.3% | -5 | +18 | +6 / +0 |
| 2 | RRFS | ECMWF | 6 | -4.2% | -4.7% | -4 | +21 | +5 / -3 |
| 2 | Best minus RRFS | ECMWF | 6 | -0.2% | -0.5% | -1 | -3 | +1 / +3 |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 10.2% (8.3% to 12.2%) | 12.0% (10.7% to 13.3%) | 241 (202 to 284) | 301 (277 to 330) | 57% (44% to 68%) | 50% (46% to 54%) |
| 0 | RRFS | HRRR | 9.6% (7.8% to 11.1%) | 11.7% (9.4% to 13.6%) | 233 (177 to 279) | 301 (227 to 374) | 60% (53% to 68%) | 51% (41% to 63%) |
| 0 | Best minus RRFS | HRRR | +0.6% (-1.6% to +3.0%) | +0.3% (-2.0% to +2.8%) | +8 (-54 to +73) | -0 (-72 to +68) | -3% (-20% to +14%) | -1% (-15% to +11%) |
| 0 | Best | ECMWF | 11.4% (10.5% to 12.7%) | 13.5% (11.8% to 15.4%) | 295 (242 to 344) | 374 (304 to 443) | 58% (52% to 64%) | 50% (39% to 60%) |
| 0 | RRFS | ECMWF | 10.4% (6.9% to 13.3%) | 12.4% (8.4% to 16.1%) | 282 (177 to 379) | 361 (208 to 500) | 60% (48% to 74%) | 57% (43% to 71%) |
| 0 | Best minus RRFS | ECMWF | +1.0% (-2.5% to +4.3%) | +1.1% (-3.9% to +5.8%) | +13 (-77 to +99) | +13 (-131 to +160) | -2% (-16% to +10%) | -7% (-20% to +7%) |
| 1 | Best | HRRR | 11.8% (10.5% to 12.9%) | 13.1% (10.3% to 15.1%) | 271 (230 to 301) | 315 (244 to 373) | 45% (35% to 58%) | 44% (32% to 63%) |
| 1 | RRFS | HRRR | 10.3% (8.3% to 12.2%) | 11.6% (8.1% to 14.4%) | 241 (183 to 296) | 287 (197 to 359) | 58% (45% to 68%) | 51% (32% to 69%) |
| 1 | Best minus RRFS | HRRR | +1.5% (+0.1% to +2.8%) | +1.4% (-0.2% to +3.0%) | +29 (+2 to +56) | +28 (-6 to +63) | -13% (-27% to +0%) | -7% (-19% to +5%) |
| 1 | Best | ECMWF | 14.7% (12.1% to 17.7%) | 15.2% (11.3% to 19.4%) | 361 (273 to 455) | 400 (263 to 538) | 45% (32% to 57%) | 46% (34% to 60%) |
| 1 | RRFS | ECMWF | 12.6% (9.8% to 15.3%) | 13.8% (9.6% to 17.2%) | 323 (222 to 424) | 371 (235 to 504) | 52% (43% to 60%) | 52% (40% to 64%) |
| 1 | Best minus RRFS | ECMWF | +2.1% (+0.3% to +4.0%) | +1.4% (-0.2% to +2.9%) | +38 (-1 to +80) | +29 (-10 to +64) | -7% (-15% to +2%) | -6% (-15% to +7%) |
| 2 | Best | HRRR | 6.7% | 7.7% | 103 | 118 | 83% | 83% |
| 2 | RRFS | HRRR | 7.4% | 8.6% | 115 | 133 | 83% | 83% |
| 2 | Best minus RRFS | HRRR | -0.7% | -0.9% | -12 | -15 | +0% | +0% |
| 2 | Best | ECMWF | 6.7% | 8.2% | 101 | 124 | 83% | 67% |
| 2 | RRFS | ECMWF | 7.3% | 8.8% | 112 | 137 | 83% | 67% |
| 2 | Best minus RRFS | ECMWF | -0.6% | -0.6% | -11 | -13 | +0% | +0% |

##### Best and ECMWF, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 96 | -6.7% (-7.9% to -5.0%) | -9.6% (-10.3% to -8.1%) | +26 (+14 to +38) | +133 (+96 to +173) | +19 (-2 to +43) / +58 (+14 to +111) |
| 0 | ECMWF | HRRR | 96 | -1.9% (-3.2% to -0.8%) | -3.6% (-5.7% to -2.3%) | +32 (+9 to +59) | +115 (+79 to +152) | +14 (-20 to +46) / +76 (+6 to +156) |
| 0 | Best minus ECMWF | HRRR | 96 | -4.7% (-6.7% to -2.3%) | -6.0% (-7.8% to -3.9%) | -5 (-23 to +9) | +18 (-10 to +49) | +5 (-9 to +23) / -18 (-49 to +10) |
| 0 | Best | ECMWF | 96 | -8.4% (-10.1% to -6.4%) | -10.2% (-13.4% to -8.5%) | +19 (+13 to +25) | +116 (+93 to +140) | +60 (+30 to +97) / +129 (+50 to +215) |
| 0 | ECMWF | ECMWF | 96 | -1.5% (-4.8% to +1.0%) | -2.6% (-6.0% to -0.6%) | +11 (+2 to +23) | +55 (+30 to +78) | +68 (+35 to +107) / +190 (+123 to +272) |
| 0 | Best minus ECMWF | ECMWF | 96 | -6.9% (-10.0% to -3.1%) | -7.6% (-11.9% to -4.6%) | +8 (+1 to +14) | +61 (+32 to +90) | -8 (-14 to -1) / -61 (-90 to -32) |
| 1 | Best | HRRR | 95 | -5.0% (-11.2% to +1.0%) | -8.0% (-13.3% to -2.9%) | +30 (+5 to +59) | +122 (+77 to +174) | +3 (-33 to +37) / +38 (-2 to +79) |
| 1 | ECMWF | HRRR | 95 | -1.9% (-3.1% to +2.8%) | -3.6% (-6.5% to -1.4%) | +60 (+18 to +107) | +158 (+97 to +231) | -27 (-74 to +17) / +2 (-26 to +26) |
| 1 | Best minus ECMWF | HRRR | 95 | -3.2% (-9.9% to -0.2%) | -4.4% (-9.3% to +0.3%) | -30 (-69 to -8) | -36 (-75 to -2) | +30 (+8 to +69) / +36 (+2 to +75) |
| 1 | Best | ECMWF | 95 | -7.6% (-14.1% to -0.0%) | -9.0% (-17.8% to -3.5%) | +12 (+6 to +18) | +112 (+73 to +156) | +47 (+26 to +70) / +66 (+22 to +117) |
| 1 | ECMWF | ECMWF | 95 | -2.2% (-6.0% to -0.1%) | -3.6% (-7.9% to -1.3%) | +35 (+7 to +83) | +107 (+44 to +195) | +24 (-6 to +46) / +70 (+11 to +122) |
| 1 | Best minus ECMWF | ECMWF | 95 | -5.5% (-9.7% to +0.0%) | -5.4% (-10.5% to -1.4%) | -23 (-77 to +3) | +5 (-59 to +42) | +23 (-3 to +77) / -5 (-42 to +59) |
| 2 | Best | HRRR | 96 | +0.9% (-1.8% to +3.8%) | -0.5% (-3.7% to +1.2%) | +19 (+5 to +39) | +90 (+67 to +107) | +25 (+17 to +34) / +71 (+35 to +101) |
| 2 | ECMWF | HRRR | 96 | +2.9% (-2.1% to +6.6%) | +0.1% (-4.4% to +2.2%) | +19 (+17 to +22) | +107 (+78 to +141) | +25 (+6 to +42) / +54 (+13 to +85) |
| 2 | Best minus ECMWF | HRRR | 96 | -1.9% (-3.8% to +0.8%) | -0.6% (-2.1% to +1.6%) | +0 (-15 to +18) | -17 (-49 to +4) | -0 (-18 to +15) / +17 (-4 to +49) |
| 2 | Best | ECMWF | 96 | -3.4% (-7.9% to +1.8%) | -5.6% (-9.6% to -0.7%) | +25 (+9 to +47) | +98 (+64 to +136) | +41 (+26 to +50) / +75 (+47 to +100) |
| 2 | ECMWF | ECMWF | 96 | -4.0% (-5.3% to +3.3%) | -5.5% (-7.9% to +2.2%) | +19 (+15 to +24) | +80 (+59 to +98) | +47 (+26 to +68) / +93 (+40 to +150) |
| 2 | Best minus ECMWF | ECMWF | 96 | +0.6% (-3.2% to +1.4%) | -0.1% (-4.1% to +1.1%) | +5 (-7 to +23) | +19 (-9 to +50) | -5 (-23 to +7) / -19 (-50 to +9) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | HRRR | 10.2% (8.3% to 12.0%) | 12.2% (10.9% to 13.4%) | 249 (203 to 290) | 317 (283 to 352) | 58% (46% to 69%) | 50% (47% to 53%) |
| 0 | ECMWF | HRRR | 10.0% (7.4% to 12.1%) | 10.2% (8.4% to 11.7%) | 247 (189 to 291) | 259 (216 to 296) | 64% (58% to 69%) | 64% (62% to 65%) |
| 0 | Best minus ECMWF | HRRR | +0.3% (-1.9% to +2.1%) | +2.0% (-0.1% to +3.8%) | +2 (-49 to +45) | +58 (+5 to +101) | -5% (-24% to +9%) | -14% (-17% to -10%) |
| 0 | Best | ECMWF | 11.9% (10.6% to 13.1%) | 14.1% (12.1% to 15.9%) | 312 (267 to 356) | 400 (336 to 461) | 55% (48% to 62%) | 48% (38% to 58%) |
| 0 | ECMWF | ECMWF | 6.8% (5.7% to 8.0%) | 7.2% (5.8% to 8.6%) | 187 (144 to 224) | 201 (151 to 247) | 73% (61% to 85%) | 71% (57% to 86%) |
| 0 | Best minus ECMWF | ECMWF | +5.0% (+3.7% to +6.2%) | +7.0% (+5.0% to +8.6%) | +126 (+94 to +154) | +199 (+146 to +244) | -18% (-28% to -8%) | -23% (-31% to -15%) |
| 1 | Best | HRRR | 10.6% (8.9% to 12.1%) | 12.1% (9.3% to 14.7%) | 253 (207 to 298) | 309 (228 to 386) | 54% (42% to 65%) | 49% (36% to 64%) |
| 1 | ECMWF | HRRR | 9.4% (6.8% to 12.1%) | 9.1% (7.1% to 11.0%) | 242 (163 to 332) | 245 (175 to 322) | 68% (60% to 76%) | 63% (52% to 75%) |
| 1 | Best minus ECMWF | HRRR | +1.2% (-1.1% to +3.3%) | +2.9% (+1.5% to +4.3%) | +11 (-51 to +72) | +64 (+26 to +99) | -15% (-26% to -2%) | -14% (-23% to -5%) |
| 1 | Best | ECMWF | 13.0% (10.6% to 16.1%) | 14.0% (10.0% to 18.3%) | 336 (244 to 435) | 394 (248 to 538) | 51% (37% to 64%) | 51% (35% to 66%) |
| 1 | ECMWF | ECMWF | 7.3% (5.2% to 9.2%) | 8.1% (5.7% to 10.6%) | 203 (136 to 275) | 242 (143 to 363) | 75% (64% to 88%) | 72% (60% to 85%) |
| 1 | Best minus ECMWF | ECMWF | +5.8% (+3.5% to +8.1%) | +6.0% (+2.8% to +9.3%) | +133 (+71 to +203) | +152 (+57 to +253) | -24% (-42% to -8%) | -21% (-34% to -8%) |
| 2 | Best | HRRR | 8.5% (7.1% to 9.4%) | 7.9% (6.4% to 9.1%) | 205 (175 to 232) | 200 (164 to 230) | 70% (64% to 77%) | 72% (66% to 79%) |
| 2 | ECMWF | HRRR | 10.3% (9.4% to 11.2%) | 9.2% (7.7% to 10.3%) | 249 (218 to 278) | 222 (197 to 244) | 58% (51% to 66%) | 66% (58% to 78%) |
| 2 | Best minus ECMWF | HRRR | -1.9% (-3.2% to -0.8%) | -1.2% (-2.1% to -0.5%) | -44 (-92 to -14) | -22 (-46 to -0) | +11% (+1% to +24%) | +6% (+1% to +11%) |
| 2 | Best | ECMWF | 10.7% (9.9% to 11.4%) | 11.4% (10.3% to 12.7%) | 272 (236 to 309) | 307 (246 to 372) | 54% (51% to 57%) | 53% (47% to 59%) |
| 2 | ECMWF | ECMWF | 9.7% (7.6% to 11.8%) | 10.5% (8.8% to 11.9%) | 233 (195 to 269) | 262 (225 to 297) | 60% (47% to 77%) | 59% (51% to 70%) |
| 2 | Best minus ECMWF | ECMWF | +1.0% (-0.6% to +2.9%) | +1.0% (-0.5% to +2.9%) | +39 (-3 to +89) | +45 (+2 to +108) | -6% (-23% to +7%) | -6% (-22% to +6%) |

##### How often the boat arrived within the 8 in 10 time

It should be 80%.

| Days after the forecast | Sailed in | crew adapts (10 %) | strict crew (3 %) |
| --- | --- | --- | --- |
| 0 | HRRR | 12 of 14, 86% (69% to 100%) | 10 of 14, 71% (50% to 93%) |
| 0 | ECMWF | 12 of 14, 86% (73% to 100%) | 9 of 14, 64% (47% to 80%) |
| 1 | HRRR | 12 of 14, 86% (73% to 100%) | 11 of 14, 79% (67% to 92%) |
| 1 | ECMWF | 11 of 14, 79% (64% to 93%) | 8 of 14, 57% (33% to 67%) |
| 2 | HRRR | 12 of 14, 86% (73% to 100%) | 11 of 14, 79% (67% to 92%) |
| 2 | ECMWF | 9 of 14, 64% (47% to 80%) | 8 of 14, 57% (31% to 80%) |
| all | HRRR | 36 of 42, 86% (77% to 93%) | 32 of 42, 76% (69% to 82%) |
| all | ECMWF | 32 of 42, 76% (67% to 84%) | 25 of 42, 60% (46% to 71%) |

##### Counted apart

| Days after the forecast | Source | What happened | Passages |
| --- | --- | --- | --- |
| 0 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | ECMWF | no answer: There is no file ECMWF.wind. | 4 of 100 |
| 0 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 0 | HRRR | no answer: the boat does not reach the finish before the forecast ends | 32 of 100 |
| 0 | HRRR | no answer: the forecast ends before the boat has sailed the route | 1 of 100 |
| 0 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 0 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 0 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | Best | did not arrive, strict crew (3 %), ECMWF | 1 of 100 |
| 1 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | ECMWF | no answer: There is no file ECMWF.wind. | 4 of 100 |
| 1 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 1 | HRRR | no answer: the boat does not reach the finish before the forecast ends | 96 of 100 |
| 1 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 1 | RRFS | did not arrive, strict crew (3 %), ECMWF | 1 of 100 |
| 1 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 1 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 1 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 16 of 100 |
| 1 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | Best | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | ECMWF | no answer: There is no file ECMWF.wind. | 4 of 100 |
| 2 | HRRR | no answer: There is no file HRRR.wind. | 4 of 100 |
| 2 | HRRR | no answer: there is no wind forecast at the start at that time | 96 of 100 |
| 2 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | Perfect HRRR | no answer: There is no file ECMWF waves.wind. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS run is 103 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: The newest RRFS run is 127 hours old. There should be a newer one by now. | 4 of 100 |
| 2 | RRFS | no answer: There is no file RRFS.wind. | 4 of 100 |
| 2 | RRFS | no answer: the boat does not reach the finish before the forecast ends | 81 of 100 |
| 2 | RRFS | no answer: the forecast ends before the boat has sailed the route | 1 of 100 |
| 2 | Straight | no answer: There is no file HRRR.wind. | 4 of 100 |

### Caribbean, a loop from Antigua like the Caribbean 600

**Do not compare these numbers with the other regions. The wind that came is only ECMWF's, and Best has no HRRR here. At the one buoy, west of Guadeloupe, the wind that came is about 3 percent too light.**

#### Caribbean, a loop from Antigua like the Caribbean 600: Recent days

15 days in 5 weeks or months.

RRFS was too old on 1 of these days, so the boat was planned without it.

##### Best, RRFS and ECMWF, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | ECMWF | 36 | -4.1% (-5.7% to -1.1%) | -4.2% (-5.7% to -1.1%) | +0 (+0 to +0) | +5 (+3 to +8) | +0 (+0 to +0) / -2 (-4 to -1) |
| 0 | RRFS | ECMWF | 36 | -4.1% (-5.7% to -1.1%) | -4.1% (-5.7% to -1.1%) | +0 (+0 to +0) | +5 (+3 to +8) | +0 (+0 to +0) / -2 (-4 to -1) |
| 0 | ECMWF | ECMWF | 36 | +0.6% (-0.9% to +2.6%) | +0.5% (-1.4% to +2.6%) | +0 (+0 to +0) | +4 (+3 to +5) | +0 (+0 to +0) / -1 (-3 to +2) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | ECMWF | 5.3% (4.4% to 6.3%) | 5.4% (4.5% to 6.4%) | 211 (170 to 254) | 217 (174 to 261) | 86% (76% to 95%) | 86% (76% to 95%) |
| 0 | RRFS | ECMWF | 5.3% (4.5% to 6.3%) | 5.5% (4.5% to 6.5%) | 212 (171 to 255) | 218 (175 to 262) | 86% (76% to 95%) | 86% (76% to 95%) |
| 0 | ECMWF | ECMWF | 2.7% (2.0% to 3.6%) | 2.7% (2.0% to 3.5%) | 108 (78 to 141) | 108 (77 to 140) | 100% (100% to 100%) | 100% (100% to 100%) |

##### Best and RRFS, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | ECMWF | 36 | -4.1% (-5.7% to -1.1%) | -4.2% (-5.7% to -1.1%) | +0 (+0 to +0) | +5 (+3 to +8) | +0 (+0 to +0) / -2 (-4 to -1) |
| 0 | RRFS | ECMWF | 36 | -4.1% (-5.7% to -1.1%) | -4.1% (-5.7% to -1.1%) | +0 (+0 to +0) | +5 (+3 to +8) | +0 (+0 to +0) / -2 (-4 to -1) |
| 0 | Best minus RRFS | ECMWF | 36 | -0.0% (-0.1% to +0.1%) | -0.0% (-0.1% to +0.1%) | +0 (+0 to +0) | +0 (+0 to +0) | +0 (+0 to +0) / +0 (+0 to +0) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | ECMWF | 5.3% (4.4% to 6.3%) | 5.4% (4.5% to 6.4%) | 211 (170 to 254) | 217 (174 to 261) | 86% (76% to 95%) | 86% (76% to 95%) |
| 0 | RRFS | ECMWF | 5.3% (4.5% to 6.3%) | 5.5% (4.5% to 6.5%) | 212 (171 to 255) | 218 (175 to 262) | 86% (76% to 95%) | 86% (76% to 95%) |
| 0 | Best minus RRFS | ECMWF | -0.0% (-0.0% to +0.0%) | -0.0% (-0.0% to +0.0%) | -1 (-1 to +0) | -1 (-1 to +0) | +0% (+0% to +0%) | +0% (+0% to +0%) |

##### Best and ECMWF, where all of them have an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | ECMWF | 56 | -3.1% (-4.4% to -1.1%) | -3.3% (-4.4% to -1.2%) | +0 (+0 to +0) | +4 (+1 to +6) | +0 (+0 to +0) / -0 (-2 to +2) |
| 0 | ECMWF | ECMWF | 56 | +0.6% (-0.8% to +1.9%) | +0.4% (-1.0% to +1.8%) | +0 (+0 to +0) | +3 (+2 to +3) | +0 (+0 to +0) / +1 (-1 to +2) |
| 0 | Best minus ECMWF | ECMWF | 56 | -3.7% (-5.3% to -1.8%) | -3.7% (-5.1% to -1.8%) | +0 (+0 to +0) | +1 (-1 to +2) | +0 (+0 to +0) / -1 (-2 to +1) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | ECMWF | 4.6% (3.8% to 5.4%) | 4.6% (3.8% to 5.5%) | 195 (167 to 228) | 196 (166 to 231) | 91% (83% to 97%) | 91% (83% to 97%) |
| 0 | ECMWF | ECMWF | 2.5% (1.9% to 3.2%) | 2.5% (1.9% to 3.2%) | 108 (85 to 135) | 108 (85 to 135) | 100% (100% to 100%) | 100% (100% to 100%) |
| 0 | Best minus ECMWF | ECMWF | +2.0% (+1.0% to +3.2%) | +2.1% (+1.0% to +3.3%) | +86 (+42 to +134) | +89 (+44 to +138) | -9% (-17% to -3%) | -9% (-17% to -3%) |

##### How often the boat arrived within the 8 in 10 time

It should be 80%.

| Days after the forecast | Sailed in | crew adapts (10 %) | strict crew (3 %) |
| --- | --- | --- | --- |
| 0 | ECMWF | 11 of 14, 79% (60% to 100%) | 11 of 14, 79% (60% to 100%) |
| all | ECMWF | 11 of 14, 79% (60% to 100%) | 11 of 14, 79% (60% to 100%) |

##### Counted apart

| Days after the forecast | Source | What happened | Passages |
| --- | --- | --- | --- |
| 0 | Best | no answer: There is no file RRFS.wind. | 4 of 60 |
| 0 | ECMWF | no answer: There is no file ECMWF.wind. | 4 of 60 |
| 0 | Perfect ECMWF | no answer: There is no file ECMWF waves.wind. | 4 of 60 |
| 0 | RRFS | no answer: The newest RRFS 13 km run is 103 hours old. There should be a newer one by now. | 4 of 60 |
| 0 | RRFS | no answer: There is no file RRFS.wind. | 4 of 60 |
| 0 | RRFS | no answer: leg 12: the boat does not reach the finish before the forecast ends | 11 of 60 |
| 0 | RRFS | no answer: leg 13: the boat does not reach the finish before the forecast ends | 3 of 60 |
| 0 | RRFS | no answer: leg 14: the boat does not reach the finish before the forecast ends | 2 of 60 |
| 0 | Straight | no answer: There is no file RRFS.wind. | 4 of 60 |

### Ocean, Los Angeles to Honolulu

**Do not compare these numbers with the other regions. The plans and the wind that came are both from ECMWF at 0.25 degree. At four buoys around Hawaii the wind that came is about 3 percent too light. Nothing measured the wind on most of the way.**

#### Ocean, Los Angeles to Honolulu: Recent days

25 days in 5 weeks or months.

Best is ECMWF 0.25 alone here, so there is nothing to compare it with.

##### Best, where it has an answer

| Days ahead | Source | Sailed in | Passages | Error, crew adapts (10 %) | Error, strict crew (3 %) | Time lost in minutes, crew adapts (10 %): **at least this much** | Time lost in minutes, strict crew (3 %) | Minutes gained against the straight way, a bit too few (10 % / 3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | ECMWF 0.25 | 91 | +0.2% (-3.5% to +2.5%) | -1.0% (-5.1% to +0.2%) | +147 (+62 to +275) | +573 (+379 to +785) | +173 (-30 to +429) / +309 (-3 to +614) |
| 1 | Best | ECMWF 0.25 | 82 | -3.0% (-7.3% to +0.3%) | -6.1% (-10.3% to -1.9%) | +230 (+163 to +301) | +759 (+501 to +1031) | +38 (-95 to +240) / +52 (-100 to +202) |
| 2 | Best | ECMWF 0.25 | 73 | -3.5% (-7.8% to +0.7%) | -7.5% (-10.6% to -2.2%) | +169 (+82 to +247) | +699 (+474 to +934) | +103 (+6 to +244) / +141 (+58 to +235) |

| Days ahead | Source | Sailed in | Average size of the error, crew adapts (10 %) | Average size of the error, strict crew (3 %) | The same in minutes, crew adapts (10 %) | The same in minutes, strict crew (3 %) | Within 10 percent, crew adapts (10 %) | Within 10 percent, strict crew (3 %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Best | ECMWF 0.25 | 5.8% (4.4% to 7.5%) | 6.1% (3.9% to 8.4%) | 836 (616 to 1124) | 940 (584 to 1345) | 82% (73% to 91%) | 76% (57% to 90%) |
| 1 | Best | ECMWF 0.25 | 6.1% (4.2% to 8.1%) | 8.0% (5.5% to 10.7%) | 873 (560 to 1192) | 1212 (791 to 1669) | 76% (60% to 90%) | 65% (47% to 80%) |
| 2 | Best | ECMWF 0.25 | 6.4% (4.8% to 8.1%) | 8.4% (5.9% to 10.9%) | 879 (627 to 1134) | 1210 (833 to 1579) | 81% (72% to 90%) | 63% (43% to 81%) |

##### How often the boat arrived within the 8 in 10 time

It should be 80%.

| Days after the forecast | Sailed in | crew adapts (10 %) | strict crew (3 %) |
| --- | --- | --- | --- |
| 0 | ECMWF 0.25 | none | none |
| 1 | ECMWF 0.25 | none | none |
| 2 | ECMWF 0.25 | none | none |
| all | ECMWF 0.25 | none | none |

##### Counted apart

| Days after the forecast | Source | What happened | Passages |
| --- | --- | --- | --- |
| 0 | Best | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 0 | Best | no answer: the boat does not reach the finish before the forecast ends | 1 of 100 |
| 0 | ECMWF 0.25 | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 0 | ECMWF 0.25 | no answer: the boat does not reach the finish before the forecast ends | 1 of 100 |
| 0 | Straight | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 0 | Straight | no answer: the boat does not reach the finish before the forecast ends | 5 of 100 |
| 1 | Best | did not arrive, strict crew (3 %), ECMWF 0.25 | 1 of 100 |
| 1 | Best | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 1 | Best | no answer: the boat does not reach the finish before the forecast ends | 11 of 100 |
| 1 | ECMWF 0.25 | did not arrive, strict crew (3 %), ECMWF 0.25 | 1 of 100 |
| 1 | ECMWF 0.25 | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 1 | ECMWF 0.25 | no answer: the boat does not reach the finish before the forecast ends | 11 of 100 |
| 1 | Perfect ECMWF 0.25 | no answer: the boat does not reach the finish before the forecast ends | 1 of 100 |
| 1 | Straight | did not arrive, strict crew (3 %), ECMWF 0.25 | 2 of 100 |
| 1 | Straight | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 1 | Straight | no answer: the boat does not reach the finish before the forecast ends | 12 of 100 |
| 2 | Best | did not arrive, crew adapts (10 %), ECMWF 0.25 | 2 of 100 |
| 2 | Best | did not arrive, strict crew (3 %), ECMWF 0.25 | 2 of 100 |
| 2 | Best | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 2 | Best | no answer: the boat does not reach the finish before the forecast ends | 20 of 100 |
| 2 | ECMWF 0.25 | did not arrive, crew adapts (10 %), ECMWF 0.25 | 2 of 100 |
| 2 | ECMWF 0.25 | did not arrive, strict crew (3 %), ECMWF 0.25 | 2 of 100 |
| 2 | ECMWF 0.25 | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 2 | ECMWF 0.25 | no answer: the boat does not reach the finish before the forecast ends | 20 of 100 |
| 2 | Perfect ECMWF 0.25 | no answer: the boat does not reach the finish before the forecast ends | 5 of 100 |
| 2 | Straight | no answer: There is no file ECMWF 0.25.wind. | 4 of 100 |
| 2 | Straight | no answer: the boat does not reach the finish before the forecast ends | 23 of 100 |
