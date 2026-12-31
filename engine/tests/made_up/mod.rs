//! A boat, winds and currents with round numbers, for answers that can be worked out by hand.

// Every test file is compiled on its own and uses only some of this.
#![allow(dead_code)]

use weather_router_engine::boat::{Boat, BoatSpeeds, WindRow};
use weather_router_engine::conditions::{Current, CurrentField, WindField};
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::Limits;
use weather_router_engine::route::Passage;
use weather_router_engine::sphere::Position;
use weather_router_engine::wind::Wind;

pub const HOUR_S: f64 = 3600.0;
pub const FORECAST_END_S: f64 = 400.0 * HOUR_S;
pub const TACK_COST_S: f64 = 60.0;
pub const GYBE_COST_S: f64 = 90.0;

/// A strip with hardly any wind lies across the way. It is so narrow that the search steps over it,
/// but the boat loses half an hour in it. Further on the wind dies after 3.8 hours,
/// but not to the north and to the south.
pub fn strip_and_dying_wind(place: Position, time_s: f64) -> (f64, f64) {
    let (north_nm, east_nm) = (place.lat_deg * 60.0, place.lon_deg * 60.0);
    let is_strip = (20.0..20.5).contains(&east_nm);
    let dies = (30.0..40.0).contains(&east_nm) && north_nm.abs() < 8.0 && time_s > 3.8 * HOUR_S;
    (if is_strip || dies { 1.0 } else { 12.0 }, 0.0)
}

/// Wind given by a formula. It says how strong and from where.
pub struct MadeUpWind<F>(pub F);

impl<F: Fn(Position, f64) -> (f64, f64)> WindField for MadeUpWind<F> {
    fn wind(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        let (speed_kn, from_deg) = (self.0)(position, time_unix_s);
        let in_forecast = (0.0..=FORECAST_END_S).contains(&time_unix_s);
        in_forecast.then_some(Wind { speed_kn, from_deg, gust_kn: None })
    }

    fn end_unix_s(&self) -> f64 {
        FORECAST_END_S
    }
}

/// The same wind in a forecast that ends sooner.
pub struct EndingWind<'a> {
    pub wind: &'a dyn WindField,
    pub end_unix_s: f64,
}

impl WindField for EndingWind<'_> {
    fn wind(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        if time_unix_s <= self.end_unix_s { self.wind.wind(position, time_unix_s) } else { None }
    }

    fn end_unix_s(&self) -> f64 {
        self.end_unix_s
    }
}

pub struct SteadyCurrent(pub Current);

impl CurrentField for SteadyCurrent {
    fn current(&self, _: Position, _: f64) -> Option<Current> {
        Some(self.0)
    }

    fn strongest_kn(&self) -> f64 {
        self.0.east_kn.hypot(self.0.north_kn)
    }
}

pub fn at(lat_deg: f64, lon_deg: f64) -> Position {
    Position { lat_deg, lon_deg }
}

/// Miles north and east of a place on the equator, where the sea is as good as flat.
pub fn miles(north_nm: f64, east_nm: f64) -> Position {
    at(north_nm / 60.0, east_nm / 60.0)
}

/// A passage that starts at time 0, with nothing in the way but land.
pub fn passage<'a>(
    boat: &'a Boat,
    wind: &'a dyn WindField,
    land: &'a Land,
    start: Position,
    finish: Position,
) -> Passage<'a> {
    Passage {
        start,
        finish,
        departure_unix_s: 0.0,
        boat,
        wind,
        current: None,
        waves: None,
        barriers: Barriers { land, closed: &[] },
        limits: &Limits::NONE,
        tack: None,
        sails: None,
        band: None,
    }
}

/// Round numbers in the style of a fast trimaran, not a real boat.
pub fn boat() -> Boat {
    let row = |wind_kn: f64, scale: f64| {
        let points = [
            (45.0, 0.62),
            (60.0, 0.84),
            (90.0, 1.0),
            (110.0, 1.02),
            (135.0, 0.9),
            (150.0, 0.7),
            (180.0, 0.5),
        ];
        WindRow {
            wind_kn,
            speeds: points.map(|(angle_deg, share)| (angle_deg, share * scale)).to_vec(),
            no_sails_deg: Vec::new(),
        }
    };
    let rows = vec![
        row(4.0, 4.0),
        row(8.0, 8.0),
        row(12.0, 11.0),
        row(16.0, 13.0),
        row(20.0, 14.5),
        row(25.0, 15.5),
    ];
    Boat {
        speeds: BoatSpeeds::new(rows).unwrap(),
        tack_cost_s: TACK_COST_S,
        gybe_cost_s: GYBE_COST_S,
        wave_drag: None,
        sails: None,
        motoring: None,
    }
}

/// Numbers that look random and are the same in every run, after the steps of Knuth's MMIX.
pub struct Random(pub u64);

impl Random {
    pub fn between(&mut self, low: f64, high: f64) -> f64 {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        // The low bits repeat soon.
        low + (high - low) * (self.0 >> 11) as f64 / (1_u64 << 53) as f64
    }
}

pub fn assert_close(actual: f64, expected: f64, tolerance: f64) {
    let error = actual / expected - 1.0;
    assert!(
        error.abs() <= tolerance,
        "got {actual}, expected {expected}, off by {:.3} percent",
        error * 100.0
    );
}
