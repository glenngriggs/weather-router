//! One step of the boat, forward or backward in time. Only the search uses it.
//! The simulator does this in its own way, so that each can check the other.

use crate::boat::SpeedsInWind;
use crate::cells::Miles;
use crate::conditions::{Current, wind_over_water};
use crate::route::{Passage, Tack};
use crate::sphere::{Position, normalize_lon_deg};

const HOUR_S: f64 = 3600.0;
/// Rounds of correcting the heading for a side current. Each one makes the error
/// many times smaller.
const CURRENT_ROUNDS: usize = 4;
/// In rare cases the rounds do not settle. A boat that still drifts off its track by
/// more than this share of its speed has not found a heading.
const MOST_DRIFT_SHARE: f64 = 0.02;

/// The wind and current at one place and time, and what the boat can do in them.
#[derive(Clone, Copy)]
pub struct Conditions<'a> {
    wind_from_deg: f64,
    wind_from: Direction,
    pub speeds: SpeedsInWind<'a>,
    pub current: Current,
}

/// An angle with its sine and cosine worked out once.
#[derive(Clone, Copy)]
pub struct Angle {
    pub deg: f64,
    direction: Direction,
}

#[derive(Clone, Copy)]
struct Direction {
    sin: f64,
    cos: f64,
}

/// What the helmsman holds on to during a step.
#[derive(Clone, Copy)]
pub enum Course {
    /// An angle to the wind, on one tack.
    WindAngle { tack: Tack, angle: Angle },
    /// A direction over the ground.
    Track { bearing_deg: f64 },
}

/// Speed over the ground.
#[derive(Clone, Copy)]
pub struct Motion {
    pub east_kn: f64,
    pub north_kn: f64,
    pub tack: Tack,
    pub angle_deg: f64,
}

impl Motion {
    /// Miles east and north in some time. Negative time leads back to where it came from.
    pub fn miles_in(self, time_s: f64) -> Miles {
        [self.east_kn * time_s / HOUR_S, self.north_kn * time_s / HOUR_S]
    }
}

impl Angle {
    pub fn new(deg: f64) -> Self {
        Self { deg, direction: Direction::new(deg) }
    }
}

impl Direction {
    fn new(deg: f64) -> Self {
        let (sin, cos) = deg.to_radians().sin_cos();
        Self { sin, cos }
    }

    fn turned_right(self, by: Direction) -> Self {
        Self { sin: self.sin * by.cos + self.cos * by.sin, cos: self.cos * by.cos - self.sin * by.sin }
    }

    fn turned_left(self, by: Direction) -> Self {
        self.turned_right(Direction { sin: -by.sin, cos: by.cos })
    }
}

impl<'a> Conditions<'a> {
    pub fn at(passage: &Passage<'a>, position: Position, time_unix_s: f64) -> Option<Self> {
        let wind = passage.wind.wind(position, time_unix_s)?;
        let current =
            passage.current.map_or_else(Current::default, |field| field.current(position, time_unix_s));
        let wind = wind_over_water(wind, current);
        Some(Self {
            wind_from_deg: wind.from_deg,
            wind_from: Direction::new(wind.from_deg),
            speeds: passage.boat.speeds.in_wind(wind.speed_kn),
            current,
        })
    }

    /// How the boat moves on a course, or nothing if it cannot hold it.
    pub fn motion(&self, course: Course) -> Option<Motion> {
        match course {
            Course::WindAngle { tack, angle } => {
                let heading = match tack {
                    Tack::Starboard => self.wind_from.turned_left(angle.direction),
                    Tack::Port => self.wind_from.turned_right(angle.direction),
                };
                Some(self.motion_on(heading, tack, angle.deg))
            }
            Course::Track { bearing_deg } => self.motion_on_track(bearing_deg),
        }
    }

    /// The tack and the wind angle that belong to a heading.
    pub fn wind_angle(&self, heading_deg: f64) -> (Tack, f64) {
        let wind_on_bow_deg = normalize_lon_deg(self.wind_from_deg - heading_deg);
        let tack = if wind_on_bow_deg >= 0.0 { Tack::Starboard } else { Tack::Port };
        (tack, wind_on_bow_deg.abs())
    }

    fn motion_on(&self, heading: Direction, tack: Tack, angle_deg: f64) -> Motion {
        let speed_kn = self.speeds.speed_kn(angle_deg);
        Motion {
            east_kn: speed_kn * heading.sin + self.current.east_kn,
            north_kn: speed_kn * heading.cos + self.current.north_kn,
            tack,
            angle_deg,
        }
    }

    fn motion_on_track(&self, bearing_deg: f64) -> Option<Motion> {
        let Direction { sin, cos } = Direction::new(bearing_deg);
        let side_current_kn = self.current.east_kn * cos - self.current.north_kn * sin;
        let mut heading_deg = bearing_deg;
        if side_current_kn != 0.0 {
            for _ in 0..CURRENT_ROUNDS {
                let (_, angle_deg) = self.wind_angle(heading_deg);
                let speed_kn = self.speeds.speed_kn(angle_deg);
                if speed_kn <= side_current_kn.abs() {
                    return None;
                }
                heading_deg = bearing_deg - (side_current_kn / speed_kn).asin().to_degrees();
            }
        }
        let (tack, angle_deg) = self.wind_angle(heading_deg);
        let motion = self.motion_on(Direction::new(heading_deg), tack, angle_deg);
        let ahead_kn = motion.east_kn * sin + motion.north_kn * cos;
        let drift_kn = motion.east_kn * cos - motion.north_kn * sin;
        (ahead_kn > 0.0 && drift_kn.abs() <= MOST_DRIFT_SHARE * ahead_kn).then_some(motion)
    }
}
