//! Sails a finished route minute by minute, to check the search.
//!
//! It shares the weather, the boat speeds and the distances with the search, but not
//! the way it sails. The search takes long steps and holds a wind angle. The simulator
//! takes short ones and steers for the next point of the route.

use thiserror::Error;

use crate::route::{Passage, Route, Tack};
use crate::sphere::{Position, distance_nm, initial_bearing_deg, normalize_lon_deg, offset};
use crate::wind::Wind;

const STEP_S: f64 = 60.0;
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
    };
    let last = route.points.len() - 1;
    for (number, leg) in route.points.windows(2).enumerate() {
        let is_last = number + 1 == last;
        boat.sail_leg(leg[0].position, leg[1].position, leg[1].tack, is_last)?;
    }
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
            let wind =
                self.passage.wind.wind(self.position, self.time_unix_s).ok_or(SailError::ForecastEnds)?;
            let mut steering = self.steer(wind, bearing_deg, self.tack);
            // Hold the planned tack as long as it gets the boat along the leg. On the last
            // leg, tack as soon as the other side points better at the finish.
            let wanted_deg = if is_last { bearing_deg } else { leg_deg };
            let other = self.steer(wind, bearing_deg, self.tack.other());
            let now_kn = made_good_kn(steering, wanted_deg);
            let other_kn = made_good_kn(other, wanted_deg);
            let must_tack =
                if is_last { other_kn > WORTH_TACKING * now_kn } else { now_kn <= 0.0 && other_kn > 0.0 };
            if must_tack {
                self.turn_to(self.tack.other());
                steering = other;
            }
            let closing_kn = made_good_kn(steering, wanted_deg);
            let step_s = if closing_kn > 0.0 { (to_go_nm / closing_kn * HOUR_S).min(STEP_S) } else { STEP_S };
            self.points.push(SailedPoint {
                position: self.position,
                time_unix_s: self.time_unix_s,
                heading_deg: steering.heading_deg,
                speed_kn: steering.boat_kn,
                wind,
            });
            let hours = step_s / HOUR_S;
            self.position = offset(self.position, steering.east_kn * hours, steering.north_kn * hours);
            self.time_unix_s += step_s;
        }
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
    fn steer(&self, wind: Wind, track_deg: f64, tack: Tack) -> Steering {
        let current = self.passage.current.map(|field| field.current(self.position, self.time_unix_s));
        let (current_east, current_north) =
            current.map_or((0.0, 0.0), |current| (current.east_kn, current.north_kn));
        let from = wind.from_deg.to_radians();
        let over_water =
            (wind.speed_kn * from.sin() + current_east, wind.speed_kn * from.cos() + current_north);
        let wind_kn = over_water.0.hypot(over_water.1);
        let from_deg = over_water.0.atan2(over_water.1).to_degrees();
        let speeds = self.passage.boat.speeds.in_wind(wind_kn);
        let side = if tack == Tack::Starboard { -1.0 } else { 1.0 };
        let on_angle = |angle_deg: f64| {
            let heading_deg = from_deg + side * angle_deg;
            let boat_kn = speeds.speed_kn(angle_deg);
            let (sin, cos) = heading_deg.to_radians().sin_cos();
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
