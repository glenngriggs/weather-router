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
use crate::narrow_water::{NarrowPlace, narrow_places};
use crate::sails::SailSet;
use crate::search::{Hints, Search, SearchEnd, Steps};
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
/// A boat also has to beat where the way leads this close to its best upwind angle, because of bends and shifts.
const NEARLY_UPWIND_DEG: f64 = 10.0;
/// With fewer narrow places than this, short steps at all of them take a few seconds at most.
const FEW_NARROWS: usize = 100;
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
    #[error("the boat cannot get out of the narrow water around the start in this wind and current")]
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
    find_in_two_passes(passage, effort, 1.0)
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
    find_in_two_passes(passage, Effort::Full, finer)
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

fn find_in_two_passes(passage: &Passage, effort: Effort, finer: f64) -> Result<Route, RouteError> {
    let passes = effort.passes();
    let water_path = checked_way(passage)?;
    let FirstPass { route: first, reached, steps, scale, narrows } =
        FirstPass::run(passage, &water_path, effort, finer)?;
    // With limits the first route is often a long way around that the second pass does not need.
    if effort == Effort::Quick && !narrows.is_empty() && !passage.limits.are_set() {
        // The second pass would take 3 times as long as all of this. docs/ROUTING.md has the numbers.
        return Ok(with_sail_changes(first, passage));
    }
    let hints = Hints { corners: inner(&water_path), narrows: &narrows };

    // Later than the first arrival, or the search might stop just short of the finish.
    let spare_s = first.duration_s() * KEPT_TIME_SHARE + 2.0 * steps.longest_s();
    let latest_unix_s = passage.departure_unix_s + first.duration_s() + spare_s;
    let backward = Search::backward(passage, hints, steps, &reached.widened(), latest_unix_s).run();
    let area = backward.visited.widened();
    let steps = Trip::along(&first)
        .steps(scale.min(passes.second_scale), passes.second_cell_share, finer)
        .inside(passage.band);
    let second = Search::forward(passage, hints, steps, Some(&area), latest_unix_s).run();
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
    /// The narrow places that made steps shorter.
    narrows: Vec<NarrowPlace>,
}

