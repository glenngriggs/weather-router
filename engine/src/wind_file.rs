//! Reads the wind file format described in docs/WIND_FILE.md.

use std::io::{ErrorKind, Read};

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
/// Current, waves and their periods are all far below it too.
const MOST_VALUE: f64 = 150.0;
/// An even number, so that no value is cut in two.
const BYTES_AT_ONCE: usize = 1 << 14;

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
    pub(crate) model: String,
    pub(crate) run_time_unix_s: i64,
    /// The last hour of the whole run, which can be later than the last hour in the file.
    pub(crate) model_last_time_unix_s: i64,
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

/// A file with wind, current or waves. Its numbers stay packed until they are needed, because
/// the weather of an ocean takes most of the memory that a browser gives to one page.
pub(crate) struct WeatherFile {
    pub(crate) header: Header,
    pub(crate) nodes: usize,
    /// Time by time and point by point. The variables of one point lie side by side, because
    /// they are always read together.
    values: Vec<i16>,
}

/// Where a variable is among the ones of a point, and how its numbers are packed.
#[derive(Clone, Copy, Default)]
pub(crate) struct Column {
    index: usize,
    scale: f64,
    offset: f64,
}

impl Column {
    /// The value among all of one point, or NaN if it is missing.
    pub(crate) fn of(self, point: &[i16]) -> f32 {
        point.get(self.index).map_or(f32::NAN, |&packed| self.unpacked(packed))
    }

    fn unpacked(self, packed: i16) -> f32 {
        if packed == MISSING { f32::NAN } else { (f64::from(packed) * self.scale + self.offset) as f32 }
    }
}

impl WeatherFile {
    pub(crate) fn read(mut file: impl Read) -> Result<Self, WindFileError> {
        let mut start = [0; START.len() + 1];
        file.read_exact(&mut start).map_err(|_| WindFileError::NotAWindFile)?;
        let [name @ .., version] = start;
        if name != START {
            return Err(WindFileError::NotAWindFile);
        }
        if version != VERSION {
            return Err(WindFileError::UnknownVersion(version));
        }
        let mut stream = GzDecoder::new(file);
        let header = read_header(&mut stream)?;
        check_header(&header)?;
        let nodes = header.grid.node_count();
        let points = nodes.checked_mul(header.valid_times_unix_s.len());
        let values = read_values(stream, points, header.variables.len())?;
        Ok(Self { header, nodes, values })
    }

    /// Where a variable is, if the file has it. All of its values have to be possible.
    pub(crate) fn column(&self, name: &str, expected: &'static str) -> Option<Result<Column, WindFileError>> {
        let index = self.header.variables.iter().position(|variable| variable.name == name)?;
        let Variable { units, scale, offset, .. } = &self.header.variables[index];
        if units != expected {
            return Some(Err(WindFileError::UnknownUnits {
                name: name.into(),
                units: units.clone(),
                expected,
            }));
        }
        let column = Column { index, scale: *scale, offset: *offset };
        let impossible = self.all(column).find(|value| f64::from(value.abs()) > MOST_VALUE);
        Some(
            impossible
                .map_or(Ok(column), |value| Err(damaged(format!("{name} has a value of {value} {units}")))),
        )
    }

    pub(crate) fn required(&self, name: &'static str, units: &'static str) -> Result<Column, WindFileError> {
        self.column(name, units).ok_or(WindFileError::MissingVariable(name))?
    }

    /// The value at one time and point, or NaN if it is missing.
    pub(crate) fn value(&self, column: Column, step: usize, node: usize) -> f32 {
        column.of(self.point(step, node))
    }

    /// All values of one time and point, still packed.
    pub(crate) fn point(&self, step: usize, node: usize) -> &[i16] {
        let count = self.header.variables.len();
        let first = (step * self.nodes + node) * count;
        &self.values[first..first + count]
    }

    /// All values of a variable, time by time.
    pub(crate) fn all(&self, column: Column) -> impl Iterator<Item = f32> {
        let packed = self.values.iter().skip(column.index).step_by(self.header.variables.len());
        packed.map(move |&packed| column.unpacked(packed))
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

/// The file has one variable after the other.
fn read_values(
    mut stream: impl Read,
    points: Option<usize>,
    variables: usize,
) -> Result<Vec<i16>, WindFileError> {
    let too_large = || damaged("it is too large");
    let points = points.ok_or_else(too_large)?;
    let count = points.checked_mul(variables).ok_or_else(too_large)?;
    let mut values = Vec::new();
    values.try_reserve_exact(count).map_err(|_| too_large())?;
    values.resize(count, MISSING);
    let wrong_length = || damaged("the number of values does not match its header");
    let mut bytes = [0; BYTES_AT_ONCE];
    for variable in 0..variables {
        let mut places = values.iter_mut().skip(variable).step_by(variables);
        let mut left = points * size_of::<i16>();
        while left > 0 {
            let part = &mut bytes[..left.min(BYTES_AT_ONCE)];
            stream.read_exact(part).map_err(|error| {
                if error.kind() == ErrorKind::UnexpectedEof { wrong_length() } else { damaged(error) }
            })?;
            left -= part.len();
            let (pairs, _) = part.as_chunks::<2>();
            for (&pair, place) in pairs.iter().zip(&mut places) {
                *place = i16::from_le_bytes(pair);
            }
        }
    }
    // The end of the stream has to be here. Reading on also compares its checksum.
    if stream.read(&mut bytes).map_err(damaged)? > 0 {
        return Err(wrong_length());
    }
    Ok(values)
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
