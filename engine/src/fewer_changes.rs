//! Leaves out the corners of a route that are not worth their changes of sails.
//!
//! The search does not know what a change costs. With the sails as part of each point there would be
//! several times as many, and with the time alone it put off every change and lost more than that. So
//! where one set is best a bit higher and another a bit lower than the way goes, it zigzags between
//! both. Here the boat may skip corners of the route and sail straight, if it then arrives sooner with
//! all turns and changes counted.

use crate::motion::{Conditions, Course, Motion};
use crate::route::{Passage, Route, RoutePoint, Tack};
use crate::sails::SailSet;
use crate::sphere::{FlatSea, Position, length};
use crate::water_path::next_place;

/// A straight leg takes the place of at most this many legs of the search.
const MOST_LEGS: usize = 16;
/// The weather on a straight leg is looked up this many times for each leg that it takes the place of,
/// as often as the search does. With once, legs won that only looked fast. The boat then came late
/// more often, and planning the rest again takes up to as long as a whole search.
const LOOKS_PER_LEG: usize = 3;
const HOUR_S: f64 = 3600.0;

/// The soonest way to be at a point of the route with some sails and on some tack.
#[derive(Clone, Copy)]
struct Arrival {
    time_unix_s: f64,
    /// Nothing until the boat has sailed.
    sails: Option<SailSet>,
    tack: Tack,
    /// The point where its last leg starts, and which of the arrivals there it comes from.
    from: (usize, usize),
}

pub(crate) fn with_sail_changes(route: Route, passage: &Passage) -> Route {
    let Some(&first) = route.points.first().filter(|_| passage.boat.sails.is_some()) else { return route };
    let start = Arrival {
        time_unix_s: first.time_unix_s,
        sails: passage.sails,
        tack: passage.tack.unwrap_or(first.tack),
        from: (0, 0),
    };
    let mut arrivals = vec![vec![start]];
    for to in 1..route.points.len() {
        let mut here: Vec<Arrival> = Vec::new();
        for (from, starts) in arrivals.iter().enumerate().skip(to.saturating_sub(MOST_LEGS)) {
            // The search has checked its own legs. For the others that is only done where it matters.
            let mut is_open = (to - from == 1).then_some(true);
            for (number, arrival) in starts.iter().enumerate() {
                let Some(end) = Leg { passage, route: &route, from, to, start: *arrival }.sail() else {
                    continue;
                };
                let end = Arrival { from: (from, number), ..end };
                let same = here.iter().position(|other| (other.sails, other.tack) == (end.sails, end.tack));
                if same.is_some_and(|same| here[same].time_unix_s <= end.time_unix_s) {
                    continue;
                }
                let ends = [from, to].map(|number| route.points[number].position);
                if !*is_open.get_or_insert_with(|| !passage.is_left(ends[0], ends[1])) {
                    break;
                }
                match same {
                    Some(same) => here[same] = end,
                    None => here.push(end),
                }
            }
        }
        arrivals.push(here);
    }
    let points = kept_points(&route, &arrivals);
    Route { points, ..route }
}

/// Follows the soonest arrival back to the start.
fn kept_points(route: &Route, arrivals: &[Vec<Arrival>]) -> Vec<RoutePoint> {
    let mut points = Vec::new();
    let mut place = arrivals.len() - 1;
    let soonest =
        arrivals[place].iter().enumerate().min_by(|a, b| a.1.time_unix_s.total_cmp(&b.1.time_unix_s));
    let mut number = soonest.map_or(0, |(number, _)| number);
    while place > 0 {
        let Arrival { time_unix_s, tack, from, .. } = arrivals[place][number];
        points.push(RoutePoint { position: route.points[place].position, time_unix_s, tack });
        (place, number) = from;
    }
    // The first point has the tack of the first leg.
    let tack = points.last().map_or(route.points[0].tack, |point| point.tack);
    points.push(RoutePoint { tack, ..route.points[0] });
    points.reverse();
    points
}

struct Leg<'a> {
    passage: &'a Passage<'a>,
    route: &'a Route,
    from: usize,
    to: usize,
    start: Arrival,
}

