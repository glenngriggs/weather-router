//! Checks where a boat starts if the place somebody asked for is on land.

#![allow(clippy::unwrap_used)]

mod made_up;

use made_up::miles;
use weather_router_engine::land::Land;
use weather_router_engine::nearest_water::{nearest_water, nearest_water_that_leads_far};
use weather_router_engine::sphere::{Position, distance_nm};

const HERE: Position = Position { lat_deg: 0.0, lon_deg: 0.0 };

/// Corners in miles north and east.
fn land(rings: &[&[(f64, f64)]]) -> Land {
    let ring = |corners: &&[(f64, f64)]| corners.iter().map(|&(north, east)| miles(north, east)).collect();
    Land::new(rings.iter().map(ring).collect())
}

/// The coast runs north and south a mile east of the place, with land up to 20 miles west of it.
const COAST: &[(f64, f64)] = &[(-20.0, -20.0), (20.0, -20.0), (20.0, 1.0), (-20.0, 1.0)];

/// A ring inside another one is water, as in the land files.
fn pond(from_east_nm: f64, to_east_nm: f64) -> [(f64, f64); 4] {
    [(-0.4, from_east_nm), (0.4, from_east_nm), (0.4, to_east_nm), (-0.4, to_east_nm)]
}

#[test]
fn a_place_on_open_water_stays() {
    let shore = miles(0.0, 1.01);
    let found = nearest_water(&land(&[COAST]), shore).unwrap();
    assert!(distance_nm(shore, found) < 1e-9);
}

/// The nearest water with a tenth of a mile of room is 1.1 miles east.
#[test]
fn a_place_on_land_moves_to_the_nearest_water_with_room() {
    let found = nearest_water(&land(&[COAST]), HERE).unwrap();
    assert!((1.1..1.2).contains(&distance_nm(HERE, found)));
    assert!(found.lat_deg.abs() * 60.0 < 0.03);
}

/// The pond is wide enough, but no boat gets out of it.
#[test]
fn a_pond_is_not_taken_for_open_water() {
    let pond = pond(-0.92, -0.12);
    let coast = land(&[COAST, &pond]);
    for place in [HERE, miles(0.0, -0.5)] {
        let found = nearest_water(&coast, place).unwrap();
        assert!(found.lon_deg * 60.0 > 1.09, "{found:?}");
    }
}

/// The bay is the same pond with a way out, 0.2 miles wide.
#[test]
fn a_bay_with_a_way_out_is_open_water() {
    let bay = [
        (-0.4, -0.92),
        (0.4, -0.92),
        (0.4, -0.12),
        (0.11, -0.12),
        (0.11, 1.0),
        (20.0, 1.0),
        (20.0, -20.0),
        (-20.0, -20.0),
        (-20.0, 1.0),
        (-0.11, 1.0),
        (-0.11, -0.12),
        (-0.4, -0.12),
    ];
    let inside = miles(0.0, -0.5);
    assert!(distance_nm(nearest_water(&land(&[&bay]), inside).unwrap(), inside) < 1e-9);
    // From a mile west of it, the bay is the nearest water.
    let found = nearest_water(&land(&[&bay]), miles(0.0, -1.5)).unwrap();
    assert!((-0.85..-0.75).contains(&(found.lon_deg * 60.0)), "{found:?}");
}

/// The pool starts 3.4 miles south of the place and ends 7 miles south of it, so it leads out of the searched
/// circle, but no boat gets out of it. The sea is 3.6 miles east.
#[test]
fn a_long_pool_does_not_lead_far() {
    let coast = |east_nm: f64| [(-20.0, -20.0), (20.0, -20.0), (20.0, east_nm), (-20.0, east_nm)];
    let pool = [(-7.0, -0.3), (-3.4, -0.3), (-3.4, 0.3), (-7.0, 0.3)];
    let by_the_sea = land(&[&coast(3.5), &pool]);
    let near = nearest_water(&by_the_sea, HERE).unwrap();
    assert!((-3.6..-3.5).contains(&(near.lat_deg * 60.0)), "{near:?}");
    let far = nearest_water_that_leads_far(&by_the_sea, HERE).unwrap();
    assert!((3.6..3.7).contains(&(far.lon_deg * 60.0)), "{far:?}");
    assert!(nearest_water_that_leads_far(&land(&[&coast(20.0), &pool]), HERE).is_none());
    // A place on open water stays, like with the other rule.
    let at_sea = miles(0.0, 5.0);
    assert!(distance_nm(nearest_water_that_leads_far(&by_the_sea, at_sea).unwrap(), at_sea) < 1e-9);
}

/// A canal of 0.04 miles is too narrow for the squares of this search. Whoever clicks into it
/// still means it, and the boat can get out.
#[test]
fn a_place_in_a_narrow_canal_stays() {
    let banks = [
        &[(-20.0, -20.0), (-0.01, -20.0), (-0.01, 1.0), (-20.0, 1.0)][..],
        &[(20.0, -20.0), (0.03, -20.0), (0.03, 1.0), (20.0, 1.0)],
    ];
    let place = miles(0.012, 0.0);
    assert!(distance_nm(nearest_water(&land(&banks), place).unwrap(), place) < 1e-9);
}

#[test]
fn there_is_nothing_beyond_four_miles() {
    let coast = land(&[COAST]);
    assert!(
        (3.9..4.0)
            .contains(&distance_nm(miles(0.0, -2.82), nearest_water(&coast, miles(0.0, -2.82)).unwrap()))
    );
    assert!(nearest_water(&coast, miles(0.0, -3.2)).is_none());
}
