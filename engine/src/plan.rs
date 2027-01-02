//! Plans a route and sails it, to see that it keeps clear of land and inside the limits.
//!
//! The simulator tacks and turns at slightly other places and times than the search. So a
//! route that is fine for the search can still go past a limit when it is sailed. Then the
//! search has to look again.

use thiserror::Error;

use crate::boat::Boat;
use crate::limits::Limits;
use crate::route::{Effort, Passage, Route, RouteError, find_route_with};
use crate::simulator::{SailError, SailedRoute, sail_while_there_is_wind};
use crate::sphere::Position;

/// The search keeps this share of each limit. If the sailed route still breaks one, it
/// tries again with the next share. A smaller share than needed can cost hours.
const LIMIT_SHARES: [f64; 4] = [1.0, 0.99, 0.95, 0.85];
/// If no route fits, the search goes this far past the limits.
const LOOSER_SHARES: [f64; 5] = [1.1, 1.25, 1.5, 2.0, 3.0];

/// A boat that is off the time of the search by this share of the whole passage plans the rest
/// again. A plan is only worth showing if the boat can sail it to within 1 percent.
const LATE_SHARE: f64 = 0.01;
/// A boat that is this many times later than that at the end of a leg got stuck on it, as beside land.
/// Nobody would hold on until the end of the leg then.
const STUCK_SHARE: f64 = 2.0;
/// Closer to the finish than this share of the passage a new plan gains next to nothing. With 0.1 some
/// passages took up to 2 percent longer. docs/ROUTING.md has the numbers.
const WORTH_PLANNING_SHARE: f64 = 0.02;
/// The rest is planned again at most this many times. More never helped, and each time takes as
/// long as a search.
const MOST_NEW_PLANS: usize = 10;
/// New plans in a row that gain nothing before the boat keeps the best one. Off Florida the second one got
/// boats clear of land that the first had not. More than this never helped.
const MOST_WITHOUT_GAIN: usize = 1;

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

