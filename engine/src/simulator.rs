//! Sails a finished route minute by minute, to check the search.
//!
//! It shares the weather, the boat speeds and the distances with the search, but not
//! the way it sails. The search takes long steps and holds a wind angle. The simulator
//! takes short ones and steers for the next point of the route.

use thiserror::Error;

use crate::boat::{Boat, Motoring, PINCH_RANGE_DEG, SpeedsInWind};
use crate::conditions::{Current, WaterWind, Waves, wind_over_water};
use crate::land::Barriers;
use crate::limits::{BrokenLimit, Limits, UncheckedLimit};
use crate::route::{Passage, Route, RoutePoint, Tack};
use crate::sails::SailSet;
use crate::sphere::{
    FlatSea, Position, distance_nm, initial_bearing_deg, length, normalize_lon_deg, offset, places_between,
};
use crate::water_path::next_place;
use crate::wind::Wind;

const STEP_S: f64 = 60.0;
/// Steps between the headings to try when there is a rock ahead.
const CLEAR_STEP_DEG: i32 = 10;
/// In a bay a boat could look for clear water for ever. After this many times the planned
/// duration it sails on, and the plan says that the route touches land.
const LOOKOUT_SHARE: f64 = 1.2;
/// In a steady wind the values of the forecast still differ by this share, from rounding.
const ROUNDING_SHARE: f64 = 1e-9;
const HOUR_S: f64 = 3600.0;
/// Headings are tried in steps this fine when steering across a current.
const STEER_STEP_DEG: f64 = 0.25;
/// Close enough to the end of a leg to call it reached. About 10 meters.
const ARRIVED_NM: f64 = 0.005;
/// The boat only points higher than is best if land is this close to an end of the leg.
const PINCHING_NM: f64 = 0.1;
/// Near the finish the other tack has to be this much better before the boat turns.
const WORTH_TACKING: f64 = 1.02;

#[derive(Clone, Copy, Debug)]
pub struct SailedPoint {
    pub position: Position,
    pub time_unix_s: f64,
    pub heading_deg: f64,
    pub speed_kn: f64,
    /// The side the wind comes over, or the last one before the engine started.
    pub tack: Tack,
    /// The engine runs from here to the next point.
    pub is_motoring: bool,
    /// The sails that are up, or that were before the engine started. Nothing if the boat has no
    /// table of them.
    pub sails: Option<SailSet>,
    /// By the table of the boat the wind is too strong for any sails on this heading.
    pub has_no_sails: bool,
    pub wind: Wind,
    /// Nothing where the current or the waves are not known.
    pub current: Option<Current>,
    pub waves: Option<Waves>,
}

impl SailedPoint {
    /// The angle between the bow and where something comes from.
    fn off_bow_deg(&self, from_deg: f64) -> f64 {
        normalize_lon_deg(from_deg - self.heading_deg).abs()
    }

    /// The wind over the moving water, before the boat adds its own speed.
    fn wind_over_water(&self) -> WaterWind {
        wind_over_water(self.wind, self.current.unwrap_or_default())
    }

    /// The tack that costs nothing to go on with. Under engine that is either one.
    pub(crate) fn tack_to_keep(&self) -> Option<Tack> {
        (!self.is_motoring).then_some(self.tack)
    }

    /// From the bow to the wind over the water.
    pub fn wind_angle_deg(&self) -> f64 {
        self.off_bow_deg(self.wind_over_water().from_deg)
    }
}

/// Where the wind is strongest on a heading for which the boat has no sails.
#[derive(Clone, Copy, Debug)]
pub struct WithoutSails {
    pub position: Position,
    pub time_unix_s: f64,
    pub wind_kn: f64,
    /// When the boat first is on such a heading.
    pub first_time_unix_s: f64,
}

#[derive(Clone, Debug)]
pub struct SailedRoute {
    pub points: Vec<SailedPoint>,
    pub finish_unix_s: f64,
    pub(crate) departure_unix_s: f64,
    /// For each leg of the route, the number of the first point after it.
    pub(crate) leg_ends: Vec<usize>,
}

