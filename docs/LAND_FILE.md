# Land file

The engine only needs coastlines. A boat that starts on the water and never
crosses a coastline can never be on land. To see that the start itself is on the
water, each file also says whether its south west corner is land. From there the
engine counts the coastlines on the way to any point in the tile.

The world is cut into tiles of 5 by 5 degrees. A tile is named after its south
west corner, so `40_-90.bin` covers 40 to 45 north and 90 to 85 west. `tiles.json`
is a list of those names, such as `["40_-90", "40_-85"]`. A tile that is not in the
list is all water. A tile that is all land has a file without lines.

Each file is compressed with gzip. Inside:

| Part | Size | Meaning |
| --- | --- | --- |
| `WLND` | 4 bytes | marks the format |
| version | 1 byte | 1 |
| south west corner: latitude, then longitude | 2 signed varints | whole degrees |
| corner is land | 1 byte | 1 for land, 0 for water |
| number of lines | varint | |
| for each line: number of points | varint | at least 2 |
| for each point: latitude, then longitude | 2 signed varints | hundred thousandths of a degree, about 1 meter. The first point of a line is absolute and each later one is the change from the point before |

A varint holds 7 bits per byte, lowest first, and the top bit says that more bytes
follow. Signed numbers are zigzag coded first, so 0, -1, 1, -2 become 0, 1, 2, 3.

Coastlines are cut at every whole degree, so also at the edges of a tile. A cut point is
the last point of one line and the first point of the next, and both hold exactly the
same numbers, so no gap can open between two tiles. Land that is cut by an edge has no
coastline along that edge. Only where land really stops there, or where detailed and
simplified coast meet, is there a line along the edge, and it is in the tiles on both
sides. A piece of coast that touches the edge of a tile from outside is in that tile too.

Many lines therefore end exactly on an edge. A count of coastlines along the south or west
edge has to walk a hair inside the tile, where each line has a clear side, and leaves out
lines that run along the edge itself. The coast never comes closer than about 10 meters to
the corner of a tile, and the build stops if it does.

Longitudes run from -180 to 180, and no line jumps across the date line.

Lakes are not in the OpenStreetMap coastline, so their shores are added, and so are the
tidal rivers and lagoons that are connected to the sea or to a Great Lake. Where two
lakes meet, as Michigan and Huron do at Mackinac, they are joined first. Otherwise
the border between them would count as land.

These rivers, lagoons and harbor basins are read for the US states on the water, Ontario,
Central America, the Bahamas and the Caribbean islands (`PLACES_WITH_WATER` in `map/`). Elsewhere
water behind the coastline of OpenStreetMap counts as land, and so do the harbors in it. That is
also true for the St Lawrence from Cornwall (44.99, -74.85) to below Quebec (46.93, -70.85), so
no route can take that river from the Great Lakes to the sea.

The coastline also leaves out most things that stand in the water. So these are added from
OpenStreetMap, but only in the detailed areas (`DETAILED_AREAS` in `map/`):

- breakwaters, groynes, and piers of 100 meters and more, with 8 meters more on each side
- islets, rocks, lighthouses, platforms and wind turbines, with 20 meters more on each side, or as
  a square of 60 meters if they are drawn as a point
- towers, masts, and lights and beacons that stand alone, as a square of 30 meters

A rock that only shows at low tide counts as land, and so does one without a note on its height.

These are not in the files, so a route can go over them: **rocks, wrecks and shoals that are
always under water**, the posts and beacons beside a channel, buoys, moorings, floating piers, and
everything that is not in OpenStreetMap. The light on Carysfort Reef off Florida (25.2219, -80.2114)
is one of those.

In the detailed areas the coast is within about 6 meters of the source. Everywhere else it is
rough and lies up to 200 meters out on the water, or a little more at the corner of a tile. It
never lies on the land side, so no island disappears. Harbors and passages that are less than
about 200 meters wide are closed there.

The files are in `web/public/map`, and the release holds that folder as `map.tar.gz`. This packs
it, from the top of the repo, without the folder itself. NOAA's agreement has to go with the files
made from its charts, so `weather-router-map depths` puts it next to them as `AGREEMENT.txt`.

```sh
tar czf map.tar.gz -C web/public/map .
```

With the folders `noaa-charts` and `banks` in it, the site can check depths. Without them it works
too, but choosing a depth then ends in an error, and it says for every route that it does not know
if it crosses the banks.

The folder has a `LICENSE.txt` and a
`source.json` for the base map next to it, and `land` has its own two. `source.json` lists every
source with its address, its date and its checksum. The Protomaps map is too large to download as
a whole, so for that one the checksums are those of the two parts that were taken from it.