#[derive(Clone)]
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
/// looks for a better way on from where it is. The next way on can go wrong as well and need another one, so
/// the first that gains nothing is not the end.
fn plan_with(passage: &Passage, effort: Effort, limits: &Limits) -> Result<Plan, PlanError> {
    let mut rest = Passage { limits, ..*passage };
    let mut sailed = Plan::nothing_sailed(passage.departure_unix_s);
    let mut next = find_and_sail(&rest, effort)?;
    let mut best: Option<Plan> = None;
    let mut without_gain = 0;
    for new_plans in 0..=MOST_NEW_PLANS {
        // With limits a slower way on can be the safer one.
        let is_better = |plan: &Plan| {
            limits.are_set()
                || best.as_ref().is_none_or(|best| plan.touches_and_finish() < best.touches_and_finish())
        };
        match next.end.is_ok().then(|| sailed.with(&next, passage)).filter(is_better) {
            Some(plan) => (best, without_gain) = (Some(plan), 0),
            None => without_gain += 1,
        }
        if new_plans == MOST_NEW_PLANS || (best.is_some() && without_gain > MOST_WITHOUT_GAIN) {
            break;
        }
        let Some((leg, point)) = next.trouble_at(&rest, passage.departure_unix_s) else { break };
        let here = next.sailed.points[point];
        rest.start = here.position;
        rest.departure_unix_s = here.time_unix_s;
        rest.tack = here.tack_to_keep();
        rest.sails = here.sails;
        let Ok(way_on) = find_and_sail(&rest, effort) else { break };
        let (route, track) = std::mem::replace(&mut next, way_on).cut_at(leg, point);
        sailed.add_sailed(route, track);
    }
    best.ok_or(PlanError::Sail(SailError::ForecastEnds))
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
    /// The leg on which the rest should be planned again, and the number of the point where the boat is
    /// then. Nothing if all goes as planned, or if there is not much left to sail.
    fn trouble_at(&self, passage: &Passage, departure_unix_s: f64) -> Option<(usize, usize)> {
        let late = self.late_at(passage, departure_unix_s);
        // With the start right at the shore a new plan would begin in the same way.
        let touch = self.first_touch(passage).filter(|&point| point > 0);
        let touch = touch.map(|point| (self.leg_of(point), point));
        late.into_iter().chain(touch).min_by_key(|&(_, point)| point)
    }

    /// The number of the last point before the boat touches land or a closed area.
    fn first_touch(&self, passage: &Passage) -> Option<usize> {
        let legs = self.sailed.points.windows(2);
        legs.into_iter().position(|leg| passage.barriers.is_crossed(leg[0].position, leg[1].position))
    }

    fn leg_of(&self, point: usize) -> usize {
        self.sailed.leg_ends.iter().take_while(|&&end| end < point).count()
    }

    /// Where the boat is far from the time of the search. For a boat that arrives this is the first leg at
    /// whose end it is. If it loses a lot on that leg it is stuck, and the place is where that begins. A boat
    /// that does not arrive has to turn off sooner, where it was still on time.
    fn late_at(&self, passage: &Passage, departure_unix_s: f64) -> Option<(usize, usize)> {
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
                on_time = Some((leg, next_point));
                continue;
            }
            if end.is_err() {
                return on_time.or(Some((leg, next_point)));
            }
            let is_stuck = here.time_unix_s > planned.time_unix_s + STUCK_SHARE * most_s;
            let is_late = |point: &usize| sailed.points[*point].time_unix_s > planned.time_unix_s + most_s;
            let first = if leg == 0 { 0 } else { sailed.leg_ends[leg - 1] };
            let point = (first..next_point).find(is_late).filter(|_| is_stuck).unwrap_or(next_point);
            let left_s = sailed.finish_unix_s - sailed.points[point].time_unix_s;
            return (left_s > WORTH_PLANNING_SHARE * whole_s).then_some((leg, point));
        }
        on_time.filter(|_| end.is_err())
    }

    fn cut_at(self, leg: usize, point: usize) -> (Route, SailedRoute) {
        let Self { mut route, mut sailed, .. } = self;
        route.points.truncate(leg + 2);
        sailed.points.truncate(point + 1);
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

    /// The whole plan if the boat holds on to the end of this attempt.
    fn with(&self, rest: &Attempt, passage: &Passage) -> Self {
        let mut whole = self.clone();
        whole.add_sailed(rest.route.clone(), rest.sailed.clone());
        whole.touches = whole.sailed.touches(passage.barriers);
        whole
    }

    /// Land is worse than any delay.
    fn touches_and_finish(&self) -> (bool, f64) {
        (!self.touches.is_empty(), self.sailed.finish_unix_s)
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
    use crate::simulator::SailedPoint;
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

    const PLACE: Position = Position { lat_deg: 0.0, lon_deg: 0.0 };

    /// The number of a leg and the hour at which the rest is planned again. The search has a leg for each
    /// hour. The boat is at these places at these hours, and a leg ends at the points with these numbers.
    fn turns_off(
        land: &Land,
        legs: usize,
        sailed: &[(f64, Position)],
        leg_ends: &[usize],
        end: Result<(), SailError>,
    ) -> Option<(usize, f64)> {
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
        let passage = Passage {
            start: PLACE,
            finish: PLACE,
            departure_unix_s: 0.0,
            boat: &boat,
            wind: &SteadyWind,
            current: None,
            waves: None,
            barriers: Barriers { land, closed: &[] },
            limits: &Limits::NONE,
            tack: None,
            sails: None,
            band: None,
        };
        let planned =
            |hour| RoutePoint { position: PLACE, time_unix_s: hour as f64 * HOUR_S, tack: Tack::Port };
        let points: Vec<SailedPoint> = sailed
            .iter()
            .map(|&(hour, position)| SailedPoint {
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
            })
            .collect();
        let attempt = Attempt {
            route: Route { points: (0..=legs).map(planned).collect(), corners: Vec::new() },
            sailed: SailedRoute {
                finish_unix_s: points[points.len() - 1].time_unix_s,
                points,
                departure_unix_s: 0.0,
                leg_ends: leg_ends.to_vec(),
            },
            end,
        };
        let hour = |point: usize| attempt.sailed.points[point].time_unix_s / HOUR_S;
        attempt.trouble_at(&passage, 0.0).map(|(leg, point)| (leg, hour(point)))
    }

    /// The search has a leg for each of 4 hours. The boat is on time after 2 of them, 1 hour late after
    /// the third and still 1 hour late at the end. If the forecast ends first, it has to turn off while
    /// it is on time, or it would be where it is too late already.
    #[test]
    fn a_boat_that_does_not_arrive_turns_off_where_it_was_still_on_time() {
        let sailed = [0.0, 1.0, 2.0, 4.0, 5.0].map(|hour| (hour, PLACE));
        let turns_off = |end| turns_off(&Land::default(), 4, &sailed, &[1, 2, 3, 4], end);
        assert_eq!(turns_off(Err(SailError::ForecastEnds)), Some((1, 2.0)));
        assert_eq!(turns_off(Ok(())), Some((2, 4.0)));
    }

    /// The third leg should end after 3 hours and takes until 9. At 1 percent of 10 hours, 6 minutes, the boat
    /// is late for the first time at 3.2 hours. It does not hold on for the rest of the 6 hours.
    #[test]
    fn a_boat_that_is_stuck_on_a_leg_does_not_wait_for_its_end() {
        let sailed = [0.0, 1.0, 2.0, 2.9, 3.05, 3.2, 5.0, 9.0, 10.0].map(|hour| (hour, PLACE));
        assert_eq!(turns_off(&Land::default(), 4, &sailed, &[1, 2, 7, 8], Ok(())), Some((2, 3.2)));
    }

    /// The boat is never late, but it crosses a spit between 2.2 and 2.4 hours.
    #[test]
    fn a_boat_that_would_touch_land_turns_off_before_it() {
        let east = |minutes: f64| Position { lon_deg: minutes / 60.0, ..PLACE };
        let corner = |lat_deg: f64, minutes: f64| Position { lat_deg, ..east(minutes) };
        let spit = vec![corner(-1.0, 2.25), corner(1.0, 2.25), corner(1.0, 2.35), corner(-1.0, 2.35)];
        let sailed = [0.0, 1.0, 2.0, 2.2, 2.4, 3.0, 4.0].map(|hour| (hour, east(hour)));
        let turns_off = |land| turns_off(&land, 4, &sailed, &[1, 2, 5, 6], Ok(()));
        assert_eq!(turns_off(Land::new(vec![spit])), Some((2, 2.2)));
        assert_eq!(turns_off(Land::default()), None);
    }
}
