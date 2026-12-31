//! One step of the boat, forward or backward in time. Only the search uses it.
//! The simulator does this in its own way, so that each can check the other.

use crate::boat::{Boat, Motoring, SpeedsInWind};
use crate::cells::Miles;
use crate::conditions::{Current, Waves, wind_over_water};
use crate::limits::Limits;
use crate::route::{Passage, Tack};
use crate::sails::SailSet;
use crate::sphere::{Position, initial_bearing_deg, normalize_lon_deg};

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
    /// Over the ground, as in a forecast.
    wind_kn: f64,
    wind_over_water_kn: f64,
    waves: Option<Waves>,
    boat: &'a Boat,
    limits: &'a Limits,
    /// Whether the crew starts its engine here, if it is known where it wants to go. If not, that is
    /// judged for each heading.
    is_engine_on: Option<bool>,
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
    pub is_motoring: bool,
}

impl Motion {
    /// The average over a step, by Simpson's rule, from the motion halfway and at both ends.
    pub fn averaged(self, first: Motion, last: Motion) -> Self {
        let average = |first: f64, halfway: f64, last: f64| (first + 4.0 * halfway + last) / 6.0;
        Self {
            east_kn: average(first.east_kn, self.east_kn, last.east_kn),
            north_kn: average(first.north_kn, self.north_kn, last.north_kn),
            ..self
        }
    }

    /// What it costs to go on with this motion after sailing on some tack. The engine keeps the boat
    /// going.
    pub fn turning_s(self, boat: &Boat, last: Tack) -> f64 {
        if self.tack == last || self.is_motoring { 0.0 } else { boat.turn_cost_s(self.angle_deg) }
    }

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
    /// Nothing outside the forecast, and where a limit is broken on any heading.
    pub fn at(passage: &Passage<'a>, position: Position, time_unix_s: f64) -> Option<Self> {
        let forecast = passage.wind.wind(position, time_unix_s)?;
        let waves = passage.waves.and_then(|field| field.waves(position, time_unix_s));
        if passage.limits.broken_here(forecast, waves).next().is_some() {
            return None;
        }
        // Where the current is not known, it is taken as none. The caller has to say so.
        let current = passage.current.and_then(|field| field.current(position, time_unix_s));
        let current = current.unwrap_or_default();
        let wind = wind_over_water(forecast, current);
        Some(Self {
            wind_from_deg: wind.from_deg,
            wind_from: Direction::new(wind.from_deg),
            speeds: passage.boat.speeds.in_wind(wind.speed_kn),
            current,
            wind_kn: forecast.speed_kn,
            wind_over_water_kn: wind.speed_kn,
            waves,
            boat: passage.boat,
            limits: passage.limits,
            is_engine_on: None,
        })
    }

    /// The same for a crew that wants to go to some place. It starts its engine if sailing there
    /// would be too slow, whatever its heading is. If each heading were judged by itself, the boat
    /// would turn to a slow one and motor in zigzags.
    pub fn towards(mut self, here: Position, goal: Position) -> Self {
        if let Some(Motoring { below_kn, .. }) = self.boat.motoring {
            let (tack, angle_deg) = self.wind_angle(initial_bearing_deg(here, goal));
            let sailed_deg = self.speeds.sailed_angle_deg(angle_deg);
            let angle = Angle::new(sailed_deg);
            let kn_on = |tack: Tack| self.sailing_kn(self.heading(tack, angle), sailed_deg);
            let fastest_kn = if sailed_deg == angle_deg {
                kn_on(tack)
            } else {
                kn_on(Tack::Port).max(kn_on(Tack::Starboard))
            };
            self.is_engine_on = Some(fastest_kn < below_kn);
        }
        self
    }

    /// How the boat moves on a course, or nothing if it cannot hold it.
    pub fn motion(&self, course: Course) -> Option<Motion> {
        match course {
            Course::WindAngle { tack, angle } => self.motion_on(self.heading(tack, angle), tack, angle.deg),
            Course::Track { bearing_deg } => self.motion_on_track(bearing_deg),
        }
    }

    /// The sails for a motion and the time to change to them, if others may be up. Under engine nobody
    /// changes them.
    pub fn sails_for(&self, motion: Motion, up: Option<SailSet>) -> (Option<SailSet>, f64) {
        let Some(table) = self.boat.sails.as_ref().filter(|_| !motion.is_motoring) else { return (up, 0.0) };
        let (sails, change_s) = table.change(up, self.wind_over_water_kn, motion.angle_deg);
        (Some(sails), change_s)
    }

    fn heading(&self, tack: Tack, angle: Angle) -> Direction {
        match tack {
            Tack::Starboard => self.wind_from.turned_left(angle.direction),
            Tack::Port => self.wind_from.turned_right(angle.direction),
        }
    }

    /// The tack and the wind angle that belong to a heading.
    pub fn wind_angle(&self, heading_deg: f64) -> (Tack, f64) {
        let wind_on_bow_deg = normalize_lon_deg(self.wind_from_deg - heading_deg);
        let tack = if wind_on_bow_deg >= 0.0 { Tack::Starboard } else { Tack::Port };
        (tack, wind_on_bow_deg.abs())
    }

