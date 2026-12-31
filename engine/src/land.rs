//! Land: whether a leg crosses it, and whether a point is on it.

use rstar::{AABB, Envelope, RTree, RTreeObject};

use crate::sphere::{NM_PER_DEGREE, Position, length, normalize_lon_deg};

/// Longitude and latitude in degrees.
type Point = [f64; 2];

/// Coastlines that cross the date line are stored on one side of it only, so every
/// question is asked three times, a full turn apart.
const TURNS_DEG: [f64; 3] = [0.0, -360.0, 360.0];
/// Coastlines are cut at the edges of a tile, so many end exactly on one. Counting them starts
/// this far inside, about a tenth of a millimeter, where every coastline has a clear side.
const INSIDE_DEG: f64 = 1e-9;

/// Steps of a stored coastline per degree, about a centimeter each. The land files have steps of
/// a meter, so nothing is lost.
const STEPS_PER_DEGREE: f64 = 1e7;
/// This many shores in a row share one place in the index. One place for each shore took five
/// times the memory, and most of the time that loading takes.
const SHORES_PER_STRETCH: usize = 16;

/// One straight piece of coastline.
#[derive(Clone, Copy)]
struct Shore {
    from: Point,
    to: Point,
}

/// A place on a coastline, packed because an ocean has millions of them.
#[derive(Clone, Copy)]
pub(crate) struct ShorePoint {
    lat_steps: i32,
    lon_steps: i32,
}

/// Some shores that follow each other on one coastline.
struct Stretch {
    box_around: AABB<Point>,
    tile: usize,
    /// The first of its points in the tile.
    first: usize,
    shores: usize,
}

impl RTreeObject for Stretch {
    type Envelope = AABB<Point>;

    fn envelope(&self) -> Self::Envelope {
        self.box_around
    }
}

/// An area whose coastlines are all known.
pub(crate) struct Tile {
    pub south_deg: f64,
    pub west_deg: f64,
    pub height_deg: f64,
    pub width_deg: f64,
    pub corner_is_land: bool,
    /// The points of all coastlines, one after the other.
    pub points: Vec<ShorePoint>,
    /// The number of points of each coastline.
    pub lengths: Vec<usize>,
}

/// Coastlines with a spatial index, so that a leg is only compared with land near it.
#[derive(Default)]
pub struct Land {
    stretches: RTree<Stretch>,
    tiles: Vec<Tile>,
}

/// Everything a leg may not cross: land, and areas closed to the boat, such as shallow
/// water or an area the crew wants to avoid.
#[derive(Clone, Copy)]
pub struct Barriers<'a> {
    pub land: &'a Land,
    pub closed: &'a [&'a Land],
}

impl Barriers<'_> {
    pub fn is_crossed(self, from: Position, to: Position) -> bool {
        self.land.is_crossed(from, to) || self.closed.iter().any(|area| area.is_crossed(from, to))
    }

    pub fn is_near(self, position: Position, distance_nm: f64) -> bool {
        self.land.is_near(position, distance_nm)
            || self.closed.iter().any(|area| area.is_near(position, distance_nm))
    }

    pub fn is_closed(self, position: Position) -> bool {
        self.closed.iter().any(|area| area.is_on_land(position))
    }
}

impl Land {
    /// Each ring is the outline of an area of land. The last point joins the first.
    pub fn new(rings: Vec<Vec<Position>>) -> Self {
        let closed = |ring: &Vec<Position>| ring.iter().chain(ring.first()).copied().collect::<Vec<_>>();
        let closed: Vec<Vec<Position>> = rings.iter().map(closed).collect();
        // The south pole stands for the water outside all rings.
        Self::from_tiles(vec![Tile {
            south_deg: -90.0,
            west_deg: -180.0,
            height_deg: 180.0,
            width_deg: 360.0,
            corner_is_land: false,
            points: closed.iter().flatten().map(|&place| place.into()).collect(),
            lengths: closed.iter().map(Vec::len).collect(),
        }])
    }

    pub(crate) fn from_tiles(tiles: Vec<Tile>) -> Self {
        let mut stretches = Vec::new();
        for (number, tile) in tiles.iter().enumerate() {
            let mut line_start = 0;
            for &length in &tile.lengths {
                let line_end = line_start + length;
                for first in (line_start..line_end.saturating_sub(1)).step_by(SHORES_PER_STRETCH) {
                    let shores = SHORES_PER_STRETCH.min(line_end - 1 - first);
                    let boxes =
                        tile.shores(first, shores).map(|Shore { from, to }| AABB::from_corners(from, to));
                    if let Some(box_around) = boxes.reduce(|a, b| a.merged(&b)) {
                        stretches.push(Stretch { box_around, tile: number, first, shores });
                    }
                }
                line_start = line_end;
            }
        }
        Self { stretches: RTree::bulk_load(stretches), tiles }
    }

    /// Whether a leg touches a coastline. A boat that starts on the water and never
    /// crosses a coastline can never be on land.
    pub fn is_crossed(&self, from: Position, to: Position) -> bool {
        let leg = flat_leg(from, to);
        TURNS_DEG.iter().any(|turn_deg| {
            let [from, to] = leg.map(|[lon_deg, lat_deg]| [lon_deg + turn_deg, lat_deg]);
            self.shores_in(from, to).any(|(_, shore)| do_cross(from, to, shore.from, shore.to))
        })
    }

