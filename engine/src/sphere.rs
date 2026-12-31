//! Distances and bearings on a round earth.

/// One nautical mile is one minute of arc, so a full turn is 21,600 miles.
pub(crate) const NM_PER_DEGREE: f64 = 60.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Position {
    pub lat_deg: f64,
    pub lon_deg: f64,
}

/// Brings a longitude into the range from -180 up to but not including 180.
pub fn normalize_lon_deg(lon_deg: f64) -> f64 {
    (lon_deg + 180.0).rem_euclid(360.0) - 180.0
}

/// Brings a compass direction into the range from 0 up to but not including 360.
pub fn normalize_direction_deg(direction_deg: f64) -> f64 {
    let direction_deg = direction_deg.rem_euclid(360.0);
    // A tiny negative angle rounds up to exactly 360, and -0 would print a minus sign.
    if direction_deg >= 360.0 || direction_deg == 0.0 { 0.0 } else { direction_deg }
}

pub fn distance_nm(from: Position, to: Position) -> f64 {
    let (from_lat, to_lat) = (from.lat_deg.to_radians(), to.lat_deg.to_radians());
    let half_lat = (to_lat - from_lat) / 2.0;
    let half_lon = (to.lon_deg - from.lon_deg).to_radians() / 2.0;
    // The haversine form stays exact for points that are close together.
    let h = half_lat.sin().powi(2) + from_lat.cos() * to_lat.cos() * half_lon.sin().powi(2);
    2.0 * h.min(1.0).sqrt().asin().to_degrees() * NM_PER_DEGREE
}

/// The true heading at the start of the great circle from one point to another.
pub fn initial_bearing_deg(from: Position, to: Position) -> f64 {
    let (from_lat, to_lat) = (from.lat_deg.to_radians(), to.lat_deg.to_radians());
    let lon_change = (to.lon_deg - from.lon_deg).to_radians();
    let east = lon_change.sin() * to_lat.cos();
    let north = from_lat.cos() * to_lat.sin() - from_lat.sin() * to_lat.cos() * lon_change.cos();
    normalize_direction_deg(east.atan2(north).to_degrees())
}
