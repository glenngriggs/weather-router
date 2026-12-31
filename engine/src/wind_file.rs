//! Reads the wind file format described in docs/WIND_FILE.md.

use std::io::Read;

use flate2::read::GzDecoder;
use serde::Deserialize;
use thiserror::Error;

use crate::grid::Grid;

const START: &[u8] = b"WIND";
const VERSION: u8 = 1;
const MISSING: i16 = i16::MIN;
/// A header is a few kilobytes. More than this means a damaged file.
const MAX_HEADER_BYTES: u32 = 1 << 20;
/// The strongest gust ever measured near sea level was 113 m/s (WMO, Barrow Island, 1996).
const MAX_WIND_MS: f64 = 150.0;

#[derive(Debug, Error)]
pub enum WindFileError {
    #[error("this is not a weather file")]
    NotAWindFile,
    #[error("this weather file is version {0}, but only version {VERSION} can be read")]
    UnknownVersion(u8),
    #[error("the weather file is damaged: {0}")]
    Damaged(String),
    #[error("the weather file has no {0}")]
    MissingVariable(&'static str),
    #[error("{name} is in {units}, not in {expected}")]
    UnknownUnits { name: String, units: String, expected: &'static str },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WindAxes {
    /// u and v follow the model's own map grid.
    Grid,
    /// u points east and v points north.
    TrueNorth,
}

#[derive(Debug, Deserialize)]
pub(crate) struct Header {
    model: String,
    run_time_unix_s: i64,
    model_last_time_unix_s: i64,
    pub(crate) valid_times_unix_s: Vec<i64>,
    pub(crate) wind_axes: WindAxes,
    pub(crate) grid: Grid,
    variables: Vec<Variable>,
}

#[derive(Debug, Deserialize)]
struct Variable {
    name: String,
    units: String,
    scale: f64,
    offset: f64,
}

/// What is in a wind file, unpacked. Missing values are NaN.
#[derive(Debug)]
pub struct WindFile {
    pub model: String,
    pub run_time_unix_s: i64,
    /// The last hour of the whole run, which can be later than the last hour in the file.
    pub model_last_time_unix_s: i64,
    pub valid_times_unix_s: Vec<i64>,
    pub wind_axes: WindAxes,
    pub grid: Grid,
    pub wind_u_ms: Vec<f32>,
    pub wind_v_ms: Vec<f32>,
    pub gust_ms: Option<Vec<f32>>,
}

impl WindFile {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, WindFileError> {
        let file = Unpacked::from_bytes(bytes)?;
        let wind_u_ms = file.required("wind_u", "m/s")?;
        let wind_v_ms = file.required("wind_v", "m/s")?;
        check_missing_points(&wind_u_ms, &wind_v_ms, file.header.grid.node_count())?;
        let gust_ms = file.variable("gust", "m/s").transpose()?;
        let header = file.header;
        Ok(Self {
            wind_u_ms,
            wind_v_ms,
            gust_ms,
            model: header.model,
            run_time_unix_s: header.run_time_unix_s,
            model_last_time_unix_s: header.model_last_time_unix_s,
            valid_times_unix_s: header.valid_times_unix_s,
            wind_axes: header.wind_axes,
            grid: header.grid,
        })
    }
}

/// The parts that files with wind and files with current share.
pub(crate) struct Unpacked {
    pub(crate) header: Header,
    values: Vec<u8>,
    bytes_per_variable: usize,
}

impl Unpacked {
    pub(crate) fn from_bytes(bytes: &[u8]) -> Result<Self, WindFileError> {
        let rest = bytes.strip_prefix(START).ok_or(WindFileError::NotAWindFile)?;
        let (&version, packed) = rest.split_first().ok_or(WindFileError::NotAWindFile)?;
        if version != VERSION {
            return Err(WindFileError::UnknownVersion(version));
        }
        let mut stream = GzDecoder::new(packed);
        let header = read_header(&mut stream)?;
        check_header(&header)?;
        let bytes_per_variable = bytes_per_variable(&header)?;
        let values = read_values(stream, bytes_per_variable, header.variables.len())?;
        Ok(Self { header, values, bytes_per_variable })
    }

    fn variable(&self, name: &str, expected: &'static str) -> Option<Result<Vec<f32>, WindFileError>> {
        let index = self.header.variables.iter().position(|variable| variable.name == name)?;
        let units = &self.header.variables[index].units;
        if units != expected {
            return Some(Err(WindFileError::UnknownUnits {
                name: name.into(),
                units: units.clone(),
                expected,
            }));
        }
        let bytes = &self.values[index * self.bytes_per_variable..][..self.bytes_per_variable];
        Some(real_values(bytes, &self.header.variables[index]))
    }

    pub(crate) fn required(
        &self,
        name: &'static str,
        units: &'static str,
    ) -> Result<Vec<f32>, WindFileError> {
        self.variable(name, units).ok_or(WindFileError::MissingVariable(name))?
    }
}

fn damaged(what: impl ToString) -> WindFileError {
    WindFileError::Damaged(what.to_string())
}

fn read_header(stream: &mut impl Read) -> Result<Header, WindFileError> {
    let mut length = [0; 4];
    stream.read_exact(&mut length).map_err(damaged)?;
    let length = u32::from_le_bytes(length);
    if length > MAX_HEADER_BYTES {
        return Err(damaged("its header is too long"));
    }
    let mut header = Vec::new();
    stream.take(length.into()).read_to_end(&mut header).map_err(damaged)?;
    serde_json::from_slice(&header).map_err(damaged)
}

fn bytes_per_variable(header: &Header) -> Result<usize, WindFileError> {
    let bytes_per_time = header.grid.node_count().checked_mul(size_of::<i16>());
    bytes_per_time
        .and_then(|bytes| bytes.checked_mul(header.valid_times_unix_s.len()))
        .ok_or_else(|| damaged("it is too large"))
}

fn read_values(
    stream: impl Read,
    bytes_per_variable: usize,
    variables: usize,
) -> Result<Vec<u8>, WindFileError> {
    let expected = bytes_per_variable.checked_mul(variables).ok_or_else(|| damaged("it is too large"))?;
    let mut values = Vec::new();
    // One byte more than expected is enough to notice a file that is too long.
    stream.take(expected as u64 + 1).read_to_end(&mut values).map_err(damaged)?;
    if values.len() == expected {
        Ok(values)
    } else {
        Err(damaged("the number of values does not match its header"))
    }
}

fn check_header(header: &Header) -> Result<(), WindFileError> {
    if header.valid_times_unix_s.is_empty() || !header.valid_times_unix_s.is_sorted_by(|a, b| a < b) {
        return Err(damaged("its forecast times are empty or do not rise"));
    }
    if header.valid_times_unix_s.last() > Some(&header.model_last_time_unix_s) {
        return Err(damaged("it has times after the end of its own model run"));
    }
    if header.variables.iter().any(|variable| !(variable.scale > 0.0 && variable.offset.is_finite())) {
        return Err(damaged("a scale or offset does not make sense"));
    }
    if let Some(problem) = header.grid.problem() {
        return Err(damaged(problem));
    }
    Ok(())
}

/// Which points have no wind has to stay the same through the whole file. The
/// hand over to the next model depends on it, and a lost hour must not go unseen.
fn check_missing_points(u: &[f32], v: &[f32], nodes: usize) -> Result<(), WindFileError> {
    let (first_step, _) = u.split_at(nodes);
    let same = |step: &[f32]| step.iter().zip(first_step).all(|(a, b)| a.is_nan() == b.is_nan());
    if u.chunks(nodes).chain(v.chunks(nodes)).all(same) {
        Ok(())
    } else {
        Err(damaged("some of the wind is missing for part of the time"))
    }
}

fn real_values(bytes: &[u8], variable: &Variable) -> Result<Vec<f32>, WindFileError> {
    let (pairs, _) = bytes.as_chunks::<2>();
    let real_value = |&pair| match i16::from_le_bytes(pair) {
        MISSING => Ok(f32::NAN),
        packed => {
            let value = f64::from(packed) * variable.scale + variable.offset;
            let possible = value.abs() <= MAX_WIND_MS;
            possible.then_some(value as f32).ok_or_else(|| {
                damaged(format!("{} has a value of {value} {}", variable.name, variable.units))
            })
        }
    };
    pairs.iter().map(real_value).collect()
}
