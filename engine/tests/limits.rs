//! Routes in waves, inside limits and around closed areas, with answers worked out by hand.

#![allow(clippy::unwrap_used)]

mod made_up;

use made_up::{FORECAST_END_S, HOUR_S, SteadyCurrent};
use weather_router_engine::boat::{Boat, BoatSpeeds, WaveDrag, WindRow};
use weather_router_engine::conditions::{Current, WaveField, Waves, WindField};
use weather_router_engine::land::Land;
use weather_router_engine::limits::{Limit, Limits};
use weather_router_engine::plan::plan;
use weather_router_engine::route::{Effort, Passage, RouteError, find_route};
use weather_router_engine::simulator::{SailedRoute, sail};
use weather_router_engine::sphere::{Position, distance_nm};
use weather_router_engine::wind::Wind;

/// One degree of latitude, 60 miles.
const START: Position = Position { lat_deg: 0.0, lon_deg: 0.0 };
const FINISH: Position = Position { lat_deg: 1.0, lon_deg: 0.0 };

struct MadeUp<F>(F);

/// Wind from the west, with a strength and gust that depend on the place.
impl<F: Fn(Position) -> (f64, f64)> WindField for MadeUp<F> {
    fn wind(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        let (speed_kn, gust_kn) = (self.0)(position);
        let in_forecast = (0.0..=FORECAST_END_S).contains(&time_unix_s);
        in_forecast.then_some(Wind { speed_kn, from_deg: 270.0, gust_kn: Some(gust_kn) })
    }

    fn end_unix_s(&self) -> f64 {
        FORECAST_END_S
    }
}

struct SameWaves(Waves);

impl WaveField for SameWaves {
    fn waves(&self, _: Position, _: f64) -> Option<Waves> {
        Some(self.0)
    }
}

/// 10 knots on every angle that is not close to the wind, in any wind.
fn boat() -> Boat {
    let speeds = vec![(45.0, 7.0), (60.0, 10.0), (90.0, 10.0), (120.0, 10.0), (150.0, 10.0), (180.0, 7.0)];
    let rows =
        [4.0, 40.0].map(|wind_kn| WindRow { wind_kn, speeds: speeds.clone(), no_sails_deg: Vec::new() });
    Boat {
        sails: None,
        speeds: BoatSpeeds::new(rows.to_vec()).unwrap(),
        tack_cost_s: 60.0,
        gybe_cost_s: 60.0,
        wave_drag: Some(WaveDrag { by_period: vec![(4.0, 0.2), (8.0, 0.0)] }),
        motoring: None,
    }
}

fn waves_to(to_east: f64, to_north: f64, height_m: f64, period_s: f64) -> SameWaves {
    SameWaves(Waves { height_m, period_s, to_east, to_north })
}

fn passage<'a>(
    boat: &'a Boat,
    wind: &'a dyn WindField,
    waves: Option<&'a dyn WaveField>,
    land: &'a Land,
    limits: &'a Limits,
) -> Passage<'a> {
    Passage { waves, limits, ..made_up::passage(boat, wind, land, START, FINISH) }
}

/// Hours of the search and of the simulator, which have to agree.
fn hours_in(waves: &SameWaves) -> f64 {
    let (boat, land) = (boat(), Land::default());
    let wind = MadeUp(|_| (12.0, 15.0));
    let passage = passage(&boat, &wind, Some(waves), &land, &Limits::NONE);
    let route = find_route(&passage).unwrap();
    let sailed_h = sail(&passage, &route).unwrap().duration_s() / HOUR_S;
    assert!((route.duration_s() / HOUR_S / sailed_h - 1.0).abs() < 0.005);
    sailed_h
}

