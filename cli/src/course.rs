//! Sails boats around courses with marks, to compare them with race results.

use std::collections::HashMap;
use std::error::Error;
use std::fs;
use std::io::{self, BufRead};
use std::panic::resume_unwind;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

use serde::Deserialize;
use weather_router_engine::best_wind::BestWind;
use weather_router_engine::boat::Boat;
use weather_router_engine::conditions::{CurrentField, WaveField};
use weather_router_engine::course::{Mark, plan_course};
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::Limits;
use weather_router_engine::plan::PlanError;
use weather_router_engine::route::{Effort, Passage};
use weather_router_engine::sphere::Position;
use weather_router_engine::water_models::{BestCurrent, BestWaves};

use crate::case::{LAND, read_land};
use crate::read_model;

const HOUR_S: f64 = 3600.0;

/// One line of input.
#[derive(Deserialize)]
struct Race {
    boat: String,
    wind: String,
    current: Option<String>,
    waves: Option<String>,
    start_unix_s: f64,
    /// Start, marks and finish, each as latitude and longitude.
    course: Vec<[f64; 2]>,
}

/// Reads one race from each line and prints the hours each takes, in the same order.
/// A race without an answer gets the number of the leg and the reason instead.
pub fn sail_courses() -> Result<(), Box<dyn Error>> {
    let lines = io::stdin().lock().lines().collect::<Result<Vec<_>, _>>()?;
    let races = lines.iter().map(|line| serde_json::from_str(line)).collect::<Result<Vec<Race>, _>>()?;
    let land = read_land(Path::new(LAND))?;
    let mut boats = HashMap::new();
    let mut winds = HashMap::new();
    let mut currents = HashMap::new();
    let mut waves = HashMap::new();
    for race in &races {
        if !boats.contains_key(&race.boat) {
            boats.insert(&race.boat, Boat::from_json(&fs::read_to_string(&race.boat)?)?);
        }
        if !winds.contains_key(&race.wind) {
            winds.insert(&race.wind, BestWind::new(vec![read_model(&race.wind)?]));
        }
        if let Some(path) = &race.current
            && !currents.contains_key(path)
        {
            currents.insert(path, BestCurrent::from_files([fs::read(path)?.as_slice()])?);
        }
        if let Some(path) = &race.waves
            && !waves.contains_key(path)
        {
            waves.insert(path, BestWaves::from_files([fs::read(path)?.as_slice()])?);
        }
    }
    let answer = |race: &Race| {
        let current = race.current.as_ref().map(|path| &currents[path] as &dyn CurrentField);
        let waves = race.waves.as_ref().map(|path| &waves[path] as &dyn WaveField);
        sail_course(race, &boats[&race.boat], &winds[&race.wind], current, waves, &land)
    };
    for hours in in_parallel(&races, &answer) {
        println!("{hours}");
    }
    Ok(())
}

fn sail_course(
    race: &Race,
    boat: &Boat,
    wind: &BestWind,
    current: Option<&dyn CurrentField>,
    waves: Option<&dyn WaveField>,
    land: &Land,
) -> String {
    let place = |&[lat_deg, lon_deg]: &[f64; 2]| Position { lat_deg, lon_deg };
    let [start, marks @ .., finish] = race.course.as_slice() else {
        return "leg 1: a course needs a start and a finish".into();
    };
    let passage = Passage {
        start: place(start),
        finish: place(finish),
        departure_unix_s: race.start_unix_s,
        boat,
        wind,
        current,
        waves,
        barriers: Barriers { land, closed: &[] },
        limits: &Limits::NONE,
        tack: None,
        sails: None,
        band: None,
    };
    let marks: Vec<Mark> = marks.iter().map(|mark| Mark { position: place(mark), side: None }).collect();
    match plan_course(&passage, &marks, Effort::Full) {
        Ok(plan) => format!("{:.4}", plan.sailed.duration_s() / HOUR_S),
        Err(error @ PlanError::Leg { .. }) => error.to_string(),
        Err(error) => format!("leg 1: {error}"),
    }
}

pub(crate) fn in_parallel<T: Sync>(items: &[T], work: &(impl Fn(&T) -> String + Sync)) -> Vec<String> {
    let next = AtomicUsize::new(0);
    let threads = thread::available_parallelism().map_or(1, usize::from).min(16);
    let mut answers: Vec<(usize, String)> = thread::scope(|scope| {
        let workers = (0..threads).map(|_| {
            scope.spawn(|| {
                let mut done = Vec::new();
                loop {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    let Some(item) = items.get(index) else { return done };
                    done.push((index, work(item)));
                }
            })
        });
        let workers: Vec<_> = workers.collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().unwrap_or_else(|panic| resume_unwind(panic)))
            .collect()
    });
    answers.sort_by_key(|(index, _)| *index);
    answers.into_iter().map(|(_, answer)| answer).collect()
}