impl SailedRoute {
    pub fn duration_s(&self) -> f64 {
        self.finish_unix_s - self.departure_unix_s
    }

    /// Where the track crosses the edge of land or of a closed area.
    pub(crate) fn touches(&self, barriers: Barriers) -> Vec<Position> {
        let legs = self.points.windows(2).map(|leg| (leg[0].position, leg[1].position));
        legs.filter(|&(from, to)| barriers.is_crossed(from, to)).map(|(from, _)| from).collect()
    }

    /// The worst that the boat meets of each limit it goes past, in the order in which it first does.
    pub fn broken_limits(&self, limits: &Limits) -> Vec<BrokenLimit> {
        let mut broken: Vec<BrokenLimit> = Vec::new();
        for point in &self.points {
            let waves = point.waves.map(|waves| {
                let from_deg = (-waves.to_east).atan2(-waves.to_north).to_degrees();
                (waves, point.off_bow_deg(from_deg))
            });
            let on_heading = limits.broken_on_heading(point.wind.speed_kn, point.wind_angle_deg(), waves);
            for (limit, value, allowed) in limits.broken_here(point.wind, point.waves).chain(on_heading) {
                let SailedPoint { position, time_unix_s, .. } = *point;
                let now = BrokenLimit {
                    limit,
                    position,
                    time_unix_s,
                    value,
                    allowed,
                    first_time_unix_s: time_unix_s,
                };
                match broken.iter_mut().find(|earlier| earlier.limit == limit) {
                    Some(worst) if value > worst.value * (1.0 + ROUNDING_SHARE) => {
                        *worst = BrokenLimit { first_time_unix_s: worst.first_time_unix_s, ..now };
                    }
                    Some(_) => {}
                    None => broken.push(now),
                }
            }
        }
        broken
    }

    /// The strongest wind in which the boat sailed on a heading that it has no sails for. Nothing if
    /// it never had to.
    pub fn without_sails(&self) -> Option<WithoutSails> {
        let mut points = self.points.iter().filter(|point| point.has_no_sails);
        let first = points.next()?;
        let worst = points.fold(first, |a, b| if b.wind.speed_kn > a.wind.speed_kn { b } else { a });
        Some(WithoutSails {
            position: worst.position,
            time_unix_s: worst.time_unix_s,
            wind_kn: worst.wind.speed_kn,
            first_time_unix_s: first.time_unix_s,
        })
    }

    /// The first place where each limit could not be checked, in the order of the route.
    pub fn unchecked_limits(&self, limits: &Limits) -> Vec<UncheckedLimit> {
        let mut unchecked: Vec<UncheckedLimit> = Vec::new();
        for &SailedPoint { position, time_unix_s, wind, waves, .. } in &self.points {
            for limit in limits.unchecked(wind, waves) {
                if unchecked.iter().all(|earlier| earlier.limit != limit) {
                    unchecked.push(UncheckedLimit { limit, position, time_unix_s });
                }
            }
        }
        unchecked
    }
}

#[derive(Clone, Copy, Debug, Error, PartialEq, Eq)]
pub enum SailError {
    #[error("the forecast ends before the boat has sailed the route")]
    ForecastEnds,
}

pub fn sail(passage: &Passage, route: &Route) -> Result<SailedRoute, SailError> {
    let (sailed, end) = sail_while_there_is_wind(passage, route);
    end.map(|()| sailed)
}

/// Also gives the track of a boat that does not arrive before the forecast ends.
pub(crate) fn sail_while_there_is_wind(
    passage: &Passage,
    route: &Route,
) -> (SailedRoute, Result<(), SailError>) {
    let mut boat = BoatUnderWay {
        passage,
        position: passage.start,
        time_unix_s: passage.departure_unix_s,
        tack: passage.tack.unwrap_or(route.points[0].tack),
        sails: passage.sails,
        next_place: passage.finish,
        pinching: Pinching { tack: route.points[0].tack, deg: 0.0 },
        points: Vec::new(),
        lookout_until_unix_s: passage.departure_unix_s + LOOKOUT_SHARE * route.duration_s(),
    };
    let mut leg_ends = Vec::with_capacity(route.points.len());
    let end = boat.sail_legs(route, &mut leg_ends);
    let sailed = SailedRoute {
        points: boat.points,
        finish_unix_s: boat.time_unix_s,
        departure_unix_s: passage.departure_unix_s,
        leg_ends,
    };
    (sailed, end)
}

