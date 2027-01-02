//! The area a boat can reach and still finish in time, against times worked out by hand.

#![allow(clippy::unwrap_used)]

mod made_up;

use made_up::{HOUR_S, MadeUpWind, SteadyCurrent, at, boat, miles};
use weather_router_engine::boat::Boat;
use weather_router_engine::conditions::{Current, CurrentField, WindField};
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::Limits;
use weather_router_engine::reach::{ReachArea, reach_area};
use weather_router_engine::route::{Passage, RouteError};
use weather_router_engine::sphere::Position;
use weather_router_engine::wind::Wind;

const START: Position = Position { lat_deg: 0.0, lon_deg: 0.0 };

/// Wind of 12 knots from the north, with a current.
struct Sea {
    boat: Boat,
    current: SteadyCurrent,
    land: Land,
}

impl Sea {
    fn with_current(east_kn: f64, north_kn: f64) -> Self {
        Self { boat: boat(), current: SteadyCurrent(Current { east_kn, north_kn }), land: Land::default() }
    }

    fn reach(&self, finish: Position, hours: f64) -> Result<ReachArea, RouteError> {
        self.reach_in(&MadeUpWind(|_, _| (12.0, 0.0)), finish, hours)
    }

    fn reach_in(&self, wind: &dyn WindField, finish: Position, hours: f64) -> Result<ReachArea, RouteError> {
        let passage = Passage {
            start: START,
            finish,
            departure_unix_s: 0.0,
            boat: &self.boat,
            wind,
            current: Some(&self.current as &dyn CurrentField),
            waves: None,
            barriers: Barriers { land: &self.land, closed: &[] },
            limits: &Limits::NONE,
            tack: None,
            sails: None,
            band: None,
        };
        reach_area(&passage, hours * HOUR_S)
    }

    /// The time between two places near the equator. The boat drifts with the water, so it has to
    /// sail to where the finish would be if it drifted the other way. The longer the boat takes,
    /// the more that is off, so the time is found by halving.
    fn hours(&self, from: Position, to: Position) -> f64 {
        let Current { east_kn, north_kn } = self.current.0;
        let way = [(to.lon_deg - from.lon_deg) * 60.0, (to.lat_deg - from.lat_deg) * 60.0];
        // The wind over the water comes from the north and a current to the north adds to it.
        let (from_east_kn, from_north_kn) = (east_kn, 12.0 + north_kn);
        let speeds = self.boat.speeds.in_wind(from_east_kn.hypot(from_north_kn));
        let wind_deg = from_east_kn.atan2(from_north_kn).to_degrees();
        let is_enough = |hours: f64| {
            let through_water = [way[0] - east_kn * hours, way[1] - north_kn * hours];
            let course_deg = through_water[0].atan2(through_water[1]).to_degrees();
            let off_wind_deg = (course_deg - wind_deg + 540.0).rem_euclid(360.0) - 180.0;
            through_water[0].hypot(through_water[1]) <= speeds.made_good_kn(off_wind_deg.abs()) * hours
        };
        let (mut low, mut high) = (0.0, 100.0);
        for _ in 0..50 {
            let middle = (low + high) / 2.0;
            if is_enough(middle) { high = middle } else { low = middle }
        }
        high
    }

    /// Compares every cell with the times by hand, and looks for places that are left out. A tack
    /// or gybe on the way out and on the way back takes up to 0.05 hours that are not in the times
    /// by hand.
    fn check(&self, finish: Position, hours: f64) {
        let tolerance_h = 0.02 * hours;
        let area = self.reach(finish, hours).unwrap();
        let spare_h = |place: Position| hours - self.hours(START, place) - self.hours(place, finish);
        let mut worst: (f64, f64) = (0.0, 0.0);
        for cell in &area.cells {
            let arrival_h = self.hours(START, cell.middle);
            let late = cell.earliest_arrival_unix_s / HOUR_S - arrival_h;
            let extra = cell.spare_s / HOUR_S - spare_h(cell.middle);
            assert!(cell.spare_s >= 0.0);
            worst = (worst.0.max(late.abs()), worst.1.max(extra.abs()));
        }
        assert!(worst.0 < tolerance_h && worst.1 < tolerance_h, "off by {worst:?} of {hours} hours");

        let reached = |place: Position| {
            let is_in = |cell: &Position| {
                let miles = ((cell.lat_deg - place.lat_deg) * 60.0, (cell.lon_deg - place.lon_deg) * 60.0);
                miles.0.abs() <= 0.51 * area.cell_nm && miles.1.abs() <= 0.51 * area.cell_nm
            };
            area.cells.iter().any(|cell| is_in(&cell.middle))
        };
        for (row, column) in (-20..=20).flat_map(|row| (-20..=40).map(move |column| (row, column))) {
            let place = at(f64::from(row) / 40.0, f64::from(column) / 40.0);
            if spare_h(place) > tolerance_h {
                assert!(reached(place), "{place:?} is left out, with {} h to spare", spare_h(place));
            }
        }
    }
}

