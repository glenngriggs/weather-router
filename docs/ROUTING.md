# How the router finds a route

The engine draws isochrones, which are lines of equal time. From each point the
boat can reach, it tries every useful course for one step, keeps the best new
points and repeats until one of them reaches the finish.

## One step

From each point it tries courses all around on both tacks, the exact best upwind and
downwind angles, and the course straight at the finish. The courses are 3 to 5 degrees
apart, so that about four of them end in one cell. It first guesses where the step
ends from the wind at its start. If that is clearly worse than a point it already has,
it stops there. Otherwise it looks up the wind and current halfway and at the end, and
sails the step with the average of all three. A tack or gybe makes the step longer by
the time it costs.

Steps are longest in the middle of the passage, at most 1 hour. They are up to 32 times
shorter near the start and the finish, and up to 4 times shorter near the narrows on the
way.

## Finding the way through narrows

Before the search, the engine looks for a short path over water that ignores the
wind. It uses squares of 50 miles on the open sea and down to 90 meters near land,
and it starts from both ends at once. If there is no such path, there is no route.
Otherwise the corners of the path help the search. It takes short steps near them,
and any point that can sail straight to a corner tries that too. A gap that the path
goes straight through counts as a corner as well. Without this the long steps jumped
past gaps that are narrower than a step.

The path is not always the shortest one. It can be a little longer where that is
found much sooner, and the search does not have to follow it.

## Which points are kept

The sea is cut into small cells that match the step length. Each cell keeps one
point per tack. Keeping both tacks matters, because the better one often looks
worse just before the boat turns.

Two points in one cell do not have the same distance to go, so the engine compares
time sailed plus a guess of the time to go. The guess uses the speed the boat
makes good towards the finish in the wind at that place, tacking or gybing if it
has to. Comparing straight distances instead made upwind routes about 1 percent
too slow.

Sorting points by compass sector from the start is more common, but it loses good
routes behind islands and in channels.

The guess is what makes a route a little too slow, and it does less harm in small
cells. That is why the cells of the last pass are only a fifth of a step wide on
passages of up to 2 days. On longer ones the errors even out, and the cells are
wider.

## Two passes

The first pass uses steps 3 times as long as the last one and may go anywhere.
Then the engine works back from the finish, in the opposite direction of time, to
find the latest moment the boat can leave each place and still finish at most 3
percent later than the first route. The second pass only looks at places the boat
can reach before that moment. A route on the other side of an island or a wind
shift stays in the running as long as it is within 3 percent.

The first pass looks ahead twice the expected time. If the boat does not arrive by
then, it looks 4 times further with 4 times longer steps, up to the end of the
forecast. A passage that cannot be sailed then still gets its answer soon.

Steps grow with the distance from the start, so in a long narrow channel they get longer than the channel
is wide, and a boat that has to beat cannot get through. If the first look finds no route, the engine
measures how wide the water is all along the short path. Then it looks again with steps of at most half that
width in the narrow places. They grow with the distance from there, and on open water they are as long as
before. Only if every step still ends on land, it tries again with 3 times shorter steps everywhere, up to
twice. It then also takes small cells, because in large ones a tack can throw out the one before. A passage
that finds its route at the first look is not changed by this.

A quick search stops there and keeps the route of that look. The second pass with such short steps would take 3
times as long as all the rest. On 68 passages through narrow water the routes without it took 0.6 percent longer than those of the full
search on average and 2.7 at most, and with it 0.2 and 1.4. The worst one found so far, from Woods Hole to Boston, took 6.2
percent longer. If the crew has set limits, and the fastest route does not keep them, the quick search does make the second pass,
because there the first route can be a long way around: with a limit of 16 knots on the bow that trip once took 27 hours
in place of 11.

A full search first takes short steps only where the boat has to beat, or nearly, if there are more than 100 narrow
places on the way. If it still finds no route, it takes them at all of them. From Key West to Miami in a northwest
wind only the harbors are upwind, and short steps along the whole way took 2 to 3 times as long for the
same arrival. With limits it takes them everywhere at once.