struct BoatUnderWay<'a> {
    passage: &'a Passage<'a>,
    position: Position,
    time_unix_s: f64,
    tack: Tack,
    sails: Option<SailSet>,
    /// Where the crew wants to go. Its engine depends on that.
    next_place: Position,
    pinching: Pinching,
    points: Vec<SailedPoint>,
    lookout_until_unix_s: f64,
}

/// How far above its best upwind angle the search points the boat on this leg, and on which tack. It is the
/// slower way upwind, but in narrow water it can save a tack, and a boat that did not do it would end up at the
/// shore to leeward.
#[derive(Clone, Copy)]
struct Pinching {
    tack: Tack,
    deg: f64,
}

#[derive(Clone, Copy)]
struct Sea {
    current: Current,
    waves: Option<Waves>,
}

/// A heading with the speed it gives over the ground.
#[derive(Clone, Copy)]
struct Steering {
    heading_deg: f64,
    /// From the bow to the wind that the sails feel.
    wind_angle_deg: f64,
    is_motoring: bool,
    has_no_sails: bool,
    boat_kn: f64,
    east_kn: f64,
    north_kn: f64,
}

impl BoatUnderWay<'_> {
    fn sail_legs(&mut self, route: &Route, leg_ends: &mut Vec<usize>) -> Result<(), SailError> {
        let last = route.points.len() - 1;
        for (number, leg) in route.points.windows(2).enumerate() {
            let is_last = number + 1 == last;
            let Passage { boat, barriers, finish, .. } = *self.passage;
            if boat.motoring.is_some() {
                self.next_place = next_place(barriers, &route.corners, finish, leg[0].position);
            }
            self.pinching = self.planned_pinching(leg[0], leg[1]);
            self.sail_leg(leg[0].position, leg[1].position, leg[1].tack, is_last)?;
            leg_ends.push(self.points.len());
        }
        self.arrive()
    }

    /// The search also pinches on legs straight to a corner far off. On open water the boat is there sooner if
    /// it does not, and tacks a little later.
    fn planned_pinching(&self, from: RoutePoint, to: RoutePoint) -> Pinching {
        let is_in_narrows =
            [from, to].iter().any(|end| self.passage.barriers.is_near(end.position, PINCHING_NM));
        if !is_in_narrows {
            return Pinching { tack: to.tack, deg: 0.0 };
        }
        let leg_deg = initial_bearing_deg(from.position, to.position);
        let deg = self.weather_at(from.position, from.time_unix_s).map_or(0.0, |(wind, sea, _)| {
            Sails::new(self.passage.boat, wind, sea).pinching_deg(leg_deg, to.tack)
        });
        Pinching { tack: to.tack, deg }
    }

    /// Sails until the end of the leg is abeam, or reached if it is the finish.
    fn sail_leg(&mut self, from: Position, to: Position, tack: Tack, is_last: bool) -> Result<(), SailError> {
        let leg_deg = initial_bearing_deg(from, to);
        if tack != self.tack {
            let (wind, sea, _) = self.weather()?;
            let steering = self.steer(wind, sea, initial_bearing_deg(self.position, to), tack);
            self.turn_to(tack, steering);
        }
        loop {
            let left_nm = distance_nm(self.position, to);
            let to_end_deg = initial_bearing_deg(self.position, to);
            let ahead_nm = left_nm * (to_end_deg - leg_deg).to_radians().cos();
            let to_go_nm = if is_last { left_nm } else { ahead_nm };
            if to_go_nm < ARRIVED_NM {
                return Ok(());
            }
            let (wind, sea, current) = self.weather()?;
            let around = self.way_around_land(from, to);
            let bearing_deg = around.map_or(to_end_deg, |place| initial_bearing_deg(self.position, place));
            let mut steering = self.steer(wind, sea, bearing_deg, self.tack);
            // Hold the planned tack as long as it gets the boat along the leg. On the last
            // leg, tack as soon as the other side points better at the finish.
            let wanted_deg = if is_last || around.is_some() { bearing_deg } else { leg_deg };
            let other = self.steer(wind, sea, bearing_deg, self.tack.other());
            let now_kn = made_good_kn(steering, wanted_deg);
            let other_kn = made_good_kn(other, wanted_deg);
            let is_other_better = other_kn > WORTH_TACKING * now_kn;
            // The boat can be on the wrong tack because it had to keep clear of land.
            let can_go_back = self.tack != tack && is_other_better;
            let loses_ground = now_kn <= 0.0 && other_kn > 0.0;
            // Land right ahead would only turn the boat back again, and it would stay there for hours.
            let must_tack = if is_last {
                is_other_better
            } else {
                (loses_ground || can_go_back) && !self.runs_ashore(other, STEP_S)
            };
            if must_tack {
                self.turn_to(self.tack.other(), other);
                steering = other;
            }
            let closing_kn = made_good_kn(steering, wanted_deg);
            let mut step_s =
                if closing_kn > 0.0 { (to_go_nm / closing_kn * HOUR_S).min(STEP_S) } else { STEP_S };
            if self.runs_ashore(steering, step_s)
                && let Some((tack, clear)) = self.steer_clear(wind, sea, self.way_clear_deg(to, wanted_deg))
            {
                self.turn_to(tack, clear);
                (steering, step_s) = (clear, STEP_S);
            }
            self.change_sails(wind, sea, steering);
            self.points.push(SailedPoint {
                position: self.position,
                time_unix_s: self.time_unix_s,
                heading_deg: steering.heading_deg,
                speed_kn: steering.boat_kn,
                tack: self.tack,
                is_motoring: steering.is_motoring,
                sails: self.sails,
                has_no_sails: steering.has_no_sails,
                wind,
                current,
                waves: sea.waves,
            });
            self.position = self.after(steering, step_s);
            self.time_unix_s += step_s;
        }
    }

    /// Ends the track at the finish, so that its last minute is checked like all others.
    fn arrive(&mut self) -> Result<(), SailError> {
        let Some(&last) = self.points.last() else { return Ok(()) };
        let (wind, sea, current) = self.weather()?;
        let (position, time_unix_s) = (self.position, self.time_unix_s);
        self.points.push(SailedPoint { position, time_unix_s, wind, current, waves: sea.waves, ..last });
        Ok(())
    }

    /// The current is also given as it is known. The boat is sailed without one if it is not.
    fn weather(&self) -> Result<(Wind, Sea, Option<Current>), SailError> {
        self.weather_at(self.position, self.time_unix_s)
    }

    fn weather_at(
        &self,
        position: Position,
        time_unix_s: f64,
    ) -> Result<(Wind, Sea, Option<Current>), SailError> {
        let Passage { wind, current, waves, .. } = *self.passage;
        let wind = wind.wind(position, time_unix_s).ok_or(SailError::ForecastEnds)?;
        let current = current.and_then(|field| field.current(position, time_unix_s));
        let waves = waves.and_then(|field| field.waves(position, time_unix_s));
        Ok((wind, Sea { current: current.unwrap_or_default(), waves }, current))
    }

    fn after(&self, steering: Steering, time_s: f64) -> Position {
        let hours = time_s / HOUR_S;
        offset(self.position, steering.east_kn * hours, steering.north_kn * hours)
    }

    /// Where to steer if land or a closed area is between the boat and the end of the leg: the
    /// furthest place on the leg that it can see. The search keeps the whole leg clear.
    fn way_around_land(&self, from: Position, to: Position) -> Option<Position> {
        const PLACES: u32 = 20;
        /// On a leg of 20 miles the end of what is in sight is then known to 2 meters.
        const HALVINGS: u32 = 10;
        let halfway = |a: Position, b: Position| {
            let sea = FlatSea::around(a);
            let [east_nm, north_nm] = sea.way_to(&FlatSea::around(b));
            sea.offset(east_nm / 2.0, north_nm / 2.0)
        };
        let is_in_sight = |place: &Position| !self.passage.barriers.is_crossed(self.position, *place);
        if self.time_unix_s >= self.lookout_until_unix_s || is_in_sight(&to) {
            return None;
        }
        let places: Vec<Position> =
            places_between(from, to, distance_nm(from, to) / f64::from(PLACES)).collect();
        let furthest = places.iter().rposition(is_in_sight)?;
        // Just the last of these places would not do. Where a leg passes close to land, the boat can be at that
        // place and still not see the next one. It would then turn back to it every minute.
        let mut in_sight = places[furthest];
        let mut hidden = places.get(furthest + 1).copied().unwrap_or(to);
        for _ in 0..HALVINGS {
            let middle = halfway(in_sight, hidden);
            if is_in_sight(&middle) { in_sight = middle } else { hidden = middle }
        }
        Some(in_sight)
    }

    /// Whether land or a closed area is right ahead. The search keeps every leg clear, but
    /// the boat is never exactly on the leg.
    fn runs_ashore(&self, steering: Steering, step_s: f64) -> bool {
        self.time_unix_s < self.lookout_until_unix_s
            && self.passage.barriers.is_crossed(self.position, self.after(steering, step_s))
    }

    /// Which way to get when land is right ahead. A boat to leeward of the end of its leg has to get to
    /// that end, or it can go back and forth at a shore for hours. If the end is behind the land, that
    /// would hold the boat there, and the way it wanted to go gets it past.
    fn way_clear_deg(&self, to: Position, wanted_deg: f64) -> f64 {
        let is_in_sight = !self.passage.barriers.is_crossed(self.position, to);
        if is_in_sight { initial_bearing_deg(self.position, to) } else { wanted_deg }
    }

    /// What a crew does when it sees a rock ahead: the heading that keeps clear and still
    /// brings the boat furthest along.
    fn steer_clear(&self, wind: Wind, sea: Sea, wanted_deg: f64) -> Option<(Tack, Steering)> {
        let turns = (0..360 / CLEAR_STEP_DEG).map(|step| wanted_deg + f64::from(step * CLEAR_STEP_DEG));
        let headings = turns.flat_map(|track_deg| {
            [Tack::Port, Tack::Starboard].map(|tack| (tack, self.steer(wind, sea, track_deg, tack)))
        });
        headings
            .filter(|&(_, steering)| !self.runs_ashore(steering, STEP_S))
            .max_by(|a, b| made_good_kn(a.1, wanted_deg).total_cmp(&made_good_kn(b.1, wanted_deg)))
    }

    /// A turn costs time, unless the engine keeps the boat going.
    fn turn_to(&mut self, tack: Tack, after: Steering) {
        if tack != self.tack && !after.is_motoring {
            self.time_unix_s += self.passage.boat.turn_cost_s(after.wind_angle_deg);
        }
        self.tack = tack;
    }

    /// Puts up the sails for a heading.
    fn change_sails(&mut self, wind: Wind, sea: Sea, steering: Steering) {
        let Some(table) = &self.passage.boat.sails else { return };
        if steering.is_motoring {
            return;
        }
        let wind_kn = wind_over_water(wind, sea.current).speed_kn;
        let (sails, change_s) = table.change(self.sails, wind_kn, steering.wind_angle_deg);
        self.time_unix_s += change_s;
        self.sails = Some(sails);
    }

    /// The best heading along a track, under sail on one tack or under engine.
    fn steer(&self, wind: Wind, sea: Sea, track_deg: f64, tack: Tack) -> Steering {
        let sails = Sails::new(self.passage.boat, wind, sea);
        let pinching_deg = if tack == self.pinching.tack { self.pinching.deg } else { 0.0 };
        let sailing = sails.steer(track_deg, tack, pinching_deg);
        let Some(motoring) = self.passage.boat.motoring else { return sailing };
        // The crew starts its engine if sailing to where it wants to go is too slow.
        let wanted_deg = initial_bearing_deg(self.position, self.next_place);
        if sails.fastest_to_kn(wanted_deg) >= motoring.below_kn {
            return sailing;
        }
        let under_engine = motor(motoring, sea.current, track_deg, sails.from_deg);
        if made_good_kn(under_engine, track_deg) > made_good_kn(sailing, track_deg) {
            under_engine
        } else {
            sailing
        }
    }
}

