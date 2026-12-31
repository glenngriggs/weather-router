//! Sails a finished route minute by minute, to check the search.
//!
//! It shares the weather, the boat speeds and the distances with the search, but not
//! the way it sails. The search takes long steps and holds a wind angle. The simulator
//! takes short ones and steers for the next point of the route.

use thiserror::Error;

use crate::conditions::{Current, Waves, wind_over_water};
use crate::limits::{BrokenLimit, Limits, UncheckedLimit};
use crate::route::{Passage, Route, Tack};
use crate::sphere::{Position, distance_nm, initial_bearing_deg, normalize_lon_deg, offset};
use crate::wind::Wind;

const STEP_S: f64 = 60.0;
/// Steps between the headings to try when there is a rock ahead.
const CLEAR_STEP_DEG: i32 = 10;
/// In a bay a boat could look for clear water for ever. After this many times the planned
/// duration it sails on, and the plan says that the route touches land.
const LOOKOUT_SHARE: f64 = 1.2;
const HOUR_S: f64 = 3600.0;
/// Headings are tried in steps this fine when steering across a current.
const STEER_STEP_DEG: f64 = 0.25;
/// Close enough to the end of a leg to call it reached. About 10 meters.
const ARRIVED_NM: f64 = 0.005;
/// Near the finish the other tack has to be this much better before the boat turns.
const WORTH_TACKING: f64 = 1.02;

#[derive(Clone, Copy, Debug)]
pub struct SailedPoint {
    pub position: Position,
    pub time_unix_s: f64,
    pub heading_deg: f64,
    pub speed_kn: f64,
    pub wind: Wind,
    /// Nothing where the current or the waves are not known.
    pub current: Option<Current>,
    pub waves: Option<Waves>,
}

#[derive(Debug)]
pub struct SailedRoute {
    pub points: Vec<SailedPoint>,
    pub finish_unix_s: f64,
    departure_unix_s: f64,
}

impl SailedRoute {
    pub fn duration_s(&self) -> f64 {
        self.finish_unix_s - self.departure_unix_s
    }

    /// The first time the boat goes past each limit, in the order of the route.
    pub fn broken_limits(&self, limits: &Limits) -> Vec<BrokenLimit> {
        let mut broken: Vec<BrokenLimit> = Vec::new();
        for point in &self.points {
            let from_bow_deg = |from_deg: f64| normalize_lon_deg(from_deg - point.heading_deg).abs();
            let waves = point.waves.map(|waves| {
                let from_deg = (-waves.to_east).atan2(-waves.to_north).to_degrees();
                (waves, from_bow_deg(from_deg))
            });
            let over_water = wind_over_water(point.wind, point.current.unwrap_or_default());
            let wind_angle_deg = from_bow_deg(over_water.from_deg);
            let on_heading = limits.broken_on_heading(point.wind.speed_kn, wind_angle_deg, waves);
            for (limit, value, allowed) in limits.broken_here(point.wind, point.waves).chain(on_heading) {
                if broken.iter().all(|earlier| earlier.limit != limit) {
                    let SailedPoint { position, time_unix_s, .. } = *point;
                    broken.push(BrokenLimit { limit, position, time_unix_s, value, allowed });
                }
            }
        }
        broken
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
    let mut boat = BoatUnderWay {
        passage,
        position: passage.start,
        time_unix_s: passage.departure_unix_s,
        tack: route.points[0].tack,
        points: Vec::new(),
        lookout_until_unix_s: passage.departure_unix_s + LOOKOUT_SHARE * route.duration_s(),
    };
    let last = route.points.len() - 1;
    for (number, leg) in route.points.windows(2).enumerate() {
        let is_last = number + 1 == last;
        boat.sail_leg(leg[0].position, leg[1].position, leg[1].tack, is_last)?;
    }
    boat.arrive()?;
    Ok(SailedRoute {
        points: boat.points,
        finish_unix_s: boat.time_unix_s,
        departure_unix_s: passage.departure_unix_s,
    })
}

struct BoatUnderWay<'a> {
    passage: &'a Passage<'a>,
    position: Position,
    time_unix_s: f64,
    tack: Tack,
    points: Vec<SailedPoint>,
    lookout_until_unix_s: f64,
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
    boat_kn: f64,
    east_kn: f64,
    north_kn: f64,
}