#[test]
fn waves_slow_the_boat_by_height_period_and_direction() {
    let flat_h = hours_in(&waves_to(0.0, -1.0, 0.0, 4.0));
    let close = |hours: f64, extra: f64| (hours / flat_h / (1.0 + extra) - 1.0).abs() < 0.003;
    // From behind and in long waves nothing is lost.
    assert!(close(hours_in(&waves_to(0.0, 1.0, 1.0, 4.0)), 0.0));
    assert!(close(hours_in(&waves_to(0.0, -1.0, 1.0, 8.0)), 0.0));
    // The extra time goes with the square of the height, and is read between two periods.
    // Bearing away to put the waves off the bow does not pay for so little.
    assert!(close(hours_in(&waves_to(0.0, -1.0, 0.5, 4.0)), 0.05));
    assert!(close(hours_in(&waves_to(0.0, -1.0, 0.5, 6.0)), 0.025));
}

fn sail_within(limits: &Limits, wind: &dyn WindField, waves: Option<&dyn WaveField>) -> SailedRoute {
    let (boat, land) = (boat(), Land::default());
    let passage = passage(&boat, wind, waves, &land, limits);
    plan(&passage, Effort::Full).unwrap().sailed
}

#[test]
fn a_route_goes_around_wind_and_gusts_above_the_limit() {
    // A patch of 24 by 24 miles on the straight line. Its edge is 6 miles wide, about as
    // steep as a forecast on a grid of 9 km can be.
    let share_of_patch = |place: Position| {
        let outside_deg = ((place.lat_deg - 0.5).abs().max(place.lon_deg.abs()) - 0.2).max(0.0);
        (1.0 - outside_deg / 0.1).max(0.0)
    };
    let windy = MadeUp(|place| (12.0 + 18.0 * share_of_patch(place), 0.0));
    let gusty = MadeUp(|place| (12.0, 15.0 + 20.0 * share_of_patch(place)));
    let wind_limit = Limits { wind_kn: Some(25.0), ..Limits::NONE };
    let gust_limit = Limits { gust_kn: Some(25.0), ..Limits::NONE };
    for (wind, limits) in [(&windy as &dyn WindField, wind_limit), (&gusty, gust_limit)] {
        let straight = sail_within(&Limits::NONE, wind, None);
        let around = sail_within(&limits, wind, None);
        assert!(!straight.broken_limits(&limits).is_empty());
        assert!(around.broken_limits(&limits).is_empty());
        assert!(around.duration_s() > straight.duration_s() * 1.02);
    }
}

#[test]
fn a_limit_that_cannot_be_kept_is_named() {
    let wind = MadeUp(|_| (28.0, 28.0));
    let limits = Limits { wind_kn: Some(25.0), gust_kn: Some(40.0), ..Limits::NONE };
    let broken = sail_within(&limits, &wind, None).broken_limits(&limits);
    assert_eq!(broken.len(), 1);
    assert_eq!(broken[0].limit, Limit::Wind);
    assert!((broken[0].value - 28.0).abs() < 1e-6 && broken[0].allowed == 25.0);
}

#[test]
fn limits_can_depend_on_the_heading() {
    let wind = Wind { speed_kn: 22.0, from_deg: 0.0, gust_kn: None };
    let waves = Waves { height_m: 3.0, period_s: 7.0, to_east: 0.0, to_north: -1.0 };
    let limits = Limits {
        wind_on_the_bow_kn: Some(20.0),
        waves_on_the_bow_m: Some(2.0),
        waves_from_behind_m: Some(2.5),
        ..Limits::NONE
    };
    let broken = |angle_deg: f64| -> Vec<Limit> {
        let found = limits.broken_on_heading(wind.speed_kn, angle_deg, Some((waves, angle_deg)));
        found.map(|(limit, _, _)| limit).collect()
    };
    assert_eq!(broken(45.0), [Limit::WindOnTheBow, Limit::WavesOnTheBow]);
    assert_eq!(broken(90.0), []);
    assert_eq!(broken(150.0), [Limit::WavesFromBehind]);
}

