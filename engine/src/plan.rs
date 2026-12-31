//! Plans a route and sails it, to see that it keeps clear of land and inside the limits.
//!
//! The simulator tacks and turns at slightly other places and times than the search. So a
//! route that is fine for the search can still go past a limit when it is sailed. Then the
//! search has to look again.

use thiserror::Error;

use crate::boat::Boat;
use crate::limits::Limits;
use crate::route::{Effort, Passage, Route, RouteError, find_route_with};
use crate::simulator::{SailError, SailedPoint, SailedRoute, sail_while_there_is_wind};
use crate::sphere::Position;

/// The search keeps this share of each limit. If the sailed route still breaks one, it
/// tries again with the next share. A smaller share than needed can cost hours.
const LIMIT_SHARES: [f64; 4] = [1.0, 0.99, 0.95, 0.85];
/// If no route fits, the search goes this far past the limits.
const LOOSER_SHARES: [f64; 5] = [1.1, 1.25, 1.5, 2.0, 3.0];

/// A boat that is off the time of the search by this share of the whole passage plans the rest
/// again. A plan is only worth showing if the boat can sail it to within 1 percent.
const LATE_SHARE: f64 = 0.01;
/// Closer to the finish than this share of the passage a new plan gains next to nothing. With 0.1 some
/// passages took up to 2 percent longer. docs/ROUTING.md has the numbers.
const WORTH_PLANNING_SHARE: f64 = 0.02;
/// The rest is planned again at most this many times. More never helped, and each time takes as
/// long as a search.
const MOST_NEW_PLANS: usize = 10;

