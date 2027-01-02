# Boat speeds

Boat speeds are worked out from each boat's published specs and checked against public race results where we could find enough. We do not use ORC data or handicap ratings, so real boats may be faster or slower.

**No boat passes our own bar yet.** A boat passes if its race times are predicted within 10 percent on average. The J/109 is the closest at 11.0 percent, and the best trimaran, the F-27, is at 14.1 percent. All of them are on the site with no grade and their real error.

## How a table is made

`boats/specs` has the numbers of each boat, with every source we found, the one we chose and why. The model finds the speed at which the pull of the sails equals the drag of the boat, for each wind, angle and set of sails, and keeps the fastest.

- **Sails:** Hazen's sail model from 1980. A jib on the wide beam of a multihull is taken to pull as well as a mainsail. With Hazen's own jib, the speeds that builders publish came out 20 percent too low.
- **Multihulls:** each hull has friction by the ITTC 1957 line and wave drag from tank tests of slender hulls. On a trimaran, weight moves from the main hull to the leeward float as the wind pushes harder.
- **Monohulls:** the Delft series, with heel and stability from the hull and keel.
- **Boards and rudders:** side force, leeway and their drag, from their real size.
- **Reefs:** at the wind that the owner's manual names.
- **Waves:** tables are for flat water. Each file also says how much time waves from ahead cost, and the router adds that.

`light` is the racing weight and `loaded` the weight for a passage. Only Race uses `light`. Passage, Departure and Day sail use `loaded`, which also keeps to the lower wind limits that the manuals give cruisers for each set of sails. The real speeds should lie between `low` and `high`: a heavy boat that the model makes too fast, and a light one that it makes too slow.

## Compared with published speeds

Average size of the error. The aim was 8 percent.

| Boat | Error |
| --- | --- |
| J/99 | 5.9% |
| First 36 | 10.0% |
| First 36 SE | 6.7% |
| Rapido 60, trimaran | 9.2% |
| Rapido 50, trimaran | 9.5% |
| Leopard 43, catamaran | 14.3% |
| Leopard 46, catamaran | 15.2% |
| Leopard 52, catamaran | 12.2% |

The three monohulls reach the aim together. The multihulls do not. The average hides large single errors: close to the wind, at 45 degrees, the model makes the Leopards a third too slow. The First 36.7 comes out about 9 percent slower than its designer's own table, which is for rough water and is not in the list. We found no measured speeds for a small trimaran that we could use.

## Compared with races

For each result, the router sails the same course from the same start in the wind of that day. It always finds the best route and real crews do not, so one number per boat, the performance factor, is set from the other races. Then the race that was left out is predicted. All races of the same event in the same year are left out together.

Average error of the predicted time, full crews:

| Boat | Races | Archived wind | Wind corrected with buoys | Corrected wind and waves |
| --- | --- | --- | --- | --- |
| F-27 | 18 | 20.0% | 14.8% | 14.1% |
| F-28R | 19 | 25.7% | 17.4% | 16.2% |
| F-31R | 31 | 22.0% | 17.1% | 16.9% |
| First 36.7 | 74 | 16.8% | 14.1% | 14.2% |
| J/109 | 74 | 12.3% | 10.7% | 11.0% |

The last column decides whether a boat passes. The first two are in flat water.

We have elapsed times only and no tracks. So we cannot tell a table that is wrong at one wind angle from a crew that sailed badly.

What a reader should know about these results:

- **Few boats.** One boat sailed 15 of the 19 F-28R results, in about 16 percent less time than the table. The other 4 took about 14 percent longer than the table. For the F-31R, two boats gave 25 of 40 results, and they may be longer than a standard F-31R. Without them the error was 18.6 percent in the race run before the last changes of the router.
- **Crews.** Most lists do not say how many people were on board. We count those as full crews.
- **Missing wind.** 14 of the 96 races have no buoys that could correct the wind, so they use the archived wind.
- **Races without an answer.** On two legs of Van Isle 360 in 2023 our wind was so light that a boat did not finish before the weather file ended, while the real boats needed 5 to 9 hours. These are large misses, but they have no number and are not in the average. So the errors of the First 36.7 and the J/109 are a little better than they should be. No trimaran is affected.

The Corsair 37 and the F-27 Formula have one race each. There are 16 results of the F-28, F-31 and Corsair 31, but they do not say which version of the boat it was, so they are not used. We found none that could be used for the Corsair 36 and the Corsair 970.

### Performance factor

The router multiplies the table by this factor. With at least 5 races, the middle boat sets it. Race adds what the faster quarter of a fleet gains on the middle boat of the same race. Few races have a fleet of one trimaran type, so that gain comes from the monohulls. Passage uses the middle boat less 10 points and Day sail the middle boat less 15, for a crew of two or a family. Those two margins are guesses, because we have no tracks of cruising boats. With fewer races the factors are 95, 85 and 80 percent, and the site marks them as guesses.

### Why the error is so large

The answer is not the same in all waters. This is the last column again, in two parts:

