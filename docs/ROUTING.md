# How the router finds a route

The engine draws isochrones, which are lines of equal time. From each point the
boat can reach, it tries every useful course for one step, keeps the best new
points and repeats until one of them reaches the finish.

## One step

From each point it tries a course every 3 degrees on both tacks, the exact best
upwind and downwind angles, and the course straight at the finish. It first
guesses where the step ends from the wind at its start. If that is clearly worse
than a point it already has, it stops there. Otherwise it looks up the wind and
current halfway and sails the step with those. A tack or gybe makes the step longer
by the time it costs.

Steps are longest in the middle of the passage, at most 1 hour, and up to 32 times
shorter near the start, the finish and the narrows on the way.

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
forecast. A passage that cannot be sailed then still gets its answer soon. If every
step ends on land, as when beating out of a narrow channel, it tries again with 3
times shorter steps, up to twice.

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

The boat never sails exactly where the search went. So the search first keeps 98 percent
of each limit, and the sailed track is checked again against the real limits. If the
track still breaks one, the search tries again with 93 and 85 percent. If there is no
route at 98 percent, it tries 99.5 percent, and then raises all limits together step by
step until there is one. The site then names each broken limit, the value, and the first
place and time. It also names the limits that could not be checked, because the forecast
has no gust or no waves somewhere on the way.

## Checking the answer

A separate simulator sails the finished route in steps of 1 minute through the
same weather, steering for each point of the route in turn. It has its own way of
steering. It shares the weather, the boat speeds, the drag in waves, the distances and
the meaning of the limits with the search. The arrival time on the screen is the one from
the simulator. If the two differ by more than 1 percent, that is a bug.

If land is right ahead, the simulator does what a crew does and takes the heading that
keeps clear and still gets furthest. The finished track is checked against land once
more. If it still touches, the site says where, and not to sail it. In a test with made up
harbors that were 200 to 400 meters wide, with cross currents of up to 2.5 knots and wind
shifts of up to 40 degrees, that happened in 11 of 185 passages.

The tests also compare the search with a second solver that works in another way. It
finds the earliest arrival at every point of a fixed grid. On 134 made up winds the
search was at most 0.3 percent slower than the second solver.