#[test]
fn a_limit_just_above_the_wind_is_kept() {
    // Wind of 24.6 knots with a stronger patch. Only a route that uses almost all of the limit
    // gets around it.
    let share_of_patch = |place: Position| {
        let outside_deg = ((place.lat_deg - 0.5).abs().max(place.lon_deg.abs()) - 0.1).max(0.0);
        (1.0 - outside_deg / 0.3).max(0.0)
    };
    let wind = MadeUp(|place| (24.6 + 2.4 * share_of_patch(place), 0.0));
    let limits = Limits { wind_kn: Some(25.0), ..Limits::NONE };
    assert!(sail_within(&limits, &wind, None).broken_limits(&limits).is_empty());
}

#[test]
fn in_a_current_the_heading_counts_and_not_the_track() {
    let (boat, land) = (boat(), Land::default());
    let wind = MadeUp(|_| (20.0, 0.0));
    let limits = Limits { wind_on_the_bow_kn: Some(15.0), ..Limits::NONE };
    // The wind comes from the west. A current to the west turns the track to the wind, and
    // the wind over the water is stronger and further ahead than the forecast says.
    let current = SteadyCurrent(Current { east_kn: -5.0, north_kn: 0.0 });
    for finish_lon_deg in [-0.35, 0.0, 0.35] {
        let finish = Position { lat_deg: 0.6, lon_deg: finish_lon_deg };
        let free =
            Passage { finish, current: Some(&current), ..passage(&boat, &wind, None, &land, &Limits::NONE) };
        let free_route = sail(&free, &find_route(&free).unwrap()).unwrap();
        let limited = plan(&Passage { limits: &limits, ..free }, Effort::Full).unwrap().sailed;
        assert!(limited.broken_limits(&limits).is_empty());
        if free_route.broken_limits(&limits).is_empty() {
            assert!(limited.duration_s() < free_route.duration_s() * 1.005);
        }
    }
}

#[test]
fn a_limit_without_a_forecast_to_check_it_is_named() {
    struct WavesInTheSouth;
    impl WaveField for WavesInTheSouth {
        fn waves(&self, place: Position, _: f64) -> Option<Waves> {
            let waves = Waves { height_m: 0.5, period_s: 5.0, to_east: 1.0, to_north: 0.0 };
            (place.lat_deg < 0.3).then_some(waves)
        }
    }
    let limits = Limits { wave_height_m: Some(1.0), gust_kn: Some(22.0), ..Limits::NONE };
    let sailed = sail_within(&limits, &MadeUp(|_| (12.0, 15.0)), Some(&WavesInTheSouth));
    assert!(sailed.broken_limits(&limits).is_empty());
    let unchecked = sailed.unchecked_limits(&limits);
    assert_eq!(unchecked.len(), 1);
    assert_eq!(unchecked[0].limit, Limit::WaveHeight);
    assert!((unchecked[0].position.lat_deg - 0.3).abs() < 0.01);
}

#[test]
fn the_track_ends_at_the_finish() {
    let sailed = sail_within(&Limits::NONE, &MadeUp(|_| (12.0, 15.0)), None);
    let last = sailed.points.last().unwrap();
    assert!(distance_nm(last.position, FINISH) < 0.01);
    assert_eq!(last.time_unix_s, sailed.finish_unix_s);
}

#[test]
fn a_finish_in_a_closed_area_is_refused() {
    let square = |lat: f64, lon: f64| Position { lat_deg: lat, lon_deg: lon };
    let around_finish = [square(0.9, -0.1), square(0.9, 0.1), square(1.1, 0.1), square(1.1, -0.1)];
    let (boat, land) = (boat(), Land::default());
    let area = Land::new(vec![around_finish.to_vec()]);
    let closed = [&area];
    let wind = MadeUp(|_| (12.0, 15.0));
    let mut passage = passage(&boat, &wind, None, &land, &Limits::NONE);
    passage.barriers.closed = &closed;
    assert!(matches!(find_route(&passage), Err(RouteError::FinishClosed)));

    passage.finish = square(1.3, 0.0);
    let around = find_route(&passage).unwrap();
    passage.barriers.closed = &[];
    assert!(around.duration_s() > find_route(&passage).unwrap().duration_s() * 1.005);
}