After a long calm the second pass sometimes finds no way, because the places it may
use have holes. Then the route of the first pass is kept, and the simulator shows how
far its time is off.

## Current and waves

The sails feel the wind over the moving water, so the current is taken off the wind
before the boat speed is looked up, and added to the boat's own movement after it.
Waves from ahead slow the boat, by their height, their period and the angle at which
they meet the bow. Waves from the side or from behind change nothing. A boat that surfs
is faster than the router thinks.

Where the current or the waves are not known, the boat is sailed without them, and the
site says so.

## Limits, land and closed areas

Every step is checked as a whole line. Land and closed areas are in a spatial index.
Limits for wind, gusts and waves are checked every half mile along the step. "On the
bow" means up to 60 degrees from it, measured to the wind that the sails feel, and "from
behind" means 120 degrees or more.

The engine first finds and sails the fastest route without any limits. If that breaks none, it
is the answer. Otherwise the search keeps the limits. The boat never sails exactly where the
search went, so the sailed track is checked against the limits too. If it breaks one, the
search tries again with 99, 95 and 85 percent of each limit. If there is no route at all, it
raises all limits together step by step until there is one. The site then names each broken
limit with its worst value, the place and time of that value, and the time at which the boat
first went past the limit. It also names the limits that could not be checked, because the
forecast has no gust or no waves somewhere on the way.

## Wind too strong for any sails

In 30 knots and more some boat tables have no speed across the reach, because the boat model
finds no sails that the boat can safely carry there. The table lists these gaps as
`no_sails_deg`, and the router does not sail there. The gaps of the table line at or just
below the wind count, and above the last line those of the last one. The boat goes closer to the
wind or further from it instead, on whichever edge of the gap gets it there sooner.

If there is no other way, or only one that touches land, the boat sails through the gap at a speed
drawn between its edges, and the site says where and when the wind was too strong for any sails on
that course. A way that keeps off the gap is always taken before that, even if it is much longer.
Under engine the sails are down, so the boat may motor through a gap.

## Checking the answer

A separate simulator sails the finished route in steps of 1 minute through the
same weather, steering for each point of the route in turn. It has its own way of
steering. It shares the weather, the boat speeds, the drag in waves, the distances and
the meaning of the limits with the search. The arrival time on the screen is the one from
the simulator. If the two differ by more than 1 percent in steady wind, that is a bug. In patchy light
wind they can differ more, as told below.

A boat with sharp peaks in its speed table can fall behind the search where the wind
changes fast. Then it meets another wind than the route was made for. If the simulated
boat is more than 1 percent of the passage off the time of the search, with more than 2 percent
still to sail, the engine looks for a new route from where it is, and keeps it if it
arrives sooner. For an F-27 from Newport to Bermuda this took the time from 82.2 to 79.5
hours, and from the Canary Islands to Antigua from 287.5 to 276.0 hours.

It once stopped when a tenth was left. On 371 real passages and races the 2 percent made 5 of them
more than 1 percent faster, one by 2.1, and none slower. The new plans so close to the finish are
short and cost next to no time.

A boat that ends a leg more than 2 percent of the passage late is stuck, mostly beside land. Then the rest is planned again
from the place where it first was late, and not from the end of the leg. It is also planned again from the last
place before the boat would touch land, and a plan that stays clear of land is kept even if it takes longer.
From Edgartown to Nantucket in 16 knots from the southeast that took one trip from 3.64 hours and a touch of land to
3.34 hours without one.

The boat can fall so far behind that the forecast ends before it arrives. Then the rest is planned
again from the last place where it was still on time. Only if that does not lead to the finish
either, there is no answer.

The rest is planned again at most 10 times, and each new plan starts later than the one before. A new plan can go
wrong as well, so one that gains nothing is not the last: the boat plans once more from where that one goes
wrong, and then keeps the best of all plans. In 6 of 96 made up winds with strips of calm this was 8 to 28 percent faster, and it was never
slower.

