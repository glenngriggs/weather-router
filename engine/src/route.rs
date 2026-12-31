//! Finds the fastest route. See docs/ROUTING.md for the idea behind it.

use thiserror::Error;

use crate::boat::Boat;
use crate::conditions::{CurrentField, WaveField, WindField};
use crate::land::Barriers;
use crate::limits::Limits;
use crate::motion::Conditions;
use crate::search::{Search, SearchEnd, Steps};
use crate::sphere::{Position, distance_nm, initial_bearing_deg, offset};
use crate::water_path::water_path;

/// The first pass finds the general shape. Its time steps are this many times longer
/// than those of the second pass, which only looks at the area that could matter.
const FIRST_PASS_SCALE: f64 = 3.0;
/// Side of a cell, compared with the way the boat sails in one step. Two points in one
/// cell are compared by a guess, so small cells matter more than short steps. The errors
/// even out over many steps, so the first value is enough for long passages.
const WIDE_CELL_SHARE: f64 = 0.35;
const NARROW_CELL_SHARE: f64 = 0.2;
/// The second pass keeps every place from which a route this much slower can still finish.
const KEPT_TIME_SHARE: f64 = 0.03;
/// The second pass cuts a passage into about this many steps.
const STEPS_PER_PASSAGE: f64 = 50.0;
/// The first look for a route ends after this many times the expected duration. If there
/// is none, the next look goes further ahead with longer steps, so none takes too long.
const LOOK_AHEAD: f64 = 2.0;
const LONGER_LOOK: f64 = 4.0;
/// If no point is left to go on from, the next look takes steps this many times shorter.
const SHORTER_STEPS: f64 = 3.0;
const SMALLEST_SCALE: f64 = FIRST_PASS_SCALE / 9.0;
/// Limits for the longest steps of the second pass. Near land and both ends they are
/// up to 32 times shorter.
const LONGEST_STEP_LIMITS_S: [f64; 2] = [60.0, 3600.0];
/// With the memory a browser tab has, a search has to stop somewhere.
const MOST_POINTS: f64 = 4_000_000.0;
/// Closer than this, about 20 meters, the boat is already there.
const SAME_PLACE_NM: f64 = 0.01;
const HOUR_S: f64 = 3600.0;

/// The side the wind comes over.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Tack {
    Port,
    Starboard,
}

/// Everything that decides how long a trip takes.
#[derive(Clone, Copy)]
pub struct Passage<'a> {
    pub start: Position,
    pub finish: Position,
    pub departure_unix_s: f64,
    pub boat: &'a Boat,
    pub wind: &'a dyn WindField,
    pub current: Option<&'a dyn CurrentField>,
    pub waves: Option<&'a dyn WaveField>,
    pub barriers: Barriers<'a>,
    pub limits: &'a Limits,
}

#[derive(Clone, Copy, Debug)]
pub struct RoutePoint {
    pub position: Position,
    pub time_unix_s: f64,
    /// The tack of the leg that ends here. The first point has the tack of the first leg.
    pub tack: Tack,
}

#[derive(Clone, Debug)]
pub struct Route {
    pub points: Vec<RoutePoint>,
}

impl Route {
    pub fn duration_s(&self) -> f64 {
        match (self.points.first(), self.points.last()) {
            (Some(first), Some(last)) => last.time_unix_s - first.time_unix_s,
            _ => 0.0,
        }
    }
}

#[derive(Clone, Copy, Debug, Error, PartialEq, Eq)]
pub enum RouteError {
    #[error("the start and the finish are the same place")]
    SamePlace,
    #[error("the start is on land")]
    StartOnLand,
    #[error("the finish is on land")]
    FinishOnLand,
    #[error("the start is in shallow water or in an area to avoid")]
    StartClosed,
    #[error("the finish is in shallow water or in an area to avoid")]
    FinishClosed,
    #[error("there is no wind forecast at the start at that time")]
    NoWindAtStart,
    #[error("there is no wind forecast at the finish")]
    NoWindAtFinish,
    #[error("there is no way over water from the start to the finish")]
    NoWaterPath,
    #[error("the boat does not reach the finish before the forecast ends")]
    ForecastTooShort,
    #[error("the boat cannot get out of the narrow water around the start in this wind")]
    Stuck,
    #[error("the search took too long and was stopped")]
    TooLong,
}

pub fn find_route(passage: &Passage) -> Result<Route, RouteError> {
    find_route_in_finer_steps(passage, 1.0)
}

/// The corners of a short way over water, with both ends. It knows nothing about wind. The
/// caller can use it to find out which area the weather is needed for.
pub fn way_over_water(
    barriers: Barriers,
    start: Position,
    finish: Position,
) -> Result<Vec<Position>, RouteError> {
    if distance_nm(start, finish) < SAME_PLACE_NM {
        return Err(RouteError::SamePlace);
    }
    if barriers.land.is_on_land(start) {
        return Err(RouteError::StartOnLand);
    }
    if barriers.land.is_on_land(finish) {
        return Err(RouteError::FinishOnLand);
    }
    if barriers.is_closed(start) {
        return Err(RouteError::StartClosed);
    }
    if barriers.is_closed(finish) {
        return Err(RouteError::FinishClosed);
    }
    water_path(barriers, start, finish)
}

