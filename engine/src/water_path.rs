//! A quick look for a way over water, before the real search begins. It knows
//! nothing about wind. The search uses it to find its way through narrow gaps.

use std::cmp::Reverse;
use std::collections::BinaryHeap;

use rustc_hash::FxHashMap;

use crate::band::Band;
use crate::land::Barriers;
use crate::route::RouteError;
use crate::sphere::{NM_PER_DEGREE, Position, distance_nm, initial_bearing_deg, normalize_lon_deg, offset};

/// About 90 meters. Narrower gaps count as closed.
const SMALLEST_SQUARE_NM: f64 = 0.05;
/// The largest squares are this many times doubled, which makes them 50 miles.
const MOST_DOUBLINGS: u32 = 10;
/// A square has to be this many times smaller than the distance to the nearest land.
const SQUARES_TO_LAND: f64 = 1.5;
/// Enough to go around any land that matters, and few enough to answer at once.
const MOST_SQUARES: usize = 3_000_000;
/// The way still to go counts a little more than the way behind. The path gets at most this
/// much longer, and long coasts take a fifth of the time. The real search picks its own way.
const GOAL_WEIGHT: f64 = 1.3;
/// A leg that passes land closer than this may go through a gap that long steps would miss.
const NARROW_NM: f64 = 1.5;
/// Distances are kept as whole numbers of this size, because the queue needs exact order.
const QUEUE_NM: f64 = 0.001;

/// The corners of a short path over water, with both ends. Narrow gaps that a leg goes
/// straight through count as corners too. The way stays inside the band, if there is one.
pub fn water_path(
    barriers: Barriers,
    band: Option<&Band>,
    start: Position,
    finish: Position,
) -> Result<Vec<Position>, RouteError> {
    let room = Room { barriers, band };
    if !room.is_left(start, finish) {
        return Ok(with_gaps(barriers, &[start, finish]));
    }
    let squares = Squares::around(start, finish);
    let mut sides = [Side::new(squares, start, finish), Side::new(squares, finish, start)];
    // Both ends take turns. A small bay or lake around one of them is then used up
    // quickly, even if the other end is on the open sea.
    for _ in 0..MOST_SQUARES {
        for (number, side) in sides.iter_mut().enumerate() {
            match side.look_further(room) {
                Look::Found(mut path) => {
                    if number == 1 {
                        path.reverse();
                    }
                    return Ok(with_gaps(barriers, &pulled_tight(room, path)));
                }
                Look::UsedUp => return Err(RouteError::NoWaterPath),
                Look::Going => {}
            }
        }
    }
    Err(RouteError::TooLong)
}

/// The place to steer for: the last one of the finish and the corners before it that can be seen from
/// here.
pub(crate) fn next_place(
    barriers: Barriers,
    corners: &[Position],
    finish: Position,
    here: Position,
) -> Position {
    let is_in_sight = |place: &&Position| !barriers.is_crossed(here, **place);
    [finish].iter().chain(corners.iter().rev()).find(is_in_sight).copied().unwrap_or(finish)
}

/// The water that a way may use.
#[derive(Clone, Copy)]
struct Room<'a> {
    barriers: Barriers<'a>,
    band: Option<&'a Band>,
}

impl Room<'_> {
    fn is_left(self, from: Position, to: Position) -> bool {
        self.barriers.is_crossed(from, to) || self.band.is_some_and(|band| band.is_left(from, to))
    }
}

/// East and north, counted in the smallest squares.
type Square = (i32, i32);

/// Turns squares into positions. Degrees of longitude are taken as equally wide
/// everywhere, which does no harm because all distances come from the positions.
#[derive(Clone, Copy)]
struct Squares {
    middle: Position,
    lon_deg_per_square: f64,
}

impl Squares {
    fn around(start: Position, finish: Position) -> Self {
        let middle_lat = ((start.lat_deg + finish.lat_deg) / 2.0).to_radians();
        Self { middle: start, lon_deg_per_square: SMALLEST_SQUARE_NM / (NM_PER_DEGREE * middle_lat.cos()) }
    }

    fn position(self, (east, north): Square) -> Position {
        Position {
            lat_deg: self.middle.lat_deg + f64::from(north) * SMALLEST_SQUARE_NM / NM_PER_DEGREE,
            lon_deg: normalize_lon_deg(self.middle.lon_deg + f64::from(east) * self.lon_deg_per_square),
        }
    }

    fn square_at(self, position: Position) -> Square {
        let east_deg = normalize_lon_deg(position.lon_deg - self.middle.lon_deg);
        let north_nm = (position.lat_deg - self.middle.lat_deg) * NM_PER_DEGREE;
        ((east_deg / self.lon_deg_per_square).round() as i32, (north_nm / SMALLEST_SQUARE_NM).round() as i32)
    }
}

enum Look {
    Going,
    Found(Vec<Position>),
    UsedUp,
}

struct Visit {
    position: Position,
    sailed_nm: f64,
    parent: Option<Square>,
    doublings: u32,
    /// All ways on from here have been tried.
    is_done: bool,
}

/// A* search from one end. The squares are large on the open sea and small near land.
struct Side {
    squares: Squares,
    to: Position,
    queue: BinaryHeap<Reverse<(i64, Square)>>,
    visits: FxHashMap<Square, Visit>,
}

