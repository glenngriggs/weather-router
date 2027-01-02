//! Moves a start or finish on land to the water next to it.

use std::collections::BinaryHeap;

use rustc_hash::{FxHashMap, FxHashSet};

use crate::land::{Barriers, Land};
use crate::route::way_over_water;
use crate::sphere::{Position, offset};

/// A little further than web/src/places/make_places.py allows, so that a place from its list finds
/// its water.
const SEARCH_NM: f64 = 4.0;
/// Room on all sides, about 200 yards, so that no creek or basin is taken for the harbor.
const ROOM_NM: f64 = 0.1;
/// Between the squares that are tried. The way over water uses the same.
const STEP_NM: f64 = 0.05;
const SEARCH_STEPS: i32 = (SEARCH_NM / STEP_NM) as i32;
/// With shallow water closed, St. Petersburg and Sarasota in Florida have pools up to 8 miles long that no
/// boat can leave. Water that leads this far is none of them.
const FAR_STEPS: i32 = (10.0 / STEP_NM) as i32;

/// Steps north and east of the place that was asked for.
type Square = (i32, i32);

/// The place itself if a boat can sail away from it. Otherwise the nearest open water with some room
/// around it. Nothing if there is none within 4 miles.
pub fn nearest_water(land: &Land, place: Position) -> Option<Position> {
    nearest_that_leads(land, place, SEARCH_STEPS)
}

/// The same, but only for water that leads 10 miles away. It is for a place from which there is no way to
/// the other end of a passage. It is too strict for every place, because a bay can be shorter than that,
/// and then this is the sea behind a barrier island.
pub fn nearest_water_that_leads_far(land: &Land, place: Position) -> Option<Position> {
    nearest_that_leads(land, place, FAR_STEPS)
}

fn nearest_that_leads(land: &Land, place: Position, open_steps: i32) -> Option<Position> {
    let is_on_land = land.is_on_land(place);
    let mut near = Neighborhood { land, place, open_steps, enclosed: FxHashSet::default() };
    if !is_on_land && near.is_open((0, 0)) {
        return Some(place);
    }
    let open = near.nearest_open(is_on_land);
    if is_on_land {
        return open;
    }
    // A canal can be too narrow for the squares and still lead out.
    let barriers = Barriers { land, closed: &[] };
    open.filter(|&water| way_over_water(barriers, place, water).is_err()).or(Some(place))
}

struct Neighborhood<'a> {
    land: &'a Land,
    place: Position,
    /// Water that leads this far from the place is open.
    open_steps: i32,
    /// Water that does not.
    enclosed: FxHashSet<Square>,
}

impl Neighborhood<'_> {
    fn position(&self, (north, east): Square) -> Position {
        offset(self.place, f64::from(east) * STEP_NM, f64::from(north) * STEP_NM)
    }

    fn is_shore_between(&self, a: Square, b: Square) -> bool {
        self.land.is_crossed(self.position(a), self.position(b))
    }

    fn nearest_open(&mut self, is_place_on_land: bool) -> Option<Position> {
        let line = -SEARCH_STEPS..=SEARCH_STEPS;
        let mut squares: Vec<Square> =
            line.clone().flat_map(|north| line.clone().map(move |east| (north, east))).collect();
        squares.retain(|&square| steps_squared(square) <= SEARCH_STEPS.pow(2));
        squares.sort_by_key(|&square| steps_squared(square));
        // Counting coasts from the edge of a tile is slow. If there is no shore between a square and
        // the one before it, both are the same.
        let mut on_land = FxHashMap::from_iter([((0, 0), is_place_on_land)]);
        squares.into_iter().skip(1).find_map(|square| {
            let before = one_closer(square);
            let position = self.position(square);
            let is_same = !self.is_shore_between(before, square);
            let known = on_land.get(&before).copied().filter(|_| is_same);
            let is_on_land = known.unwrap_or_else(|| self.land.is_on_land(position));
            on_land.insert(square, is_on_land);
            let has_room = !is_on_land && !self.land.is_near(position, ROOM_NM);
            (has_room && self.is_open(square)).then_some(position)
        })
    }

    /// Whether water leads from here far enough away from the place. It goes for the edge first, so on
    /// open water it is soon there.
    fn is_open(&mut self, from: Square) -> bool {
        if self.enclosed.contains(&from) {
            return false;
        }
        let mut seen = FxHashSet::from_iter([from]);
        let mut next = BinaryHeap::from([(steps_squared(from), from)]);
        while let Some((_, here)) = next.pop() {
            if steps_squared(here) > self.open_steps.pow(2) {
                return true;
            }
            let (north, east) = here;
            for there in [(north + 1, east), (north - 1, east), (north, east + 1), (north, east - 1)] {
                if !seen.contains(&there) && !self.is_shore_between(here, there) {
                    seen.insert(there);
                    next.push((steps_squared(there), there));
                }
            }
        }
        self.enclosed.extend(seen);
        false
    }
}

fn steps_squared((north, east): Square) -> i32 {
    north.pow(2) + east.pow(2)
}

fn one_closer((north, east): Square) -> Square {
    if north.abs() > east.abs() { (north - north.signum(), east) } else { (north, east - east.signum()) }
}