## Shallow water

`weather-router-map shallow` writes these files to `map/output`, which is not in git. They use the
same format as the land. In them "land" means water that is too shallow, and land on the charts
counts as too shallow too. Land without a chart does not: most of Toronto is open in them.

So the site cannot use them in place of the land as they are. `weather-router-map depths` puts the
land of `web/public/map/land` into them and writes them to `web/public/map`, next to the land. Run
it again after every new build of the land. If a visitor has chosen a depth, the page takes each
tile from there and only takes one of the land where there is none. The engine does not need to
tell land and shallow water apart.

`depths` also writes `shallow-3ft.pmtiles`, `shallow-6ft.pmtiles` and `shallow-12ft.pmtiles` to draw
the shallow water. They leave the land out, because they have to lie above the rivers and lakes of
the base map, which lie above its land.

The agreement for NOAA's charts has to be accepted before the page may load anything from
`noaa-charts`. See "NOAA charts" in [SOURCES.md](SOURCES.md). `banks` is free of that.

| Folder | Holds | From |
| --- | --- | --- |
| `noaa-charts/shallow-3ft` | US waters that may be shallower than 3 feet | NOAA charts |
| `noaa-charts/shallow-6ft` | US waters that may be shallower than 6 feet | NOAA charts |
| `noaa-charts/shallow-12ft` | US waters that may be shallower than 12 feet | NOAA charts |
| `banks` | what GEBCO shows as shallower than 10 meters in the Bahamas and the Caribbean | GEBCO 2026 |

Depths are below the level the charts use, which is mean lower low water at sea and low
water datum on the Great Lakes. The water can be lower than that. There is no margin for
tide, waves or the movement of the boat.

An area on a chart counts by its shallow end. An area charted as 0 to 18 feet is closed
in all three folders, although most of it may be deep. Drying areas, areas without a survey and
blank spots on a chart are closed as well. Two kinds of areas close a lot of water:

- Many charts only say "0 to 6 feet" or "0 to 2 meters". That water is closed in `shallow-3ft` too,
  because nobody knows which part of it has 3 feet. Only charts that draw a line at 3 feet or 1 meter
  open water there that `shallow-6ft` closes.
- Charts in meters often go from 2 straight to 5 meters. `shallow-12ft` closes all of that, as on 51
  square nautical miles of Nantucket Sound, where half of the soundings are 12 feet or more.

Where charts overlap, the most detailed one counts. Rocks, wrecks and obstructions that are too
shallow or have no depth are closed as squares of about 100 meters. So are platforms and islets
that a chart shows as a point. So is a shallow sounding inside an area that the chart calls
deeper. Breakwaters, piers and quays are closed where they are drawn, 8 meters to each side.

The charts cut depths off after a tenth of a meter, so the 3, 6 and 12 foot lines are written as 0.9,
1.8 and 3.6 meters. An area that starts at 3.6 meters is open in `shallow-12ft`. What is open in one
folder is also open in the ones for less depth, apart from a few meters where edges were simplified.
The checks at the end of the build compare all tiles for that.

Water without a chart is open in all three folders, and so looks the same as deep water.
`noaa-charts/coverage.json` tells them apart. It is GeoJSON with one shape per `scale`, where
12000 means a chart of 1:12,000. Each shape is the water where that scale is the most
detailed one, with outlines good to about 100 meters. A place in none of the shapes has no
depth here, and the page says so for every route. A coarse scale, such as 350000, leaves many
shoals out. The page only counts charts of 1:150,000 or finer as a check. NOAA made its charts from
1:50,001 to 1:150,000 for sailing along the coast inside the reefs and shoals, and those of smaller
scale for sailing outside of them.

The charts are those of the US side of the Great Lakes, the coasts of the lower 48 states,
the south coast of Alaska with the Aleutians, Hawaii, Puerto Rico and the Virgin Islands.
Most Canadian water has none, among it Toronto, Kingston and Georgian Bay.

`banks` is only good for a warning. GEBCO is often deeper than the truth on the banks,
so its level is 10 meters, far more than the boats here draw. Its squares are about 450
meters wide, and small shoals and cays between them are missing, such as the Pedro Cays at
17.047, -77.506. The islands themselves are in `land`. `banks` works without the files from
NOAA charts.

Bermuda is in none of these folders. Its reefs reach miles out from the islands, most of all
to the north. The page warns of them within 20 miles of the islands, without knowing where they are.
