//! Plans passages on a forecast and sails them through the wind that really came.
//!
//! The boat does not follow the plan point by point. In another wind it could not hold those angles, and
//! would tack to and fro for hours to get back to the line. It keeps to a strip around the planned
//! track, past the same marks, and sails the angles in it that fit the wind it gets.

use std::collections::HashMap;
use std::error::Error;
use std::fs;
use std::io::{self, BufRead};
use std::iter;
use std::path::Path;

use serde::{Deserialize, Serialize};
use weather_router_engine::band::{Band, BandError};
use weather_router_engine::best_wind::BestWind;
use weather_router_engine::boat::Boat;
use weather_router_engine::conditions::{CurrentField, WaveField};
use weather_router_engine::course::{Mark, Side, plan_course};
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::Limits;
use weather_router_engine::nearest_water::nearest_water;
use weather_router_engine::plan::Plan;
use weather_router_engine::route::{Effort, Passage, RouteError, way_over_water};
use weather_router_engine::sphere::{Position, distance_nm};
use weather_router_engine::water_models::{BestCurrent, BestWaves};

use crate::case::{LAND, read_land};
use crate::course::in_parallel;
use crate::read_model;

const HOUR_S: f64 = 3600.0;
/// The same strip as around the straight way on the site, so that the boat can tack in it.
const STRAIGHT_BAND_SHARE: f64 = 0.03;
const SMALLEST_BAND_NM: f64 = 1.0;

/// One line of input. Places are latitude and longitude. The best model of a list comes first.
#[derive(Deserialize)]
struct Question {
    boat: String,
    start_unix_s: f64,
    start: [f64; 2],
    marks: Vec<CourseMark>,
    finish: [f64; 2],
    wind: Vec<String>,
    waves: Vec<String>,
    current: Vec<String>,
    /// The boat then sails in each of these too. The waves and the current stay the same.
    came: Vec<Vec<String>>,
    /// How far it can leave the planned track there, as shares of the straight way. So the strips are
    /// just as wide around every plan for the same course.
    came_shares: Vec<f64>,
    band: Option<Strip>,
    is_quick: bool,
}

#[derive(Deserialize)]
struct CourseMark {
    place: [f64; 2],
    side: Option<Side>,
}

/// The water that the route has to stay in.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Strip {
    Straight,
    /// To each side, as a share of the length of the track.
    Around {
        track: Vec<[f64; 2]>,
        share: f64,
    },
}