    /// Whether any coastline is this close.
    pub fn is_near(&self, position: Position, distance_nm: f64) -> bool {
        let lat_deg = distance_nm / NM_PER_DEGREE;
        let highest_lat = (position.lat_deg.abs() + lat_deg).min(89.0).to_radians();
        let lon_deg = lat_deg / highest_lat.cos();
        TURNS_DEG.iter().any(|turn_deg| {
            let middle = [position.lon_deg + turn_deg, position.lat_deg];
            let from = [middle[0] - lon_deg, middle[1] - lat_deg];
            let to = [middle[0] + lon_deg, middle[1] + lat_deg];
            // In these units the distance is 1.
            let flat = |[lon, lat]: Point| [(lon - middle[0]) / lon_deg, (lat - middle[1]) / lat_deg];
            self.shores_in(from, to)
                .any(|(_, shore)| distance_to_origin(flat(shore.from), flat(shore.to)) <= 1.0)
        })
    }

    /// Counts coastlines on the way from the corner of the tile, first east and then
    /// north. Each one changes land to water or water to land.
    pub fn is_on_land(&self, position: Position) -> bool {
        let tile = self.tiles.iter().enumerate().find_map(|(number, tile)| {
            let east_deg = (position.lon_deg - tile.west_deg).rem_euclid(360.0);
            let north_deg = position.lat_deg - tile.south_deg;
            let is_inside = east_deg < tile.width_deg && (0.0..tile.height_deg).contains(&north_deg);
            is_inside.then_some((number, tile, tile.west_deg + east_deg))
        });
        let Some((number, tile, lon_deg)) = tile else { return false };
        let corner = [tile.west_deg + INSIDE_DEG, tile.south_deg + INSIDE_DEG];
        let turn = [lon_deg, corner[1]];
        let crossed_going_east = self.count_crossed(number, corner, turn, 0);
        let crossed_going_north = self.count_crossed(number, turn, [lon_deg, position.lat_deg], 1);
        tile.corner_is_land ^ ((crossed_going_east + crossed_going_north) % 2 == 1)
    }

    /// Coastlines of a tile that cross a line along one axis: 0 for east, 1 for north.
    fn count_crossed(&self, tile: usize, from: Point, to: Point, axis: usize) -> usize {
        let across = 1 - axis;
        let count_on = |turn_deg: f64| {
            let [from, to] = [from, to].map(|[lon_deg, lat_deg]| [lon_deg + turn_deg, lat_deg]);
            let is_crossing = |&(shore_tile, Shore { from: a, to: b }): &(usize, Shore)| {
                // With only one of the two ends counted as on the line, a corner of the
                // coastline that touches it is never counted twice.
                if shore_tile != tile || (a[across] <= from[across]) == (b[across] <= from[across]) {
                    return false;
                }
                let share = (from[across] - a[across]) / (b[across] - a[across]);
                let place = a[axis] + share * (b[axis] - a[axis]);
                (from[axis]..=to[axis]).contains(&place)
            };
            self.shores_in(from, to).filter(is_crossing).count()
        };
        TURNS_DEG.iter().map(|&turn_deg| count_on(turn_deg)).sum()
    }

    /// The shores whose own box touches the box between two points, and the tiles they are in.
    fn shores_in(&self, from: Point, to: Point) -> impl Iterator<Item = (usize, Shore)> {
        let wanted = AABB::from_corners(from, to);
        self.stretches.locate_in_envelope_intersecting(wanted).flat_map(move |stretch| {
            let shores = self.tiles[stretch.tile].shores(stretch.first, stretch.shores);
            let is_near = move |shore: &Shore| AABB::from_corners(shore.from, shore.to).intersects(&wanted);
            shores.filter(is_near).map(|shore| (stretch.tile, shore))
        })
    }
}

impl Tile {
    fn shores(&self, first: usize, count: usize) -> impl Iterator<Item = Shore> {
        self.points[first..=first + count].windows(2).map(|ends| {
            let [from, to] = flat_leg(ends[0].into(), ends[1].into());
            Shore { from, to }
        })
    }
}

impl From<Position> for ShorePoint {
    fn from(Position { lat_deg, lon_deg }: Position) -> Self {
        let steps = |deg: f64| (deg * STEPS_PER_DEGREE).round() as i32;
        Self { lat_steps: steps(lat_deg), lon_steps: steps(lon_deg) }
    }
}

impl From<ShorePoint> for Position {
    fn from(ShorePoint { lat_steps, lon_steps }: ShorePoint) -> Self {
        let deg = |steps: i32| f64::from(steps) / STEPS_PER_DEGREE;
        Self { lat_deg: deg(lat_steps), lon_deg: deg(lon_steps) }
    }
}

/// Longitude and latitude of both ends, without a jump at the date line.
fn flat_leg(from: Position, to: Position) -> [Point; 2] {
    let lon_change_deg = normalize_lon_deg(to.lon_deg - from.lon_deg);
    [[from.lon_deg, from.lat_deg], [from.lon_deg + lon_change_deg, to.lat_deg]]
}

/// How close the straight line between two points comes to (0, 0).
fn distance_to_origin(a: Point, b: Point) -> f64 {
    let along = [b[0] - a[0], b[1] - a[1]];
    let length_squared = along[0].powi(2) + along[1].powi(2);
    let share =
        if length_squared > 0.0 { -(a[0] * along[0] + a[1] * along[1]) / length_squared } else { 0.0 };
    let share = share.clamp(0.0, 1.0);
    length([a[0] + share * along[0], a[1] + share * along[1]])
}

fn do_cross(a: Point, b: Point, c: Point, d: Point) -> bool {
    // Which side of the line from p to q the point r is on.
    let side = |p: Point, q: Point, r: Point| (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    side(a, b, c) * side(a, b, d) <= 0.0 && side(c, d, a) * side(c, d, b) <= 0.0
}