impl FirstPass {
    fn run(
        passage: &Passage,
        water_path: &[Position],
        effort: Effort,
        finer: f64,
    ) -> Result<Self, RouteError> {
        let mut cell_share = effort.passes().first_cell_share;
        let mut trip = expected_trip(passage, water_path);
        let mut scale = FIRST_PASS_SCALE;
        let mut narrows = Vec::new();
        // Most trips get through narrow water without this, and it takes longer.
        let mut looks = None;
        loop {
            let steps = trip.steps(scale, cell_share, finer).inside(passage.band);
            let latest_unix_s = passage.departure_unix_s + LOOK_AHEAD * trip.duration_s;
            let hints = Hints { corners: inner(water_path), narrows: &narrows };
            let SearchEnd { route, visited, gave_up, died_out } =
                Search::forward(passage, hints, steps, None, latest_unix_s).run();
            if let Some(route) = route {
                return Ok(Self { route, reached: visited, steps, scale, narrows });
            }
            if gave_up {
                return Err(RouteError::TooLong);
            }
            let looks = looks.get_or_insert_with(|| narrows_to_try(passage, water_path, &trip, effort));
            if let Some(next) = looks.pop() {
                narrows = next;
                continue;
            }
            if died_out {
                // Every step ended on land, and the wind may be too light for the steps near narrow water.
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

/// The narrow places for the next looks, the last one first. A boat only needs short steps where it has to beat.
/// On a long way the others made a full search up to 3 times slower, so they come after that. A quick one is
/// fast enough with all of them. With limits the boat can take another way than the wind asks for, and then
/// all count at once too.
fn narrows_to_try(
    passage: &Passage,
    water_path: &[Position],
    trip: &Trip,
    effort: Effort,
) -> Vec<Vec<NarrowPlace>> {
    let all = narrow_places(passage.barriers, water_path);
    if all.is_empty() {
        return Vec::new();
    }
    if all.len() <= FEW_NARROWS || effort == Effort::Quick || passage.limits.are_set() {
        return vec![all];
    }
    let upwind: Vec<NarrowPlace> =
        all.iter().copied().filter(|place| is_upwind(passage, place, trip)).collect();
    let is_any_left_out = !upwind.is_empty() && upwind.len() < all.len();
    if is_any_left_out { vec![all, upwind] } else { vec![all] }
}

/// Whether the boat has to beat here, or nearly, in the wind at about the time when it comes by.
fn is_upwind(passage: &Passage, place: &NarrowPlace, trip: &Trip) -> bool {
    let sailed_nm = distance_nm(passage.start, place.position);
    let share = sailed_nm / (sailed_nm + distance_nm(place.position, passage.finish));
    let time_unix_s = passage.departure_unix_s + share * trip.duration_s;
    Conditions::at(passage, place.position, time_unix_s).is_none_or(|here| {
        let (_, angle_deg) = here.wind_angle(place.course_deg);
        angle_deg < here.speeds.best_upwind_deg + NEARLY_UPWIND_DEG
    })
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
    use crate::sphere::NM_PER_DEGREE;
    use crate::wind::Wind;

    const PLACE: Position = Position { lat_deg: 0.0, lon_deg: 0.0 };

    struct Sea;

    impl WindField for Sea {
        fn wind(&self, _: Position, _: f64) -> Option<Wind> {
            Some(Wind { speed_kn: 10.0, from_deg: 0.0, gust_kn: None })
        }

        fn end_unix_s(&self) -> f64 {
            f64::INFINITY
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

    fn boat(crew_share: f64, engine_kn: f64) -> Boat {
        let row = |wind_kn| WindRow {
            wind_kn,
            speeds: vec![(45.0, 5.0), (90.0, 8.0), (150.0, 6.0)],
            no_sails_deg: Vec::new(),
        };
        Boat {
            speeds: BoatSpeeds::new(vec![row(8.0), row(12.0)]).unwrap().times(crew_share).unwrap(),
            tack_cost_s: 0.0,
            gybe_cost_s: 0.0,
            wave_drag: None,
            sails: None,
            motoring: Some(Motoring { below_kn: 1.0, speed_kn: engine_kn }),
        }
    }

    fn passage<'a>(boat: &'a Boat, land: &'a Land, finish: Position) -> Passage<'a> {
        Passage {
            start: PLACE,
            finish,
            departure_unix_s: 0.0,
            boat,
            wind: &Sea,
            current: Some(&Sea),
            waves: None,
            barriers: Barriers { land, closed: &[] },
            limits: &Limits::NONE,
            tack: None,
            sails: None,
            band: None,
        }
    }

    /// If this were too low, the search would throw away places that it can still finish from.
    #[test]
    fn the_top_speed_counts_the_crew_the_engine_and_the_current() {
        let top_kn = |crew_share: f64, engine_kn: f64| {
            passage(&boat(crew_share, engine_kn), &Land::default(), PLACE).fastest_over_ground_kn()
        };
        assert!((top_kn(1.0, 5.0) - 10.0).abs() < 0.05);
        assert!((top_kn(1.5, 5.0) - 14.0).abs() < 0.05);
        assert!((top_kn(1.0, 9.0) - 11.0).abs() < 1e-9);
    }

    /// A canal of 0.2 miles leads east and then 3 miles north, into the wind. A long one has many narrow places,
    /// and then the first look only takes short steps in the part to the north. In a short one it takes them all.
    #[test]
    fn a_long_canal_needs_short_steps_only_where_it_leads_upwind() {
        let miles = |north_nm: f64, east_nm: f64| Position {
            lat_deg: north_nm / NM_PER_DEGREE,
            lon_deg: east_nm / NM_PER_DEGREE,
        };
        let block = |south: f64, north: f64, west: f64, east: f64| {
            vec![miles(south, west), miles(south, east), miles(north, east), miles(north, west)]
        };
        for (east_nm, looks) in [(30.0, 2), (0.5, 1)] {
            let banks = [
                block(0.1, 4.0, -1.0, east_nm - 0.1),
                block(-1.0, -0.1, -1.0, east_nm + 1.0),
                block(-0.1, 4.0, east_nm + 0.1, east_nm + 1.0),
            ];
            let (land, boat) = (Land::new(banks.to_vec()), boat(1.0, 5.0));
            let way = [PLACE, miles(0.0, east_nm), miles(3.0, east_nm)];
            let trip = Trip { usual_kn: 5.0, duration_s: 6.0 * HOUR_S };
            let tries = narrows_to_try(&passage(&boat, &land, way[2]), &way, &trip, Effort::Full);
            assert_eq!(tries.len(), looks);
            let leads_east = |place: &NarrowPlace| place.course_deg > 45.0;
            assert!(tries[0].iter().any(leads_east));
            assert_eq!(tries[looks - 1].iter().any(leads_east), looks == 1);
        }
    }
}
