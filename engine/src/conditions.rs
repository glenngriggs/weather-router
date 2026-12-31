//! What the boat feels at one place and time.

use crate::best_wind::BestWind;
use crate::sphere::Position;
use crate::wind::{Wind, from_direction_deg};

/// Where the engine gets its wind from.
pub trait WindField {
    /// The wind over the ground, or nothing outside the forecast.
    fn wind(&self, position: Position, time_unix_s: f64) -> Option<Wind>;
    /// The last moment that has wind.
    fn end_unix_s(&self) -> f64;
}

/// Which way the water moves, over the ground.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Current {
    pub east_kn: f64,
    pub north_kn: f64,
}

pub trait CurrentField {
    fn current(&self, position: Position, time_unix_s: f64) -> Current;
    /// No current in the field is stronger than this.
    fn strongest_kn(&self) -> f64;
}

impl WindField for BestWind {
    fn wind(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        self.sample(position, time_unix_s)
    }

    fn end_unix_s(&self) -> f64 {
        self.last_time_unix_s()
    }
}

/// The wind a sail feels on a boat that drifts with the water.
#[derive(Clone, Copy, Debug)]
pub struct WaterWind {
    pub speed_kn: f64,
    pub from_deg: f64,
}

pub fn wind_over_water(wind: Wind, current: Current) -> WaterWind {
    if current == Current::default() {
        return WaterWind { speed_kn: wind.speed_kn, from_deg: wind.from_deg };
    }
    let (sin, cos) = wind.from_deg.to_radians().sin_cos();
    let east_kn = -wind.speed_kn * sin - current.east_kn;
    let north_kn = -wind.speed_kn * cos - current.north_kn;
    WaterWind { speed_kn: east_kn.hypot(north_kn), from_deg: from_direction_deg(east_kn, north_kn) }
}
