//! Finds the fastest route. See docs/ROUTING.md for the idea behind it.

use thiserror::Error;

use crate::band::Band;
use crate::boat::{Boat, Motoring};
use crate::cells::Area;
use crate::conditions::{CurrentField, WaveField, WindField};
use crate::fewer_changes::with_sail_changes;
use crate::land::Barriers;
use crate::limits::Limits;
use crate::motion::Conditions;
use crate::sails::SailSet;
use crate::search::{Search, SearchEnd, Steps};
use crate::sphere::{Position, distance_nm, initial_bearing_deg, offset};
use crate::water_path::water_path;

/// The first pass finds the general shape. Its time steps are this many times longer
/// than those of the second pass, which only looks at the area that could matter.
pub(crate) const FIRST_PASS_SCALE: f64 = 3.0;
/// Side of a cell, compared with the way the boat sails in one step. Two points in one
/// cell are compared by a guess, so small cells matter more than short steps. The errors
/// even out over many steps, so the first value is enough for long passages.
pub(crate) const WIDE_CELL_SHARE: f64 = 0.35;
const NARROW_CELL_SHARE: f64 = 0.2;
/// A quick search has larger cells and longer steps. Of 12 sets of sizes tried on 130 passages this
/// one had the best errors for its time. docs/ROUTING.md has the numbers.
const QUICK_FIRST_CELL_SHARE: f64 = 0.7;
const QUICK_SECOND_CELL_SHARE: f64 = 0.3;
const QUICK_SECOND_SCALE: f64 = 1.25;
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
/// In a calm the boat would never get there. Waiting for wind is the search's task.
const SLOWEST_KN: f64 = 0.5;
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
    /// The tack the boat is on when it starts, if it is already sailing. Leaving on the other one
    /// then takes the time of a turn.
    pub tack: Option<Tack>,
    /// The sails that are up when it starts, if it is already sailing.
    pub sails: Option<SailSet>,
    /// If given, the search stays inside it.
    pub band: Option<&'a Band>,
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
    /// The corners of the way over water that led the search.
    pub corners: Vec<Position>,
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

/// How much work goes into a route.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effort {
    Full,
    /// For many routes that are compared with each other, such as departures or ensemble members.
    /// docs/ROUTING.md tells how far off it is.
    Quick,
}

pub fn find_route(passage: &Passage) -> Result<Route, RouteError> {
    find_route_with(passage, Effort::Full)
}

pub fn find_route_with(passage: &Passage, effort: Effort) -> Result<Route, RouteError> {
    find_in_two_passes(passage, effort.passes(), 1.0)
}

/// The corners of a short way over water, with both ends. It knows nothing about wind. The
/// caller can use it to find out which area the weather is needed for.
pub fn way_over_water(
    barriers: Barriers,
    start: Position,
    finish: Position,
) -> Result<Vec<Position>, RouteError> {
    way_within(barriers, None, start, finish)
}

fn way_within(
    barriers: Barriers,
    band: Option<&Band>,
    start: Position,
    finish: Position,
) -> Result<Vec<Position>, RouteError> {
    if are_same_place(start, finish) {
        return Err(RouteError::SamePlace);
    }
    check_ends(barriers, start, finish)?;
    water_path(barriers, band, start, finish)
}

pub(crate) fn are_same_place(a: Position, b: Position) -> bool {
    distance_nm(a, b) < SAME_PLACE_NM
}

fn check_ends(barriers: Barriers, start: Position, finish: Position) -> Result<(), RouteError> {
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
    Ok(())
}

/// Finds the route with steps and cells this many times smaller than usual, to see
/// how much of the answer comes from their size.
pub fn find_route_in_finer_steps(passage: &Passage, finer: f64) -> Result<Route, RouteError> {
    find_in_two_passes(passage, Effort::Full.passes(), finer)
}

/// The size of the steps and cells of both passes.
struct Passes {
    first_cell_share: f64,
    second_scale: f64,
    second_cell_share: f64,
}

impl Effort {
    fn passes(self) -> Passes {
        match self {
            Self::Full => Passes {
                first_cell_share: WIDE_CELL_SHARE,
                second_scale: 1.0,
                second_cell_share: NARROW_CELL_SHARE,
            },
            // The first pass alone was faster still, but its times were up to 11 percent too long.
            Self::Quick => Passes {
                first_cell_share: QUICK_FIRST_CELL_SHARE,
                second_scale: QUICK_SECOND_SCALE,
                second_cell_share: QUICK_SECOND_CELL_SHARE,
            },
        }
    }
}

