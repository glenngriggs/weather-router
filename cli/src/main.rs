//! Runs the engine outside the browser, for tests and backtests.

use std::env;
use std::error::Error;
use std::fs;
use std::io::{self, BufRead, Write};
use std::process::ExitCode;

use weather_router_engine::best_wind::BestWind;
use weather_router_engine::route::{Effort, find_route, find_route_in_finer_steps, find_route_with};
use weather_router_engine::sphere::Position;
use weather_router_engine::wind_model::WindModel;

mod case;
mod course;
mod passages;

const USAGE: &str = "usage: weather-router sample-wind FILE...\n\
    Reads lines of lat,lon,unix_s and writes speed_kn,from_deg,gust_kn.\n\
    Give the best model first. A line stays empty where there is no wind.\n\
    \n\
    usage: weather-router route CASE [FINER | quick]\n\
    Routes one of the cases in tests/cases, from the root of the repo.\n\
    FINER makes the steps and cells that many times smaller.\n\
    quick is the coarser search for many departures or ensemble members.\n\
    \n\
    usage: weather-router sail-courses\n\
    Reads one race per line as JSON with boat, wind, start_unix_s and course.\n\
    Writes the hours each one takes.\n\
    \n\
    usage: weather-router sail-passages\n\
    Reads one passage per line as JSON, plans it and sails the plan in other wind.\n\
    Writes one line of JSON for each.";

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), Box<dyn Error>> {
    let arguments: Vec<String> = env::args().skip(1).collect();
    match arguments.split_first() {
        Some((command, files)) if command == "sample-wind" && !files.is_empty() => sample_wind(files),
        Some((command, [case])) if command == "route" => case::route(case, find_route),
        Some((command, [case, quick])) if command == "route" && quick == "quick" => {
            case::route(case, |passage| find_route_with(passage, Effort::Quick))
        }
        Some((command, [case, finer])) if command == "route" => {
            let finer = finer.parse()?;
            case::route(case, |passage| find_route_in_finer_steps(passage, finer))
        }
        Some((command, [])) if command == "sail-courses" => course::sail_courses(),
        Some((command, [])) if command == "sail-passages" => passages::sail_passages(),
        _ => Err(USAGE.into()),
    }
}

fn sample_wind(files: &[String]) -> Result<(), Box<dyn Error>> {
    let models = files.iter().map(|file| read_model(file)).collect::<Result<_, _>>()?;
    let wind = BestWind::new(models);
    let mut output = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let (position, time_unix_s) = parse_place_and_time(&line?)?;
        match wind.sample(position, time_unix_s) {
            Some(wind) => {
                let gust = wind.gust_kn.map_or_else(String::new, |gust| format!("{gust:.4}"));
                writeln!(output, "{:.4},{:.3},{gust}", wind.speed_kn, wind.from_deg)?;
            }
            None => writeln!(output)?,
        }
    }
    Ok(())
}

pub(crate) fn read_model(file: &str) -> Result<WindModel, Box<dyn Error>> {
    let bytes = fs::read(file).map_err(|error| format!("cannot open {file}: {error}"))?;
    WindModel::from_bytes(&bytes).map_err(|error| format!("{file}: {error}").into())
}

fn parse_place_and_time(line: &str) -> Result<(Position, f64), Box<dyn Error>> {
    let numbers: Vec<f64> = line
        .split(',')
        .map(|number| number.trim().parse())
        .collect::<Result<_, _>>()
        .map_err(|_| format!("not a line of lat,lon,unix_s: {line}"))?;
    match numbers[..] {
        [lat_deg, lon_deg, time_unix_s] => Ok((Position { lat_deg, lon_deg }, time_unix_s)),
        _ => Err(format!("not a line of lat,lon,unix_s: {line}").into()),
    }
}