/// Finds the route with steps and cells this many times smaller than usual, to see
/// how much of the answer comes from their size.
pub fn find_route_in_finer_steps(passage: &Passage, finer: f64) -> Result<Route, RouteError> {
    let Passage { start, finish, barriers, .. } = *passage;
    let water_path = way_over_water(barriers, start, finish)?;
    passage.wind.wind(start, passage.departure_unix_s).ok_or(RouteError::NoWindAtStart)?;
    passage.wind.wind(finish, passage.departure_unix_s).ok_or(RouteError::NoWindAtFinish)?;
    let corners = &water_path[1..water_path.len() - 1];

    let departure_unix_s = passage.departure_unix_s;
    let mut trip = expected_trip(passage, &water_path);
    let mut first_scale = FIRST_PASS_SCALE;
    let (first, reached, steps) = loop {
        let steps = trip.steps(first_scale, WIDE_CELL_SHARE, finer);
        let latest_unix_s = departure_unix_s + LOOK_AHEAD * trip.duration_s;
        let SearchEnd { route, visited, gave_up, died_out } =
            Search::forward(passage, corners, steps, None, latest_unix_s).run();
        if let Some(route) = route {
            break (route, visited.widened(), steps);
        }
        if gave_up {
            return Err(RouteError::TooLong);
        }
        if died_out {
            // Every step ended on land, as when beating out of a narrow channel.
            if first_scale <= SMALLEST_SCALE {
                return Err(RouteError::Stuck);
            }
            first_scale /= SHORTER_STEPS;
            continue;
        }
        if latest_unix_s >= passage.wind.end_unix_s() {
            return Err(RouteError::ForecastTooShort);
        }
        trip = trip.times(LONGER_LOOK);
    };

    // Later than the first arrival, or the search might stop just short of the finish.
    let spare_s = first.duration_s() * KEPT_TIME_SHARE + 2.0 * steps.longest_s();
    let latest_unix_s = departure_unix_s + first.duration_s() + spare_s;
    let backward = Search::backward(passage, corners, steps, &reached, latest_unix_s).run();
    let area = backward.visited.widened();
    let steps = Trip::along(&first).steps(first_scale.min(1.0), NARROW_CELL_SHARE, finer);
    let second = Search::forward(passage, corners, steps, Some(&area), latest_unix_s).run();
    // After a long calm the area can have holes, and then only the first pass gets through.
    // Its long steps make its time less exact, so it is never used just for looking faster.
    Ok(second.route.unwrap_or(first))
}

/// Roughly how long a passage is. It sets the size of the steps, nothing else.
struct Trip {
    /// The average over the miles, not over the hours. Hours without wind would make the
    /// cells far smaller than the steps the boat takes when it does sail.
    usual_kn: f64,
    duration_s: f64,
}

impl Trip {
    fn along(route: &Route) -> Self {
        let (mut sailed_nm, mut nm_times_kn) = (0.0, 0.0);
        for leg in route.points.windows(2) {
            let leg_nm = distance_nm(leg[0].position, leg[1].position);
            let leg_s = leg[1].time_unix_s - leg[0].time_unix_s;
            if leg_s > 0.0 {
                sailed_nm += leg_nm;
                nm_times_kn += leg_nm * leg_nm / leg_s * HOUR_S;
            }
        }
        Self { usual_kn: nm_times_kn / sailed_nm, duration_s: route.duration_s() }
    }

    fn times(&self, factor: f64) -> Self {
        Self { duration_s: self.duration_s * factor, ..*self }
    }

    fn steps(&self, scale: f64, cell_share: f64, finer: f64) -> Steps {
        let [shortest_s, longest_s] = LONGEST_STEP_LIMITS_S;
        let wanted_s = self.duration_s / STEPS_PER_PASSAGE;
        let step_s = wanted_s.clamp(shortest_s, longest_s);
        let cell_share = (cell_share * wanted_s / step_s).clamp(cell_share, WIDE_CELL_SHARE);
        // Half the step and half the cell mean 8 times as many points.
        let most_points = (MOST_POINTS * finer.powi(3)) as usize;
        Steps::new(step_s * scale / finer, self.usual_kn, cell_share, most_points)
    }
}

/// Follows the path over water in the wind of the forecast, without looking for a
/// better way.
fn expected_trip(passage: &Passage, path: &[Position]) -> Trip {
    const PIECES_PER_LEG: usize = 20;
    /// In a calm the boat would never get there. Waiting for wind is the search's task.
    const SLOWEST_KN: f64 = 0.5;
    let (mut sailed_nm, mut nm_times_kn, mut duration_s) = (0.0, 0.0, 0.0);
    let (mut boat_kn, mut made_good_kn) = (SLOWEST_KN, SLOWEST_KN);
    for leg in path.windows(2) {
        let piece_nm = distance_nm(leg[0], leg[1]) / PIECES_PER_LEG as f64;
        let mut position = leg[0];
        for _ in 0..PIECES_PER_LEG {
            let bearing_deg = initial_bearing_deg(position, leg[1]);
            // After the end of the forecast the last speeds have to do.
            if let Some(here) = Conditions::at(passage, position, passage.departure_unix_s + duration_s) {
                let (_, angle_deg) = here.wind_angle(bearing_deg);
                let sailed_deg = angle_deg.clamp(here.speeds.best_upwind_deg, here.speeds.best_downwind_deg);
                boat_kn = here.speeds.speed_kn(sailed_deg).max(SLOWEST_KN);
                made_good_kn = here.speeds.made_good_kn(angle_deg).max(SLOWEST_KN);
            }
            let hours = piece_nm / made_good_kn;
            duration_s += hours * HOUR_S;
            sailed_nm += boat_kn * hours;
            nm_times_kn += boat_kn * boat_kn * hours;
            let (sin, cos) = bearing_deg.to_radians().sin_cos();
            position = offset(position, piece_nm * sin, piece_nm * cos);
        }
    }
    Trip { usual_kn: nm_times_kn / sailed_nm, duration_s }
}

impl Passage<'_> {
    /// No boat on this passage can move faster than this.
    pub(crate) fn fastest_over_ground_kn(&self) -> f64 {
        self.boat.speeds.fastest_kn() + self.current.map_or(0.0, |field| field.strongest_kn())
    }
}