fn find_in_two_passes(passage: &Passage, passes: Passes, finer: f64) -> Result<Route, RouteError> {
    let water_path = checked_way(passage)?;
    let corners = inner(&water_path);
    let FirstPass { route: first, reached, steps, scale } =
        FirstPass::run(passage, &water_path, passes.first_cell_share, finer)?;

    // Later than the first arrival, or the search might stop just short of the finish.
    let spare_s = first.duration_s() * KEPT_TIME_SHARE + 2.0 * steps.longest_s();
    let latest_unix_s = passage.departure_unix_s + first.duration_s() + spare_s;
    let backward = Search::backward(passage, corners, steps, &reached.widened(), latest_unix_s).run();
    let area = backward.visited.widened();
    let steps = Trip::along(&first)
        .steps(scale.min(passes.second_scale), passes.second_cell_share, finer)
        .inside(passage.band);
    let second = Search::forward(passage, corners, steps, Some(&area), latest_unix_s).run();
    // After a long calm the area can have holes, and then only the first pass gets through.
    // Its long steps make its time less exact, so it is never used just for looking faster.
    Ok(with_sail_changes(second.route.unwrap_or(first), passage))
}

/// The corners of a way over water, if there is one and there is wind at both ends.
fn checked_way(passage: &Passage) -> Result<Vec<Position>, RouteError> {
    let Passage { start, finish, departure_unix_s, wind, .. } = *passage;
    let way = way_within(passage.barriers, passage.band, start, finish)?;
    wind.wind(start, departure_unix_s).ok_or(RouteError::NoWindAtStart)?;
    wind.wind(finish, departure_unix_s).ok_or(RouteError::NoWindAtFinish)?;
    Ok(way)
}

/// The way over water and the size of a trip that takes this long. It may come back to where it
/// starts, and then the way has no corners.
pub(crate) fn checked_trip(passage: &Passage, duration_s: f64) -> Result<(Vec<Position>, Trip), RouteError> {
    let Passage { start, finish, .. } = *passage;
    if are_same_place(start, finish) {
        check_ends(passage.barriers, start, finish)?;
        let trip = Trip::around(passage, duration_s).ok_or(RouteError::NoWindAtStart)?;
        return Ok((vec![start, finish], trip));
    }
    let way = checked_way(passage)?;
    let usual_kn = expected_trip(passage, &way).usual_kn;
    Ok((way, Trip { usual_kn, duration_s }))
}

/// A way over water without its ends.
pub(crate) fn inner(water_path: &[Position]) -> &[Position] {
    &water_path[1..water_path.len() - 1]
}

/// The first route, found without knowing where to look.
struct FirstPass {
    route: Route,
    reached: Area,
    steps: Steps,
    /// The steps are this many times longer than those of the second pass.
    scale: f64,
}

impl FirstPass {
    fn run(
        passage: &Passage,
        water_path: &[Position],
        mut cell_share: f64,
        finer: f64,
    ) -> Result<Self, RouteError> {
        let mut trip = expected_trip(passage, water_path);
        let mut scale = FIRST_PASS_SCALE;
        loop {
            let steps = trip.steps(scale, cell_share, finer).inside(passage.band);
            let latest_unix_s = passage.departure_unix_s + LOOK_AHEAD * trip.duration_s;
            let SearchEnd { route, visited, gave_up, died_out } =
                Search::forward(passage, inner(water_path), steps, None, latest_unix_s).run();
            if let Some(route) = route {
                return Ok(Self { route, reached: visited, steps, scale });
            }
            if gave_up {
                return Err(RouteError::TooLong);
            }
            if died_out {
                // Every step ended on land, as when beating out of a narrow channel.
                if scale <= SMALLEST_SCALE {
                    return Err(RouteError::Stuck);
                }
                scale /= SHORTER_STEPS;
                // In large cells one tack can throw out the one before.
                cell_share = cell_share.min(WIDE_CELL_SHARE);
                continue;
            }
            if latest_unix_s >= passage.wind.end_unix_s() {
                return Err(RouteError::ForecastTooShort);
            }
            trip = trip.times(LONGER_LOOK);
        }
    }
}

/// Roughly how long a passage is. It sets the size of the steps, nothing else.
pub(crate) struct Trip {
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

    /// A trip in the wind around the start. Nothing if the forecast has none.
    fn around(passage: &Passage, duration_s: f64) -> Option<Self> {
        const LOOKS: u32 = 24;
        // The boat may have to wait for a limit to pass, and that says nothing about its speed.
        let passage = &Passage { limits: &Limits::NONE, ..*passage };
        let reaching_kn = |look: u32| {
            let time_unix_s = passage.departure_unix_s + duration_s * f64::from(look) / f64::from(LOOKS);
            let here = Conditions::at(passage, passage.start, time_unix_s)?;
            Some(here.made_good_kn(90.0))
        };
        let looks: Vec<f64> = (0..LOOKS).filter_map(reaching_kn).collect();
        let usual_kn = looks.iter().sum::<f64>() / looks.len() as f64;
        (!looks.is_empty()).then_some(Self { usual_kn: usual_kn.max(SLOWEST_KN), duration_s })
    }

