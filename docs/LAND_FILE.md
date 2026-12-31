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