/// One line of output.
#[derive(Serialize)]
struct Answer {
    planned: Outcome,
    track: Vec<[f64; 2]>,
    /// For each of `came_shares` in the question, and in it for each of `came`.
    came: Vec<Vec<Outcome>>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum Outcome {
    Sailed {
        hours: f64,
        touches_land: bool,
        /// The marks that were left on the wrong side, counted from 0.
        wrong_side: Vec<usize>,
        /// The strongest wind in which the boat sailed a course that it has no sails for.
        without_sails_kn: Option<f64>,
    },
    Problem {
        problem: String,
    },
}

/// Everything that the lines read from files. Each file is only read once.
#[derive(Default)]
struct Files {
    boats: HashMap<String, Boat>,
    winds: HashMap<Vec<String>, BestWind>,
    waves: HashMap<Vec<String>, BestWaves>,
    currents: HashMap<Vec<String>, BestCurrent>,
}

/// Reads one question from each line and prints the answers in the same order, both as JSON.
pub fn sail_passages() -> Result<(), Box<dyn Error>> {
    let lines = io::stdin().lock().lines().collect::<Result<Vec<_>, _>>()?;
    let questions =
        lines.iter().map(|line| serde_json::from_str(line)).collect::<Result<Vec<Question>, _>>()?;
    let land = read_land(Path::new(LAND))?;
    let mut files = Files::default();
    for question in &questions {
        files.read_for(question)?;
    }
    let answer = |question: &Question| {
        let answer = answer(question, &files, &land).unwrap_or_else(|error| Answer {
            planned: problem(error.as_ref()),
            track: vec![],
            came: vec![],
        });
        serde_json::to_string(&answer).unwrap_or_else(|error| error.to_string())
    };
    for line in in_parallel(&questions, &answer) {
        println!("{line}");
    }
    Ok(())
}

impl Files {
    fn read_for(&mut self, question: &Question) -> Result<(), Box<dyn Error>> {
        if !self.boats.contains_key(&question.boat) {
            let boat = Boat::from_json(&fs::read_to_string(&question.boat)?)?;
            self.boats.insert(question.boat.clone(), boat);
        }
        for files in question.came.iter().chain([&question.wind]) {
            if !self.winds.contains_key(files) {
                let models = files.iter().map(|file| read_model(file)).collect::<Result<_, _>>()?;
                self.winds.insert(files.clone(), BestWind::new(models));
            }
        }
        if !question.waves.is_empty() && !self.waves.contains_key(&question.waves) {
            let waves = read_all(&question.waves)?;
            self.waves
                .insert(question.waves.clone(), BestWaves::from_files(waves.iter().map(Vec::as_slice))?);
        }
        if !question.current.is_empty() && !self.currents.contains_key(&question.current) {
            let current = read_all(&question.current)?;
            self.currents.insert(
                question.current.clone(),
                BestCurrent::from_files(current.iter().map(Vec::as_slice))?,
            );
        }
        Ok(())
    }
}

fn read_all(files: &[String]) -> Result<Vec<Vec<u8>>, Box<dyn Error>> {
    let read = |file| fs::read(file).map_err(|error| format!("cannot open {file}: {error}").into());
    files.iter().map(read).collect()
}

fn answer(question: &Question, files: &Files, land: &Land) -> Result<Answer, Box<dyn Error>> {
    let barriers = Barriers { land, closed: &[] };
    let [start, finish] = [question.start, question.finish].map(position);
    let way = straight_way(question, barriers)?;
    let band = question.band.as_ref().map(|strip| strip.band(&way)).transpose()?;
    let passage = Passage {
        start,
        finish,
        departure_unix_s: question.start_unix_s,
        boat: &files.boats[&question.boat],
        wind: &files.winds[&question.wind],
        current: files.currents.get(&question.current).map(|current| current as &dyn CurrentField),
        waves: files.waves.get(&question.waves).map(|waves| waves as &dyn WaveField),
        barriers,
        limits: &Limits::NONE,
        tack: None,
        sails: None,
        band: band.as_ref(),
    };
    let marks: Vec<Mark> =
        question.marks.iter().map(|mark| Mark { position: position(mark.place), side: mark.side }).collect();
    let effort = if question.is_quick { Effort::Quick } else { Effort::Full };
    let plan = plan_course(&passage, &marks, effort)?;
    let track: Vec<Position> = plan.route.points.iter().map(|point| point.position).collect();
    let came = question.came_shares.iter().map(|share| {
        let around_plan = band_around(&track, share * length_nm(&way))?;
        let sail_in = |wind| {
            let passage = Passage { wind: &files.winds[wind], band: Some(&around_plan), ..passage };
            plan_course(&passage, &marks, effort).map_or_else(|error| problem(&error), outcome)
        };
        Ok(question.came.iter().map(sail_in).collect())
    });
    Ok(Answer {
        came: came.collect::<Result<_, BandError>>()?,
        track: track.iter().map(|place| [place.lat_deg, place.lon_deg]).collect(),
        planned: outcome(plan),
    })
}

fn outcome(plan: Plan) -> Outcome {
    Outcome::Sailed {
        hours: plan.sailed.duration_s() / HOUR_S,
        touches_land: !plan.touches.is_empty(),
        without_sails_kn: plan.sailed.without_sails().map(|place| place.wind_kn),
        wrong_side: plan.wrong_side,
    }
}

fn problem(error: &dyn Error) -> Outcome {
    Outcome::Problem { problem: error.to_string() }
}

impl Strip {
    fn band(&self, way: &[Position]) -> Result<Band, BandError> {
        match self {
            Self::Straight => band_around(way, STRAIGHT_BAND_SHARE * length_nm(way)),
            Self::Around { track, share } => {
                let track: Vec<Position> = track.iter().copied().map(position).collect();
                band_around(&track, share * length_nm(&track))
            }
        }
    }
}

fn band_around(track: &[Position], distance_nm: f64) -> Result<Band, BandError> {
    Band::around(track, distance_nm.max(SMALLEST_BAND_NM))
}

fn length_nm(way: &[Position]) -> f64 {
    way.windows(2).map(|leg| distance_nm(leg[0], leg[1])).sum()
}

/// The shortest way over water past all marks. It has a place wherever it has to turn for land.
fn straight_way(question: &Question, barriers: Barriers) -> Result<Vec<Position>, RouteError> {
    // An island can be a mark too, and the way then goes past the water next to it.
    let water_near = |mark: &CourseMark| {
        let place = position(mark.place);
        if barriers.land.is_on_land(place) {
            nearest_water(barriers.land, place).unwrap_or(place)
        } else {
            place
        }
    };
    let marks = question.marks.iter().map(water_near);
    let [start, finish] = [question.start, question.finish].map(position);
    let places: Vec<Position> = iter::once(start).chain(marks).chain([finish]).collect();
    let mut way = Vec::new();
    for leg in places.windows(2) {
        way.extend(way_over_water(barriers, leg[0], leg[1])?);
    }
    Ok(way)
}

fn position([lat_deg, lon_deg]: [f64; 2]) -> Position {
    Position { lat_deg, lon_deg }
}