#[derive(Debug, Error)]
pub enum PlanError {
    #[error(transparent)]
    Route(#[from] RouteError),
    #[error(transparent)]
    Sail(#[from] SailError),
    #[error("leg {number}: {error}")]
    Leg { number: usize, error: Box<PlanError> },
    #[error("mark {number} has no water to pass on that side")]
    NoWaterAtMark { number: usize },
    #[error("mark {number} is in the same place as the {other}, so it cannot be left to one side")]
    MarkInSamePlace { number: usize, other: &'static str },
}

pub struct Plan {
    pub route: Route,
    pub sailed: SailedRoute,
    /// Where the sailed route touches land or a closed area, because the boat had no heading
    /// left that keeps clear. The caller has to say so.
    pub touches: Vec<Position>,
    /// For each mark of the course, the point of the sailed track at which it has been passed.
    pub marks: Vec<usize>,
    /// The marks that the boat still leaves on the wrong side, counted from 0 in the order of the
    /// course. The caller has to say so.
    pub wrong_side: Vec<usize>,
}

/// The fastest route inside the limits. If the search finds none, the limits are raised together
/// until there is one. `SailedRoute::broken_limits` tells what that route breaks.
///
/// The boat keeps off headings for which it has no sails. If there is no way like that, or only one
/// that touches land, it sails on them all the same, and `SailedRoute::without_sails` tells where.
pub fn plan(passage: &Passage, effort: Effort) -> Result<Plan, PlanError> {
    let plan = plan_within_limits(passage, effort);
    let Some(speeds) = passage.boat.speeds.across_gaps() else { return plan };
    if plan.as_ref().is_ok_and(|plan| plan.touches.is_empty()) {
        return plan;
    }
    let boat = Boat { speeds, ..passage.boat.clone() };
    across_if_better(plan, plan_within_limits(&Passage { boat: &boat, ..*passage }, effort))
}

/// The plan of a boat that sails without the right sails is only better if the other one fails or touches
/// land, and it does not touch land itself.
fn across_if_better(
    plan: Result<Plan, PlanError>,
    across: Result<Plan, PlanError>,
) -> Result<Plan, PlanError> {
    match across {
        Ok(across) if plan.is_err() || across.touches.is_empty() => Ok(across),
        _ => plan,
    }
}

fn plan_within_limits(passage: &Passage, effort: Effort) -> Result<Plan, PlanError> {
    let keeps_limits = |plan: &Plan| plan.sailed.broken_limits(passage.limits).is_empty();
    // Most days the fastest route of all meets no limit.
    let fastest = plan_with(passage, effort, &Limits::NONE)?;
    if keeps_limits(&fastest) {
        return Ok(fastest);
    }
    let mut closest = None;
    for share in LIMIT_SHARES {
        let Ok(plan) = plan_with(passage, effort, &passage.limits.times(share)) else { break };
        if keeps_limits(&plan) {
            return Ok(plan);
        }
        closest.get_or_insert(plan);
    }
    if let Some(plan) = closest {
        return Ok(plan);
    }
    let looser =
        LOOSER_SHARES.iter().find_map(|&share| plan_with(passage, effort, &passage.limits.times(share)).ok());
    Ok(looser.unwrap_or(fastest))
}

/// Finds a route and sails it. The wind on the way can change so fast that the boat falls behind
/// the search, and then it meets another wind than the route was made for. As a crew would do, it
/// looks for a better way on from where it is.
fn plan_with(passage: &Passage, effort: Effort, limits: &Limits) -> Result<Plan, PlanError> {
    let mut rest = Passage { limits, ..*passage };
    let mut plan = Plan::nothing_sailed(passage.departure_unix_s);
    let mut next = find_and_sail(&rest, effort)?;
    for _ in 0..MOST_NEW_PLANS {
        let Some((leg, here)) = next.late_at(&rest, passage.departure_unix_s) else { break };
        rest.start = here.position;
        rest.departure_unix_s = here.time_unix_s;
        rest.tack = here.tack_to_keep();
        rest.sails = here.sails;
        let Ok(way_on) = find_and_sail(&rest, effort) else { break };
        let is_better = match (&next.end, &way_on.end) {
            // With limits a slower way on can be the safer one.
            (Ok(()), Ok(())) => limits.are_set() || way_on.sailed.finish_unix_s < next.sailed.finish_unix_s,
            // A boat that does not arrive has nothing to lose.
            (arrives, _) => arrives.is_err(),
        };
        if !is_better {
            break;
        }
        let (route, sailed) = std::mem::replace(&mut next, way_on).cut_after(leg);
        plan.add_sailed(route, sailed);
    }
    next.end?;
    plan.add_sailed(next.route, next.sailed);
    plan.touches = plan.sailed.touches(passage.barriers);
    Ok(plan)
}

/// A route of the search and how it went.
struct Attempt {
    route: Route,
    sailed: SailedRoute,
    /// Whether the boat arrives before the forecast ends.
    end: Result<(), SailError>,
}

fn find_and_sail(passage: &Passage, effort: Effort) -> Result<Attempt, PlanError> {
    let route = find_route_with(passage, effort)?;
    let (sailed, end) = sail_while_there_is_wind(passage, &route);
    Ok(Attempt { route, sailed, end })
}

impl Attempt {
    /// The leg after which the rest should be planned again, and where the boat is then. For a boat
    /// that arrives this is the first one at whose end it is far from the time of the search. One that
    /// does not arrive has to turn off sooner, where it was still on time. Nothing if the boat stays
    /// on time, or if there is not much left to sail.
    fn late_at(&self, passage: &Passage, departure_unix_s: f64) -> Option<(usize, SailedPoint)> {
        let Self { route, sailed, end } = self;
        let whole_s = sailed.finish_unix_s - departure_unix_s;
        let most_s = LATE_SHARE * whole_s + passage.boat.tack_cost_s + passage.boat.gybe_cost_s;
        let mut on_time = None;
        for (leg, (&next_point, planned)) in sailed.leg_ends.iter().zip(&route.points[1..]).enumerate() {
            let Some(&here) = sailed.points.get(next_point) else { break };
            // From the same place at the same time the next plan would be the same again. In a calm
            // a boat can be at the end of its first leg at once.
            if here.time_unix_s <= passage.departure_unix_s + most_s {
                continue;
            }
            if (here.time_unix_s - planned.time_unix_s).abs() <= most_s {
                on_time = Some((leg, here));
                continue;
            }
            let late = Some((leg, here));
            if end.is_err() {
                return on_time.or(late);
            }
            let is_far = sailed.finish_unix_s - here.time_unix_s > WORTH_PLANNING_SHARE * whole_s;
            return late.filter(|_| is_far);
        }
        on_time.filter(|_| end.is_err())
    }

    fn cut_after(self, leg: usize) -> (Route, SailedRoute) {
        let Self { mut route, mut sailed, .. } = self;
        route.points.truncate(leg + 2);
        // The point after the leg is where the boat is when it ends.
        sailed.points.truncate(sailed.leg_ends[leg] + 1);
        sailed.finish_unix_s = sailed.points.last().map_or(sailed.finish_unix_s, |point| point.time_unix_s);
        (route, sailed)
    }
}

impl Plan {
    pub(crate) fn nothing_sailed(departure_unix_s: f64) -> Self {
        Self {
            route: Route { points: Vec::new(), corners: Vec::new() },
            sailed: SailedRoute {
                points: Vec::new(),
                finish_unix_s: departure_unix_s,
                departure_unix_s,
                leg_ends: Vec::new(),
            },
            touches: Vec::new(),
            marks: Vec::new(),
            wrong_side: Vec::new(),
        }
    }

    /// Adds the next part. Where one part ends the next one starts, so that point is left out once.
    pub(crate) fn add_sailed(&mut self, route: Route, sailed: SailedRoute) {
        self.route.points.pop();
        self.route.points.extend(route.points);
        self.route.corners.extend(route.corners);
        self.sailed.points.pop();
        self.sailed.points.extend(sailed.points);
        self.sailed.finish_unix_s = sailed.finish_unix_s;
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::boat::{BoatSpeeds, WindRow};
    use crate::conditions::WindField;
    use crate::land::{Barriers, Land};
    use crate::route::{RoutePoint, Tack};
    use crate::wind::Wind;

    const HOUR_S: f64 = 3600.0;
    const WIND: Wind = Wind { speed_kn: 12.0, from_deg: 0.0, gust_kn: None };

    struct SteadyWind;

    impl WindField for SteadyWind {
        fn wind(&self, _: Position, _: f64) -> Option<Wind> {
            Some(WIND)
        }

        fn end_unix_s(&self) -> f64 {
            f64::INFINITY
        }
    }

    /// The plan touches land, or there is none. The one across the gap arrives after 200 seconds.
    #[test]
    fn a_plan_without_the_right_sails_has_to_be_clear_of_land() {
        let plan = |finish_unix_s, touches: &[Position]| {
            let mut plan = Plan::nothing_sailed(0.0);
            plan.sailed.finish_unix_s = finish_unix_s;
            plan.touches = touches.to_vec();
            Ok(plan)
        };
        let place = Position { lat_deg: 0.0, lon_deg: 0.0 };
        let stuck = || Err(PlanError::Route(RouteError::Stuck));
        for (plan, across, expected_s) in [
            (plan(100.0, &[place]), plan(200.0, &[]), 200.0),
            (plan(100.0, &[place]), plan(200.0, &[place]), 100.0),
            (plan(100.0, &[place]), stuck(), 100.0),
            (stuck(), plan(200.0, &[place]), 200.0),
        ] {
            assert_eq!(across_if_better(plan, across).unwrap().sailed.finish_unix_s, expected_s);
        }
        assert!(across_if_better(stuck(), stuck()).is_err());
    }

    /// The search has a leg for each of 4 hours. The boat is on time after 2 of them, 1 hour late after
    /// the third and still 1 hour late at the end. If the forecast ends first, it has to turn off while
    /// it is on time, or it would be where it is too late already.
    #[test]
    fn a_boat_that_does_not_arrive_turns_off_where_it_was_still_on_time() {
        let position = Position { lat_deg: 0.0, lon_deg: 0.0 };
        let row = |wind_kn| {
            let speeds = vec![(45.0, 5.0), (90.0, 8.0), (150.0, 6.0)];
            WindRow { wind_kn, speeds, no_sails_deg: Vec::new() }
        };
        let boat = Boat {
            speeds: BoatSpeeds::new(vec![row(8.0), row(12.0)]).unwrap(),
            tack_cost_s: 0.0,
            gybe_cost_s: 0.0,
            wave_drag: None,
            sails: None,
            motoring: None,
        };
        let land = Land::default();
        let passage = Passage {
            start: position,
            finish: position,
            departure_unix_s: 0.0,
            boat: &boat,
            wind: &SteadyWind,
            current: None,
            waves: None,
            barriers: Barriers { land: &land, closed: &[] },
            limits: &Limits::NONE,
            tack: None,
            sails: None,
            band: None,
        };
        let planned = |hour: f64| RoutePoint { position, time_unix_s: hour * HOUR_S, tack: Tack::Port };
        let sailed = |hour: f64| SailedPoint {
            position,
            time_unix_s: hour * HOUR_S,
            heading_deg: 90.0,
            speed_kn: 8.0,
            tack: Tack::Port,
            is_motoring: false,
            sails: None,
            has_no_sails: false,
            wind: WIND,
            current: None,
            waves: None,
        };
        let turns_off = |end| {
            let attempt = Attempt {
                route: Route { points: [0.0, 1.0, 2.0, 3.0, 4.0].map(planned).to_vec(), corners: Vec::new() },
                sailed: SailedRoute {
                    points: [0.0, 1.0, 2.0, 4.0, 5.0].map(sailed).to_vec(),
                    finish_unix_s: 5.0 * HOUR_S,
                    departure_unix_s: 0.0,
                    leg_ends: vec![1, 2, 3, 4],
                },
                end,
            };
            attempt.late_at(&passage, 0.0).map(|(leg, here)| (leg, here.time_unix_s / HOUR_S))
        };
        assert_eq!(turns_off(Err(SailError::ForecastEnds)), Some((1, 2.0)));
        assert_eq!(turns_off(Ok(())), Some((2, 4.0)));
    }
}