impl Side {
    fn new(squares: Squares, from: Position, to: Position) -> Self {
        let home = squares.square_at(from);
        let visit =
            Visit { position: from, sailed_nm: 0.0, parent: None, doublings: MOST_DOUBLINGS, is_done: false };
        Self {
            squares,
            to,
            queue: BinaryHeap::from([Reverse((0, home))]),
            visits: FxHashMap::from_iter([(home, visit)]),
        }
    }

    fn look_further(&mut self, room: Room) -> Look {
        let Some(Reverse((_, square))) = self.queue.pop() else { return Look::UsedUp };
        let Some(visit) = self.visits.get_mut(&square) else { return Look::Going };
        if std::mem::replace(&mut visit.is_done, true) {
            return Look::Going;
        }
        let Visit { position, sailed_nm, doublings, .. } = *visit;
        // Squares grow by one size at a time, so larger ones need no try.
        let mut doublings = largest_square(room.barriers, position, (doublings + 1).min(MOST_DOUBLINGS));
        if let Some(band) = room.band {
            // Larger squares could not follow a bend of the band.
            let fits = |doublings: &u32| size_nm(*doublings) <= band.distance_nm / 2.0;
            doublings = (0..=doublings).rev().find(fits).unwrap_or(0);
        }
        let left_nm = distance_nm(position, self.to);
        if left_nm < 2.0 * SQUARES_TO_LAND * size_nm(doublings) && !room.is_left(position, self.to) {
            return Look::Found(self.path_from(square));
        }
        let side = 1 << doublings;
        for (east, north) in [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)] {
            // Large squares lie on a grid of their own, so that paths meet again.
            let snapped = |place: i32, step: i32| (place.div_euclid(side) + step) * side;
            let next = (snapped(square.0, east), snapped(square.1, north));
            let there = self.squares.position(next);
            let next_nm = sailed_nm + distance_nm(position, there);
            let known = self.visits.get(&next);
            let is_better = known.is_none_or(|known| !known.is_done && next_nm < known.sailed_nm - QUEUE_NM);
            if is_better && next != square && !room.is_left(position, there) {
                let visit = Visit {
                    position: there,
                    sailed_nm: next_nm,
                    parent: Some(square),
                    doublings,
                    is_done: false,
                };
                self.visits.insert(next, visit);
                let total_nm = next_nm + GOAL_WEIGHT * distance_nm(there, self.to);
                self.queue.push(Reverse(((total_nm / QUEUE_NM) as i64, next)));
            }
        }
        Look::Going
    }

    fn path_from(&self, last: Square) -> Vec<Position> {
        let mut path = vec![self.to];
        let mut square = Some(last);
        while let Some(visit) = square.map(|square| &self.visits[&square]) {
            path.push(visit.position);
            square = visit.parent;
        }
        path.reverse();
        path
    }
}

/// The largest square, as a number of doublings, that keeps its distance from land.
fn largest_square(barriers: Barriers, position: Position, most_doublings: u32) -> u32 {
    let fits = |doublings: &u32| !barriers.is_near(position, SQUARES_TO_LAND * size_nm(*doublings));
    (0..=most_doublings).rev().find(fits).unwrap_or(0)
}

/// Adds the places in the middle of a leg where it comes closest to land, if that is close. In a
/// gap that is the middle of its narrowest part, where the boat has most room to sail at an angle.
fn with_gaps(barriers: Barriers, path: &[Position]) -> Vec<Position> {
    let mut places = vec![path[0]];
    for leg in path.windows(2) {
        let (length_nm, bearing_deg) = (distance_nm(leg[0], leg[1]), initial_bearing_deg(leg[0], leg[1]));
        let (sin, cos) = bearing_deg.to_radians().sin_cos();
        let place_at = |sailed_nm: f64| offset(leg[0], sailed_nm * sin, sailed_nm * cos);
        let middle_of = |(first_nm, last_nm): (f64, f64)| place_at((first_nm + last_nm) / 2.0);
        // The part closest to land since the leg was last clear of it, and how close.
        let mut closest = (NARROW_NM, None);
        let mut sailed_nm = NARROW_NM;
        while sailed_nm < length_nm - NARROW_NM {
            let clear_nm = size_nm(largest_square(barriers, place_at(sailed_nm), MOST_DOUBLINGS));
            if clear_nm < closest.0 {
                closest = (clear_nm, Some((sailed_nm, sailed_nm)));
            } else if let Some((_, last_nm)) = &mut closest.1
                && clear_nm == closest.0
                && sailed_nm - *last_nm < 1.5 * clear_nm
            {
                // The place before was just as narrow, so the narrowest part goes on.
                *last_nm = sailed_nm;
            } else if clear_nm > NARROW_NM {
                places.extend(closest.1.map(middle_of));
                closest = (NARROW_NM, None);
            }
            sailed_nm += clear_nm;
        }
        places.extend(closest.1.map(middle_of));
        places.push(leg[1]);
    }
    places
}

fn size_nm(doublings: u32) -> f64 {
    SMALLEST_SQUARE_NM * f64::from(1 << doublings)
}

/// Leaves out every point that a straight leg can skip, until nothing changes.
fn pulled_tight(room: Room, mut path: Vec<Position>) -> Vec<Position> {
    loop {
        let mut corners = vec![path[0]];
        let mut from = path[0];
        for ends in path.windows(2) {
            let (last, next) = (ends[0], ends[1]);
            if room.is_left(from, next) {
                corners.push(last);
                from = last;
            }
        }
        corners.push(path[path.len() - 1]);
        if corners.len() == path.len() {
            return corners;
        }
        path = corners;
    }
}
