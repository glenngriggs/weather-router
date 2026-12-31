//! Wind at one place and time.

use crate::sphere::normalize_direction_deg;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wind {
    pub speed_kn: f64,
    /// The true direction the wind comes from.
    pub from_deg: f64,
    /// The strongest gust forecast around this time. Never used for boat speed.
    pub gust_kn: Option<f64>,
}

/// Two winds that cancel out more closely than this have no direction left.
pub(crate) const CALM_KN: f64 = 1e-6;

/// The direction the wind comes from, given which way the air moves.
pub fn from_direction_deg(east: f64, north: f64) -> f64 {
    normalize_direction_deg((-east).atan2(-north).to_degrees())
}