/// What the boat can do under sail in one wind and sea.
struct Sails<'a> {
    boat: &'a Boat,
    sea: Sea,
    speeds: SpeedsInWind<'a>,
    /// Of the wind over the moving water.
    from_deg: f64,
}

impl<'a> Sails<'a> {
    fn new(boat: &'a Boat, wind: Wind, sea: Sea) -> Self {
        let from = wind.from_deg.to_radians();
        let (east_kn, north_kn) = (
            wind.speed_kn * from.sin() + sea.current.east_kn,
            wind.speed_kn * from.cos() + sea.current.north_kn,
        );
        Self {
            boat,
            sea,
            speeds: boat.speeds.in_wind(length([east_kn, north_kn])),
            from_deg: east_kn.atan2(north_kn).to_degrees(),
        }
    }

    /// Sailing at an angle to the wind. The side is 1 with the wind over port and -1 over starboard.
    fn on_side(&self, side: f64, angle_deg: f64) -> Steering {
        let heading_deg = self.from_deg + side * angle_deg;
        let (sin, cos) = heading_deg.to_radians().sin_cos();
        let mut boat_kn = self.speeds.speed_kn(angle_deg);
        if let (Some(waves), Some(drag)) = (self.sea.waves, &self.boat.wave_drag) {
            boat_kn *= drag.speed_share(waves, -(waves.to_east * sin + waves.to_north * cos));
        }
        Steering {
            heading_deg,
            wind_angle_deg: angle_deg,
            is_motoring: false,
            has_no_sails: !self.speeds.has_sails_at(angle_deg),
            boat_kn,
            east_kn: boat_kn * sin + self.sea.current.east_kn,
            north_kn: boat_kn * cos + self.sea.current.north_kn,
        }
    }