    fn motion_on(&self, heading: Direction, tack: Tack, angle_deg: f64) -> Option<Motion> {
        if self.is_limited(heading, angle_deg) {
            return None;
        }
        let (speed_kn, is_motoring) = self.boat_kn(heading, tack, angle_deg);
        if !is_motoring && self.speeds.gap_at(angle_deg).is_some() {
            return None;
        }
        Some(Motion {
            east_kn: speed_kn * heading.sin + self.current.east_kn,
            north_kn: speed_kn * heading.cos + self.current.north_kn,
            tack,
            angle_deg,
            is_motoring,
        })
    }

    /// Whether the limits for wind and waves on the bow or from behind allow a heading.
    pub fn may_head(&self, heading_deg: f64) -> bool {
        let (_, angle_deg) = self.wind_angle(heading_deg);
        !self.is_limited(Direction::new(heading_deg), angle_deg)
    }

    fn is_limited(&self, heading: Direction, angle_deg: f64) -> bool {
        if !self.limits.are_set() {
            return false;
        }
        let waves = self.waves.map(|waves| (waves, self.cos_to_waves(waves, heading).acos().to_degrees()));
        self.limits.broken_on_heading(self.wind_kn, angle_deg, waves).next().is_some()
    }

    /// The speed through the water, and whether it comes from the engine.
    fn boat_kn(&self, heading: Direction, tack: Tack, angle_deg: f64) -> (f64, bool) {
        let sailing_kn = self.sailing_kn(heading, angle_deg);
        match self.boat.motoring {
            Some(Motoring { speed_kn, .. })
                if speed_kn > sailing_kn && self.is_engine_on_heading(heading, tack, angle_deg) =>
            {
                (speed_kn, true)
            }
            _ => (sailing_kn, false),
        }
    }

    /// Whether the engine runs on a heading. Where the boat would have to tack or gybe to get there,
    /// its speed while doing so counts.
    fn is_engine_on_heading(&self, heading: Direction, tack: Tack, angle_deg: f64) -> bool {
        self.is_engine_on.unwrap_or_else(|| {
            let sailed_deg = self.speeds.sailed_angle_deg(angle_deg);
            let heading =
                if sailed_deg == angle_deg { heading } else { self.heading(tack, Angle::new(sailed_deg)) };
            let sailing_kn = self.sailing_kn(heading, sailed_deg);
            self.boat.motoring.is_some_and(|motoring| sailing_kn < motoring.below_kn)
        })
    }

    /// Whether the boat can go straight into the wind, because the engine runs.
    pub fn motors_into_the_wind(&self) -> bool {
        self.boat.motoring.is_some()
            && [Tack::Port, Tack::Starboard]
                .iter()
                .any(|&tack| self.is_engine_on_heading(self.wind_from, tack, 0.0))
    }

    /// How fast the boat gets away in some direction, in flat water. It may tack, gybe or motor.
    pub fn made_good_kn(&self, angle_deg: f64) -> f64 {
        let made_good_kn = self.speeds.made_good_kn(angle_deg);
        let Some(Motoring { below_kn, speed_kn }) = self.boat.motoring else { return made_good_kn };
        let is_too_slow = || self.speeds.speed_kn(self.speeds.sailed_angle_deg(angle_deg)) < below_kn;
        if self.is_engine_on.unwrap_or_else(is_too_slow) { speed_kn.max(made_good_kn) } else { made_good_kn }
    }

    /// The speed under sail, with what the waves take away.
    fn sailing_kn(&self, heading: Direction, angle_deg: f64) -> f64 {
        let speed_kn = self.speeds.speed_kn(angle_deg);
        match (&self.boat.wave_drag, self.waves) {
            (Some(drag), Some(waves)) => {
                speed_kn * drag.speed_share(waves, self.cos_to_waves(waves, heading))
            }
            _ => speed_kn,
        }
    }

    /// 1 when the waves come from dead ahead and -1 when they come from dead astern.
    fn cos_to_waves(&self, waves: Waves, heading: Direction) -> f64 {
        (-(waves.to_east * heading.sin + waves.to_north * heading.cos)).clamp(-1.0, 1.0)
    }

    fn motion_on_track(&self, bearing_deg: f64) -> Option<Motion> {
        let Direction { sin, cos } = Direction::new(bearing_deg);
        let side_current_kn = self.current.east_kn * cos - self.current.north_kn * sin;
        let mut heading_deg = bearing_deg;
        if side_current_kn != 0.0 {
            for _ in 0..CURRENT_ROUNDS {
                let (tack, angle_deg) = self.wind_angle(heading_deg);
                let (speed_kn, _) = self.boat_kn(Direction::new(heading_deg), tack, angle_deg);
                if speed_kn <= side_current_kn.abs() {
                    return None;
                }
                heading_deg = bearing_deg - (side_current_kn / speed_kn).asin().to_degrees();
            }
        }
        let (tack, angle_deg) = self.wind_angle(heading_deg);
        let motion = self.motion_on(Direction::new(heading_deg), tack, angle_deg)?;
        let ahead_kn = motion.east_kn * sin + motion.north_kn * cos;
        let drift_kn = motion.east_kn * cos - motion.north_kn * sin;
        (ahead_kn > 0.0 && drift_kn.abs() <= MOST_DRIFT_SHARE * ahead_kn).then_some(motion)
    }
}