    fn times(&self, factor: f64) -> Self {
        Self { duration_s: self.duration_s * factor, ..*self }
    }

    pub(crate) fn steps(&self, scale: f64, cell_share: f64, finer: f64) -> Steps {
        let [shortest_s, longest_s] = LONGEST_STEP_LIMITS_S;
        let wanted_s = self.duration_s / STEPS_PER_PASSAGE;
        let step_s = wanted_s.clamp(shortest_s, longest_s);
        let cell_share = (cell_share * wanted_s / step_s).clamp(cell_share, WIDE_CELL_SHARE.max(cell_share));
        // Half the step and half the cell mean 8 times as many points.
        let most_points = (MOST_POINTS * finer.powi(3)) as usize;
        Steps::new(step_s * scale / finer, self.usual_kn, cell_share, most_points)
    }
}

/// Follows the path over water in the wind of the forecast, without looking for a
/// better way.
fn expected_trip(passage: &Passage, path: &[Position]) -> Trip {
    const PIECES_PER_LEG: usize = 20;
    let (mut sailed_nm, mut nm_times_kn, mut duration_s) = (0.0, 0.0, 0.0);
    let (mut boat_kn, mut made_good_kn) = (SLOWEST_KN, SLOWEST_KN);
    for leg in path.windows(2) {
        let piece_nm = distance_nm(leg[0], leg[1]) / PIECES_PER_LEG as f64;
        let mut position = leg[0];
        for _ in 0..PIECES_PER_LEG {
            let bearing_deg = initial_bearing_deg(position, leg[1]);
            // After the end of the forecast the last speeds have to do.
            if let Some(here) = Conditions::at(passage, position, passage.departure_unix_s + duration_s) {
                let here = here.towards(position, leg[1]);
                let (_, angle_deg) = here.wind_angle(bearing_deg);
                let sailed_deg = here.speeds.sailed_angle_deg(angle_deg);
                made_good_kn = here.made_good_kn(angle_deg).max(SLOWEST_KN);
                boat_kn = here.speeds.speed_kn(sailed_deg).max(made_good_kn);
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
    /// Whether land, a closed area or the edge of the band is between two places.
    pub(crate) fn is_left(&self, from: Position, to: Position) -> bool {
        self.barriers.is_crossed(from, to) || self.band.is_some_and(|band| band.is_left(from, to))
    }

    /// No boat on this passage can move faster than this.
    pub(crate) fn fastest_over_ground_kn(&self) -> f64 {
        let engine_kn = self.boat.motoring.map_or(0.0, |Motoring { speed_kn, .. }| speed_kn);
        self.boat.speeds.fastest_kn().max(engine_kn) + self.current.map_or(0.0, |field| field.strongest_kn())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::boat::{BoatSpeeds, WindRow};
    use crate::conditions::Current;
    use crate::land::Land;
    use crate::wind::Wind;

    struct Sea;

    impl WindField for Sea {
        fn wind(&self, _: Position, _: f64) -> Option<Wind> {
            None
        }

        fn end_unix_s(&self) -> f64 {
            0.0
        }
    }

    impl CurrentField for Sea {
        fn current(&self, _: Position, _: f64) -> Option<Current> {
            None
        }

        fn strongest_kn(&self) -> f64 {
            2.0
        }
    }

    /// If this were too low, the search would throw away places that it can still finish from.
    #[test]
    fn the_top_speed_counts_the_crew_the_engine_and_the_current() {
        let row = |wind_kn| WindRow {
            wind_kn,
            speeds: vec![(45.0, 5.0), (90.0, 8.0), (150.0, 6.0)],
            no_sails_deg: Vec::new(),
        };
        let speeds = BoatSpeeds::new(vec![row(8.0), row(12.0)]).unwrap();
        let top_kn = |crew_share: f64, engine_kn: f64| {
            let boat = Boat {
                speeds: speeds.clone().times(crew_share).unwrap(),
                tack_cost_s: 0.0,
                gybe_cost_s: 0.0,
                wave_drag: None,
                sails: None,
                motoring: Some(Motoring { below_kn: 1.0, speed_kn: engine_kn }),
            };
            let place = Position { lat_deg: 0.0, lon_deg: 0.0 };
            let passage = Passage {
                start: place,
                finish: place,
                departure_unix_s: 0.0,
                boat: &boat,
                wind: &Sea,
                current: Some(&Sea),
                waves: None,
                barriers: Barriers { land: &Land::default(), closed: &[] },
                limits: &Limits::NONE,
                tack: None,
                sails: None,
                band: None,
            };
            passage.fastest_over_ground_kn()
        };
        assert!((top_kn(1.0, 5.0) - 10.0).abs() < 0.05);
        assert!((top_kn(1.5, 5.0) - 14.0).abs() < 0.05);
        assert!((top_kn(1.0, 9.0) - 11.0).abs() < 1e-9);
    }
}