In narrow water the search sometimes points the boat higher than its best angle to the wind. That is slower,
but it saves a tack. The simulator does the same on a leg that has land within 0.1 miles of one of its ends. It
once did not, slid to the shore to leeward and went back and forth there. From Savannah to Charleston in 16
knots from the southeast that took 13.1 hours, and now it takes 7.2, like the search. On open water the
simulator still keeps to its best angle and tacks a little later, because there that is as fast or faster. The boat
also no longer tacks when the other tack would take it ashore within a minute.

The search is not to blame for most of the time that such a boat loses. On a passage of 105 hours the
boat was 60 minutes late after 47 hours and 400 at the end. If it starts each leg of the same route on
time, all legs together lose only 27 minutes. The boat holds a straight line there and the search a
steady angle to the wind. The rest comes from being late: the boat then meets a wind that has moved on.
A search that counted the straight lines lost only 6 minutes on its legs, and its boat came just as
late.

If land lies between the boat and the end of a leg, because the boat has fallen off its line, it
steers for the furthest place on the leg that it can see. Before that it could zigzag in front of
the land for hours. If land is right ahead, the simulator does what a crew does and takes the
heading that keeps clear and still brings it closest to the end of the leg. It once took the one that
got furthest along the direction of the leg. A boat to leeward of the end then went back and forth at the
shore of Lake Michigan for 5 hours. Behind the land it goes back to the tack of its leg as soon as that
one is better. The finished track is checked against land once
more. If it still touches, the site says where, and not to sail it. In a test with made up harbors
that were 200 to 400 meters wide, with cross currents of up to 2.5 knots and wind shifts of up to
40 degrees, that happened in 11 of 185 passages.

Where a leg passes close beside land, the boat steers for the exact end of what it can see of the leg.
It once took the last of 20 places on the leg instead. When it was there and the next place was still
hidden by a few meters, it turned back to the place that it had just left, every minute. One F-31R lost
7 hours that way, south of Rhode Island at a patch of land on the map that is about 65 meters wide. Then
it met other weather, and took 77.5 hours to Bermuda instead of 46.4. `tests/check_similar_boats.py` now
looks for this: boats from 6 percent slower to 6 percent faster, in steps of 2, sail the saved cases there
and back, and two neighbors may not differ by over 15 percent.

Three weak points are left. All three were found with made up wind on real coasts:

- A boat can still, rarely, get stuck beside land for hours. That happened in 1 of 4,725 quick plans, at
  25.857 N, 77.189 W in the Bahamas. It took 19.4 hours, and two nearly equal boats took 11.2 and
  11.5. A full search of the same passage did not get stuck.
- Where the current is about as strong as the speed that the boat makes to windward, it can tack every
  minute on the last leg. One boat then took 65.9 hours and the search 40.5. The site says so if the two
  times differ by more than 1 percent.
- The search can miss a narrow passage. From Nantucket Sound to Buzzards Bay 8 of 9 nearly equal boats
  did not find Woods Hole. They went through the islands further west and took 4.4 to 4.8 hours. The ninth
  went through and took 3.4. A mark in the passage helps: with one in Woods Hole all 9 went through and took
  3.0 to 3.3 hours. The current in this test was weak and the same everywhere. The real one in Woods Hole is strong.

A very large island does not always work as a mark. From Newport around Long Island, a mark at 40.8 N,
73.3 W left to port gave a route of 53 hours. The same mark to starboard, and marks at two other places
on the island, gave no route. The site then says so and suggests the other side or another part of the
island.

The notice about the two times does not find every boat that was stuck. If the rest is planned again, the
time of the search starts again from there. The boat in the Bahamas lost about 8 hours, and its two times were
the same within a minute. The site warned only because the track also touched land.

The tests also compare the search with a second solver that works in another way. It
finds the earliest arrival at every point of a fixed grid. On 134 made up winds the
search was at most 0.3 percent slower than the second solver.

## Quick search