impl Leg<'_> {
    fn sail(&self) -> Option<Arrival> {
        if self.to - self.from == 1 { Some(self.as_planned()) } else { self.straight() }
    }

    /// One leg of the search. It takes as long as there, and a change of sails comes on top.
    fn as_planned(&self) -> Arrival {
        let Self { passage, start, .. } = *self;
        let (from, to) = (self.route.points[self.from], self.route.points[self.to]);
        let last_tack = if self.from == 0 { passage.tack.unwrap_or(from.tack) } else { from.tack };
        let planned_s = to.time_unix_s - from.time_unix_s;
        let sea = FlatSea::around(from.position);
        let way = sea.way_to(&FlatSea::around(to.position));
        let halfway = sea.offset(way[0] / 2.0, way[1] / 2.0);
        let mut end = Arrival { time_unix_s: start.time_unix_s + planned_s, tack: to.tack, ..start };
        // In a calm or a strong current the boat may not sail straight along the leg, and then it
        // keeps the sails that are up.
        let motion = self.conditions(halfway, start.time_unix_s + planned_s / 2.0).and_then(|there| {
            let motion = there.motion(Course::Track { bearing_deg: way[0].atan2(way[1]).to_degrees() })?;
            Some((there, motion))
        });
        let Some((there, motion)) = motion else { return end };
        let motion = Motion { tack: to.tack, ..motion };
        end.time_unix_s +=
            motion.turning_s(passage.boat, start.tack) - motion.turning_s(passage.boat, last_tack);
        let (sails, change_s) = there.sails_for(motion, start.sails);
        end.time_unix_s += change_s;
        Arrival { sails, ..end }
    }

    /// Straight past the points between. Nothing if the boat cannot sail like that on one tack.
    fn straight(&self) -> Option<Arrival> {
        let Self { passage, start, .. } = *self;
        let sea = FlatSea::around(self.route.points[self.from].position);
        let way = sea.way_to(&FlatSea::around(self.route.points[self.to].position));
        let course = Course::Track { bearing_deg: way[0].atan2(way[1]).to_degrees() };
        let pieces = LOOKS_PER_LEG * (self.to - self.from);
        let piece_nm = length(way) / pieces as f64;
        let mut end = start;
        let mut piece_s = 0.0;
        for piece in 0..pieces {
            let share = (piece as f64 + 0.5) / pieces as f64;
            let place = sea.offset(way[0] * share, way[1] * share);
            let there = self.conditions(place, end.time_unix_s + piece_s / 2.0)?;
            let motion = there.motion(course)?;
            if piece > 0 && motion.tack != end.tack {
                return None;
            }
            let (sails, change_s) = there.sails_for(motion, end.sails);
            end.time_unix_s += motion.turning_s(passage.boat, end.tack) + change_s;
            (end.tack, end.sails) = (motion.tack, sails);
            piece_s = piece_nm / length([motion.east_kn, motion.north_kn]) * HOUR_S;
            end.time_unix_s += piece_s;
        }
        end.time_unix_s.is_finite().then_some(end)
    }

    fn conditions(&self, place: Position, time_unix_s: f64) -> Option<Conditions<'_>> {
        let Passage { barriers, finish, .. } = *self.passage;
        let there = Conditions::at(self.passage, place, time_unix_s)?;
        if self.passage.boat.motoring.is_none() {
            return Some(there);
        }
        Some(there.towards(place, next_place(barriers, &self.route.corners, finish, place)))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::boat::{Boat, BoatSpeeds, WindRow};
    use crate::conditions::WindField;
    use crate::land::{Barriers, Land};
    use crate::limits::Limits;
    use crate::wind::Wind;

    /// 60 degrees over one side of a boat that goes north. If it shifts, it comes over the other side north of the equator.
    struct Shift(bool);

    impl WindField for Shift {
        fn wind(&self, place: Position, _: f64) -> Option<Wind> {
            let from_deg = if self.0 && place.lat_deg > 0.0 { 60.0 } else { 300.0 };
            Some(Wind { speed_kn: 10.0, from_deg, gust_kn: None })
        }

        fn end_unix_s(&self) -> f64 {
            f64::INFINITY
        }
    }

    /// A leg has one tack for the simulator to hold. 12 miles north at 6 knots take 2 hours.
    #[test]
    fn a_straight_leg_is_sailed_on_one_tack() {
        let row = |wind_kn| {
            let speeds = vec![(45.0, 5.0), (60.0, 6.0), (150.0, 6.0)];
            WindRow { wind_kn, speeds, no_sails_deg: Vec::new() }
        };
        let speeds = BoatSpeeds::new(vec![row(10.0), row(12.0)]);
        let boat = Boat {
            speeds: speeds.unwrap(),
            tack_cost_s: 0.0,
            gybe_cost_s: 0.0,
            wave_drag: None,
            sails: None,
            motoring: None,
        };
        let land = Land::default();
        let points = [-0.1, 0.0, 0.1].map(|lat_deg| RoutePoint {
            position: Position { lat_deg, lon_deg: 0.0 },
            time_unix_s: 0.0,
            tack: Tack::Port,
        });
        let route = Route { points: points.to_vec(), corners: Vec::new() };
        let arrives_s = |has_shift| {
            let passage = Passage {
                start: points[0].position,
                finish: points[2].position,
                departure_unix_s: 0.0,
                boat: &boat,
                wind: &Shift(has_shift),
                current: None,
                waves: None,
                barriers: Barriers { land: &land, closed: &[] },
                limits: &Limits::NONE,
                tack: None,
                sails: None,
                band: None,
            };
            let start = Arrival { time_unix_s: 0.0, sails: None, tack: Tack::Port, from: (0, 0) };
            let leg = Leg { passage: &passage, route: &route, from: 0, to: 2, start };
            leg.sail().map(|end| end.time_unix_s)
        };
        assert!((arrives_s(false).unwrap() - 2.0 * HOUR_S).abs() < 10.0);
        assert!(arrives_s(true).is_none());
    }
}
