//! Where the way over water leads through narrow water, as out of a harbor or along a channel. A boat can
//! only beat through it in short steps.

use crate::land::Barriers;
use crate::sphere::{Position, distance_nm, initial_bearing_deg, offset};

/// Wider water needs no shorter steps.
const WIDEST_NM: f64 = 2.0;
/// How far apart the width is measured.
const LOOK_EVERY_NM: f64 = 0.05;
/// The width is exact to this.
const EXACT_NM: f64 = 0.01;
/// The next place is kept this share of the width further on.
const KEPT_SHARE: f64 = 0.25;

#[derive(Clone, Copy, Debug)]
pub struct NarrowPlace {
    pub position: Position,
    /// From shore to shore, across the way.
    pub width_nm: f64,
    /// Where the way leads here.
    pub course_deg: f64,
}

/// The narrow places on a way over water.
pub fn narrow_places(barriers: Barriers, way: &[Position]) -> Vec<NarrowPlace> {
    let mut places: Vec<NarrowPlace> = Vec::new();
    for leg in way.windows(2) {
        let (length_nm, bearing_deg) = (distance_nm(leg[0], leg[1]), initial_bearing_deg(leg[0], leg[1]));
        let looks = (length_nm / LOOK_EVERY_NM).ceil() as u32;
        for look in 0..=looks {
            let position =
                towards(leg[0], bearing_deg, length_nm * f64::from(look) / f64::from(looks.max(1)));
            let Some(width_nm) = width_nm(barriers, position, bearing_deg) else { continue };
            let is_new = places.last().is_none_or(|last| {
                distance_nm(last.position, position) >= KEPT_SHARE * last.width_nm
                    || width_nm < (1.0 - KEPT_SHARE) * last.width_nm
            });
            if is_new {
                places.push(NarrowPlace { position, width_nm, course_deg: bearing_deg });
            }
        }
    }
    places
}

/// The width of the water across a course. Nothing if it is wide.
fn width_nm(barriers: Barriers, position: Position, course_deg: f64) -> Option<f64> {
    let port_nm = shore_nm(barriers, position, course_deg - 90.0, WIDEST_NM)?;
    let starboard_nm = shore_nm(barriers, position, course_deg + 90.0, WIDEST_NM - port_nm)?;
    Some(port_nm + starboard_nm)
}

/// How far it is to the shore in one direction, if it is not further than the given distance.
fn shore_nm(barriers: Barriers, from: Position, bearing_deg: f64, most_nm: f64) -> Option<f64> {
    let is_crossed = |nm: f64| barriers.is_crossed(from, towards(from, bearing_deg, nm));
    if !is_crossed(most_nm) {
        return None;
    }
    let (mut clear_nm, mut crossed_nm) = (0.0, most_nm);
    while crossed_nm - clear_nm > EXACT_NM {
        let middle_nm = (clear_nm + crossed_nm) / 2.0;
        if is_crossed(middle_nm) { crossed_nm = middle_nm } else { clear_nm = middle_nm }
    }
    Some(crossed_nm)
}

fn towards(from: Position, bearing_deg: f64, nm: f64) -> Position {
    let (sin, cos) = bearing_deg.to_radians().sin_cos();
    offset(from, nm * sin, nm * cos)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::land::Land;

    /// Near the equator a minute of a degree is a mile in both directions.
    fn miles(north_nm: f64, east_nm: f64) -> Position {
        Position { lat_deg: north_nm / 60.0, lon_deg: east_nm / 60.0 }
    }

    /// The way leads east through a gap of 0.4 miles between two coasts, from mile 3 to mile 5. It is 0.1 miles
    /// from the southern one. A lone rock beside the way makes nothing narrow.
    #[test]
    fn the_width_of_a_gap_is_measured_across_the_way() {
        let block = |south: f64, north: f64, west: f64, east: f64| {
            vec![miles(south, west), miles(south, east), miles(north, east), miles(north, west)]
        };
        let coasts = [block(-9.0, -0.1, 3.0, 5.0), block(0.3, 9.0, 3.0, 5.0), block(-0.2, -0.1, 8.0, 8.1)];
        let land = Land::new(coasts.to_vec());
        let barriers = Barriers { land: &land, closed: &[] };
        let places = narrow_places(barriers, &[miles(0.0, 0.0), miles(0.0, 10.0)]);
        assert!(places.iter().all(|place| (place.width_nm - 0.4).abs() < 2.0 * EXACT_NM), "{places:?}");
        let east_nm = |place: &NarrowPlace| place.position.lon_deg * 60.0;
        assert!((3.0..3.1).contains(&east_nm(&places[0])));
        assert!((4.85..5.0).contains(&east_nm(&places[places.len() - 1])));
        assert!(places.windows(2).all(|pair| east_nm(&pair[1]) - east_nm(&pair[0]) < 0.2));
    }
}
