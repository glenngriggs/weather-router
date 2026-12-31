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
    // Nearly every call is already in range, and the division is slow.
    if (-180.0..180.0).contains(&lon_deg) { lon_deg } else { (lon_deg + 180.0).rem_euclid(360.0) - 180.0 }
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

/// The length of an arrow from its two parts. `f64::hypot` also takes care of numbers near the ends
/// of the range, which none here are, and that made it a quarter of the work in a browser.
pub(crate) fn length([east, north]: [f64; 2]) -> f64 {
    (east * east + north * north).sqrt()
}

/// The place a few miles east and north of another one. Meant for single steps
/// of a route, where the bend of the earth inside the step does not matter.
pub fn offset(from: Position, east_nm: f64, north_nm: f64) -> Position {
    let lat_change_deg = north_nm / NM_PER_DEGREE;
    let middle_lat = (from.lat_deg + lat_change_deg / 2.0).to_radians();
    Position {
        lat_deg: from.lat_deg + lat_change_deg,
        lon_deg: normalize_lon_deg(from.lon_deg + east_nm / (NM_PER_DEGREE * middle_lat.cos())),
    }
}

/// Places along the great circle to another place, at most this far apart. The last one is its end.
pub(crate) fn places_between(from: Position, to: Position, apart_nm: f64) -> impl Iterator<Item = Position> {
    let to = FlatSea::around(to);
    let mut here = FlatSea::around(from);
    let pieces = (length(here.way_to(&to)) / apart_nm).ceil().max(1.0) as u32;
    (1..=pieces).rev().map(move |pieces_left| {
        let [east_nm, north_nm] = here.way_to(&to).map(|miles| miles / f64::from(pieces_left));
        here = FlatSea::around(here.offset(east_nm, north_nm));
        here.middle
    })
}

/// The sea around one point, taken as flat. The slow math is done once here, so that
/// the search can try many steps from the same point cheaply.
#[derive(Clone, Copy)]
pub(crate) struct FlatSea {
    pub middle: Position,
    lat_sin: f64,
    lat_cos: f64,
    lon_sin: f64,
    lon_cos: f64,
}

impl FlatSea {
    pub fn around(middle: Position) -> Self {
        let (lat_sin, lat_cos) = middle.lat_deg.to_radians().sin_cos();
        let (lon_sin, lon_cos) = middle.lon_deg.to_radians().sin_cos();
        Self { middle, lat_sin, lat_cos, lon_sin, lon_cos }
    }

    /// Miles east and north to another point, along the great circle.
    pub fn way_to(&self, to: &FlatSea) -> [f64; 2] {
        let (x, y, z) = (to.lat_cos * to.lon_cos, to.lat_cos * to.lon_sin, to.lat_sin);
        let outward = x * self.lon_cos + y * self.lon_sin;
        let east = y * self.lon_cos - x * self.lon_sin;
        let north = z * self.lat_cos - outward * self.lat_sin;
        let up = z * self.lat_sin + outward * self.lat_cos;
        let across = length([east, north]);
        if across == 0.0 {
            return [0.0, 0.0];
        }
        let distance_nm = across.atan2(up).to_degrees() * NM_PER_DEGREE;
        [east / across * distance_nm, north / across * distance_nm]
    }

    /// The same as the function `offset`, with the cosine taken from its series.
    pub fn offset(&self, east_nm: f64, north_nm: f64) -> Position {
        let lat_change_deg = north_nm / NM_PER_DEGREE;
        let half = lat_change_deg.to_radians() / 2.0;
        let middle_cos = self.lat_cos * (1.0 - half * half / 2.0) - self.lat_sin * half;
        Position {
            lat_deg: self.middle.lat_deg + lat_change_deg,
            lon_deg: normalize_lon_deg(self.middle.lon_deg + east_nm / (NM_PER_DEGREE * middle_cos)),
        }
    }
}
