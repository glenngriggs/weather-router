//! Where a boat can be and still get to the finish by a set time.
//!
//! One search goes out from the start and one works back from the finish. A place counts if the
//! boat can get there before it would have to leave it. If the start is also the finish, this is
//! the water for a day sail.

use crate::cells::Area;
use crate::narrow_water::{NarrowPlace, narrow_places};
use crate::route::{FIRST_PASS_SCALE, Passage, RouteError, Trip, WIDE_CELL_SHARE, checked_trip, inner};
use crate::search::{Hints, Search, SearchEnd, Steps};
use crate::sphere::Position;

pub struct ReachArea {
    /// The deadline, or the end of the forecast if that is sooner.
    pub latest_finish_unix_s: f64,
    /// The side of a cell.
    pub cell_nm: f64,
    pub cells: Vec<ReachedCell>,
}

/// A square of water, with the times for its middle.
#[derive(Clone, Copy, Debug)]
pub struct ReachedCell {
    pub middle: Position,
    pub earliest_arrival_unix_s: f64,
    /// How long the boat can wait here and still finish in time.
    pub spare_s: f64,
}

/// The places on all ways from the start to the finish that end in time. It is empty if there is
/// no such way. A turn between arriving at a place and leaving it is not counted.
pub fn reach_area(passage: &Passage, latest_finish_unix_s: f64) -> Result<ReachArea, RouteError> {
    let (way, trip) = checked_trip(passage, latest_finish_unix_s - passage.departure_unix_s)?;
    let latest_finish_unix_s = latest_finish_unix_s.min(passage.wind.end_unix_s());
    let area = reach_through(passage, &trip, &way, &[], latest_finish_unix_s)?;
    if !area.cells.is_empty() {
        return Ok(area);
    }
    // As for a route, the steps may have been too long for narrow water.
    let narrows = narrow_places(passage.barriers, &way);
    if narrows.is_empty() {
        return Ok(area);
    }
    reach_through(passage, &trip, &way, &narrows, latest_finish_unix_s)
}

fn reach_through(
    passage: &Passage,
    trip: &Trip,
    way: &[Position],
    narrows: &[NarrowPlace],
    latest_finish_unix_s: f64,
) -> Result<ReachArea, RouteError> {
    let hints = Hints { corners: inner(way), narrows };
    let explore = |steps: Steps, area: Option<&Area>| -> Result<(Area, Area), RouteError> {
        let out = visited(Search::forward(passage, hints, steps, area, latest_finish_unix_s))?;
        let wider = out.widened();
        let back = visited(Search::backward(passage, hints, steps, &wider, latest_finish_unix_s))?;
        Ok((out, back))
    };
    // As for a route, long steps first show where the short ones have to look.
    let (_, back) = explore(trip.steps(FIRST_PASS_SCALE, WIDE_CELL_SHARE, 1.0).inside(passage.band), None)?;
    let steps = trip.steps(1.0, WIDE_CELL_SHARE, 1.0).inside(passage.band);
    let (out, back) = explore(steps, Some(&back.widened()))?;

    let whole_s = latest_finish_unix_s - passage.departure_unix_s;
    let cells = out.cells().filter_map(|(middle, out_s)| {
        let spare_s = whole_s - out_s - back.reached_after_s(middle)?;
        let earliest_arrival_unix_s = passage.departure_unix_s + out_s;
        (spare_s >= 0.0).then_some(ReachedCell { middle, earliest_arrival_unix_s, spare_s })
    });
    Ok(ReachArea { latest_finish_unix_s, cell_nm: steps.widest_cell_nm(), cells: cells.collect() })
}

fn visited(search: Search) -> Result<Area, RouteError> {
    let SearchEnd { visited, gave_up, .. } = search.exploring().run();
    if gave_up { Err(RouteError::TooLong) } else { Ok(visited) }
}