#[test]
fn the_area_of_good_routes_matches_the_times_by_hand() {
    let finish = at(0.0, 1.0);
    for current in [(0.0, 0.0), (0.0, 2.0), (-1.5, 1.0)] {
        let sea = Sea::with_current(current.0, current.1);
        let best_h = sea.hours(START, finish);
        for share in [1.02, 1.2] {
            sea.check(finish, share * best_h);
        }
    }
}

#[test]
fn a_day_sail_goes_as_far_as_there_is_time_to_come_back() {
    for current in [(0.0, 0.0), (0.0, 2.0)] {
        Sea::with_current(current.0, current.1).check(START, 6.0);
    }
}

/// A canal of 180 meters and 3 miles leads right into the wind. The boat makes about 5 knots that way and tacks 30
/// times at a minute each, so it is at the finish behind it after less than 2 hours.
#[test]
fn a_narrow_canal_is_part_of_the_area() {
    let mut sea = Sea::with_current(0.0, 0.0);
    let bank = |near_nm: f64, far_nm: f64| {
        let corners = [(-0.5, near_nm), (3.0, near_nm), (3.0, far_nm), (-0.5, far_nm)];
        corners.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec()
    };
    let end = [(-0.5, -1.0), (-0.5, 1.0), (-0.6, 1.0), (-0.6, -1.0)];
    let end = end.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec();
    sea.land = Land::new(vec![bank(0.05, 1.0), bank(-0.05, -1.0), end]);
    let cells = sea.reach(miles(4.0, 0.0), 2.0).unwrap().cells;
    assert!(cells.iter().any(|cell| (1.0..2.0).contains(&(cell.middle.lat_deg * 60.0))));
}

#[test]
fn too_little_time_gives_an_empty_area() {
    let sea = Sea::with_current(0.0, 0.0);
    let finish = at(0.0, 1.0);
    assert!(sea.reach(finish, 0.9 * sea.hours(START, finish)).unwrap().cells.is_empty());
}

#[test]
fn a_day_sail_stays_on_its_side_of_the_land() {
    let mut sea = Sea::with_current(0.0, 0.0);
    // A wall 5 miles to the east that the boat cannot get around in time.
    let wall = [(-1.0, 5.0 / 60.0), (-1.0, 0.1), (1.0, 0.1), (1.0, 5.0 / 60.0)];
    sea.land = Land::new(vec![wall.map(|(lat_deg, lon_deg)| at(lat_deg, lon_deg)).to_vec()]);
    let area = sea.reach(START, 4.0).unwrap();
    let edges_deg = area.cells.iter().map(|cell| cell.middle.lon_deg);
    let (west_deg, east_deg) =
        edges_deg.fold((0.0_f64, 0.0_f64), |(west, east), lon| (west.min(lon), east.max(lon)));
    assert!(east_deg < 5.5 / 60.0 && west_deg < -20.0 / 60.0, "from {west_deg} to {east_deg}");
}

/// Nobody knows the wind after the forecast, so a later deadline gives the same area.
#[test]
fn a_deadline_after_the_forecast_is_moved_to_its_end() {
    struct FourHours;
    impl WindField for FourHours {
        fn wind(&self, _: Position, time_unix_s: f64) -> Option<Wind> {
            let wind = Wind { speed_kn: 12.0, from_deg: 0.0, gust_kn: None };
            (0.0..=self.end_unix_s()).contains(&time_unix_s).then_some(wind)
        }

        fn end_unix_s(&self) -> f64 {
            4.0 * HOUR_S
        }
    }
    let area = Sea::with_current(0.0, 0.0).reach_in(&FourHours, at(0.0, 0.3), 6.0).unwrap();
    assert_eq!(area.latest_finish_unix_s, 4.0 * HOUR_S);
    assert!(!area.cells.is_empty());
    let latest_s =
        area.cells.iter().map(|cell| cell.earliest_arrival_unix_s + cell.spare_s).fold(0.0, f64::max);
    assert!(latest_s < 4.0 * HOUR_S + 300.0);
}