    /// The speed through the water on the way to somewhere. The boat may tack or gybe.
    fn fastest_to_kn(&self, bearing_deg: f64) -> f64 {
        let off_wind_deg = normalize_lon_deg(bearing_deg - self.from_deg);
        let sailed_deg = self.speeds.sailed_angle_deg(off_wind_deg.abs());
        let kn_on = |side: f64| self.on_side(side, sailed_deg).boat_kn;
        if sailed_deg == off_wind_deg.abs() {
            kn_on(off_wind_deg.signum())
        } else {
            kn_on(1.0).max(kn_on(-1.0))
        }
    }

    /// How far above its best upwind angle the boat has to point to hold a track on one tack. 0 if it does
    /// not have to, or if it cannot.
    fn pinching_deg(&self, track_deg: f64, tack: Tack) -> f64 {
        let off_track_deg = |deg: f64| {
            let steering = self.on_side(side_of(tack), self.speeds.best_upwind_deg - deg);
            normalize_lon_deg(steering.ground_deg() - track_deg)
        };
        let steps = (PINCH_RANGE_DEG / STEER_STEP_DEG) as usize;
        let tries: Vec<(f64, f64)> = (0..steps)
            .map(|step| step as f64 * STEER_STEP_DEG)
            .map(|deg| (deg, off_track_deg(deg)))
            .collect();
        let crossing = tries.windows(2).find(|pair| {
            let (a, b) = (pair[0].1, pair[1].1);
            a * b <= 0.0 && a != 0.0 && (a - b).abs() < 90.0
        });
        crossing.map_or(0.0, |pair| pair[1].0)
    }

