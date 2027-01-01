# Backtest

This test asks one question. If you had used the router on a past day, how wrong would its arrival time have been?

For each day we plan a route on the forecast that existed then. Then the boat sails in the wind that really came, close to the planned track and past the same marks, and we compare the two times.

This plan was written on December 31, 2026, before any route was run on real weather. Later changes are listed at the end, with the reason. There are no results yet.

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

What this does not show: only Lake Michigan and the coast from San Francisco to Santa Barbara were tested, in five weeks of one autumn. The corrections are meant for all the Great Lakes and the whole West Coast. The site lets them grow over the first 6 hours and fade near the edges of the regions, so that the wind does not jump (`docs/DECISIONS.md`). That fade was not part of this test. The backtest itself goes on with raw wind.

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

**This note stands next to every result for Lake Michigan that uses the wind that came:** "On the water both versions of the wind that came are about 15 percent too light. So the sailed times are too long, and plans look too hopeful." The other regions get their own note once their stations have been compared.

We do not correct for it. A correction chosen now would be chosen after seeing data. The difference between two sources that are sailed in the same wind should suffer less, because the missing wind makes both slower. That is a reason and not a proof. It does not hold for the error in arrival, which compares a planned time with a sailed one.

If a single model beats "Best" in a region, "Best" is changed there.

The 8 in 10 time is made a bit simpler than on the site. The site first looks for different choices of route and sails each through all members. Here only the water around the best route is used. One of the four boats does it each day, in turn, because it takes 51 searches.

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
taskset -c 0-3 uv run weather-router-backtest run --processes 1
```

Every step skips what is already there, so it can be stopped and started again. `check_wind.py` compares the wind that came and the forecasts with the stations on Lake Michigan. Its last command tests the corrections of HRRR there and in California. The last command writes one line for each passage and source to `backtest/results/`. It finishes one region after the other and starts with Lake Michigan, the recent days first.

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