Departure tables and ensembles need many routes. A quick search has a first pass with
cells twice as wide, and a second pass with cells 1.5 times as wide and steps 1.25 times
as long. The simulator still gives the time.

It takes about 40 percent of the time of the full search. On 66 cases with real wind its routes took
0.35 percent longer on average and 2.55 percent at most, and 5 were more than 1 percent longer.
With today's boat tables, on 107 real cases of five passages, it is 0.41 percent on average and
4.4 at most, and 14 are more than 1 percent longer. In winds made up to be rougher than real ones
a single short passage came out 12 percent longer. So a difference of less than 1 percent
between two quick routes says little.
The first pass alone was faster still, but one of its times was 11 percent too long.

A quick route can also be the faster one. The full search is not exact either: when positions
were rounded differently, by less than 2 centimeters, one passage of 35 hours came out 0.4 percent
longer. In patches of light wind it is far less exact, because a few minutes decide whether the boat
gets through before a calm. There an arrival is only good to about an hour, and the search and the
simulator can differ by more than 5 percent. On a passage of 45 hours over the Gulf Stream a start 20 minutes later
arrived 0.7 hours sooner. The quick search was 1.4 hours faster than the full one there, and steps
that were 1.5 times finer did not settle it. Without the current, the waves or the sails the boat
still fell behind the search, and steps of half an hour or later changes of sails did not help either.

So a full search also sails the quick route, over the whole course, and keeps the better of the two:
the safer one, and of two that are as safe the faster one. The worst danger decides. Land comes first,
then a mark on the wrong side, then a wind that the boat has no sails for, then how far a limit is
exceeded, as a share of it. If only one of them finds a way, that is the answer. A route that keeps to
a part of the water, as the straight way of the page does, can still win by chance.

Together with skipped corners, fewer changes of sails and the better way clear of land, this made 84 of
371 real passages and races more than 1 percent faster, and none more than 0.7 percent slower. The
average is 0.7 percent faster.

The quick route of Chicago to Mackinac once beat the full one by 1.4 percent. That was the
simulator zigzagging in front of land, as told above. Since then the best route found any way was
at most 1.3 percent faster than the full plan on the same 107 cases, and only once more than 1.

## Marks

Arriving sooner at a mark is never worse, so a course is searched leg by leg. Each leg
leaves when the simulated boat arrives, and on the tack it arrives on, so a turn at the
mark takes its time.

A mark with a side is passed at 0.05 miles. The point next to it is on the outside of the turn.
The turn is measured along a way over water before and after the mark, because on a coast with
bays the boat does not come from where a straight line would. If the course turns by 90 degrees or
more around the mark, there are two points, 45 degrees to either side of that, so that the boat
really goes around. For an island the points move out to the first water with 0.05 miles to spare
that the boat can get to. They do not go past other land. If there is no such water, the answer
says so.

The points are not enough. A boat that beats up to a mark can come past it on the wrong side
before it gets to them. So a line goes out from the mark on the wrong side, and the boat may not
cross it on the legs next to the mark. It is 1 mile long, or longer at an island. A boat can sail
around its end if the wind is much better there. So the engine works out from the sailed track how
far the boat turned around each mark. If that is wrong, it plans again with a line that is as long
as the legs next to the mark or ends at the next land. If the side is still wrong, the site says
so.

If a course goes nearly straight back, by more than 135 degrees, the boat goes around the mark
on either side, even where the course turns away from it. Otherwise it only has to pass.

## Area

The area shows where a boat can be and still finish by some time. One search goes out from
the start and one comes back from the finish. A place counts if the boat gets there before it
would have to leave. What is left between the two is its spare time. If the start is also the
finish, this is the water for a day sail. If nothing is left, both searches look again with the short steps for
narrow water that a route gets too.

Time is noted in every cell along a step, for the middle of the cell. In steady wind and
current nearly all cells are within 2 minutes of the times worked out by hand for a sail of
5.5 hours. A turn between arriving at a place and leaving it is not counted.

## Band