    /// The heading whose track over the ground is closest to the wanted one, without
    /// changing tack or pointing higher than the boat can or should.
    fn steer(&self, track_deg: f64, tack: Tack, pinching_deg: f64) -> Steering {
        let (from_deg, speeds) = (self.from_deg, self.speeds);
        let side = side_of(tack);
        let on_angle = |angle_deg: f64| self.on_side(side, angle_deg);
        let along_kn = |steering: &Steering| made_good_kn(*steering, track_deg);
        // At the edges of a gap the boat goes closer to the wind or further from it, whatever brings
        // it further along. The next minutes even that out.
        let around_gap = |angle_deg: f64| {
            let edges_deg = speeds.gap_at(angle_deg).map(|(from_deg, to_deg)| [from_deg, to_deg]);
            let edges = edges_deg.into_iter().flatten().map(on_angle);
            edges.max_by(|a, b| along_kn(a).total_cmp(&along_kn(b)))
        };
        let highest_deg = speeds.best_upwind_deg - pinching_deg;
        // Without current the angle follows at once. With it, try the headings around that one.
        let wanted_deg = (side * normalize_lon_deg(track_deg - from_deg)).rem_euclid(360.0);
        let angle_deg = if wanted_deg > 270.0 { highest_deg } else { wanted_deg.clamp(highest_deg, 180.0) };
        if self.sea.current == Current::default() {
            return around_gap(angle_deg).unwrap_or_else(|| on_angle(angle_deg));
        }
        let off_track_deg = |steering: Steering| normalize_lon_deg(steering.ground_deg() - track_deg);
        let steps = ((180.0 - highest_deg) / STEER_STEP_DEG) as usize;
        let tries: Vec<Steering> =
            (0..=steps).map(|step| on_angle(highest_deg + step as f64 * STEER_STEP_DEG)).collect();
        // Where two neighbors pass the track on either side, a heading between them holds
        // it. A strong current can leave two such headings, and one of them is faster.
        let on_track = tries.windows(2).filter_map(|pair| {
            let (a, b) = (off_track_deg(pair[0]), off_track_deg(pair[1]));
            let holds_track = a * b <= 0.0 && (a - b).abs() < 90.0 && a != b;
            let first_deg = (pair[0].heading_deg - from_deg) * side;
            holds_track.then(|| {
                let angle_deg = first_deg + STEER_STEP_DEG * a / (a - b);
                around_gap(angle_deg).unwrap_or_else(|| on_angle(angle_deg))
            })
        });
        if let Some(fastest) = on_track.max_by(|a, b| along_kn(a).total_cmp(&along_kn(b))) {
            return fastest;
        }
        let closest =
            tries.iter().min_by(|a, b| off_track_deg(**a).abs().total_cmp(&off_track_deg(**b).abs()));
        closest.copied().unwrap_or_else(|| on_angle(angle_deg))
    }
}

