//! Runs the engine outside the browser, for tests and backtests.

use std::env;
use std::error::Error;
use std::fs;
use std::io::{self, BufRead, Write};
use std::process::ExitCode;

use weather_router_engine::best_wind::BestWind;
use weather_router_engine::sphere::Position;
use weather_router_engine::wind_model::WindModel;

const USAGE: &str = "usage: weather-router sample-wind FILE...\n\
    Reads lines of lat,lon,unix_s and writes speed_kn,from_deg,gust_kn.\n\
    Give the best model first. A line stays empty where there is no wind.";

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

fn read_model(file: &str) -> Result<WindModel, Box<dyn Error>> {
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