| Boat | Salish Sea | Other waters |
| --- | --- | --- |
| F-27 | 13.5% (15 races) | 16.9% (3) |
| F-28R | 15.2% (15) | 20.7% (4) |
| F-31R | 18.5% (21) | 13.7% (10) |
| First 36.7 | 17.4% (51) | 7.8% (23) |
| J/109 | 13.0% (52) | 6.4% (22) |

- **In the Salish Sea the weather is a large part of it.** Strong tide, hills and light wind make it hard to know what the boats had. The two monohulls miss there too, but in the same race they predict each other within 6.5 percent. The buoys do not prove that the wind is the cause: at stations that were left out, the corrected wind of the Salish Sea was no better than the archived one.
- **In other waters the trimaran tables are the likely cause.** There the monohulls are within 8 percent, and the F-28R and F-31R take 12 to 14 percent longer than their tables. That is few races, but it points at the tables and not at the weather. The three races of the F-27 do not show it.
- **More wind makes it worse.** With the race run before the last changes of the router, we compared 61 trimaran results with the monohulls in the same race, each boat against its own table. Under 6 knots of wind the trimarans did as well as the monohulls. Above 6 knots the F-28R took 8 percent longer, the F-27 11 and the F-31R 16. We do not know why.
- **The wind archive.** At hour 0, HRRR was about 20 percent too light before December 2020 and 6 percent too light after.
- **The current.** In the Southern Straits race and on the first leg of Van Isle 360, tide explains only part of it. For Farallones and Silverrudder we have none.

### Numbers without a source

No source gives the weight with crew and gear or the size of the board. Both are tested low and high. A boat passes only if they change the arrival time by less than 5 percent.

| Boat | Largest change |
| --- | --- |
| F-27 | 10.8% |
| F-27 Formula | 11.8% |
| F-28R | 12.4% |
| F-31R | 3.3% |
| Corsair 37 | 11.8% |

## What changed after we saw race results

These changes have reasons of their own, but we knew the first race results when we made them. A reader should know that.

- Drag from the waves of two hulls that meet (`INTERFERENCE`) was added because the trimaran tables were too fast. The number comes from tank tests of catamarans. The speeds that builders publish for catamarans do not support it.
- A line that filled slow angles with the speed from less wind was removed. It wrote speeds that the model itself calls unsafe.
- Six boats got the second reef that was measured on their sail plans. The F-27 changes to the storm jib at 25 knots, as its own sheet says.
- Racing boats keep the spinnaker up to the wind of the second reef. The manuals give 20 knots for cruisers and nothing for racers, so this limit is a guess.
- The spinnaker can be set without the mainsail, as the Corsair manual describes.
- The wind was corrected with buoys and the waves were added to the race checks. Both were planned for all races before the results with them were known, and both made the errors smaller.
- The error is now the predicted time over the real time, less 1. Before, it was the real time over the predicted time. In an earlier race run the old formula gave 14.4 percent for the F-27, 20.3 for the F-28R and 18.8 for the F-31R, so the new one looks better for all three. No boat passes with either.

- The model now tries 41 sail trims instead of 11. With 11 it missed the best trim, and single speeds were up to 36 percent too low, 0.5 percent on average. We found this in a drawing of the F-27 table after the first race results, and chose the number of trims by how far the speeds still move, not by the races.

## What the model does badly

- **Fast hulls.** The extra drag of two hulls was measured up to a Froude number of about 0.6. In faster tests it was smaller, so high speeds may be a little too low.
- **Two limits are guesses.** The boat reefs when the wind lifts more than 70 percent of the weight off the main hull, and drops a sail when it presses the bows down by more than a tenth of weight times length.
- **Broad reaching.** The second limit makes the speed of a trimaran jump by up to a third within 5 degrees. A real boat has no such step. The router blends between the points of the table, so the times do not jump: for five trimarans over 20 miles in steady wind, half a knot more wind changed the time by 1.8 percent in the middle case and by 18 percent at most, over 5,720 steps.
- **Above 20 knots of wind** speeds are less certain than below.
- **Where a sail comes down** the speed can be too high for the first 2 to 5 knots of wind above its limit, because the engine blends the lines of the table. For loaded trimarans it is up to about 40 percent too high just above 20 knots, where the spinnaker comes down.
- **Gales.** For some trimarans the model finds no sails that they can safely carry across the wind in 30 or 35 knots. The tables name these angles in `no_sails_deg`, and have no speed there.
- **Waves.** The model is within 25 percent of tank tests near the wave length that slows a hull most. In much shorter or longer waves it finds only a fifth to a quarter of the measured drag. Floats and beams that hit waves are left out, and so are waves from the side and from behind.

## Boats we left out

- **Class40, older designs.** No source gives the weight with crew and gear or the wind for the first reef. Between a low and a high weight the arrival changes by 8 percent, so these boats fail the first part of the bar.
- **Class40, newer designs.** They carry 750 liters of water on the windward side, which our model does not know. We found race times, but the marks of several courses are not certain.
- **Pogo and other J/Boats.** They come after a trimaran passes.

## What would help most

- Tracks with the wind measured on board, from any F-27, F-28R or F-31R.
- One of these boats weighed with crew and gear.
- More results of plain F-31, Corsair 36 and Corsair 37 boats.