/// Straight along a track under engine, with the bow turned against a current from the side.
fn motor(
    Motoring { speed_kn, .. }: Motoring,
    current: Current,
    track_deg: f64,
    wind_from_deg: f64,
) -> Steering {
    let (sin, cos) = track_deg.to_radians().sin_cos();
    let side_kn = current.east_kn * cos - current.north_kn * sin;
    let heading_deg = track_deg - (side_kn / speed_kn).clamp(-1.0, 1.0).asin().to_degrees();
    let (sin, cos) = heading_deg.to_radians().sin_cos();
    Steering {
        heading_deg,
        wind_angle_deg: normalize_lon_deg(wind_from_deg - heading_deg).abs(),
        is_motoring: true,
        has_no_sails: false,
        boat_kn: speed_kn,
        east_kn: speed_kn * sin + current.east_kn,
        north_kn: speed_kn * cos + current.north_kn,
    }
}

impl Steering {
    fn ground_deg(self) -> f64 {
        self.east_kn.atan2(self.north_kn).to_degrees()
    }
}

/// 1 with the wind over port and -1 over starboard.
fn side_of(tack: Tack) -> f64 {
    if tack == Tack::Starboard { -1.0 } else { 1.0 }
}

fn made_good_kn(steering: Steering, bearing_deg: f64) -> f64 {
    let (sin, cos) = bearing_deg.to_radians().sin_cos();
    steering.east_kn * sin + steering.north_kn * cos
}

impl Tack {
    fn other(self) -> Self {
        match self {
            Tack::Port => Tack::Starboard,
            Tack::Starboard => Tack::Port,
        }
    }
}