#[test]
fn the_sailed_track_keeps_clear_of_rocks() {
    // Rocks a quarter of a mile wide and half a mile apart. The wind turns all the time and the
    // boat has to beat, so the simulator cannot follow the search to the meter.
    let rock = |row: i32, column: i32| {
        let (lat_deg, lon_deg) = (0.1 + 0.01 * f64::from(row), 0.003 + 0.01 * f64::from(column));
        [(-1.0, -1.0), (-1.0, 1.0), (1.0, 1.0), (1.0, -1.0)]
            .map(|(y, x)| Position { lat_deg: lat_deg + y * 2e-3, lon_deg: lon_deg + x * 2e-3 })
            .to_vec()
    };
    let rocks = (0..10).flat_map(|row| (-20..=20).map(move |column| (row, column)));
    let land = Land::new(rocks.map(|(row, column)| rock(row, column)).collect());
    let boat = boat();
    let mut passage = passage(&boat, &TurningWind, None, &land, &Limits::NONE);
    passage.finish = Position { lat_deg: 0.3, lon_deg: 0.0 };

    let plan = plan(&passage, Effort::Full).unwrap();
    assert!(plan.touches.is_empty());
    let legs = plan.sailed.points.windows(2);
    assert_eq!(legs.filter(|leg| land.is_crossed(leg[0].position, leg[1].position)).count(), 0);
}

/// Wind from ahead that swings by 20 degrees to each side twice an hour.
struct TurningWind;

impl WindField for TurningWind {
    fn wind(&self, _: Position, time_unix_s: f64) -> Option<Wind> {
        let from_deg = (20.0 * (time_unix_s / 1800.0 * std::f64::consts::TAU).sin()).rem_euclid(360.0);
        (0.0..=FORECAST_END_S).contains(&time_unix_s).then_some(Wind {
            speed_kn: 12.0,
            from_deg,
            gust_kn: None,
        })
    }

    fn end_unix_s(&self) -> f64 {
        FORECAST_END_S
    }
}

/// The wind rises by 1 knot every hour until it falls again after 8 hours.
#[test]
fn a_broken_limit_shows_its_worst_value_and_when_it_was_first_broken() {
    struct RiseAndFall;
    impl WindField for RiseAndFall {
        fn wind(&self, _: Position, time_unix_s: f64) -> Option<Wind> {
            let hours = time_unix_s / HOUR_S;
            Some(Wind { speed_kn: 18.0 - (hours - 2.0).abs(), from_deg: 270.0, gust_kn: None })
        }

        fn end_unix_s(&self) -> f64 {
            FORECAST_END_S
        }
    }
    let limits = Limits { wind_kn: Some(17.0), ..Limits::NONE };
    let broken = sail_within(&limits, &RiseAndFall, None).broken_limits(&limits);
    assert_eq!(broken.len(), 1);
    assert!((broken[0].value - 18.0).abs() < 0.02);
    assert!((broken[0].time_unix_s - 2.0 * HOUR_S).abs() < 61.0);
    assert!((broken[0].first_time_unix_s - HOUR_S).abs() < 61.0);
    assert!((broken[0].position.lat_deg * 60.0 - 20.0).abs() < 1.0);
}

/// On the straight line the wind is just below the limit. A search that keeps away from the limit
/// would go around for nothing.
#[test]
fn a_route_that_breaks_nothing_is_not_changed() {
    let wind = MadeUp(|place: Position| (if place.lon_deg.abs() < 0.05 { 24.9 } else { 24.0 }, 0.0));
    let limits = Limits { wind_kn: Some(25.0), ..Limits::NONE };
    let hours = |limits: &Limits| sail_within(limits, &wind, None).duration_s() / HOUR_S;
    assert_eq!(hours(&limits), hours(&Limits::NONE));
}