impl BoatUnderWay<'_> {
    /// Sails until the end of the leg is abeam, or reached if it is the finish.
    fn sail_leg(&mut self, from: Position, to: Position, tack: Tack, is_last: bool) -> Result<(), SailError> {
        let leg_deg = initial_bearing_deg(from, to);
        self.turn_to(tack);
        loop {
            let left_nm = distance_nm(self.position, to);
            let bearing_deg = initial_bearing_deg(self.position, to);
            let ahead_nm = left_nm * (bearing_deg - leg_deg).to_radians().cos();
            let to_go_nm = if is_last { left_nm } else { ahead_nm };
            if to_go_nm < ARRIVED_NM {
                return Ok(());
            }
            let (wind, sea, current) = self.weather()?;
            let mut steering = self.steer(wind, sea, bearing_deg, self.tack);
            // Hold the planned tack as long as it gets the boat along the leg. On the last
            // leg, tack as soon as the other side points better at the finish.
            let wanted_deg = if is_last { bearing_deg } else { leg_deg };
            let other = self.steer(wind, sea, bearing_deg, self.tack.other());
            let now_kn = made_good_kn(steering, wanted_deg);
            let other_kn = made_good_kn(other, wanted_deg);
            let must_tack =
                if is_last { other_kn > WORTH_TACKING * now_kn } else { now_kn <= 0.0 && other_kn > 0.0 };
            if must_tack {
                self.turn_to(self.tack.other());
                steering = other;
            }
            let closing_kn = made_good_kn(steering, wanted_deg);
            let mut step_s =
                if closing_kn > 0.0 { (to_go_nm / closing_kn * HOUR_S).min(STEP_S) } else { STEP_S };
            if self.runs_ashore(steering, step_s)
                && let Some((tack, clear)) = self.steer_clear(wind, sea, wanted_deg)
            {
                self.turn_to(tack);
                (steering, step_s) = (clear, STEP_S);
            }
            self.points.push(SailedPoint {
                position: self.position,
                time_unix_s: self.time_unix_s,
                heading_deg: steering.heading_deg,
                speed_kn: steering.boat_kn,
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
        let Passage { wind, current, waves, .. } = *self.passage;
        let wind = wind.wind(self.position, self.time_unix_s).ok_or(SailError::ForecastEnds)?;
        let current = current.and_then(|field| field.current(self.position, self.time_unix_s));
        let waves = waves.and_then(|field| field.waves(self.position, self.time_unix_s));
        Ok((wind, Sea { current: current.unwrap_or_default(), waves }, current))
    }

    fn after(&self, steering: Steering, time_s: f64) -> Position {
        let hours = time_s / HOUR_S;
        offset(self.position, steering.east_kn * hours, steering.north_kn * hours)
    }

    /// Whether land or a closed area is right ahead. The search keeps every leg clear, but
    /// the boat is never exactly on the leg.
    fn runs_ashore(&self, steering: Steering, step_s: f64) -> bool {
        self.time_unix_s < self.lookout_until_unix_s
            && self.passage.barriers.is_crossed(self.position, self.after(steering, step_s))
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

    fn turn_to(&mut self, tack: Tack) {
        if tack == self.tack {
            return;
        }
        let boat = self.passage.boat;
        let upwind = self
            .points
            .last()
            .is_none_or(|point| normalize_lon_deg(point.wind.from_deg - point.heading_deg).abs() < 90.0);
        self.time_unix_s += if upwind { boat.tack_cost_s } else { boat.gybe_cost_s };
        self.tack = tack;
    }

    /// The heading whose track over the ground is closest to the wanted one, without
    /// changing tack or pointing higher than the boat can.
    fn steer(&self, wind: Wind, sea: Sea, track_deg: f64, tack: Tack) -> Steering {
        let (current_east, current_north) = (sea.current.east_kn, sea.current.north_kn);
        let from = wind.from_deg.to_radians();
        let over_water =
            (wind.speed_kn * from.sin() + current_east, wind.speed_kn * from.cos() + current_north);
        let wind_kn = over_water.0.hypot(over_water.1);
        let from_deg = over_water.0.atan2(over_water.1).to_degrees();
        let speeds = self.passage.boat.speeds.in_wind(wind_kn);
        let side = if tack == Tack::Starboard { -1.0 } else { 1.0 };
        let on_angle = |angle_deg: f64| {
            let heading_deg = from_deg + side * angle_deg;
            let (sin, cos) = heading_deg.to_radians().sin_cos();
            let mut boat_kn = speeds.speed_kn(angle_deg);
            if let (Some(waves), Some(drag)) = (sea.waves, &self.passage.boat.wave_drag) {
                boat_kn *= drag.speed_share(waves, -(waves.to_east * sin + waves.to_north * cos));
            }
            Steering {
                heading_deg,
                boat_kn,
                east_kn: boat_kn * sin + current_east,
                north_kn: boat_kn * cos + current_north,
            }
        };
        let highest_deg = speeds.best_upwind_deg;
        // Without current the angle follows at once. With it, try the headings around that one.
        let wanted_deg = (side * normalize_lon_deg(track_deg - from_deg)).rem_euclid(360.0);
        let angle_deg = if wanted_deg > 270.0 { highest_deg } else { wanted_deg.clamp(highest_deg, 180.0) };
        if current_east == 0.0 && current_north == 0.0 {
            return on_angle(angle_deg);
        }
        let off_track_deg = |steering: Steering| {
            let ground_deg = steering.east_kn.atan2(steering.north_kn).to_degrees();
            normalize_lon_deg(ground_deg - track_deg)
        };
        let steps = ((180.0 - highest_deg) / STEER_STEP_DEG) as usize;
        let tries: Vec<Steering> =
            (0..=steps).map(|step| on_angle(highest_deg + step as f64 * STEER_STEP_DEG)).collect();
        // Where two neighbors pass the track on either side, a heading between them holds
        // it. A strong current can leave two such headings, and one of them is faster.
        let on_track = tries.windows(2).filter_map(|pair| {
            let (a, b) = (off_track_deg(pair[0]), off_track_deg(pair[1]));
            let holds_track = a * b <= 0.0 && (a - b).abs() < 90.0 && a != b;
            let first_deg = (pair[0].heading_deg - from_deg) * side;
            holds_track.then(|| on_angle(first_deg + STEER_STEP_DEG * a / (a - b)))
        });
        let along_kn = |steering: &Steering| made_good_kn(*steering, track_deg);
        if let Some(fastest) = on_track.max_by(|a, b| along_kn(a).total_cmp(&along_kn(b))) {
            return fastest;
        }
        let closest =
            tries.iter().min_by(|a, b| off_track_deg(**a).abs().total_cmp(&off_track_deg(**b).abs()));
        closest.copied().unwrap_or_else(|| on_angle(angle_deg))
    }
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
