//! Routes a saved case, so that the same passage can be repeated after every change.

use std::error::Error;
use std::fs;
use std::path::Path;
use std::time::Instant;

use serde::Deserialize;
use weather_router_engine::best_wind::BestWind;
use weather_router_engine::boat::Boat;
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::Limits;
use weather_router_engine::route::{Passage, Route, RouteError};
use weather_router_engine::simulator::sail;
use weather_router_engine::sphere::Position;

use crate::read_model;

const CASES: &str = "tests/cases";
const WEATHER: &str = "tests/weather";
const BOATS: &str = "tests/boats";
pub(crate) const LAND: &str = "web/public/map/land";
const HOUR_S: f64 = 3600.0;

#[derive(Deserialize)]
struct Case {
    name: String,
    boat: String,
    start: Place,
    finish: Place,
    departure_unix_s: f64,
    /// The best model first.
    wind: Vec<WindSource>,
}

#[derive(Deserialize)]
struct Place {
    lat_deg: f64,
    lon_deg: f64,
}

#[derive(Deserialize)]
struct WindSource {
    model: String,
}

pub fn route(
    name: &str,
    find_route: impl Fn(&Passage) -> Result<Route, RouteError>,
) -> Result<(), Box<dyn Error>> {
    let case: Case = serde_json::from_slice(&read(&format!("{CASES}/{name}.json"))?)?;
    let models = case.wind.iter().map(|wind| read_model(&format!("{WEATHER}/{name}/{}.wind", wind.model)));
    let wind = BestWind::new(models.collect::<Result<_, _>>()?);
    let boat = Boat::from_json(&String::from_utf8(read(&format!("{BOATS}/{}.json", case.boat))?)?)?;
    let land = read_land(Path::new(LAND))?;
    let passage = Passage {
        start: Position { lat_deg: case.start.lat_deg, lon_deg: case.start.lon_deg },
        finish: Position { lat_deg: case.finish.lat_deg, lon_deg: case.finish.lon_deg },
        departure_unix_s: case.departure_unix_s,
        boat: &boat,
        wind: &wind,
        current: None,
        waves: None,
        barriers: Barriers { land: &land, closed: &[] },
        limits: &Limits::NONE,
        tack: None,
        sails: None,
        band: None,
    };
    let started = Instant::now();
    let route = find_route(&passage)?;
    let search_s = started.elapsed().as_secs_f64();
    let sailed = sail(&passage, &route)?;
    let crossings =
        sailed.points.windows(2).filter(|leg| land.is_crossed(leg[0].position, leg[1].position)).count();
    println!(
        "{}: {:.3} h, search {:.3} h, {crossings} land crossings, found in {search_s:.1} s",
        case.name,
        sailed.duration_s() / HOUR_S,
        route.duration_s() / HOUR_S
    );
    Ok(())
}

pub(crate) fn read_land(folder: &Path) -> Result<Land, Box<dyn Error>> {
    let mut tiles = Vec::new();
    for entry in fs::read_dir(folder).map_err(|error| format!("cannot open {}: {error}", folder.display()))? {
        let path = entry?.path();
        if path.extension().is_some_and(|extension| extension == "bin") {
            tiles.push(fs::read(path)?);
        }
    }
    Ok(Land::from_files(tiles.iter().map(Vec::as_slice))?)
}

fn read(file: &str) -> Result<Vec<u8>, Box<dyn Error>> {
    fs::read(file).map_err(|error| format!("cannot open {file}: {error}").into())
}