A route can be held within a distance of a track. The engine then sails one choice of
route in every member of an ensemble, and the boat can still tack inside the band. The
edge is as rough as an eighth of the distance. The whole of each step has to be inside, and so
does the way over water that leads the search. Between two far places of the track the band
follows the great circle. It reaches at least 0.5 miles to each side.

## Factors and engine

The performance factor multiplies all boat speeds. It can be from 0.3 to 1.5. The wind factor
multiplies wind and gusts, so the limits see the changed wind too. Waves stay as they are.

The sailor can set a speed below which the engine starts, and a speed under engine. The engine
runs where the boat would sail too slowly towards the next corner of the way over water, or the
finish if it can see that. If that direction is too close to the wind, the speed at the best angle
counts. The heading of the boat makes no difference. When it did, the boat turned to slow headings
just to be allowed to start its engine, and such a search could take minutes. Under engine the
boat goes straight in any direction, and a turn costs nothing. Limits count as they do under sail.

## Summary

The summary is taken from the simulated track. Upwind means less than 60 degrees from the
wind that the sails feel, which is also where "on the bow" ends for limits. Its share is
part of the whole time, and hours under engine are not upwind. Turns under engine are not
counted.

## Sails

The boat table names the sails for each wind speed and angle. Between two lines or angles those
of the nearer one count, but the crew keeps what is up as long as one of the four values around
names it. Otherwise the sails would flip back and forth at every small shift.

No set is up in more wind than the strongest for which any line of the table names it. A spinnaker that
is named for up to 20 knots comes down at 20.1, although the line for 20 is the nearer one, and also if
the finish or a mark is close. Above the table its last line counts. The wind is the steady one, not the
gust. When the wind eases, smaller sails stay up until the next stronger line does not name them either.
Before that a wind that swung around 20 knots made a boat change 42 times in 3 hours.

The speed is still blended between the two lines, also where a set comes down between them. So just above
the limit of a sail the boat is too fast. A loaded Corsair 36 at 145 degrees makes 14.9 knots in 20 knots of
wind with the spinnaker and 10.5 in 22 knots without it. At 20.1 knots of wind the engine still gives it about
14.9. The error is gone at the next line. We left it, because for racing boats the limit itself is a guess.

Each change takes 60 seconds from the way made good. That is a guess without a source. The search
does not know about it. Where one set is best a bit higher and another a bit lower than the way goes,
it zigzags between both, once with 42 changes in less than 2 hours. The full search did this more
than the quick one, because its steps are shorter, and could come out slower by 14 percent. So when a
route is done, the engine looks which of its corners are worth it. The boat may sail straight past up
to 15 of them, if it then arrives sooner with all turns and changes counted. The search also tried each
set of sails as a choice of its own, but it put off every change and lost more than that.

The engine looks up the weather in as many places of a straight leg as the search does of the legs that
it replaces. With a third of them legs won that only looked fast, and the boat came late more often. Then
the rest is planned again, which takes up to as long as a whole search. Chicago to Mackinac with an F-31R
takes 2.7 seconds of processor time without a new plan and 6.1 with some.

## Time and memory

Chicago to Mackinac, 35 hours with the live wind of three models, current and waves, took 8.3
seconds in Node before and 6.5 now. The full search of five days from Beaufort to the Virgin
Islands takes 11 seconds, because the boat falls behind twice and the rest is planned again. Most
of the time goes into the second pass, which tries 9 million steps and looks up the weather a
million times. Fewer courses in each cell made it a sixth faster, but single routes came
out up to 3 percent longer, so they stay as they are. A first pass with cells twice as wide made
the search from Beaufort a third faster. But among islands it can miss the best way, so 2 races
came out 20 and 26 percent longer, and 2 passages of 371 had no answer any more.

Chromium is as fast as Node with the same engine, weather and course. With four engines that search
at the same time, each takes a fifth to a third longer than one alone.

The weather stays in memory as the 16 bit numbers of its file and is turned into knots when it is
read. An engine with the weather of those five days takes 0.54 GB instead of 1.8.
